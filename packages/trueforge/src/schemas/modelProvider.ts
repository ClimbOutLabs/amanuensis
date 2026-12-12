/**
 * Model-provider domain + wire schemas: configured provider manifests (DB jsonb)
 * and OpenAPI request/response shapes. Catalog file schemas live on ModelCatalog.
 */
import { z } from '@hono/zod-openapi';
import {
  SUPPORTED_REASONING_EFFORTS,
  TOKEN_FACTORY_DEFAULT_BASE_URL,
  VERCEL_AI_PROVIDER_NAMES,
  getModelOutputExceedsContextError,
} from '@truefoundry/trueforge-core/core';
import { NameSchema, uniqueNames, type ResourceName } from './common';

/** Every type the harness has an adapter for; a test asserts each one has a schema below. */
export const ModelProviderTypeSchema = z.enum(VERCEL_AI_PROVIDER_NAMES).openapi('ModelProviderType');

export type ModelProviderType = z.infer<typeof ModelProviderTypeSchema>;

export const ReasoningEffortSchema = z.enum(SUPPORTED_REASONING_EFFORTS).openapi('ReasoningEffort');

export type ReasoningEffort = z.infer<typeof ReasoningEffortSchema>;

export const ModelPropertiesSchema = z
  .object({
    context_length: z.number().int().positive().optional().describe('Maximum context window size in tokens.'),
    max_output_tokens: z.number().int().positive().optional().describe('Maximum output tokens the model can generate.'),
    reasoning_efforts: z
      .array(ReasoningEffortSchema)
      .min(1)
      .optional()
      .describe('Supported reasoning-effort values for this model.'),
    vision: z.boolean().optional().describe('Whether the model can read images directly. Absent means false.'),
    max_concurrent_requests: z
      .number()
      .int()
      .positive()
      .optional()
      .describe(
        'How many requests may be sent to this model at once; a further reply waits for one to finish. ' +
          'Absent means 1 for a model on a custom provider, and no limit for other providers.',
      ),
  })
  .strict()
  .superRefine((properties, ctx) => {
    // A model that reserves its whole context window for output leaves no room
    // for input, so every turn fails the token pre-flight guard. Reject the
    // combination at the boundary instead of failing silently at runtime.
    const message = getModelOutputExceedsContextError({
      context_length: properties.context_length,
      max_output_tokens: properties.max_output_tokens,
    });
    if (message != null) {
      ctx.addIssue({
        code: 'custom',
        message,
        path: ['max_output_tokens'],
      });
    }
  })
  .describe('Optional model capability metadata.')
  .openapi('ModelProperties');

export const ConfiguredModelSchema = z
  .object({
    model_id: z.string().min(1).describe('Upstream, provider-specific identifier sent to the provider API.'),
    name: NameSchema,
    properties: ModelPropertiesSchema,
  })
  .strict()
  .openapi('ConfiguredModel');

/** Adds issues when two models share a `model_id` or a `name`. */
export function refineUniqueModels(models: { model_id: string; name: string }[], ctx: z.RefinementCtx): void {
  uniqueNames(models, ctx);
  const seenModelIds = new Set<string>();
  for (const model of models) {
    if (seenModelIds.has(model.model_id)) {
      ctx.addIssue({
        code: 'custom',
        message: `Duplicate model_id "${model.model_id}" — model_ids must be unique within a provider`,
        path: ['models'],
      });
    }
    seenModelIds.add(model.model_id);
  }
}

const ModelProviderAuthSchema = z
  .object({
    api_key: z
      .string()
      .min(1)
      .describe(
        'Provider API key. Responses are redacted; on PUT, a real value sets/rotates and a redacted value keeps the stored key.',
      ),
  })
  .strict()
  .describe('Provider authentication credentials.')
  .openapi('ModelProviderAuth');

/** Bounds match the harness's own runtime check in VercelAILLM (1ms to `2^31 - 1`ms). */
const STREAM_TIMEOUT_MS_MIN = 1;
const STREAM_TIMEOUT_MS_MAX = 2_147_483_647;

/** Host-owned stream progress deadlines for this provider. See VercelAILLM's `streamTimeout`. */
export const ModelProviderStreamTimeoutSchema = z
  .object({
    first_chunk_ms: z
      .number()
      .int()
      .min(STREAM_TIMEOUT_MS_MIN)
      .max(STREAM_TIMEOUT_MS_MAX)
      .optional()
      .describe(
        'Milliseconds to wait for the first substantive stream chunk before aborting. Default and upper bound: the server-wide value (90000 unless the host changes it).',
      ),
    chunk_ms: z
      .number()
      .int()
      .min(STREAM_TIMEOUT_MS_MIN)
      .max(STREAM_TIMEOUT_MS_MAX)
      .optional()
      .describe(
        'Milliseconds to wait between substantive stream chunks before aborting. Default and upper bound: the server-wide value (60000 unless the host changes it).',
      ),
  })
  .strict()
  .describe('Optional per-provider override of the server-wide stream progress deadlines.')
  .openapi('ModelProviderStreamTimeout');

