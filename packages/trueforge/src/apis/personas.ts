import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import type { ISessionStore } from '@truefoundry/trueforge-core/agent-session';
import type { Context } from 'hono';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import type { Logger } from 'winston';
import type { ResolveRequestContext } from '../auth/identity';
import configuration from '../config';
import type { IModelPrivacyStore } from '../db/modelPrivacyStore';
import type { IModelProviderStore } from '../db/modelProviderStore';
import type { IPersonalizationStore } from '../db/personalizationStore';
import {
  PersonaAuthorizationRevisionConflictError,
  PersonaNameConflictError,
  type IPersonaStore,
} from '../db/personaStore';
import type { SessionCustom, TurnCustom } from '../db/sessionCustom';
import { personaKnowledgeLocation } from '../personaKnowledge/knowledgePaths';
import { closePersonaKnowledgeRepository } from '../personaKnowledge/sqliteKnowledgeRepository';
import { createPersonaForOwner } from '../personas/createPersona';
import { buildPersonaContext, type Persona, type PersonaActivation } from '../personas/persona';
import { activateSessionPersona } from '../personas/sessionPersona';
import {
  createPersonaRoute,
  deletePersonaRoute,
  getPersonaContextRoute,
  getPersonaDisclosureExamplesRoute,
  getSessionPersonaRoute,
  listPersonasRoute,
  listSessionPersonaActivationsRoute,
  setSessionPersonaRoute,
  updatePersonaContextAuthorizationRoute,
  updatePersonaRoute,
} from '../routes/personaRoutes';
import {
  personaForVaultNamespace,
  readVaultSharing,
  sanitizeNamespace,
  writeVaultSharing,
} from '../runtime/memory/markdownMemoryFiles';
import { createVaultClient } from '../runtime/memory/vaultClient';
import {
  classifyModelFqn,
  safeguardRevision,
  trimDisclosureExample,
  vaultGrantDisclosureRevision,
  withDisclosureWriteLock,
} from '../runtime/privacyPolicy';
import { learnedProfileLines } from '../runtime/profileLearning';
import { assertPersonaModelAvailable } from '../runtime/turnPersona';
import type { PersonaActivationWire, PersonaWire } from '../schemas/persona';
import { checkSessionAccess, FORBIDDEN_SESSION_ACCESS, TENANT_ID } from './sessions';

/** Newest-first activation window served by the log endpoint. */
const ACTIVATION_PAGE_SIZE = 100;

function toWirePersona(persona: Persona): PersonaWire {
  return {
    id: persona.id,
    display_name: persona.display_name,
    aliases: persona.aliases,
    instructions: persona.instructions,
    model_name: persona.model_name,
    created_by: persona.created_by,
    created_at: persona.created_at,
    updated_at: persona.updated_at,
    updated_by: persona.updated_by,
    context_authorization: persona.context_authorization,
    authorization_revision: persona.authorization_revision,
  };
}

function toWireActivation(activation: PersonaActivation): PersonaActivationWire {
  return {
    id: activation.id,
    session_id: activation.session_id,
    turn_id: activation.turn_id,
    persona_id: activation.persona_id,
    persona_name: activation.persona_name,
    model_name: activation.model_name,
    source: activation.source,
    created_at: activation.created_at,
  };
}

export interface PersonasRouterDeps {
  personaStore: IPersonaStore;
  modelPrivacyStore: IModelPrivacyStore;
  personalizationStore: IPersonalizationStore;
  logger: Logger;
  resolveModelProviderStore: (c: Context) => IModelProviderStore;
  resolveRequestContext: ResolveRequestContext;
  /** Deleting a persona also removes its knowledge library database and pending upload blobs. */
  knowledgeDir: string;
  /** Installs or refreshes the built-in Aman guide for the requester, so the list shows it current. */
  ensureAmanGuide: (input: { userId: string; modelProviderStore: IModelProviderStore }) => Promise<boolean>;
}

class PersonaDisclosureStaleError extends Error {
  constructor() {
    super('Disclosure examples changed since review');
    this.name = 'PersonaDisclosureStaleError';
  }
}

interface DisclosureExamples {
  general_memory: string[];
  learned_profile: string[];
  own_memories: string[];
  shared_vaults: { namespace: string; examples: string[] }[];
  disclosure_revision: string;
  /** Destination + classification fingerprint of the persona model (or the proposed one), null when it cannot be classified. */
  class_fingerprint: string | null;
  vault_grant_revision?: string | null | undefined;
}

