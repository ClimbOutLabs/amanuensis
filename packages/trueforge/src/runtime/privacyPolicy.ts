/**
 * Privacy policy (PRIV/LP/CTX): the one owner for model classification,
 * destination fingerprints, persona-context gates, grant validity, and the
 * serialized disclosure-write boundary. Stores and resolvers call here
 * instead of re-deriving destinations (notably: a local endpoint never
 * establishes private inference — only a designation row whose fingerprint
 * matches the model's current destination does).
 */
import type { ISessionStore } from '@truefoundry/trueforge-core/agent-session/store/ISessionStore';
import type {
  ExtendedChatCompletionChunk,
  ILLM,
  LLMCreateParams,
  LLMCreateParamsStreaming,
  RawAssistantMessageWithUsage,
} from '@truefoundry/trueforge-core/core';
import { MAIN_ASSISTANT_SHARING_KEY } from '@truefoundry/trueforge-core/core/memory/vaultSharing';
import { createHash } from 'node:crypto';
import type { IAgentStore } from '../db/agentStore';
import {
  destinationClassFingerprint,
  modelDestinationFingerprint,
  modelPrivacyDbFor,
  type IModelPrivacyStore,
} from '../db/modelPrivacyStore';
import type { IModelProviderStore, ModelProviderRecord } from '../db/modelProviderStore';
import type { IPersonaStore } from '../db/personaStore';
import type { Persona } from '../personas/persona';
import type { ConfiguredModel } from '../schemas/modelProvider';
import {
  personaForVaultNamespace,
  readVaultSharing,
  sanitizeNamespace,
  writeVaultSharing,
  type VaultScope,
} from './memory/markdownMemoryFiles';

export { destinationClassFingerprint, modelDestinationFingerprint };

export type ModelPrivacyClass = 'private' | 'external';

export interface ClassifiedModel {
  provider_name: string;
  /** Display name segment of the FQN (manifest `name`). */
  model_name: string;
  model_id: string;
  destination_fingerprint: string;
  /** Destination + classification fingerprint stamped on grants (PRIV-07). */
  class_fingerprint: string;
  classification: ModelPrivacyClass;
}

/** Splits `provider/model` at the first slash; the model segment may itself contain slashes in its name? No: display names never contain `/`. */
export function parseModelFqn(fqn: string): { provider_name: string; model_name: string } | undefined {
  const slash = fqn.indexOf('/');
  if (slash <= 0 || slash === fqn.length - 1) {
    return undefined;
  }
  return { provider_name: fqn.slice(0, slash), model_name: fqn.slice(slash + 1) };
}

export function classifyManifestModel(input: {
  record: ModelProviderRecord;
  model: ConfiguredModel;
  designatedFingerprint: string | undefined;
}): ClassifiedModel {
  const destination_fingerprint = modelDestinationFingerprint({
    provider_type: input.record.manifest.type,
    base_url: input.record.manifest.base_url,
    model_id: input.model.model_id,
  });
  const classification: ModelPrivacyClass =
    input.designatedFingerprint !== undefined && input.designatedFingerprint === destination_fingerprint
      ? 'private'
      : 'external';
  return {
    provider_name: input.record.name,
    model_name: input.model.name,
    model_id: input.model.model_id,
    destination_fingerprint,
    class_fingerprint: destinationClassFingerprint({
      destination_fingerprint,
      designated_private: classification === 'private',
    }),
    classification,
  };
}

