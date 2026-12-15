/**
 * Maps trueforge-ui model-settings calls onto Harness
 *
 * UI: flat `apiKey` / model `id`. Harness: `auth.apiKey` / `modelId`.
 * Provider `id` in the UI is the Harness resource `name`.
 */
import type { CreateTrueForgeClientOptions } from '@truefoundry/trueforge-chat';
import type { TrueForge } from '@truefoundry/trueforge-sdk';
import { TrueForgeApi } from '@truefoundry/trueforge-sdk';
import type {
  CreateModelProviderRequest,
  ModelCatalogServer,
  ModelEntry,
  ModelProviderBase,
  ModelProviderCatalogEntry,
  UpdateModelProviderRequest,
} from '../../../server/types.js';
import { catalogLogoSrc, withLogo } from '../../../utils/catalogLogo.js';

/** Custom-form rows omit properties; catalog rows round-trip them. */
export type UiModelEntry = ModelEntry & {
  properties?: TrueForgeApi.ModelProperties;
  /** True only when the user designated this model private for its current destination. */
  privacyDesignatedPrivate?: boolean | undefined;
};

/**
 * Provider-level stream progress deadline override (server field `stream_timeout`). Reuses the
 * generated `TrueForgeApi.ModelProviderStreamTimeout` — the single canonical shape for this — rather
 * than redeclaring it locally.
 */
export type UiStreamTimeout = TrueForgeApi.ModelProviderStreamTimeout;

export type UiModelProvider = ModelProviderBase<UiModelEntry>;
/** A catalog preset may carry the endpoint it is meant for; absent means the provider type's default. */
export type UiModelProviderCatalogEntry = ModelProviderCatalogEntry<UiModelEntry> & { baseUrl?: string };

/**
 * Outcome of the connection check the server runs when a provider is saved. Mirrors the server's
 * ModelProviderCheck wire shape until the generated SDK carries it; reads go through
 * {@link modelProviderCheckOf}, which checks the shape instead of trusting it.
 */
export interface UiModelProviderCheck {
  kind: 'answered' | 'key_refused' | 'unreachable' | 'timed_out' | 'server_error';
  message: string;
  checkedAt: string;
}

function isModelProviderCheckKind(value: string): value is UiModelProviderCheck['kind'] {
  return (
    value === 'answered' ||
    value === 'key_refused' ||
    value === 'unreachable' ||
    value === 'timed_out' ||
    value === 'server_error'
  );
}

/** The save-time check outcome a provider value carries, when it carries a well-formed one. */
export function modelProviderCheckOf(provider: object): UiModelProviderCheck | undefined {
  if (!('lastCheck' in provider)) {
    return undefined;
  }
  const check: unknown = provider.lastCheck;
  if (typeof check !== 'object' || check === null) {
    return undefined;
  }
  if (!('kind' in check) || !('message' in check) || !('checkedAt' in check)) {
    return undefined;
  }
  const { kind, message, checkedAt } = check;
  if (typeof kind !== 'string' || !isModelProviderCheckKind(kind)) {
    return undefined;
  }
  if (typeof message !== 'string' || typeof checkedAt !== 'string') {
    return undefined;
  }
  return { kind, message, checkedAt };
}

/** One persona a designation safeguard names, with the context access it would keep (PRIV-04). */
export interface UiPrivacySafeguardPersona {
  personaId: string;
  displayName: string;
  generalMemory: 'unconfigured' | 'denied' | 'granted';
  learnedProfile: 'unconfigured' | 'denied' | 'granted';
  sharedVaults: string[];
}

/** The 409 safeguard list: confirm the exact affected personas to proceed (PRIV-04). */
export interface UiPrivacySafeguard {
  revision: string;
  message: string;
  affectedPersonas: UiPrivacySafeguardPersona[];
}

function isDecisionStatus(value: unknown): value is UiPrivacySafeguardPersona['generalMemory'] {
  return value === 'unconfigured' || value === 'denied' || value === 'granted';
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string');
}

/**
 * Reads the safeguard list out of a conflict error body, checking the shape instead
 * of trusting it. Returns undefined for any other error.
 */