/**
 * Recent actual examples for the CTX-04 disclosure dialog, plus the revision
 * binding persona + model destination + decisions + this exact example set.
 * Read locally only: the vault client is the in-process markdown store.
 */
async function loadDisclosureExamples(
  deps: PersonasRouterDeps,
  persona: Persona,
  modelProviderStore: IModelProviderStore,
  extraVaultNamespace?: string,
  proposedModelName?: string,
): Promise<DisclosureExamples> {
  const client = createVaultClient({ logger: deps.logger, tenantId: TENANT_ID });
  const recent = async (namespace: string): Promise<string[]> => {
    const outcome = await client.listEntries({ namespace, timeoutMs: 5_000 });
    return outcome.ok ? outcome.entries.slice(0, 3).map(entry => trimDisclosureExample(entry.text)) : [];
  };
  const sharing = await readVaultSharing({
    baseDir: configuration.MEMORY_MARKDOWN_DIR,
    tenantNamespace: sanitizeNamespace(TENANT_ID),
  });
  const ownDisplayNames = new Set(
    (await deps.personaStore.listPersonas({ tenant_id: TENANT_ID, created_by: persona.created_by })).map(
      entry => entry.display_name,
    ),
  );
  const grantedNamespaces = [
    ...new Set([...(sharing.shares[persona.id] ?? []), ...(sharing.shares[persona.display_name] ?? [])]),
  ].filter(namespace => {
    // Same-owner rule (DEC-25), as in boot stamping: a name-keyed historical
    // entry is listed only when its owner name belongs to this persona's owner.
    const ownerName = personaForVaultNamespace(namespace);
    return ownerName === null || ownDisplayNames.has(ownerName);
  });
  const profile = await deps.personalizationStore.getProfile({
    tenant_id: TENANT_ID,
    created_by: persona.created_by,
  });
  const examples = {
    general_memory: await recent(''),
    learned_profile: learnedProfileLines(profile?.learned_profile ?? null)
      .map(trimDisclosureExample)
      .filter(line => line !== '')
      .slice(0, 3),
    own_memories: await recent(`persona:${persona.display_name}`),
    shared_vaults: await Promise.all(
      grantedNamespaces.map(async namespace => ({ namespace, examples: await recent(namespace) })),
    ),
  };
  const classified = await classifyModelFqn({
    tenant_id: TENANT_ID,
    fqn: proposedModelName ?? persona.model_name,
    modelProviderStore,
    modelPrivacyStore: deps.modelPrivacyStore,
  });
  const proposedExamples = extraVaultNamespace === undefined ? [] : await recent(extraVaultNamespace);
  return {
    ...examples,
    ...(extraVaultNamespace === undefined
      ? {}
      : {
          shared_vaults: examples.shared_vaults.some(entry => entry.namespace === extraVaultNamespace)
            ? examples.shared_vaults
            : [...examples.shared_vaults, { namespace: extraVaultNamespace, examples: proposedExamples }],
        }),
    disclosure_revision: safeguardRevision({
      persona_id: persona.id,
      model_name: proposedModelName ?? persona.model_name,
      class_fingerprint: classified?.class_fingerprint ?? null,
      authorization: persona.context_authorization,
      examples,
    }),
    class_fingerprint: classified?.class_fingerprint ?? null,
    vault_grant_revision:
      extraVaultNamespace === undefined
        ? null
        : vaultGrantDisclosureRevision([
            {
              persona_id: persona.id,
              namespace: extraVaultNamespace,
              class_fingerprint: classified?.class_fingerprint ?? null,
              examples: proposedExamples,
            },
          ]),
  };
}