export type ModelProviderStreamTimeout = z.infer<typeof ModelProviderStreamTimeoutSchema>;

const ModelProviderManifestBaseSchema = z
  .object({
    // A stored manifest may carry no key: an imported provider setup waits
    // for its key, and a local endpoint may need none. The settings API
    // still requires a key when a provider that needs one is first set up.
    auth: ModelProviderAuthSchema.optional(),
    models: z.array(ConfiguredModelSchema).min(1).describe('Models exposed by this provider (at least one).'),
    stream_timeout: ModelProviderStreamTimeoutSchema.optional(),
  })
  .strict();

/**
 * A well-known provider has no name of its own: it is named after its type, which limits a tenant to
 * one of each because the `(tenant_id, name)` primary key replaces the row rather than adding a
 * sibling. `base_url` defaults to the adapter's endpoint and stays overridable.
 */
export type WellKnownModelProviderType = Exclude<ModelProviderType, 'custom' | 'truefoundry'>;

/** The API address each well-known provider uses unless the person overrides it. */
export const WELL_KNOWN_PROVIDER_BASE_URLS: Readonly<Record<WellKnownModelProviderType, string>> = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  'google-gemini': 'https://generativelanguage.googleapis.com/v1beta',
  fireworks: 'https://api.fireworks.ai/inference/v1',
  zai: 'https://api.z.ai/api/paas/v4',
  moonshot: 'https://api.moonshot.ai/v1',
  together: 'https://api.together.xyz/v1',
  alibaba: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
  tokenfactory: TOKEN_FACTORY_DEFAULT_BASE_URL,
};

function wellKnownProviderSchema<Type extends WellKnownModelProviderType>({
  type,
  base_url,
}: {
  type: Type;
  base_url: string;
}) {
  return ModelProviderManifestBaseSchema.extend({
    type: z.literal(type),
    base_url: z.url().default(base_url).describe("Override of the provider's default API base URL."),
  }).strict();
}

const OpenAiModelProviderSchema = wellKnownProviderSchema({
  type: 'openai',
  base_url: WELL_KNOWN_PROVIDER_BASE_URLS.openai,
}).openapi('OpenAIModelProvider');

const AnthropicModelProviderSchema = wellKnownProviderSchema({
  type: 'anthropic',
  base_url: WELL_KNOWN_PROVIDER_BASE_URLS.anthropic,
}).openapi('AnthropicModelProvider');

const GoogleGeminiModelProviderSchema = wellKnownProviderSchema({
  type: 'google-gemini',
  base_url: WELL_KNOWN_PROVIDER_BASE_URLS['google-gemini'],
}).openapi('GoogleGeminiModelProvider');

const FireworksModelProviderSchema = wellKnownProviderSchema({
  type: 'fireworks',
  base_url: WELL_KNOWN_PROVIDER_BASE_URLS.fireworks,
}).openapi('FireworksModelProvider');

const ZaiModelProviderSchema = wellKnownProviderSchema({
  type: 'zai',
  base_url: WELL_KNOWN_PROVIDER_BASE_URLS.zai,
}).openapi('ZaiModelProvider');

const MoonshotModelProviderSchema = wellKnownProviderSchema({
  type: 'moonshot',
  base_url: WELL_KNOWN_PROVIDER_BASE_URLS.moonshot,
}).openapi('MoonshotModelProvider');

const TogetherAIModelProviderSchema = wellKnownProviderSchema({
  type: 'together',
  base_url: WELL_KNOWN_PROVIDER_BASE_URLS.together,
}).openapi('TogetherAIModelProvider');

const AlibabaModelProviderSchema = wellKnownProviderSchema({
  type: 'alibaba',
  base_url: WELL_KNOWN_PROVIDER_BASE_URLS.alibaba,
}).openapi('AlibabaModelProvider');

const TokenFactoryModelProviderSchema = wellKnownProviderSchema({
  type: 'tokenfactory',
  base_url: WELL_KNOWN_PROVIDER_BASE_URLS.tokenfactory,
}).openapi('TokenFactoryModelProvider');