export function privacySafeguardOf(error: unknown): UiPrivacySafeguard | undefined {
  if (typeof error !== 'object' || error === null || !('body' in error)) {
    return undefined;
  }
  const body: unknown = error.body;
  if (typeof body !== 'object' || body === null || !('error' in body)) {
    return undefined;
  }
  const errorBody: unknown = body.error;
  if (typeof errorBody !== 'object' || errorBody === null) {
    return undefined;
  }
  const record: Record<string, unknown> = { ...errorBody };
  if (typeof record.safeguard_revision !== 'string' || !Array.isArray(record.affected_personas)) {
    return undefined;
  }
  const affectedPersonas: UiPrivacySafeguardPersona[] = [];
  for (const entry of record.affected_personas) {
    if (typeof entry !== 'object' || entry === null) {
      return undefined;
    }
    const persona: Record<string, unknown> = { ...entry };
    if (
      typeof persona.persona_id !== 'string' ||
      typeof persona.display_name !== 'string' ||
      !isDecisionStatus(persona.general_memory) ||
      !isDecisionStatus(persona.learned_profile) ||
      !isStringArray(persona.shared_vaults)
    ) {
      return undefined;
    }
    affectedPersonas.push({
      personaId: persona.persona_id,
      displayName: persona.display_name,
      generalMemory: persona.general_memory,
      learnedProfile: persona.learned_profile,
      sharedVaults: persona.shared_vaults,
    });
  }
  return {
    revision: record.safeguard_revision,
    message: typeof record.message === 'string' ? record.message : 'Confirm this change to continue.',
    affectedPersonas,
  };
}

/** One privacy designation write (PRIV-01). */
export interface UiModelPrivacyUpdate {
  providerName: string;
  modelId: string;
  designatedPrivate: boolean;
  confirmed?: boolean | undefined;
  safeguardRevision?: string | undefined;
}

/** The recorded designation state after a write. */
export interface UiModelPrivacyDesignation {
  providerName: string;
  modelId: string;
  privacyDesignatedPrivate: boolean;
  destinationFingerprint: string;
}

/**
 * A configured provider as the server lists it: `envManaged` marks one the server rewrites from its
 * environment at startup, so the key and models are read-only here. Not yet on the port's provider type.
 */
export type UiConfiguredModelProvider = UiModelProvider & {
  streamTimeout?: UiStreamTimeout;
  envManaged?: boolean;
  lastCheck?: UiModelProviderCheck;
};

/** True for a provider the server owns through its environment (see {@link UiConfiguredModelProvider}). */
export function isEnvManagedProvider(provider: ModelProviderBase): boolean {
  return 'envManaged' in provider && provider.envManaged === true;
}

/** Deleting a provider row is a local DB write; it never needs the SDK's full 60s default. */
const DELETE_MODEL_PROVIDER_TIMEOUT_SECONDS = 15;

export function toUiModelEntry(
  model: TrueForgeApi.ConfiguredModel,
  designatedPrivateNames?: ReadonlySet<string>,
  providerName?: string,
): UiModelEntry {
  const designated =
    designatedPrivateNames !== undefined &&
    providerName !== undefined &&
    designatedPrivateNames.has(`${providerName}/${model.name}`);
  return {
    id: model.modelId,
    name: model.name,
    properties: model.properties,
    ...(designated ? { privacyDesignatedPrivate: true } : {}),
  };
}

export function toHarnessModelEntry(model: UiModelEntry): TrueForgeApi.ConfiguredModel {
  return {
    modelId: model.id,
    name: model.name,
    properties: model.properties ?? {},
  };
}

export function toUiModelProvider(
  provider: TrueForgeApi.ConfiguredModelProvider,
  designatedPrivateNames?: ReadonlySet<string>,
): UiConfiguredModelProvider {
  const { name, manifest } = provider;
  const lastCheck = modelProviderCheckOf(provider);
  return {
    id: name,
    type: manifest.type,
    name,
    ...(manifest.baseUrl === undefined ? {} : { baseUrl: manifest.baseUrl }),
    models: manifest.models.map(model => toUiModelEntry(model, designatedPrivateNames, name)),
    ...(manifest.streamTimeout === undefined ? {} : { streamTimeout: manifest.streamTimeout }),
    ...(provider.envManaged === true ? { envManaged: true } : {}),
    ...(lastCheck === undefined ? {} : { lastCheck }),
  };
}

export function toUiCatalogModelProviderEntry(
  provider: TrueForgeApi.CatalogModelProvider,
  options: { baseUrl?: string } = {},
): UiModelProviderCatalogEntry {
  if (provider.type === 'custom') {
    return {
      type: provider.type,
      name: provider.type,
      supportedReasoningEfforts: provider.supportedReasoningEfforts,
      models: [],
    };
  }
  return {
    type: provider.type,
    name: provider.type,
    ...withLogo(
      catalogLogoSrc({ logo: provider.logo, kind: 'model', name: provider.type, baseUrl: options.baseUrl ?? '/' }),
    ),
    ...(provider.baseUrl === undefined ? {} : { baseUrl: provider.baseUrl }),
    models: provider.models.map(model => toUiModelEntry(model)),
  };
}