/** Persona CRUD (mounted at /api/v1/personas). */
export function createPersonasRouter(deps: PersonasRouterDeps) {
  const listHandler: RouteHandler<typeof listPersonasRoute> = async c => {
    const requestContext = deps.resolveRequestContext(c);
    await deps.ensureAmanGuide({
      userId: requestContext.subject.id,
      modelProviderStore: deps.resolveModelProviderStore(c),
    });
    const personas = await deps.personaStore.listPersonas({
      tenant_id: TENANT_ID,
      created_by: requestContext.subject.id,
    });
    return c.json({ data: personas.map(toWirePersona) }, 200);
  };

  const createHandler: RouteHandler<typeof createPersonaRoute> = async c => {
    const requestContext = deps.resolveRequestContext(c);
    const { persona } = c.req.valid('json');
    try {
      const created = await createPersonaForOwner({
        tenant_id: TENANT_ID,
        owner_id: requestContext.subject.id,
        content: persona,
        personaStore: deps.personaStore,
        modelProviderStore: deps.resolveModelProviderStore(c),
      });
      return c.json({ data: toWirePersona(created) }, 201);
    } catch (error) {
      if (error instanceof PersonaNameConflictError) {
        return c.json({ error: { message: error.message, type: 'conflict' } }, 409);
      }
      throw error;
    }
  };

  const updateHandler: RouteHandler<typeof updatePersonaRoute> = async c => {
    const requestContext = deps.resolveRequestContext(c);
    const { persona_id: personaId } = c.req.valid('param');
    const {
      persona,
      confirm_context_disclosure: confirmContextDisclosure,
      context_disclosure_revision: contextDisclosureRevision,
    } = c.req.valid('json');
    const existing = await deps.personaStore.getPersona({
      tenant_id: TENANT_ID,
      created_by: requestContext.subject.id,
      id: personaId,
    });
    if (existing === undefined) {
      return c.json({ error: { message: `Persona not found: ${personaId}` } }, 404);
    }
    await assertPersonaModelAvailable({
      displayName: persona.display_name,
      modelName: persona.model_name,
      tenant_id: TENANT_ID,
      modelProviderStore: deps.resolveModelProviderStore(c),
    });
    // PRIV-05: private-to-external reconfiguration needs a confirmation bound to
    // the reviewed examples and the proposed destination, revalidated inside the
    // write lock at commit (F6/V5). A bare boolean never restamps a grant.
    const modelStore = deps.resolveModelProviderStore(c);
    const classifyPair = async (fromModel: string, toModel: string) =>
      Promise.all([
        classifyModelFqn({
          tenant_id: TENANT_ID,
          fqn: fromModel,
          modelProviderStore: modelStore,
          modelPrivacyStore: deps.modelPrivacyStore,
        }),
        classifyModelFqn({
          tenant_id: TENANT_ID,
          fqn: toModel,
          modelProviderStore: modelStore,
          modelPrivacyStore: deps.modelPrivacyStore,
        }),
      ]);
    const [beforeClassified, afterClassified] = await classifyPair(existing.model_name, persona.model_name);
    const privateToExternal =
      beforeClassified?.classification === 'private' && afterClassified?.classification !== 'private';
    if (privateToExternal && (confirmContextDisclosure !== true || contextDisclosureRevision === undefined)) {
      return c.json(
        {
          error: {
            message:
              'This persona is moving from a private model to an external one. Review the examples on the context access card first, then save again to confirm. Next step: open persona settings and confirm the change.',
          },
        },
        422,
      );
    }
    try {
      const updated = await withDisclosureWriteLock(async () => {
        const current = await deps.personaStore.getPersona({
          tenant_id: TENANT_ID,
          created_by: requestContext.subject.id,
          id: personaId,
        });
        if (current === undefined) {
          return undefined;
        }
        const [nowBefore, nowAfter] = await classifyPair(current.model_name, persona.model_name);
        const stillPrivateToExternal =
          nowBefore?.classification === 'private' && nowAfter?.classification !== 'private';
        if (stillPrivateToExternal) {
          if (nowAfter === undefined || contextDisclosureRevision === undefined) {
            throw new PersonaDisclosureStaleError();
          }
          const reviewed = await loadDisclosureExamples(deps, current, modelStore, undefined, persona.model_name);
          if (contextDisclosureRevision !== reviewed.disclosure_revision) {
            throw new PersonaDisclosureStaleError();
          }
        }
        const saved = await deps.personaStore.updatePersona({
          tenant_id: TENANT_ID,
          created_by: requestContext.subject.id,
          updated_by: requestContext.subject.id,
          id: personaId,
          ...persona,
        });
        if (saved === undefined || !stillPrivateToExternal || nowAfter === undefined) {
          return saved;
        }
        // The confirmed destination carries the reviewed grants only: re-stamp
        // granted GM/LP decisions and this persona's same-owner vault grants to
        // it; cross-owner historical entries stay withheld (empty stamp).
        const authorization = structuredClone(saved.context_authorization);
        for (const source of ['general_memory', 'learned_profile'] as const) {
          if (authorization[source].status === 'granted') {
            authorization[source] = { status: 'granted', destination_fingerprint: nowAfter.class_fingerprint };
          }
        }
        const restamped =
          (await deps.personaStore.updatePersonaContextAuthorization({
            tenant_id: TENANT_ID,
            created_by: requestContext.subject.id,
            updated_by: requestContext.subject.id,
            id: personaId,
            authorization,
            expected_authorization_revision: saved.authorization_revision,
          })) ?? saved;
        const tenantNamespace = sanitizeNamespace(TENANT_ID);
        const sharing = await readVaultSharing({
          baseDir: configuration.MEMORY_MARKDOWN_DIR,
          tenantNamespace,
        });
        const keys = [current.id, current.display_name];
        const ownNames = new Set(
          (await deps.personaStore.listPersonas({ tenant_id: TENANT_ID, created_by: requestContext.subject.id })).map(
            entry => entry.display_name,
          ),
        );
        const stamps: Record<string, Record<string, string>> = { ...(sharing.grant_fingerprints ?? {}) };
        let stampsChanged = false;
        for (const key of keys) {
          const granted = sharing.shares[key] ?? [];
          if (granted.length === 0) {
            continue;
          }
          const next: Record<string, string> = { ...(stamps[key] ?? {}) };
          for (const namespace of granted) {
            const ownerName = personaForVaultNamespace(namespace);
            next[namespace] = ownerName === null || ownNames.has(ownerName) ? nowAfter.class_fingerprint : '';
            stampsChanged = stampsChanged || stamps[key]?.[namespace] !== next[namespace];
          }
          stamps[key] = next;
        }
        if (stampsChanged) {
          await writeVaultSharing({
            baseDir: configuration.MEMORY_MARKDOWN_DIR,
            tenantNamespace,
            sharing: {
              version: 2,
              revision: (sharing.revision ?? 0) + 1,
              shares: sharing.shares,
              grant_fingerprints: stamps,
            },
          });
        }
        return restamped;
      });
      if (updated === undefined) {
        return c.json({ error: { message: `Persona not found: ${personaId}` } }, 404);
      }
      return c.json({ data: toWirePersona(updated) }, 200);
    } catch (error) {
      if (error instanceof PersonaDisclosureStaleError) {
        return c.json(
          {
            error: {
              message:
                'The examples or settings changed since they were shown. Review the disclosure examples again, then save.',
              type: 'conflict',
            },
          },
          409,
        );
      }
      if (error instanceof PersonaNameConflictError) {
        return c.json({ error: { message: error.message, type: 'conflict' } }, 409);
      }
      throw error;
    }
  };

  const disclosureExamplesHandler: RouteHandler<typeof getPersonaDisclosureExamplesRoute> = async c => {
    // Real memory and profile lines must not sit in browser or intermediary caches.
    c.header('Cache-Control', 'private, no-store');
    const requestContext = deps.resolveRequestContext(c);
    const { persona_id: personaId } = c.req.valid('param');
    const persona = await deps.personaStore.getPersona({
      tenant_id: TENANT_ID,
      created_by: requestContext.subject.id,
      id: personaId,
    });
    if (persona === undefined) {
      return c.json({ error: { message: `Persona not found: ${personaId}` } }, 404);
    }
    const { vault_namespace: vaultNamespace, proposed_model_name: proposedModelName } = c.req.valid('query');
    if (vaultNamespace !== undefined) {
      // DEC-25: a disclosure preview may only bind a namespace the caller owns
      // (their persona vaults or topic vaults), never General Memory or another
      // person's persona vault.
      const ownerName = personaForVaultNamespace(vaultNamespace);
      const ownNames = new Set(
        (await deps.personaStore.listPersonas({ tenant_id: TENANT_ID, created_by: requestContext.subject.id })).map(
          entry => entry.display_name,
        ),
      );
      if (
        vaultNamespace === 'default' ||
        sanitizeNamespace(vaultNamespace) === sanitizeNamespace(TENANT_ID) ||
        (ownerName !== null && !ownNames.has(ownerName))
      ) {
        return c.json(
          {
            error: {
              message:
                "That vault cannot be shared here. Share only your own personas' notes or topics, then review the examples again.",
            },
          },
          400,
        );
      }
    }
    const examples = await loadDisclosureExamples(
      deps,
      persona,
      deps.resolveModelProviderStore(c),
      vaultNamespace,
      proposedModelName,
    );
    return c.json({ data: examples }, 200);
  };

  const updateContextAuthorizationHandler: RouteHandler<typeof updatePersonaContextAuthorizationRoute> = async c => {
    const requestContext = deps.resolveRequestContext(c);
    const { persona_id: personaId } = c.req.valid('param');
    const body = c.req.valid('json');
    const owned = { tenant_id: TENANT_ID, created_by: requestContext.subject.id, id: personaId };
    const existing = await deps.personaStore.getPersona(owned);
    if (existing === undefined) {
      return c.json({ error: { message: `Persona not found: ${personaId}` } }, 404);
    }
    const grantsExternalSource =
      (body.general_memory === 'granted' && existing.context_authorization.general_memory.status !== 'granted') ||
      (body.learned_profile === 'granted' && existing.context_authorization.learned_profile.status !== 'granted');
    const classifyState: { failed: boolean } = { failed: false };
    const classified =
      grantsExternalSource || body.general_memory === 'granted' || body.learned_profile === 'granted'
        ? await classifyModelFqn({
            tenant_id: TENANT_ID,
            fqn: existing.model_name,
            modelProviderStore: deps.resolveModelProviderStore(c),
            modelPrivacyStore: deps.modelPrivacyStore,
          }).catch(() => {
            classifyState.failed = true;
            return undefined;
          })
        : undefined;
    // A re-confirmation save whose lookup failed must not silently preserve
    // the old stamp while reporting success. A pure revocation (no granted
    // source in the body, or only unchanged grants beside a denial) still
    // proceeds below with unchanged grants preserved.
    const revokesOnly =
      (body.general_memory !== 'granted' || existing.context_authorization.general_memory.status === 'granted') &&
      (body.learned_profile !== 'granted' || existing.context_authorization.learned_profile.status === 'granted') &&
      ((body.general_memory === 'denied' && existing.context_authorization.general_memory.status === 'granted') ||
        (body.learned_profile === 'denied' && existing.context_authorization.learned_profile.status === 'granted') ||
        (body.general_memory === undefined && body.learned_profile === undefined));
    if (
      classifyState.failed &&
      !revokesOnly &&
      (body.general_memory === 'granted' || body.learned_profile === 'granted')
    ) {
      return c.json(
        {
          error: {
            message:
              "This persona's model could not be verified right now, so nothing was saved. Try again in a moment.",
            code: 'model_unverifiable',
          },
        },
        503,
      );
    }
    // A new grant for a model that cannot be classified has no destination to
    // stamp. Saving it anyway would record granted with a null fingerprint,
    // which the dispatch guard can never match, so the persona could never
    // send again. An unchanged grant is preserved below instead, so revoking
    // the other source stays possible on an unclassifiable model (CTX-04).
    if (classified === undefined && grantsExternalSource) {
      return c.json(
        {
          error: {
            message: classifyState.failed
              ? "This persona's model could not be verified right now, so nothing was saved. Try again in a moment."
              : "This persona's model could not be verified, so nothing was saved. Choose the model again in persona settings, then save these choices.",
            code: 'model_unverifiable',
          },
        },
        classifyState.failed ? 503 : 422,
      );
    }
    // F3/V5: reasserting an existing grant for a *different* recipient is a new
    // authorization. A granted decision whose stamp no longer matches the current
    // destination needs the same disclosure review as a newly granted source;
    // an unchanged stamp is preserved without re-stamping.
    const destinationChanged =
      classified !== undefined &&
      ((body.general_memory === 'granted' &&
        existing.context_authorization.general_memory.status === 'granted' &&
        existing.context_authorization.general_memory.destination_fingerprint !== classified.class_fingerprint) ||
        (body.learned_profile === 'granted' &&
          existing.context_authorization.learned_profile.status === 'granted' &&
          existing.context_authorization.learned_profile.destination_fingerprint !== classified.class_fingerprint));
    const needsDisclosure = grantsExternalSource || destinationChanged;
    if (needsDisclosure && classified?.classification !== 'private' && body.confirmed !== true) {
      return c.json(
        {
          error: {
            message:
              'Before you allow an external model to use this context, review the examples on the context access card, then save again. Next step: open persona settings and approve the card.',
            code: 'disclosure_required',
          },
        },
        422,
      );
    }
    if (needsDisclosure && classified?.classification !== 'private') {
      // The confirmation binds the exact examples, model, and decisions shown (DR-02).
      const current = await loadDisclosureExamples(deps, existing, deps.resolveModelProviderStore(c));
      if (body.disclosure_revision !== current.disclosure_revision) {
        return c.json(
          {
            error: {
              message:
                'The examples or settings changed since they were shown. Review the context access card again, then save.',
              type: 'conflict',
            },
          },
          409,
        );
      }
    }
    const authorization = structuredClone(existing.context_authorization);
    // With no classified destination, an unchanged grant keeps its recorded
    // stamp (see the refusal above); every other decision is written as sent.
    if (body.general_memory !== undefined && !(classified === undefined && body.general_memory === 'granted')) {
      authorization.general_memory = {
        status: body.general_memory,
        destination_fingerprint: body.general_memory === 'granted' ? (classified?.class_fingerprint ?? null) : null,
      };
    }
    if (body.learned_profile !== undefined && !(classified === undefined && body.learned_profile === 'granted')) {
      authorization.learned_profile = {
        status: body.learned_profile,
        destination_fingerprint: body.learned_profile === 'granted' ? (classified?.class_fingerprint ?? null) : null,
      };
    }
    try {
      const updated = await withDisclosureWriteLock(() =>
        deps.personaStore.updatePersonaContextAuthorization({
          ...owned,
          updated_by: requestContext.subject.id,
          authorization,
          expected_authorization_revision: body.expected_authorization_revision,
        }),
      );
      if (updated === undefined) {
        return c.json({ error: { message: `Persona not found: ${personaId}` } }, 404);
      }
      return c.json({ data: toWirePersona(updated) }, 200);
    } catch (error) {
      if (error instanceof PersonaAuthorizationRevisionConflictError) {
        return c.json({ error: { message: error.message, type: 'conflict' } }, 409);
      }
      throw error;
    }
  };

  const deleteHandler: RouteHandler<typeof deletePersonaRoute> = async c => {
    const requestContext = deps.resolveRequestContext(c);
    const { persona_id: personaId } = c.req.valid('param');
    const owned = { tenant_id: TENANT_ID, created_by: requestContext.subject.id, id: personaId };
    // The store's owner-scoped delete silently matches nothing for another
    // user, while the library is keyed by persona id alone: confirm ownership
    // first so a non-owner can never reach the cleanup below.
    if ((await deps.personaStore.getPersona(owned)) === undefined) {
      return c.json({ error: { message: `Persona not found: ${personaId}` } }, 404);
    }
    await deps.personaStore.deletePersona(owned);
    // A deleted persona's library must not linger: drop its database (plus the
    // SQLite -wal/-shm sidecars, which would otherwise resurrect content),
    // and any blobs waiting for the background indexer. Best-effort — the
    // persona row is already gone, so a failed cleanup only wastes disk,
    // never leaks.
    const { dbPath } = personaKnowledgeLocation({ knowledgeDir: deps.knowledgeDir, tenantId: TENANT_ID, personaId });
    // Evict the process-wide cached handle first: otherwise it would keep
    // writing to the unlinked file after the rm below.
    closePersonaKnowledgeRepository({ dbPath });
    for (const sidecar of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
      await rm(sidecar, { force: true }).catch(() => undefined);
    }
    await rm(path.resolve(deps.knowledgeDir, TENANT_ID, `${personaId}.blobs`), {
      force: true,
      recursive: true,
    }).catch(() => undefined);
    return c.json({}, 200);
  };

  const contextHandler: RouteHandler<typeof getPersonaContextRoute> = async c => {
    const requestContext = deps.resolveRequestContext(c);
    const { persona_id: personaId } = c.req.valid('param');
    const persona = await deps.personaStore.getPersona({
      tenant_id: TENANT_ID,
      created_by: requestContext.subject.id,
      id: personaId,
    });
    if (persona === undefined) {
      return c.json({ error: { message: `Persona not found: ${personaId}` } }, 404);
    }
    return c.json({ data: buildPersonaContext(persona) }, 200);
  };

  const router = new OpenAPIHono();
  router.openapi(listPersonasRoute, listHandler);
  router.openapi(createPersonaRoute, createHandler);
  router.openapi(updatePersonaRoute, updateHandler);
  router.openapi(updatePersonaContextAuthorizationRoute, updateContextAuthorizationHandler);
  router.openapi(getPersonaDisclosureExamplesRoute, disclosureExamplesHandler);
  router.openapi(deletePersonaRoute, deleteHandler);
  router.openapi(getPersonaContextRoute, contextHandler);
  return router;
}