/**
 * Managed by TrueFoundry: modelled like `custom` (its own `base_url` + `auth`), but unnamed like a
 * well-known type. The gateway endpoint and passthrough token are populated by the store at runtime;
 * `auth` is stripped from API responses.
 */
const TrueFoundryModelProviderSchema = ModelProviderManifestBaseSchema.extend({
  type: z.literal('truefoundry'),
  base_url: z.url().describe('Base URL of the TrueFoundry AI gateway the models are invoked against.'),
})
  .strict()
  .openapi('TrueFoundryModelProvider');

/** The one type a caller names, because only it supplies its own endpoint. */
const CustomModelProviderSchema = ModelProviderManifestBaseSchema.extend({
  type: z.literal('custom'),
  name: NameSchema,
  base_url: z.url().describe("Base URL of the provider's API."),
})
  .strict()
  .openapi('CustomModelProvider');

export function refineModelProviderManifest(
  manifest: { models: { model_id: string; name: string }[] },
  ctx: z.RefinementCtx,
): void {
  refineUniqueModels(manifest.models, ctx);
}

export type ModelProperties = z.infer<typeof ModelPropertiesSchema>;
export type ConfiguredModel = z.infer<typeof ConfiguredModelSchema>;

/**
 * Configured provider jsonb (`model_provider.manifest`). Only `custom` carries a name, so the
 * row's key column comes from `modelProviderName` rather than from a field every type repeats.
 */
const ModelProviderBodySchema = z
  .discriminatedUnion('type', [
    OpenAiModelProviderSchema,
    AnthropicModelProviderSchema,
    GoogleGeminiModelProviderSchema,
    FireworksModelProviderSchema,
    ZaiModelProviderSchema,
    MoonshotModelProviderSchema,
    TogetherAIModelProviderSchema,
    AlibabaModelProviderSchema,
    TokenFactoryModelProviderSchema,
    TrueFoundryModelProviderSchema,
    CustomModelProviderSchema,
  ])
  .superRefine(refineModelProviderManifest);

export const ModelProviderManifestSchema = ModelProviderBodySchema.openapi('ModelProviderManifest');

/** The row's key: only `custom` carries a name of its own. */
export function modelProviderName(provider: ModelProviderManifest): ResourceName {
  return provider.type === 'custom' ? provider.name : provider.type;
}

/** How the connection check run when a provider was saved came out. */
export const ModelProviderCheckKindSchema = z
  .enum(['answered', 'key_refused', 'unreachable', 'timed_out', 'server_error'])
  .openapi('ModelProviderCheckKind');

export type ModelProviderCheckKind = z.infer<typeof ModelProviderCheckKindSchema>;

/** Outcome of the one test call made when a provider was saved, kept so the person can see it in Settings. */
export const ModelProviderCheckSchema = z
  .object({
    kind: ModelProviderCheckKindSchema,
    message: z
      .string()
      .min(1)
      .describe('The outcome in plain words, including the one step to take when something went wrong.'),
    checked_at: z.string().describe('ISO-8601 UTC instant the check ran.'),
  })
  .strict()
  .openapi('ModelProviderCheck');

export type ModelProviderCheck = z.infer<typeof ModelProviderCheckSchema>;

/** Settings wire item: identity column plus nested manifest. */
export const ConfiguredModelProviderSchema = z
  .object({
    name: NameSchema,
    manifest: ModelProviderManifestSchema,
    env_managed: z
      .boolean()
      .optional()
      .describe('True when the server derives this provider from its environment; it is read-only here.'),
    last_check: ModelProviderCheckSchema.optional().describe(
      'Outcome of the connection check run when this provider was last saved. Absent when no check has run.',
    ),
  })
  .strict()
  .openapi('ConfiguredModelProvider');

/** Path params for the delete route, reusing the canonical model-provider NameSchema. */
export const ModelProviderNameParamsSchema = z.object({ name: NameSchema }).openapi('ModelProviderNameParams');

export const DeleteModelProviderResponseSchema = z.object({}).openapi('DeleteModelProviderResponse');

export const CreateModelProviderRequestSchema = z
  .object({
    manifest: ModelProviderManifestSchema,
  })
  .strict()
  .openapi('CreateModelProviderRequest');

export const UpdateModelProviderRequestSchema = z
  .object({
    manifest: ModelProviderManifestSchema,
    confirm_designation_loss: z
      .boolean()
      .optional()
      .describe('True when the user confirmed losing private designations this save would invalidate.'),
    safeguard_revision: z
      .string()
      .optional()
      .describe('Revision returned with the safeguard list; required with confirm_designation_loss.'),
  })
  .strict()
  .openapi('UpdateModelProviderRequest');