const PROVIDER_TYPES: readonly string[] = [...Object.values(TrueForgeApi.CatalogWellKnownModelProviderType), 'custom'];

function isProviderType(type: string): type is Exclude<TrueForgeApi.ModelProviderManifest['type'], 'truefoundry'> {
  return PROVIDER_TYPES.includes(type);
}

export function toHarnessModelProvider(req: {
  type: string;
  name: string;
  apiKey: string;
  baseUrl?: string;
  models: UiModelEntry[];
  streamTimeout?: UiStreamTimeout;
}): TrueForgeApi.ModelProviderManifest {
  const models = req.models.map(toHarnessModelEntry);
  if (!isProviderType(req.type)) {
    throw new Error(`Unsupported model provider type: ${req.type}`);
  }
  const baseUrl = req.baseUrl?.trim() === '' ? undefined : req.baseUrl;
  const streamTimeout =
    req.streamTimeout !== undefined && Object.keys(req.streamTimeout).length > 0 ? req.streamTimeout : undefined;
  // Only `custom` is named by its caller; the API names the rest after their type.
  if (req.type === 'custom') {
    if (baseUrl === undefined) {
      throw new Error(`Model providers of type "${req.type}" require a base URL`);
    }
    // Blank form field is ""; custom must omit auth on the wire (empty string is rejected).
    return {
      type: req.type,
      name: req.name,
      models,
      baseUrl,
      ...(req.apiKey === '' ? {} : { auth: { apiKey: req.apiKey } }),
      ...(streamTimeout === undefined ? {} : { streamTimeout }),
    };
  }
  const auth = { apiKey: req.apiKey };
  if (baseUrl !== undefined) {
    return { type: req.type, auth, models, baseUrl, ...(streamTimeout === undefined ? {} : { streamTimeout }) };
  }
  return { type: req.type, auth, models, ...(streamTimeout === undefined ? {} : { streamTimeout }) };
}

/**
 * The model-catalog port plus the privacy designation calls (PRIV-01/PRIV-04). The extra
 * methods are not yet on the port type owned by `@truefoundry/assistant-ui-runtime`;
 * hosts whose catalog object has them are detected by shape, as with `envManaged`.
 */
export type UiModelCatalogServer = ModelCatalogServer<
  UiModelEntry,
  UiModelProvider,
  UiModelProviderCatalogEntry,
  CreateModelProviderRequest<UiModelEntry>,
  UpdateModelProviderRequest<UiModelEntry>
> & {
  updateModelPrivacy(req: UiModelPrivacyUpdate): Promise<UiModelPrivacyDesignation>;
  deleteModelProviderWithConfirmation(req: { id: string; safeguardRevision: string }): Promise<void>;
};

/** The PRIV-04 confirmation a widened update request may carry; checked, not trusted. */
function designationLossOf(req: object): { confirmed: boolean; safeguardRevision?: string | undefined } | undefined {
  if (!('confirmDesignationLoss' in req) || req.confirmDesignationLoss !== true) {
    return undefined;
  }
  return {
    confirmed: true,
    safeguardRevision:
      'safeguardRevision' in req && typeof req.safeguardRevision === 'string' ? req.safeguardRevision : undefined,
  };
}