export interface SessionPersonasRouterDeps {
  personaStore: IPersonaStore;
  sessionStore: ISessionStore<SessionCustom, TurnCustom>;
  resolveRequestContext: ResolveRequestContext;
}

/** Per-chat persona state (mounted at /api/v1/sessions). */
export function createSessionPersonasRouter(deps: SessionPersonasRouterDeps) {
  const getHandler: RouteHandler<typeof getSessionPersonaRoute> = async c => {
    c.header('Cache-Control', 'private, no-store');
    const { session_id: sessionId } = c.req.valid('param');
    const requestContext = deps.resolveRequestContext(c);
    const session = await deps.sessionStore.getSession({ tenant_id: TENANT_ID, session_id: sessionId });
    if (!session) {
      return c.json({ error: { message: `Session not found: ${sessionId}` } }, 404);
    }
    if (!checkSessionAccess({ userRef: requestContext.subject.id, createdBy: session.created_by_subject.subject_id })) {
      return c.json({ error: { message: FORBIDDEN_SESSION_ACCESS } }, 403);
    }
    const active = await deps.personaStore.getSessionPersona({ tenant_id: TENANT_ID, session_id: sessionId });
    if (active === undefined) {
      return c.json({ data: null }, 200);
    }
    // The log outlives the personas it names, so its newest row can still name
    // one the user has since deleted. The turn resolver answers as the default
    // assistant in that case, and the indicator has to say the same thing
    // rather than name a persona no turn will ever route to. The lookup is
    // scoped to this tenant and this owner, so another owner's persona of the
    // same id cannot keep it alive.
    if (active.persona_id !== null) {
      const stillConfigured = await deps.personaStore.getPersona({
        tenant_id: TENANT_ID,
        created_by: requestContext.subject.id,
        id: active.persona_id,
      });
      if (stillConfigured === undefined) {
        return c.json({ data: null }, 200);
      }
    }
    return c.json({ data: toWireActivation(active) }, 200);
  };

  const setHandler: RouteHandler<typeof setSessionPersonaRoute> = async c => {
    const { session_id: sessionId } = c.req.valid('param');
    const { persona_id: personaId } = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    const session = await deps.sessionStore.getSession({ tenant_id: TENANT_ID, session_id: sessionId });
    if (!session) {
      return c.json({ error: { message: `Session not found: ${sessionId}` } }, 404);
    }
    if (!checkSessionAccess({ userRef: requestContext.subject.id, createdBy: session.created_by_subject.subject_id })) {
      return c.json({ error: { message: FORBIDDEN_SESSION_ACCESS } }, 403);
    }
    const persona =
      personaId === null
        ? undefined
        : await deps.personaStore.getPersona({
            tenant_id: TENANT_ID,
            created_by: requestContext.subject.id,
            id: personaId,
          });
    if (personaId !== null && persona === undefined) {
      return c.json({ error: { message: `Persona not found: ${personaId}` } }, 404);
    }
    const recorded = await activateSessionPersona({
      store: deps.personaStore,
      tenant_id: TENANT_ID,
      session_id: sessionId,
      persona,
    });
    return c.json({ data: toWireActivation(recorded) }, 200);
  };

  const listActivationsHandler: RouteHandler<typeof listSessionPersonaActivationsRoute> = async c => {
    const { session_id: sessionId } = c.req.valid('param');
    const session = await deps.sessionStore.getSession({ tenant_id: TENANT_ID, session_id: sessionId });
    if (!session) {
      return c.json({ error: { message: `Session not found: ${sessionId}` } }, 404);
    }
    if (
      !checkSessionAccess({
        userRef: deps.resolveRequestContext(c).subject.id,
        createdBy: session.created_by_subject.subject_id,
      })
    ) {
      return c.json({ error: { message: FORBIDDEN_SESSION_ACCESS } }, 403);
    }
    const activations = await deps.personaStore.listSessionPersonaActivations({
      tenant_id: TENANT_ID,
      session_id: sessionId,
      limit: ACTIVATION_PAGE_SIZE,
    });
    return c.json({ data: activations.map(toWireActivation) }, 200);
  };

  const router = new OpenAPIHono();
  router.openapi(getSessionPersonaRoute, getHandler);
  router.openapi(setSessionPersonaRoute, setHandler);
  router.openapi(listSessionPersonaActivationsRoute, listActivationsHandler);
  return router;
}
