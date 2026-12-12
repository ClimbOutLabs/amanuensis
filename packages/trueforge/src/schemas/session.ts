/** Server session wire schemas. Core Session lives in agentSession. */
import { z } from '@hono/zod-openapi';
import {
  AgentSpecSchema,
  SessionMetadataSchema,
  SessionSchema,
  SessionSourceScheduleSchema,
  SessionSourceTypeSchema,
  TokenPaginationSchema,
} from '@truefoundry/trueforge-core/agent-session';
import { NameSchema, PAGE_LIMIT } from './common';
import { foldDeepObjectQueryParam } from './deepObjectQuery';

export const SessionIdParamsSchema = z
  .object({
    session_id: z.string().min(1).max(64).describe('Session identifier.'),
  })
  .openapi('SessionIDParams');

/** Create arm: bind by unique registry agent name. */
export const SessionAgentNameRefSchema = z.object({ name: NameSchema }).strict().openapi('SessionAgentNameRef');

/**
 * Create/update body arm wrapping an AgentSpec.
 * Use AgentSpecSchema (not `.strict()`) so OpenAPI `$ref`s the shared AgentSpec.
 */
const SessionAgentSpecBodySchema = z.object({ spec: AgentSpecSchema }).strict().openapi('SessionAgentSpecBody');

/** Create accepts either a unique agent name or `{ spec: AgentSpec }`. */
export const CreateSessionAgentSchema = z
  .union([SessionAgentNameRefSchema, SessionAgentSpecBodySchema])
  .openapi('CreateSessionAgent');

export type CreateSessionAgent = z.infer<typeof CreateSessionAgentSchema>;
export type SessionAgentNameRef = z.infer<typeof SessionAgentNameRefSchema>;
export type SessionAgentSpecBody = z.infer<typeof SessionAgentSpecBodySchema>;

/** Narrows the create-body union after OpenAPI already accepted either arm. */
export function isSessionAgentNameRef(agent: CreateSessionAgent): agent is SessionAgentNameRef {
  return SessionAgentNameRefSchema.safeParse(agent).success;
}

export const CreateSessionRequestSchema = z
  .object({
    agent: CreateSessionAgentSchema,
    metadata: SessionMetadataSchema.optional(),
    is_incognito: z
      .boolean()
      .optional()
      .describe('True starts a private chat: nothing from it is remembered, and it is deleted when closed.'),
  })
  .strict()
  .openapi('CreateSessionRequest');

export const GetOrCreateSessionByExternalIdRequestSchema = z
  .object({
    external_id: z.string().min(1).max(128).describe('Caller-supplied id unique within the tenant.'),
    agent: CreateSessionAgentSchema,
    /** Internal-only provenance; not on public create/update. */
    source: SessionSourceScheduleSchema.optional(),
  })
  .strict()
  .openapi('GetOrCreateSessionByExternalIdRequest');

/** Only inline sessions may be updated; named (reference) sessions reject agent updates. */
export const UpdateSessionRequestSchema = z
  .object({
    agent: SessionAgentSpecBodySchema.optional(),
    metadata: SessionMetadataSchema.optional(),
    title: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .describe('New chat title. Trimmed; must be non-empty after trimming.'),
    is_incognito: z
      .boolean()
      .optional()
      .describe('Set only when a chat is created. A value that differs from the chat is refused.'),
    privacy_established: z
      .boolean()
      .optional()
      .describe('Server-established when a chat becomes private. A value that differs from the chat is refused.'),
  })
  .strict()
  .openapi('UpdateSessionRequest');

export type { Session } from '@truefoundry/trueforge-core/agent-session';

/** Wire ISO-8601 (RFC 3339, offsets allowed) → Date for the store. */
const IsoTimestampQueryParam = z.iso
  .datetime({ offset: true })
  .openapi({ type: 'string', format: 'date-time' })
  .transform(s => new Date(s));

/** Max metadata equality filters on list sessions (clause-budget style). */
export const LIST_SESSIONS_METADATA_FILTER_MAX_KEYS = 10;

