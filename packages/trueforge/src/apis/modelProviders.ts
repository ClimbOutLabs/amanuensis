import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import { extractErrorLogFields } from '@truefoundry/trueforge-core/core';
import type { Context } from 'hono';
import type { Logger } from 'winston';
import type { ResolveRequestContext } from '../auth/identity';
import configuration from '../config';
import { modelDestinationFingerprint, modelPrivacyDbFor, type IModelPrivacyStore } from '../db/modelPrivacyStore';
import {
  ModelProviderNameConflictError,
  type IModelProviderStore,
  type ModelProviderRecord,
} from '../db/modelProviderStore';
import type { IPersonaStore } from '../db/personaStore';
import type { WithTransaction } from '../db/transaction';
import type { Persona } from '../personas/persona';
import {
  createModelProviderRoute,
  deleteModelProviderRoute,
  listModelProvidersRoute,
  putModelProviderRoute,
  updateModelPrivacyRoute,
} from '../routes/modelProviderRoutes';
import { localModelBridgePortMessage } from '../runtime/localModels';
import { readVaultSharing, sanitizeNamespace } from '../runtime/memory/markdownMemoryFiles';
import type { CheckSavedModelProvider } from '../runtime/modelProviderCheck';
import {
  affectedPersonasForModels,
  reconcileDesignations,
  safeguardRevision,
  withDisclosureWriteLock,
  type AffectedPersona,
} from '../runtime/privacyPolicy';
import { modelUrlProblem, type ResolveAddresses } from '../runtime/remoteAddress';
import {
  modelProviderName,
  type ConfiguredModelProvider,
  type CreateModelProviderRequest,
  type ModelProviderManifest,
  type PrivacySafeguardPersona,
  type UpdateModelProviderRequest,
} from '../schemas/modelProvider';
import { MissingStoredSecretError, resolveStoredSecretValue, SECRET_REDACTION } from '../utils/secretRedaction';

export interface ModelProvidersRouterDeps<TTransaction> {
  resolveModelProviderStore: (c: Context) => IModelProviderStore<TTransaction>;
  modelPrivacyStore: IModelPrivacyStore;
  personaStore: IPersonaStore<TTransaction>;
  withTransaction: WithTransaction<TTransaction>;
  resolveRequestContext: ResolveRequestContext;
  /** Providers whose record the environment rewrites at startup; the API keeps them read-only. */
  envManagedNames: ReadonlySet<string>;
  /** Name lookups for the checks on model addresses; tests replace it so no lookup leaves the machine. */
  resolveHostAddresses?: ResolveAddresses;
  /** Runs the one test call for a just-saved provider; its outcome is stored on the provider. */
  checkSavedProvider: CheckSavedModelProvider;
  logger: Logger;
}

/** Machine-readable `error.code` when a write targets an environment-managed provider. */
export const ENV_MANAGED_PROVIDER_CODE = 'env_managed_provider';

/** What a person is told when a provider that needs a key is saved without one. */
const API_KEY_REQUIRED_MESSAGE = 'API key is required. Add an API key for this provider, then save again.';

function envManagedConflict(name: string) {
  return {
    error: {
      message: `Model provider ${name} is managed by the server environment and cannot be changed here.`,
      type: 'conflict',
      code: ENV_MANAGED_PROVIDER_CODE,
    },
  };
}

/**
 * The reason a model base address may not be saved, or undefined when it may. The one exception
 * is an exact endpoint the operator named in `LOCAL_MODEL_ENDPOINTS`: a model running on this
 * computer is allowed once its host and port are named there. Every other address is resolved
 * and judged by the address check (see runtime/remoteAddress) before it is written. A host that
 * does not resolve is not refused: it connects nowhere, and the address is judged again when
 * the model is used.
 */