/** The model that will actually answer this turn: the persona's, else the session agent's (inline or stored). */
export async function resolveTurnForegroundModelFqn(input: {
  tenant_id: string;
  personaModelName: string | undefined;
  sessionAgent: { type: 'inline'; spec: { model: { name: string } } } | { type: 'reference'; id: string };
  agentStore: Pick<IAgentStore, 'getAgent'>;
}): Promise<string | undefined> {
  if (input.personaModelName !== undefined) {
    return input.personaModelName;
  }
  if (input.sessionAgent.type === 'inline') {
    return input.sessionAgent.spec.model.name;
  }
  // A store failure reads as unclassified (external) rather than failing the turn:
  // every privacy caller then takes its stricter branch, never a looser one.
  const record = await input.agentStore
    .getAgent({ tenant_id: input.tenant_id, id: input.sessionAgent.id })
    .catch(() => undefined);
  return record?.manifest.model.name;
}

export async function classifyModelFqn(input: {
  tenant_id: string;
  fqn: string;
  modelProviderStore: Pick<IModelProviderStore, 'getProvider'>;
  modelPrivacyStore: IModelPrivacyStore;
}): Promise<ClassifiedModel | undefined> {
  const parsed = parseModelFqn(input.fqn);
  if (parsed === undefined) {
    return undefined;
  }
  // A store shape without the lookup cannot classify; unclassified reads as external (fail closed).
  if (typeof input.modelProviderStore.getProvider !== 'function') {
    return undefined;
  }
  const record = await input.modelProviderStore.getProvider({
    tenant_id: input.tenant_id,
    name: parsed.provider_name,
    model_name: parsed.model_name,
  });
  if (record === undefined) {
    return undefined;
  }
  const model = record.manifest.models.find(candidate => candidate.name === parsed.model_name);
  if (model === undefined) {
    return undefined;
  }
  const designation = await input.modelPrivacyStore.getDesignation({
    tenant_id: input.tenant_id,
    provider_name: parsed.provider_name,
    model_id: model.model_id,
  });
  return classifyManifestModel({
    record,
    model,
    designatedFingerprint: designation?.designated_private === true ? designation.destination_fingerprint : undefined,
  });
}

/**
 * Deletes designation rows whose destination no longer matches the current
 * manifests (provider PUT/DELETE, boot rebuild, import). A designation that
 * was invalidated stays gone even if the destination later returns (PRIV-01).
 * Returns the deleted keys.
 */
export async function reconcileDesignations<TTransaction>(input: {
  tenant_id: string;
  modelProviderStore: IModelProviderStore<TTransaction>;
  modelPrivacyStore: IModelPrivacyStore;
  /** Runs the reads and the stale-row deletion on this transaction, so invalidation commits with the provider write. */
  transaction?: TTransaction | undefined;
}): Promise<{ provider_name: string; model_id: string }[]> {
  const privacyDb = modelPrivacyDbFor(input.transaction);
  const [records, designations] = await Promise.all([
    input.modelProviderStore.listProviders({ tenant_id: input.tenant_id }, input.transaction),
    input.modelPrivacyStore.listDesignations({ tenant_id: input.tenant_id }, privacyDb),
  ]);
  const current = new Map<string, string>();
  for (const record of records) {
    for (const model of record.manifest.models) {
      current.set(
        `${record.name}\u0000${model.model_id}`,
        modelDestinationFingerprint({
          provider_type: record.manifest.type,
          base_url: record.manifest.base_url,
          model_id: model.model_id,
        }),
      );
    }
  }
  const stale = designations.filter(
    row => current.get(`${row.provider_name}\u0000${row.model_id}`) !== row.destination_fingerprint,
  );
  if (stale.length > 0) {
    await input.modelPrivacyStore.deleteStaleDesignations(
      {
        tenant_id: input.tenant_id,
        keep: designations
          .filter(row => !stale.includes(row))
          .map(row => ({ provider_name: row.provider_name, model_id: row.model_id })),
      },
      privacyDb,
    );
  }
  return stale.map(row => ({ provider_name: row.provider_name, model_id: row.model_id }));
}

/**
 * The memory read plan for one turn actor (CTX-01, OD-5): persona scope with
 * its General Memory grant state, and raw eligibility from the foreground
 * recipient's designation. Main-assistant actors get no scope (their vault)
 * and raw only when their foreground model is designated private.
 */