export const ListSessionsRequestQuerySchema = z
  .object({
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PAGE_LIMIT)
      .optional()
      .default(PAGE_LIMIT)
      .describe(`Page size. Defaults to ${String(PAGE_LIMIT)}, max ${String(PAGE_LIMIT)}.`),
    order: z
      .enum(['asc', 'desc'])
      .optional()
      .default('desc')
      .describe('Sort sessions by `updated_at`. Defaults to "desc".')
      .openapi('ListSessionsOrder'),
    page_token: z
      .string()
      .min(1)
      .optional()
      .describe('Opaque keyset cursor from a previous response `next_page_token`.'),
    start_timestamp: IsoTimestampQueryParam.optional().describe(
      'Inclusive lower bound on `created_at` (ISO-8601 / RFC 3339).',
    ),
    end_timestamp: IsoTimestampQueryParam.optional().describe(
      'Inclusive upper bound on `created_at` (ISO-8601 / RFC 3339).',
    ),
    agent_id: z.string().min(1).optional().describe('When set, only sessions bound to this agent id are returned.'),
    folder_id: z.string().min(1).optional().describe('When set, only sessions filed in this folder are returned.'),
    no_folder: z
      .stringbool()
      .optional()
      .describe('When true, only sessions with no folder are returned.')
      .openapi({ type: 'boolean' }),
    include_private: z
      .stringbool()
      .optional()
      .describe('When true, your own open private chats are included. They are left out by default.')
      .openapi({ type: 'boolean' }),
    created_by_me: z
      .stringbool()
      .optional()
      .describe('When true, only sessions created by the authenticated subject.')
      .openapi({ type: 'boolean' }),
    metadata: SessionMetadataSchema.optional()
      .openapi({
        param: {
          style: 'deepObject',
          explode: true,
          description: 'Exact metadata pairs as metadata[key]=value. Sessions must contain all pairs.',
        },
      })
      .transform(metadata => (metadata === undefined || Object.keys(metadata).length === 0 ? undefined : metadata)),
    source_type: SessionSourceTypeSchema.optional().describe(
      'When set, returns only sessions created by this source type.',
    ),
    source_id: z
      .string()
      .min(1)
      .optional()
      .describe('When set, returns only sessions from this specific source. Requires source_type.'),
  })
  .refine(q => q.source_id === undefined || q.source_type !== undefined, {
    message: 'source_id requires source_type',
    path: ['source_id'],
  })
  .refine(q => q.no_folder !== true || q.folder_id === undefined, {
    message: 'no_folder cannot be combined with folder_id',
    path: ['no_folder'],
  })
  .openapi('ListSessionsRequestQuery');

export type ListSessionsRequestQuery = z.infer<typeof ListSessionsRequestQuerySchema>;

/**
 * Parse list-sessions query after folding Hono's flat `metadata[key]` params.
 * OpenAPIHono's query validator cannot nest deepObject keys; callers pass `c.req.queries()`.
 */
export function parseListSessionsQuery(raw: object): ListSessionsRequestQuery {
  return ListSessionsRequestQuerySchema.parse(
    foldDeepObjectQueryParam({
      query: raw,
      name: 'metadata',
      maxKeys: LIST_SESSIONS_METADATA_FILTER_MAX_KEYS,
    }),
  );
}

export const HostedModelProviderSchema = z
  .object({
    type: z.string().describe('Provider type, for example `anthropic` or `custom`.'),
    name: z.string().describe('The provider name as configured.'),
  })
  .openapi('HostedModelProvider');

export const ChatPrivacySchema = z
  .object({
    leaves_machine: z.boolean().describe('True when a model that may answer this chat runs off this machine.'),
    hosted_providers: z
      .array(HostedModelProviderSchema)
      .describe('Providers off this machine that may answer this chat; empty when it stays here.'),
  })
  .openapi('ChatPrivacy');

export const GetChatPrivacyResponseSchema = z.object({ data: ChatPrivacySchema }).openapi('GetChatPrivacyResponse');

export const GetSessionResponseSchema = z
  .object({
    data: SessionSchema,
  })
  .openapi('GetSessionResponse');

export const ListSessionsResponseSchema = z
  .object({
    data: z.array(SessionSchema),
    pagination: TokenPaginationSchema,
  })
  .openapi('ListSessionsResponse');