async function modelAddressRefusal({
  baseUrl,
  resolveAddresses,
}: {
  baseUrl: string | undefined;
  resolveAddresses: ResolveAddresses | undefined;
}): Promise<string | undefined> {
  if (baseUrl === undefined) {
    return undefined;
  }
  const problem = await modelUrlProblem({
    url: baseUrl,
    endpoints: configuration.LOCAL_MODEL_ENDPOINTS,
    deps: { resolveAddresses },
  });
  switch (problem) {
    case null:
    case 'unresolved':
      return undefined;
    case 'blocked':
      return (
        localModelBridgePortMessage(baseUrl) ??
        "That address is on this computer, so the server cannot use it for a model. To use a model on this computer, name its exact address (host and port) in LOCAL_MODEL_ENDPOINTS. On an installed Aman, that setting is in the instance's settings file, ~/.amanuensis/instances/<name>/.env, below the block the installer manages. Restart the instance after changing it."
      );
    case 'invalid':
      return 'That address is not one the server can connect to. Enter the full address, starting with http:// or https://, without a name and password in it.';
  }
}

function redactModelProvider(manifest: ModelProviderManifest): ModelProviderManifest {
  if (manifest.auth === undefined) {
    return manifest;
  }
  return {
    ...manifest,
    auth: { api_key: SECRET_REDACTION },
  };
}

/** Provider types whose key is optional even when they are first set up: a local endpoint may need none. */
function providerNeedsKeyAtSetup(manifest: ModelProviderManifest): boolean {
  return manifest.type !== 'custom' && manifest.type !== 'truefoundry';
}

function resolveModelProviderManifestForWrite({
  incoming,
  existing,
}: {
  incoming: ModelProviderManifest;
  existing: ModelProviderManifest | undefined;
}): ModelProviderManifest {
  if (incoming.auth === undefined) {
    if (!providerNeedsKeyAtSetup(incoming)) {
      return incoming;
    }
    // No key named on a write that needs one: an update keeps the stored key,
    // and a first setup without one is refused, as before.
    if (existing?.auth !== undefined) {
      return { ...incoming, auth: existing.auth };
    }
    throw new MissingStoredSecretError();
  }
  const existingApiKey = existing?.auth?.api_key;
  return {
    ...incoming,
    auth: {
      api_key: resolveStoredSecretValue({
        incoming: incoming.auth.api_key,
        existing: existingApiKey,
      }),
    },
  };
}

function toWireProvider({
  record,
  envManagedNames,
}: {
  record: ModelProviderRecord;
  envManagedNames: ReadonlySet<string>;
}): ConfiguredModelProvider {
  return {
    name: record.name,
    manifest: redactModelProvider(record.manifest),
    ...(envManagedNames.has(record.name) ? { env_managed: true } : {}),
    ...(record.last_check === null ? {} : { last_check: record.last_check }),
  };
}

/**
 * Runs the save-time connection check for a provider that was just saved and stores the
 * outcome on its row, returning the record to present. The check warns and never blocks:
 * if the check or the store write itself fails, the saved provider is returned as it was
 * and the failure is only logged.
 */
async function runSaveCheck<TTransaction>({
  deps,
  store,
  tenant_id,
  record,
}: {
  deps: ModelProvidersRouterDeps<TTransaction>;
  store: IModelProviderStore<TTransaction>;
  tenant_id: string;
  record: ModelProviderRecord;
}): Promise<ModelProviderRecord> {
  try {
    const check = await deps.checkSavedProvider({ tenant_id, store, record });
    const updated = await store.recordProviderCheck({ tenant_id, name: record.name, check });
    return updated ?? { ...record, last_check: check };
  } catch (error) {
    deps.logger.error('Model provider connection check failed to run', extractErrorLogFields(error));
    return record;
  }
}

function safeguardPersonas(affected: AffectedPersona[]): PrivacySafeguardPersona[] {
  return affected.map(persona => ({
    persona_id: persona.persona_id,
    display_name: persona.display_name,
    general_memory: persona.general_memory,
    learned_profile: persona.learned_profile,
    shared_vaults: persona.shared_vaults,
  }));
}

async function sharedVaultNamesFor(tenant_id: string): Promise<(persona: Persona) => string[]> {
  const sharing = await readVaultSharing({
    baseDir: configuration.MEMORY_MARKDOWN_DIR,
    tenantNamespace: sanitizeNamespace(tenant_id),
  });
  return persona => sharing.shares[persona.id] ?? sharing.shares[persona.display_name] ?? [];
}