export async function memoryReadPlanForActor(input: {
  tenant_id: string;
  persona: Persona | undefined;
  foregroundFqn: string | undefined;
  modelProviderStore: IModelProviderStore;
  modelPrivacyStore: IModelPrivacyStore;
  /** When supplied, per-namespace grant fingerprints are read and checked against the foreground destination. */
  memoryDir?: string | undefined;
}): Promise<{
  vaultScope: VaultScope | undefined;
  includeRaw: boolean;
  grantValidity: Record<string, boolean> | undefined;
}> {
  const classified =
    input.foregroundFqn === undefined
      ? undefined
      : await classifyModelFqn({
          tenant_id: input.tenant_id,
          fqn: input.foregroundFqn,
          modelProviderStore: input.modelProviderStore,
          modelPrivacyStore: input.modelPrivacyStore,
        });
  let grantValidity: Record<string, boolean> | undefined;
  if (input.memoryDir !== undefined) {
    const sharing = await readVaultSharing({
      baseDir: input.memoryDir,
      tenantNamespace: sanitizeNamespace(input.tenant_id),
    });
    if (input.persona !== undefined) {
      const stamps = {
        ...(sharing.grant_fingerprints?.[input.persona.display_name] ?? {}),
        ...(sharing.grant_fingerprints?.[input.persona.id] ?? {}),
      };
      const grantedNamespaces = [
        ...new Set([
          ...(sharing.shares[input.persona.id] ?? []),
          ...(sharing.shares[input.persona.display_name] ?? []),
        ]),
      ];
      // Fail closed: a listed namespace is valid only with a stamp matching the current
      // destination. Absent stamps are withheld, not legacy-valid — boot/import stamp or
      // withhold every established grant before serving.
      grantValidity = Object.fromEntries(
        grantedNamespaces.map(namespace => [
          namespace,
          stamps[namespace] !== undefined &&
            stamps[namespace] !== '' &&
            classified?.class_fingerprint === stamps[namespace],
        ]),
      );
    } else {
      const stamps = sharing.grant_fingerprints?.[MAIN_ASSISTANT_SHARING_KEY] ?? {};
      grantValidity = Object.fromEntries(
        (sharing.shares[MAIN_ASSISTANT_SHARING_KEY] ?? []).map(namespace => [
          namespace,
          stamps[namespace] !== undefined &&
            stamps[namespace] !== '' &&
            classified?.class_fingerprint === stamps[namespace],
        ]),
      );
    }
  }
  return {
    vaultScope:
      input.persona === undefined
        ? undefined
        : {
            personaName: input.persona.display_name,
            personaId: input.persona.id,
            generalMemoryGranted: input.persona.context_authorization.general_memory.status === 'granted',
            grantValidity,
          },
    includeRaw: classified?.classification === 'private',
    grantValidity,
  };
}

/**
 * Stamps legacy (v1, unstamped) vault grants with their grantees' current
 * destination fingerprints at boot (DR-02): unchanged grants keep working,
 * later destination changes invalidate them like any stamped grant.
 * Never throws to the caller — the boot site logs and continues.
 */