/** Settings model-catalog port for `createTrueFoundryServer`. */
export function createModelProviderCatalog(
  client: TrueForge,
  clientOptions: CreateTrueForgeClientOptions = {},
): UiModelCatalogServer {
  async function resolveApiKey(req: { id?: string; type?: string; apiKey: string }): Promise<string> {
    const trimmed = req.apiKey.trim();
    if (trimmed !== '') {
      return trimmed;
    }
    if (req.id === undefined) {
      // Create with a blank key: allow only for custom; "" is mapped to omitted auth below.
      if (req.type === 'custom') {
        return '';
      }
      throw new Error('API key is required');
    }
    // Update with empty means keep the stored key.
    const listed = await client.settings.modelProviders.list();
    const existing = listed.data.find(provider => provider.name === req.id);
    if (existing === undefined) {
      throw new Error(`Model provider "${req.id}" not found`);
    }
    return existing.manifest.auth?.apiKey ?? '';
  }

  return {
    getModelProviderCatalog: async () => {
      const body = await client.catalogs.modelProviders.list();
      return body.data.map(provider => toUiCatalogModelProviderEntry(provider, { baseUrl: clientOptions.baseUrl }));
    },
    listModelProviders: async () => {
      const [body, modelsBody] = await Promise.all([
        client.settings.modelProviders.list(),
        // Designation flags ride the flattened model list; a failure there must not blank providers.
        client.models.list().then(
          value => value.data,
          () => [],
        ),
      ]);
      const designated = new Set(
        modelsBody.flatMap(model => (model.privacyDesignatedPrivate === true ? [model.name] : [])),
      );
      return body.data.map(provider => toUiModelProvider(provider, designated));
    },
    createModelProvider: async req => {
      const apiKey = await resolveApiKey({ type: req.type, apiKey: req.apiKey });
      // Not yet on `CreateModelProviderRequest`/`UpdateModelProviderRequest` — those port types are
      // owned by @truefoundry/assistant-ui-runtime, outside this adapter. UiStreamTimeout is still
      // the canonical shape; only the cast onto the port type is local to this file.
      const streamTimeout = (req as typeof req & { streamTimeout?: UiStreamTimeout }).streamTimeout;
      const body = await client.settings.modelProviders.create({
        manifest: toHarnessModelProvider({
          type: req.type,
          name: req.name,
          apiKey,
          ...(req.baseUrl === undefined ? {} : { baseUrl: req.baseUrl }),
          models: req.models,
          ...(streamTimeout === undefined ? {} : { streamTimeout }),
        }),
      });
      return toUiModelProvider(body.data);
    },
    updateModelProvider: async req => {
      // UI sends apiKey: "" when only models change; reuse the stored key.
      const apiKey = await resolveApiKey({ id: req.id, type: req.type, apiKey: req.apiKey });
      // Not yet on `CreateModelProviderRequest`/`UpdateModelProviderRequest` — those port types are
      // owned by @truefoundry/assistant-ui-runtime, outside this adapter. UiStreamTimeout is still
      // the canonical shape; only the cast onto the port type is local to this file.
      const streamTimeout = (req as typeof req & { streamTimeout?: UiStreamTimeout }).streamTimeout;
      const designationLoss = designationLossOf(req);
      const body = await client.settings.modelProviders.createOrUpdate({
        manifest: toHarnessModelProvider({
          type: req.type,
          name: req.id,
          apiKey,
          ...(req.baseUrl === undefined ? {} : { baseUrl: req.baseUrl }),
          models: req.models,
          ...(streamTimeout === undefined ? {} : { streamTimeout }),
        }),
        ...(designationLoss === undefined
          ? {}
          : {
              confirmDesignationLoss: true,
              ...(designationLoss.safeguardRevision === undefined
                ? {}
                : { safeguardRevision: designationLoss.safeguardRevision }),
            }),
      });
      return toUiModelProvider(body.data);
    },
    updateModelPrivacy: async req => {
      const body = await client.settings.modelProviders.updatePrivacy({
        providerName: req.providerName,
        modelId: req.modelId,
        designatedPrivate: req.designatedPrivate,
        ...(req.confirmed === undefined ? {} : { confirmed: req.confirmed }),
        ...(req.safeguardRevision === undefined ? {} : { safeguardRevision: req.safeguardRevision }),
      });
      return {
        providerName: body.data.providerName,
        modelId: body.data.modelId,
        privacyDesignatedPrivate: body.data.privacyDesignatedPrivate,
        destinationFingerprint: body.data.destinationFingerprint,
      };
    },
    deleteModelProviderWithConfirmation: async ({ id, safeguardRevision }) => {
      await client.settings.modelProviders.delete(
        id,
        { confirmDesignationLoss: 'true', safeguardRevision },
        {
          timeoutInSeconds: DELETE_MODEL_PROVIDER_TIMEOUT_SECONDS,
          maxRetries: 0,
        },
      );
    },
    deleteModelProvider: async ({ id }) => {
      // The delete route itself is a local DB transaction (no live dial to a provider's own
      // endpoint), but a bounded timeout still caps how long a slow/unreachable Harness server can
      // hold the Settings UI in its "deleting…" state — the SDK's 60s default reads as a freeze.
      // maxRetries: 0 makes that bound real: the SDK's default retries a 408/429/5xx response up
      // to twice more, with delays of up to 60s between attempts, which would blow well past the
      // timeout below if left at its default even though each individual attempt still honors it.
      await client.settings.modelProviders.delete(
        id,
        {},
        {
          timeoutInSeconds: DELETE_MODEL_PROVIDER_TIMEOUT_SECONDS,
          maxRetries: 0,
        },
      );
    },
  };
}