export function createModelProvidersRouter<TTransaction>(deps: ModelProvidersRouterDeps<TTransaction>) {
  const listHandler: RouteHandler<typeof listModelProvidersRoute> = async c => {
    const requestContext = deps.resolveRequestContext(c);
    const records = await deps.resolveModelProviderStore(c).listProviders({ tenant_id: requestContext.tenant_id });
    return c.json(
      { data: records.map(record => toWireProvider({ record, envManagedNames: deps.envManagedNames })) },
      200,
    );
  };

  const createHandler: RouteHandler<typeof createModelProviderRoute> = async c => {
    const body: CreateModelProviderRequest = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    const provider = body.manifest;
    const name = modelProviderName(provider);
    if (deps.envManagedNames.has(name)) {
      return c.json(envManagedConflict(name), 409);
    }
    const refusal = await modelAddressRefusal({
      baseUrl: provider.base_url,
      resolveAddresses: deps.resolveHostAddresses,
    });
    if (refusal !== undefined) {
      return c.json({ error: { message: refusal } }, 400);
    }
    try {
      // Create has no prior row; redacted keep resolves to MissingStoredSecretError → 400.
      const manifest = resolveModelProviderManifestForWrite({ incoming: provider, existing: undefined });
      const store = deps.resolveModelProviderStore(c);
      const saved = await store.createProvider({
        tenant_id: requestContext.tenant_id,
        name,
        manifest,
      });
      const record = await runSaveCheck({ deps, store, tenant_id: requestContext.tenant_id, record: saved });
      return c.json({ data: toWireProvider({ record, envManagedNames: deps.envManagedNames }) }, 201);
    } catch (error) {
      if (error instanceof MissingStoredSecretError) {
        return c.json({ error: { message: API_KEY_REQUIRED_MESSAGE } }, 400);
      }
      if (error instanceof ModelProviderNameConflictError) {
        return c.json({ error: { message: error.message } }, 409);
      }
      throw error;
    }
  };

  const putHandler: RouteHandler<typeof putModelProviderRoute> = async c => {
    const store = deps.resolveModelProviderStore(c);
    const body: UpdateModelProviderRequest = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    const provider = body.manifest;
    const name = modelProviderName(provider);
    if (deps.envManagedNames.has(name)) {
      return c.json(envManagedConflict(name), 409);
    }
    // Before the transaction: the check resolves the address, and remote I/O stays out of the
    // write transaction.
    const refusal = await modelAddressRefusal({
      baseUrl: provider.base_url,
      resolveAddresses: deps.resolveHostAddresses,
    });
    if (refusal !== undefined) {
      return c.json({ error: { message: refusal } }, 400);
    }
    // PRIV-04 safeguard: this save must not silently invalidate private
    // designations that personas rely on. Computed inside the disclosure lock
    // below, so the affected set and losing rows still match at commit time.
    const computeSafeguard = async () => {
      const records = await store.listProviders({ tenant_id: requestContext.tenant_id });
      const existing = records.find(candidate => candidate.name === name);
      if (existing === undefined) {
        return undefined;
      }
      const newFingerprints = new Map(
        provider.models.map(model => [
          model.model_id,
          modelDestinationFingerprint({
            provider_type: provider.type,
            base_url: provider.base_url,
            model_id: model.model_id,
          }),
        ]),
      );
      const designations = (
        await deps.modelPrivacyStore.listDesignations({ tenant_id: requestContext.tenant_id })
      ).filter(row => row.provider_name === name && row.designated_private);
      const losing = designations.filter(row => newFingerprints.get(row.model_id) !== row.destination_fingerprint);
      if (losing.length === 0) {
        return undefined;
      }
      const fqns = losing.flatMap(row => {
        const model = existing.manifest.models.find(candidate => candidate.model_id === row.model_id);
        return model === undefined ? [] : [`${name}/${model.name}`];
      });
      const sharedVaultsFor = await sharedVaultNamesFor(requestContext.tenant_id);
      const affected = await affectedPersonasForModels({
        tenant_id: requestContext.tenant_id,
        fqns,
        personaStore: deps.personaStore,
        sharedVaultsFor,
      });
      if (affected.length === 0) {
        return undefined;
      }
      return {
        revision: safeguardRevision({
          action: 'provider_put',
          provider_name: name,
          losing: losing.map(row => ({ model_id: row.model_id, destination_fingerprint: row.destination_fingerprint })),
          new_fingerprints: [...newFingerprints.entries()].sort(([a], [b]) => a.localeCompare(b)),
          affected,
        }),
        affected,
      };
    };
    try {
      // Lock → resolve secret from that snapshot → upsert, all in one txn so concurrent keep
      // cannot re-write a secret over a rotate that committed in between. The connection check
      // runs after the transaction commits: it makes a network call, which never belongs
      // inside a transaction.
      const saved = await withDisclosureWriteLock(async () => {
        const safeguard = await computeSafeguard();
        if (
          safeguard !== undefined &&
          (body.confirm_designation_loss !== true || body.safeguard_revision !== safeguard.revision)
        ) {
          return { conflict: safeguard } as const;
        }
        const record = await deps.withTransaction(async transaction => {
          const existing = await store.getProviderForUpdate({ tenant_id: requestContext.tenant_id, name }, transaction);
          const manifest = resolveModelProviderManifestForWrite({
            incoming: provider,
            existing: existing?.manifest,
          });
          const saved = await store.upsertProvider(
            { tenant_id: requestContext.tenant_id, name, manifest },
            transaction,
          );
          // Destination changes invalidate designations at write time (PRIV-01), in this
          // same transaction: a failed cleanup rolls the save back instead of leaving a
          // stale row that a later save back could revive.
          await reconcileDesignations({
            tenant_id: requestContext.tenant_id,
            modelProviderStore: store,
            modelPrivacyStore: deps.modelPrivacyStore,
            transaction,
          });
          return saved;
        });
        return { record };
      });
      if ('conflict' in saved) {
        return c.json(
          {
            error: {
              message:
                'This save would remove private markings these personas rely on. Cancelling keeps them. Confirm only if each named persona may use the changed model as external.',
              code: 'privacy_safeguard_required',
              safeguard_revision: saved.conflict.revision,
              affected_personas: safeguardPersonas(saved.conflict.affected),
            },
          },
          409,
        );
      }
      const record = await runSaveCheck({ deps, store, tenant_id: requestContext.tenant_id, record: saved.record });
      return c.json({ data: toWireProvider({ record, envManagedNames: deps.envManagedNames }) }, 200);
    } catch (error) {
      if (error instanceof MissingStoredSecretError) {
        return c.json({ error: { message: API_KEY_REQUIRED_MESSAGE } }, 400);
      }
      throw error;
    }
  };

  const deleteHandler: RouteHandler<typeof deleteModelProviderRoute> = async c => {
    const { name } = c.req.valid('param');
    if (deps.envManagedNames.has(name)) {
      return c.json(envManagedConflict(name), 409);
    }
    const requestContext = deps.resolveRequestContext(c);
    const store = deps.resolveModelProviderStore(c);
    // The safeguard reads and the delete run under one lock, so a concurrent
    // designation write cannot slip between the affected-set check and the delete.
    return await withDisclosureWriteLock(async () => {
      // PRIV-04 safeguard: deleting a provider removes its private designations.
      const records = await store.listProviders({ tenant_id: requestContext.tenant_id });
      const existing = records.find(candidate => candidate.name === name);
      if (existing === undefined) {
        return c.json({ error: { message: `No model provider with this name: ${name}` } }, 404);
      }
      const designated = (
        await deps.modelPrivacyStore.listDesignations({ tenant_id: requestContext.tenant_id })
      ).filter(row => row.provider_name === name && row.designated_private);
      if (designated.length > 0) {
        const fqns = designated.flatMap(row => {
          const model = existing.manifest.models.find(candidate => candidate.model_id === row.model_id);
          return model === undefined ? [] : [`${name}/${model.name}`];
        });
        const sharedVaultsFor = await sharedVaultNamesFor(requestContext.tenant_id);
        const affected = await affectedPersonasForModels({
          tenant_id: requestContext.tenant_id,
          fqns,
          personaStore: deps.personaStore,
          sharedVaultsFor,
        });
        if (affected.length > 0) {
          const query = c.req.valid('query');
          const revision = safeguardRevision({
            action: 'provider_delete',
            provider_name: name,
            losing: designated.map(row => ({
              model_id: row.model_id,
              destination_fingerprint: row.destination_fingerprint,
            })),
            affected,
          });
          if (query.confirm_designation_loss !== 'true' || query.safeguard_revision !== revision) {
            return c.json(
              {
                error: {
                  message:
                    'These personas use models on this provider. Cancelling keeps the provider. Confirm only if each named persona may stop using its private model.',
                  code: 'privacy_safeguard_required',
                  safeguard_revision: revision,
                  affected_personas: safeguardPersonas(affected),
                },
              },
              409,
            );
          }
        }
      }
      // model_name is unused by deleteProvider (row is keyed by tenant_id + name); GetModelProviderInput
      // is shared with getProvider, which does need it.
      // Provider and its designations go in one transaction: an interrupted delete must
      // not leave designation rows that recreating the provider could revive.
      const didDelete = await deps.withTransaction(async transaction => {
        const deleted = await store.deleteProvider(
          { tenant_id: requestContext.tenant_id, name, model_name: '' },
          transaction,
        );
        if (deleted) {
          await deps.modelPrivacyStore.deleteProviderDesignations(
            { tenant_id: requestContext.tenant_id, provider_name: name },
            modelPrivacyDbFor(transaction),
          );
        }
        return deleted;
      });
      if (!didDelete) {
        return c.json({ error: { message: `No model provider with this name: ${name}` } }, 404);
      }
      return c.json({}, 200);
    });
  };

  const privacyHandler: RouteHandler<typeof updateModelPrivacyRoute> = async c => {
    const body = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    const store = deps.resolveModelProviderStore(c);
    // The provider read and fingerprint resolve under the lock: a concurrent import or
    // provider save must not leave this handler saving a captured stale destination.
    return await withDisclosureWriteLock(async () => {
      const record = await store
        .listProviders({ tenant_id: requestContext.tenant_id })
        .then(records => records.find(candidate => candidate.name === body.provider_name));
      const model = record?.manifest.models.find(candidate => candidate.model_id === body.model_id);
      if (record === undefined || model === undefined) {
        return c.json(
          {
            error: {
              message: `No model ${body.model_id} on provider ${body.provider_name}. Choose a configured model, then save again.`,
            },
          },
          404,
        );
      }
      const fingerprint = modelDestinationFingerprint({
        provider_type: record.manifest.type,
        base_url: record.manifest.base_url,
        model_id: model.model_id,
      });
      const fqn = `${record.name}/${model.name}`;
      if (!body.designated_private) {
        const sharedVaultsFor = await sharedVaultNamesFor(requestContext.tenant_id);
        const affected = await affectedPersonasForModels({
          tenant_id: requestContext.tenant_id,
          fqns: [fqn],
          personaStore: deps.personaStore,
          sharedVaultsFor,
        });
        if (affected.length > 0) {
          const revision = safeguardRevision({
            action: 'undesignate',
            provider_name: body.provider_name,
            model_id: body.model_id,
            destination_fingerprint: fingerprint,
            affected,
          });
          if (body.confirmed !== true || body.safeguard_revision !== revision) {
            return c.json(
              {
                error: {
                  message:
                    'These personas use this model. Cancelling keeps it marked private. Confirm only if each named persona may use this model as external.',
                  code: 'privacy_safeguard_required',
                  safeguard_revision: revision,
                  affected_personas: safeguardPersonas(affected),
                },
              },
              409,
            );
          }
        }
        await deps.modelPrivacyStore.deleteDesignation({
          tenant_id: requestContext.tenant_id,
          provider_name: body.provider_name,
          model_id: body.model_id,
        });
      } else {
        await deps.modelPrivacyStore.setDesignation({
          tenant_id: requestContext.tenant_id,
          provider_name: body.provider_name,
          model_id: body.model_id,
          destination_fingerprint: fingerprint,
          designated_private: true,
        });
      }
      return c.json(
        {
          data: {
            provider_name: body.provider_name,
            model_id: body.model_id,
            privacy_designated_private: body.designated_private,
            destination_fingerprint: fingerprint,
          },
        },
        200,
      );
    });
  };

  const router = new OpenAPIHono();
  router.openapi(listModelProvidersRoute, listHandler);
  router.openapi(createModelProviderRoute, createHandler);
  router.openapi(putModelProviderRoute, putHandler);
  router.openapi(updateModelPrivacyRoute, privacyHandler);
  router.openapi(deleteModelProviderRoute, deleteHandler);
  return router;
}