export async function stampLegacyVaultGrants(input: {
  tenant_id: string;
  baseDir: string;
  personaStore: IPersonaStore;
  modelProviderStore: IModelProviderStore;
  modelPrivacyStore: IModelPrivacyStore;
}): Promise<void> {
  const tenantNamespace = sanitizeNamespace(input.tenant_id);
  const sharing = await readVaultSharing({ baseDir: input.baseDir, tenantNamespace });
  const stamps: Record<string, Record<string, string>> = structuredClone(sharing.grant_fingerprints ?? {});
  const owners = await input.personaStore.listPersonaOwners({ tenant_id: input.tenant_id });
  const personas: Persona[] = [];
  for (const created_by of owners) {
    personas.push(...(await input.personaStore.listPersonas({ tenant_id: input.tenant_id, created_by })));
  }
  const byKey = new Map<string, Persona>();
  for (const persona of personas) {
    byKey.set(persona.id, persona);
    byKey.set(persona.display_name, persona);
  }
  const byDisplayName = new Map(personas.map(persona => [persona.display_name, persona]));
  let stampedAny = false;
  for (const [key, namespaces] of Object.entries(sharing.shares)) {
    const persona = byKey.get(key);
    if (persona === undefined) {
      continue;
    }
    const classified = await classifyModelFqn({
      tenant_id: input.tenant_id,
      fqn: persona.model_name,
      modelProviderStore: input.modelProviderStore,
      modelPrivacyStore: input.modelPrivacyStore,
    });
    if (classified === undefined) {
      continue;
    }
    for (const namespace of namespaces) {
      // Same-owner rule (DEC-25): boot stamps continuity only for grants whose namespace
      // the grantee's owner also owns (own persona vaults) or topic vaults. Cross-user
      // historical entries stay unstamped, hence withheld at recall.
      const ownerName = personaForVaultNamespace(namespace);
      const owner = ownerName === null ? undefined : byDisplayName.get(ownerName);
      if (owner !== undefined && owner.created_by !== persona.created_by) {
        continue;
      }
      if (stamps[key]?.[namespace] === undefined) {
        stamps[key] = { ...(stamps[key] ?? {}), [namespace]: classified.class_fingerprint };
        stampedAny = true;
      }
    }
  }
  if (!stampedAny) {
    return;
  }
  await writeVaultSharing({
    baseDir: input.baseDir,
    tenantNamespace,
    sharing: {
      version: 2,
      revision: (sharing.revision ?? 0) + 1,
      shares: sharing.shares,
      grant_fingerprints: stamps,
    },
  });
}

/** Both CTX-02 decisions recorded (granted or denied); unconfigured blocks persona inference (CTX-03). */
export function personaContextConfigured(persona: Persona): boolean {
  return (
    persona.context_authorization.general_memory.status !== 'unconfigured' &&
    persona.context_authorization.learned_profile.status !== 'unconfigured'
  );
}

/**
 * Whether a granted source may be dispatched to a recipient whose class
 * fingerprint is current: the grant was confirmed for exactly this
 * destination + classification and that stamp still matches (PRIV-07).
 */
export function grantMatchesRecipient(input: {
  granted_fingerprint: string | null;
  recipient_class_fingerprint: string;
}): boolean {
  return input.granted_fingerprint !== null && input.granted_fingerprint === input.recipient_class_fingerprint;
}

/** PRIV-02 dispatch rule for one resolved model in one conversation. */
export function dispatchEligible(input: { conversation_private: boolean; classification: ModelPrivacyClass }): boolean {
  return !input.conversation_private || input.classification === 'private';
}

export interface AffectedPersona {
  persona_id: string;
  display_name: string;
  model_name: string;
  general_memory: Persona['context_authorization']['general_memory']['status'];
  learned_profile: Persona['context_authorization']['learned_profile']['status'];
  shared_vaults: string[];
}

/** Personas (all owners in the tenant) whose model is one of `fqns`, with the access the safeguard must name. */
export async function affectedPersonasForModels<TTransaction>(input: {
  tenant_id: string;
  fqns: readonly string[];
  personaStore: IPersonaStore<TTransaction>;
  sharedVaultsFor: (persona: Persona) => readonly string[];
}): Promise<AffectedPersona[]> {
  if (input.fqns.length === 0) {
    return [];
  }
  const wanted = new Set(input.fqns);
  const owners = await input.personaStore.listPersonaOwners({ tenant_id: input.tenant_id });
  const affected: AffectedPersona[] = [];
  for (const created_by of owners) {
    const personas = await input.personaStore.listPersonas({ tenant_id: input.tenant_id, created_by });
    for (const persona of personas) {
      if (!wanted.has(persona.model_name)) {
        continue;
      }
      affected.push({
        persona_id: persona.id,
        display_name: persona.display_name,
        model_name: persona.model_name,
        general_memory: persona.context_authorization.general_memory.status,
        learned_profile: persona.context_authorization.learned_profile.status,
        shared_vaults: [...input.sharedVaultsFor(persona)],
      });
    }
  }
  return affected.sort((a, b) => a.display_name.localeCompare(b.display_name));
}