export const GetModelProviderResponseSchema = z
  .object({
    data: ConfiguredModelProviderSchema,
  })
  .openapi('GetModelProviderResponse');

export const ListModelProvidersResponseSchema = z
  .object({
    data: z.array(ConfiguredModelProviderSchema),
  })
  .openapi('ListModelProvidersResponse');

/** Provider identity on the models list read view. */
export const AvailableModelProviderSchema = z
  .object({
    name: z.string().min(1).describe('Configured provider resource name; matches the FQN prefix of `name`.'),
  })
  .strict()
  .describe('Owning configured provider.')
  .openapi('AvailableModelProvider');

/** Read view over configured providers: FQN plus explicit provider identity for clients. */
export const AvailableModelSchema = z
  .object({
    name: z
      .string()
      .describe('Fully qualified name `provider_name/model_name`, e.g. "openai/gpt-5-6-sol". Unique within a tenant.'),
    model_id: z.string().describe('Upstream, provider-specific identifier sent to the provider API.'),
    provider: AvailableModelProviderSchema,
    properties: ModelPropertiesSchema,
    privacy_designated_private: z
      .boolean()
      .optional()
      .describe(
        'True only when the user has designated this model private for its current destination. Absent means false.',
      ),
  })
  .strict()
  .openapi('AvailableModel');

export const ListAvailableModelsResponseSchema = z
  .object({
    data: z.array(AvailableModelSchema),
  })
  .openapi('ListAvailableModelsResponse');

/** One model's privacy designation state (PRIV-01). */
export const ModelPrivacyDesignationSchema = z
  .object({
    provider_name: z.string().min(1).describe('Configured provider name; first segment of the model FQN.'),
    model_id: z.string().min(1).describe('Upstream model identifier within the provider.'),
    privacy_designated_private: z
      .boolean()
      .describe('True when the user has designated this model private for its current destination.'),
    destination_fingerprint: z.string().describe('Fingerprint of the destination this designation was confirmed for.'),
  })
  .strict()
  .openapi('ModelPrivacyDesignation');

export const UpdateModelPrivacyRequestSchema = z
  .object({
    provider_name: z.string().min(1).describe('Configured provider name.'),
    model_id: z.string().min(1).describe('Upstream model identifier within the provider.'),
    designated_private: z.boolean().describe('Whether the user designates this model private.'),
    confirmed: z
      .boolean()
      .optional()
      .describe('True when the user confirmed the shown safeguard list for this exact change.'),
    safeguard_revision: z
      .string()
      .optional()
      .describe('Revision returned with the safeguard list; required with confirmed when safeguards apply.'),
  })
  .strict()
  .openapi('UpdateModelPrivacyRequest');

export const GetModelPrivacyResponseSchema = z
  .object({
    data: ModelPrivacyDesignationSchema,
  })
  .openapi('GetModelPrivacyResponse');

/** One persona affected by a designation safeguard (PRIV-04). */
export const PrivacySafeguardPersonaSchema = z
  .object({
    persona_id: z.string().min(1),
    display_name: z.string().min(1),
    general_memory: z.enum(['unconfigured', 'denied', 'granted']),
    learned_profile: z.enum(['unconfigured', 'denied', 'granted']),
    shared_vaults: z.array(z.string()),
  })
  .strict()
  .openapi('PrivacySafeguardPersona');

/** 409 body when a designation change needs the PRIV-04 safeguard first. */
export const PrivacySafeguardResponseSchema = z
  .object({
    error: z
      .object({
        message: z.string(),
        code: z.string(),
        safeguard_revision: z.string().optional(),
        affected_personas: z.array(PrivacySafeguardPersonaSchema).optional(),
      })
      .strict(),
  })
  .strict()
  .openapi('PrivacySafeguardResponse');

export type ModelPrivacyDesignation = z.infer<typeof ModelPrivacyDesignationSchema>;
export type UpdateModelPrivacyRequest = z.infer<typeof UpdateModelPrivacyRequestSchema>;
export type PrivacySafeguardPersona = z.infer<typeof PrivacySafeguardPersonaSchema>;

export type ModelProviderManifest = z.infer<typeof ModelProviderManifestSchema>;
export type ConfiguredModelProvider = z.infer<typeof ConfiguredModelProviderSchema>;
export type CreateModelProviderRequest = z.infer<typeof CreateModelProviderRequestSchema>;
export type UpdateModelProviderRequest = z.infer<typeof UpdateModelProviderRequestSchema>;
export type AvailableModelProvider = z.infer<typeof AvailableModelProviderSchema>;
export type AvailableModel = z.infer<typeof AvailableModelSchema>;