/** One disclosure example line: whitespace-collapsed and capped, as shown in grant dialogs. */
export function trimDisclosureExample(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, 300);
}

/** Revision binding a vault-grant confirmation to the exact added grants, recipients, and examples shown. */
export function vaultGrantDisclosureRevision(
  added: readonly {
    persona_id: string;
    namespace: string;
    class_fingerprint: string | null;
    examples: readonly string[];
  }[],
): string {
  return safeguardRevision({ action: 'vault_grants', added });
}

/** Stable hash binding a safeguard confirmation to the exact mutation, actors, scopes, recipients, and revisions shown. */
export function safeguardRevision(input: unknown): string {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

/**
 * Final-send guard (DR-01/DR-03): wraps a resolved model client and runs the
 * caller's authorization check immediately before every dispatch — after any
 * model-slot wait and on retry. A refusal throws before anything is sent;
 * the client is never hot-swapped to a different destination.
 */
export class PrivacyDispatchGuardLLM implements ILLM {
  readonly #llm: ILLM;
  readonly #authorize: () => Promise<void>;

  constructor({ llm, authorize }: { llm: ILLM; authorize: () => Promise<void> }) {
    this.#llm = llm;
    this.#authorize = authorize;
  }

  async *create(
    body: LLMCreateParamsStreaming,
  ): AsyncGenerator<ExtendedChatCompletionChunk, RawAssistantMessageWithUsage, unknown> {
    await this.#authorize();
    return yield* this.#llm.create(body);
  }

  async createNonStream(body: LLMCreateParams): Promise<RawAssistantMessageWithUsage> {
    await this.#authorize();
    return this.#llm.createNonStream(body);
  }
}

/**
 * Binds sticky conversation privacy when `fqn` is designated private (OD-3).
 * Returns the session's privacy state after the call. Missing session or
 * model leaves state unchanged (model availability errors surface elsewhere).
 */
export async function bindConversationPrivacyIfPrivate<
  TSessionCustom extends object,
  TTurnCustom extends object,
>(input: {
  tenant_id: string;
  session_id: string;
  fqn: string;
  sessionStore: ISessionStore<TSessionCustom, TTurnCustom>;
  modelProviderStore: IModelProviderStore;
  modelPrivacyStore: IModelPrivacyStore;
}): Promise<boolean> {
  const record = await input.sessionStore.getSession({
    tenant_id: input.tenant_id,
    session_id: input.session_id,
  });
  if (record === undefined) {
    return false;
  }
  if (record.privacy_established) {
    return true;
  }
  const classified = await classifyModelFqn({
    tenant_id: input.tenant_id,
    fqn: input.fqn,
    modelProviderStore: input.modelProviderStore,
    modelPrivacyStore: input.modelPrivacyStore,
  });
  if (classified?.classification !== 'private') {
    return false;
  }
  await input.sessionStore.establishSessionPrivacy({ tenant_id: input.tenant_id, session_id: input.session_id });
  return true;
}

// One serialized boundary for every disclosure-affecting write (design section 2):
// persona decisions, persona model changes, sharing writes, designation and
// provider writes, and import application cannot interleave inside a commit.
let disclosureWriteTail: Promise<unknown> = Promise.resolve();

export function withDisclosureWriteLock<T>(run: () => Promise<T>): Promise<T> {
  const result = disclosureWriteTail.then(run, run);
  disclosureWriteTail = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}
