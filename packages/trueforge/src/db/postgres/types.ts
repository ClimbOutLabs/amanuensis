/**
 * Live app schema for the runtime Kysely client / Postgres-backed session store.
 * Migrations must not use this type — use `Kysely<unknown>` instead.
 */
import type {
  AgentSpec,
  CreatedBySubject,
  PersistedTurnEvent,
  SessionMetadata,
  SessionMetrics,
  SessionSource,
  TurnInputItem,
  TurnState,
} from '@truefoundry/trueforge-core/agent-session';
import type { TaskChecklist } from '@truefoundry/trueforge-core/agent-session/schemas/taskChecklist';
import type {
  AgentInfo,
  AgentParent,
  ContextMessage,
  ImplementationPlanGrant,
  JsonValue,
  MCPServerInitInfo,
  SandboxInfo,
  ShellApprovalBinding,
  SubAgentCompletionMarker,
  TaskStateSnapshot,
  Tier2ActionKind,
  ToolCallMemoSnapshot,
} from '@truefoundry/trueforge-core/core';
import type { CurrentContextUsage } from '@truefoundry/trueforge-core/core/runtime/contextUsage';
import type { HelpAreaId } from '@truefoundry/trueforge-core/schemas/personalizationHelpAreas';
import type { ColumnType, Generated, JSONColumnType } from 'kysely';
import type { McpServerManifest } from '../../schemas/mcpServer';
import type { ModelProviderCheck, ModelProviderManifest } from '../../schemas/modelProvider';
import type {
  SandboxBuildMetadata,
  SandboxBuildStatus,
  StoredSandboxProviderManifest,
} from '../../schemas/sandboxProvider';
import type { ScheduleManifest, ScheduleRunStatus, ScheduleStatus } from '../../schemas/schedule';
import type { SkillManifest } from '../../schemas/skill';
import type { BriefItemCompletionTable } from '../briefItemCompletionStore';
import type { ChatImageOrigin } from '../chatImageStore';
import type { DeliveryAttemptTable, DeliveryTable } from '../deliveryStore';
import type {
  GoalActionTable,
  GoalClaimTable,
  GoalCycleTable,
  GoalEventTable,
  GoalEvidenceTable,
  GoalFencingCounterTable,
  GoalStepTable,
  GoalTable,
  GoalWakeupTable,
} from '../goalStore';
import type { LocalUserTable } from '../localUserStore';
import type { OAuthClient, OAuthPendingAuthorizationData, OAuthServer, OAuthToken } from '../mcpServerStore';
import type { ModelPrivacyDesignationTable } from '../modelPrivacyStore';
import type { NoticingCheckpointTable, NoticingEventTable, ReachLeaseTable } from '../noticingStore';
import type { PersonTimezoneTable } from '../personTimezoneStore';
import type { PhoneCallTable } from '../phoneCallStore';
import type { PushSubscriptionTable } from '../pushSubscriptionStore';
import type { ReachSettingsTable } from '../reachSettingsStore';
import type { RecallExclusionTable } from '../recallExclusionStore';
import type {
  TelegramConnectionTable,
  TelegramPendingApprovalTable,
  TelegramPendingReplyTable,
} from '../telegramStore';
import type { TextContactTable, TextSendCountTable, TextWordTable } from '../textContactStore';

/**
 * Trace-level state for one thread at one turn (`turn_thread.checkpoint`).
 * Total types: `completion` is explicitly null until set — no optional keys.
 */
export interface TurnThreadCheckpoint {
  parent: AgentParent | null;
  completion: SubAgentCompletionMarker | null;
  /** Undefined for rows written before cross-continuation memo persistence. */
  tool_call_memo: ToolCallMemoSnapshot | undefined;
  /** Undefined for rows written before task-state persistence, or when the feature is off. */
  task_state: TaskStateSnapshot | undefined;
}

/** Turn-level checkpoint — threads live in `turn_thread`; only owned top-level keys remain. */
export interface TurnCheckpoint {
  mcp_servers: Record<string, MCPServerInitInfo> | null;
  sandbox_info: SandboxInfo | null;
}

/**
 * PRIMARY KEY (session_id)
 * WITH (fillfactor = 85); headroom so the per-turn bump stays HOT (no index churn)
 * CREATE INDEX session_list_idx ON session (tenant_id, created_at, session_id)
 */
export interface SessionTable {
  /** key */
  tenant_id: string;
  /** key */
  session_id: string;
  /** Caller identity that created the session (immutable after create). */
  created_by_subject: JSONColumnType<CreatedBySubject, CreatedBySubject, CreatedBySubject>;
  /**
   * Null for interactive sessions.
   */
  source: JSONColumnType<SessionSource, SessionSource | null, SessionSource | null> | null;
  /**
   * Named registry binding; XOR with `agent_spec`
   * (CHECK session_agent_xor_check).
   */
  agent_id: string | null;
  /** Optional repository checkout bound to this session. */
  repository_id: ColumnType<string | null, string | null | undefined, string | null>;
  /** Absolute checkout path used by a repository-bound session. */
  workspace_cwd: ColumnType<string | null, string | null | undefined, string | null>;
  /**
   * Create-time snapshot of registry agent name for ref bindings.
   * Null for value sessions and orphan/legacy refs after a missed backfill.
   */
  agent_name: string | null;
  /**
   * Inline spec binding; XOR with `agent_id`.
   * TOAST pointer rides through per-turn tip bumps when present.
   */
  agent_spec: JSONColumnType<AgentSpec, AgentSpec | null, AgentSpec | null> | null;
  /**
   * top: list-displayed, independently patched; first-write-wins
   *      (COALESCE) targets it directly
   */
  title: string | null;
  /** Unused; kept because installed databases already have the column. */
  title_source: string | null;
  /** FK -> session_folder.id, ON DELETE SET NULL. */
  folder_id: string | null;
  /**
   * top: HOT — bumped once per createTurn under the session lock;
   *      tiny fixed-width column keeps the bump a cheap HOT update
   */
  last_turn_id: string | null;
  /** Exact-tool approvals scoped to this session. */
  approval_grants: JSONColumnType<string[], string[], string[]>;
  /** Browser refusals scoped to this session: a "no" kept for the rest of the chat. */
  approval_refusals: JSONColumnType<string[], string[], string[]>;
  /** Host-owned durable ordered task state. */
  task_checklist: JSONColumnType<TaskChecklist, TaskChecklist, TaskChecklist>;
  /**
   * Optional unique key within `tenant_id` (`session_external_id_uq`,
   * partial WHERE external_id IS NOT NULL).
   */
  external_id: string | null;
  /** A private chat, fixed at create. */
  is_incognito: boolean;
  /** One-way conversation privacy (PRIV-02); distinct from is_incognito. */
  privacy_established: boolean;
  /** When a private chat is deleted; null exactly when `is_incognito` is false (`session_private_expiry_check`). */
  private_expires_at: Date | null;
  /** top: caller-owned opaque extension; never mixed with store state */
  custom: JSONColumnType<Record<string, unknown>, Record<string, unknown>, Record<string, unknown>> | null;
  /** Caller-owned metadata; always present (DEFAULT '{}'). */
  metadata: JSONColumnType<SessionMetadata, SessionMetadata, SessionMetadata>;
  metrics: JSONColumnType<SessionMetrics, SessionMetrics, SessionMetrics>;
  /** top: list ordering (indexed below) */
  created_at: Date;
  updated_at: Date;
  /**
   * top: hot, bumped with the tip ("activity" = turn creation)
   */
  last_activity_timestamp_ms: number;
}

/** Per-owner compare-and-swap fence for space writes. PRIMARY KEY (tenant_id, created_by). */
export interface SpaceAggregateTable {
  tenant_id: string;
  created_by: string;
  revision: number;
}

/** A persistent, named, structured page the model creates and updates. PRIMARY KEY (tenant_id, created_by, id). */
export interface SpaceTable {
  tenant_id: string;
  created_by: string;
  id: string;
  name: string;
  purpose: string;
  status: 'active' | 'archived';
  body: string;
  format: 'markdown' | 'html';
  revision: number;
  created_at: Date;
  updated_at: Date;
}

/**
 * Bounded snapshots of superseded space revisions, written on every update/revert so a bad
 * write can be read back and restored. PRIMARY KEY (tenant_id, created_by, space_id, revision).
 */
export interface SpaceRevisionTable {
  tenant_id: string;
  created_by: string;
  space_id: string;
  revision: number;
  name: string;
  purpose: string;
  status: 'active' | 'archived';
  body: string;
  format: 'markdown' | 'html';
  created_at: Date;
}

/** An owner's space folder. PRIMARY KEY (tenant_id, created_by, id). */
export interface SpaceFolderTable {
  tenant_id: string;
  created_by: string;
  id: string;
  name: string;
  created_at: Date;
  updated_at: Date;
}

/**
 * Which folder a space sits in, kept apart from `space` so a move is not a content edit.
 * PRIMARY KEY (tenant_id, created_by, space_id); both references cascade on delete.
 */
export interface SpaceFolderAssignmentTable {
  tenant_id: string;
  created_by: string;
  space_id: string;
  folder_id: string;
}

/**
 * Append-only Sentinel permission audit log. One row per classified tool call,
 * written before the action executes. PRIMARY KEY (id).
 */
export interface SentinelAuditTable {
  id: string;
  tenant_id: string;
  created_by: string;
  conversation_id: string;
  tier: number;
  tool_name: string;
  description: string;
  outcome: 'logged' | 'ran' | 'approved' | 'denied' | 'auto_denied';
  auto_deny_reason: string | null;
  created_at: Date;
}

/** Sentinel approval token, keyed by the sha256 of the token id. PRIMARY KEY (token_hash). */
export interface ApprovalTokenTable {
  token_hash: string;
  action_id: string;
  params_hash: string;
  shell_binding: JSONColumnType<ShellApprovalBinding | null, ShellApprovalBinding | null, ShellApprovalBinding | null>;
  tenant_id: string;
  created_by: string;
  created_at: Date;
  expires_at: Date;
  used_at: Date | null;
}

/** Per-user Sentinel preferences. PRIMARY KEY (tenant_id, created_by). */
export interface SentinelUserSettingsTable {
  tenant_id: string;
  created_by: string;
  offline_mode: boolean;
  tier2_auto_allow: JSONColumnType<Tier2ActionKind[], Tier2ActionKind[] | string, Tier2ActionKind[] | string>;
  search_without_asking: boolean;
  maps_without_asking: boolean;
  sandbox_without_asking: boolean;
  chat_search_enabled: boolean;
  package_downloads_without_project_allowed: boolean;
  created_at: Date;
  updated_at: Date;
}

/** Content-addressed artifact bytes, deduplicated by digest within a tenant. PRIMARY KEY (tenant_id, digest). */
export interface ArtifactBlobTable {
  tenant_id: string;
  digest: string;
  size: number;
  mime: string;
  data: Buffer;
  created_at: Date;
}

/**
 * Per-turn, per-path artifact index copied from the sandbox once a turn finishes; the download
 * route serves from here so a download outlives the sandbox. `status` is `stored` (digest/size/mime
 * set, bytes live in artifact_blob), `skipped_size` (over SANDBOX_FILE_MAX_BYTES_FOR_DOWNLOAD, not
 * copied), or `skipped_missing` (the sandbox no longer had the declared path when the turn
 * finished). PRIMARY KEY (tenant_id, session_id, turn_id, path).
 */
export interface TurnArtifactTable {
  tenant_id: string;
  session_id: string;
  turn_id: string;
  path: string;
  name: string;
  status: 'stored' | 'skipped_size' | 'skipped_missing';
  digest: string | null;
  size: number | null;
  mime: string | null;
  skip_reason: string | null;
  created_at: Date;
}

/** Re-encoded chat image. PRIMARY KEY (session_id, image_id); UNIQUE (session_id, source_key); session cascade. */
export interface ChatImageTable {
  tenant_id: string;
  created_by: string;
  session_id: string;
  turn_id: string;
  image_id: string;
  source_key: string;
  origin: ChatImageOrigin;
  mime: string;
  width: number;
  height: number;
  size: number;
  data: Buffer;
  created_at: Date;
}

/** A cleared card whose request ended; never runs. PRIMARY KEY (session_id, thread_id, tool_call_id). */
export interface ApprovalDismissalTable {
  session_id: string;
  thread_id: string;
  tool_call_id: string;
  dismissed_at: Date;
}

/**
 * One searchable message of a finished turn in the past-chat search index.
 * PRIMARY KEY (tenant_id, session_id, turn_id, message_id). `search_vector` is generated
 * from `body` by the database and never written by the app.
 */
export interface ChatSearchDocumentTable {
  tenant_id: string;
  session_id: string;
  turn_id: string;
  message_id: string;
  role: string;
  /** The persona the turn ran under; null for the main assistant. */
  persona_id: string | null;
  body: string;
  /** The message's searchable words, built by the shared matching rule. */
  search_words: string[];
  created_at: Date;
}

/** Global key/value settings shared across tenants (e.g. persisted feature overrides). PRIMARY KEY (key). */
/** "Always allow everywhere" grant. PRIMARY KEY (tenant_id, created_by, mcp_server_name, tool_name). */
export interface McpToolGrantTable {
  tenant_id: string;
  created_by: string;
  mcp_server_name: string;
  tool_name: string;
  /** What the grant binds to: the connector's setup digest (`connectorGrantBinding`), or null for a source with none. */
  connector_binding: string | null;
  created_at: Date;
}

/** Connector read grant: one row per covered read tool, all rows sharing the binding and moment. PRIMARY KEY (tenant_id, created_by, mcp_server_name, tool_name). */
export interface McpConnectorReadGrantTable {
  tenant_id: string;
  created_by: string;
  mcp_server_name: string;
  tool_name: string;
  /** What the grant binds to: the connector's setup digest (`connectorGrantBinding`), or null for a source with none. */
  connector_binding: string | null;
  created_at: Date;
}

/** A user's Google login. PRIMARY KEY (tenant_id, created_by). `granted_scopes` is space-separated. */
export interface GoogleConnectionTable {
  tenant_id: string;
  created_by: string;
  client_id: string;
  client_secret: string;
  client_type: 'desktop' | 'web';
  refresh_token: string;
  granted_scopes: string;
  account_email: string | null;
  status: 'connected' | 'needs_reconnect';
  created_at: Date;
  updated_at: Date;
}

/** The one Google consent a user has in flight. PRIMARY KEY (tenant_id, created_by). `scopes` is space-separated. */
export interface GoogleOAuthPendingTable {
  tenant_id: string;
  created_by: string;
  state_hash: string;
  pkce_verifier: string;
  client_id: string;
  client_secret: string;
  client_type: 'desktop' | 'web';
  redirect_uri: string;
  scopes: string;
  created_at: Date;
}

export interface GlobalSettingsTable {
  key: string;
  value: string;
  updated_at: Date;
}

/** One row per UTC day (`YYYY-MM-DD`); not tenant-scoped. `used_tokens` is bigint, parsed as number. */
export interface TokenFactoryUsageTable {
  usage_date: string;
  used_tokens: number;
  updated_at: Date;
}

/** Token counts of a deleted chat's model calls; no session id, no words. PRIMARY KEY (tenant_id, event_id). */
export interface DeletedChatModelUsageTable {
  tenant_id: string;
  event_id: string;
  created_by_subject_id: string;
  model_id: string;
  display_name: string;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number | null;
  created_at: Date;
}

/** One row per UTC day and upstream model id; not tenant-scoped. */
export interface TokenFactoryModelUsageTable {
  usage_date: string;
  model_id: string;
  input_tokens: number;
  output_tokens: number;
  calls: number;
  updated_at: Date;
}

/** Owner-scoped chat folder. PRIMARY KEY (id). */
export interface SessionFolderTable {
  id: string;
  tenant_id: string;
  created_by: string;
  name: string;
  created_at: Date;
  updated_at: Date;
}

/** Durable grant rows. `revoked_at` blocks future dispatch reservations. */
export interface ImplementationPlanGrantTable {
  tenant_id: string;
  created_by: string;
  session_id: string;
  grant_id: string;
  workspace_cwd: string | null;
  checkout_id: string | null;
  grant: JSONColumnType<ImplementationPlanGrant, ImplementationPlanGrant | string, ImplementationPlanGrant | string>;
  created_at: Date;
  revoked_at: Date | null;
}

export interface ImplementationPlanDispatchTable {
  tenant_id: string;
  created_by: string;
  session_id: string;
  turn_id: string;
  grant_id: string;
  workspace_cwd: string;
  checkout_id: string;
  dispatch_id: string;
  state: 'dispatching' | 'completed';
  created_at: Date;
  completed_at: Date | null;
}

/**
 * PRIMARY KEY (session_id, turn_id)
 * WITH (fillfactor = 85); headroom for the state flip + rare checkpoint patches
 * CREATE INDEX turn_list_idx ON turn (session_id, created_at, turn_id)
 */
export interface TurnTable {
  /** key */
  session_id: string;
  /** key (ulid) */
  turn_id: string;
  /** top: immutable topology; filter target */
  first_turn_id: string;
  /** top: immutable topology; NULL = session's first turn */
  previous_turn_id: string | null;
  /**
   * top: immutable; queried by the anchored ancestor-chain walk
   *      (spill through older turns); typed array
   */
  ancestor_ids: string[];
  /** top: big + written once at create; TOAST pointer stable after */
  // Insert arrays/objects via json() helper (bare JS arrays become PG arrays via node-pg).
  input: JSONColumnType<TurnInputItem[], TurnInputItem[] | string, TurnInputItem[] | string>;
  /**
   * top: THE fence/freeze target — every gated write predicates on
   *      state->>'status'; exactly one terminal flip per turn
   */
  state: JSONColumnType<TurnState, TurnState, TurnState>;
  /**
   * inlined: {mcp_servers, sandbox_info, ...future} — both small,
   *      patched at most once or twice per turn (resource init);
   *      extensible without migration
   */
  checkpoint: JSONColumnType<TurnCheckpoint, TurnCheckpoint, TurnCheckpoint>;
  /** top: caller-owned opaque extension */
  custom: JSONColumnType<
    Record<string, unknown>,
    Record<string, unknown> | string,
    Record<string, unknown> | string
  > | null;
  /** top: list ordering (indexed below) */
  created_at: Date;
  updated_at: Date;
}

/**
 * the complete STATE of one thread at one turn
 * PRIMARY KEY (session_id, turn_id, thread_id)
 * WITH (fillfactor = 70); the ONE deliberately-hot table: rewritten 5–10x while its
 * turn runs; immutable once the turn is terminal (fence)
 */
export interface TurnThreadTable {
  /** key */
  session_id: string;
  /** key */
  turn_id: string;
  /** key */
  thread_id: string;
  /**
   * inlined: {parent, completion, ...future} — parent: small,
   *      immutable; completion: can be big but written ONCE at
   *      thread end (rare + terminal); the hot path below never
   *      touches this jsonb
   */
  checkpoint: JSONColumnType<TurnThreadCheckpoint, TurnThreadCheckpoint, TurnThreadCheckpoint>;
  /**
   * top: big + immutable thread IDENTITY. Real data: sub-agent
   *      instructions in one working session ran 2.4–8.8KB
   *      (median 4.4KB) — always past the ~2KB TOAST threshold,
   *      so a dedicated column lets every array rewrite carry the
   *      TOAST value by pointer instead of re-serializing it.
   *      Deliberately duplicates context[0] (the task is also the
   *      thread's first user message): the log copy is
   *      conversation state and compaction may reclaim it; this
   *      copy is identity and must survive context surgery
   *      (restore re-resolves the child definition from
   *      name/model/input here). NULL for the root thread.
   */
  agent_info: JSONColumnType<AgentInfo, AgentInfo | null, AgentInfo | null> | null;
  /**
   * top: hot — set by the SAME single-statement UPDATE as the
   *      array concat (zero extra row versions; ~300B inline;
   *      byte-neutral vs stamping log rows). Kept out of
   *      checkpoint so the jsonb never rewrites on the hot path.
   *      Escape hatch: if the array ever becomes write-once
   *      (ranges / writer-filter), move this back onto
   *      thread_context_log rows (previously validated design).
   */
  current_context_usage: JSONColumnType<CurrentContextUsage, CurrentContextUsage, CurrentContextUsage>;
  /**
   * top: THE context — log append_ids in context order. Hot
   *      concat target (`||`), typed bigint[] operator; dominant
   *      TOAST value (~8KB at 1k live messages, entire value
   *      rewritten per append batch — the accepted cost of the
   *      raw-array choice; range-encoding is the recorded shrink
   *      if measured).
   */
  // Real Postgres bigint[] — bind JS number[] directly (NOT via json(); that is the jsonb trap).
  // Select path: int8[] OID 1016 parser in client.ts yields number[].
  context_ids: number[];
  updated_at: Date;
}

/**
 * pure immutable client-facing event log
 * PRIMARY KEY (session_id, turn_id, event_id)
 * pure INSERT → fillfactor 100
 */
export interface SessionEventTable {
  /** key */
  session_id: string;
  /** top: every read is turn-scoped or turn-attributed (envelope) */
  turn_id: string;
  /**
   * top/key: event.id, a process-local monotonic ULID minted when the event is
   *      created. Lexical ordering preserves the single turn writer's creation
   *      order, including events created in the same millisecond.
   *
   * A database auto-increment id is deliberately not used: it assigns order
   *      at persistence rather than event creation, couples the contract to
   *      Postgres, and sequence allocation across pooled connections,
   *      transactions, retries, or larger sequence caches need not represent
   *      logical event order. The event already owns a portable unique id, so
   *      a second store-generated identity would duplicate identity and make
   *      ordering backend-dependent.
   *
   * @see https://github.com/ulid/spec#monotonicity
   */
  event_id: string;
  /** top: PersistedTurnEvent payload, written once */
  event: JSONColumnType<PersistedTurnEvent, PersistedTurnEvent, PersistedTurnEvent>;
  /**
   * top: copied from event.created_at (required by PersistedTurnEvent), so
   *      future time-range filters can be indexed without inspecting jsonb.
   *      Ordering still uses event_id.
   */
  created_at: Date;
}

/**
 * pure immutable CONTENT; no state → no checkpoint field
 * PRIMARY KEY (session_id, thread_id, append_id)
 * pure INSERT → default fillfactor 100, zero dead tuples;
 * cleanup is whole-session delete only
 */
export interface ThreadContextLogTable {
  /** key */
  session_id: string;
  /** key */
  thread_id: string;
  /**
   * top: THE message id — store-assigned (the delta createTurn
   *      interface killed content addressing: the store is told
   *      what's new, so no hashing/dedupe); consumed by
   *      data-modifying CTE in the same statement (RETURNING
   *      → array concat, one network call). bigint on purpose:
   *      no exhaustion (~290M years at 1k msg/s; int4 would die
   *      in months). NOT an order key: the array is the sole
   *      order authority (reads use unnest WITH ORDINALITY).
   *      Cross-statement id order is NEVER relied on for context
   *      (pool + sequence CACHE could invert it); the only id
   *      ordering used is INTRA-statement (array_agg ORDER BY
   *      append_id over one INSERT's RETURNING = VALUES order,
   *      backend-local, safe under any CACHE setting)
   */
  append_id: Generated<number>;
  /**
   * top: provenance — which turn wrote the row; debugging + the
   *      future writer-filter migration; tiny; NOT used for
   *      visibility (the array is the sole visibility authority)
   */
  turn_id: string;
  /** top: the ContextMessage — written exactly once, never updated */
  body: JSONColumnType<ContextMessage, ContextMessage, ContextMessage>;
  /**
   * top: future indexed time filters without a table rewrite
   */
  created_at: Date;
}

/**
 * PER-TURN KV snapshot, latest-wins per (turn, thread, key)
 * PRIMARY KEY (session_id, turn_id, thread_id, key)
 * WITH (fillfactor = 85); single-statement fenced upsert per CAPABILITY_STATE event
 *
 * Capability history is per-turn on purpose: createTurn carries the previous
 * turn's rows forward (one INSERT..SELECT), so every turn owns its complete
 * map — fork fidelity and terminal immutability beat the tiny row duplication.
 * A cross-turn latest-wins PK was tried and REVERTED for the fork reason.
 */
export interface ThreadCapabilityStateTable {
  /** key */
  session_id: string;
  /**
   * key: capability history is PER TURN — fork/restore from any
   *      turn must see the map AS OF that turn, and a frozen
   *      turn's map must never change under it. (A cross-turn
   *      latest-wins PK was tried and REVERTED for exactly the
   *      fork reason.)
   */
  turn_id: string;
  /** key */
  thread_id: string;
  /** key: capability state key; `tfy.` prefix reserved */
  key: string;
  /**
   * top: the value IS the row — JsonValue (undefined banned at
   *      the harness boundary); NULL = explicitly cleared
   */
  // Insert via json() so scalars/arrays are not mis-encoded by node-pg.
  // ColumnType (not JSONColumnType): select may be any JSON value, including scalars / null.
  state: ColumnType<JsonValue | null, JsonValue | null, JsonValue | null>;
  updated_at: Date;
}

/**
 * Configured model providers — manifest pattern: identity as columns,
 * everything else in one Zod-validated jsonb document.
 * PRIMARY KEY (tenant_id, name)
 */
export interface ModelProviderTable {
  /** key */
  tenant_id: string;
  /** key: natural key within tenant; first segment of fully qualified model names */
  name: string;
  /** ModelProvider document; replaced whole on every upsert */
  manifest: JSONColumnType<ModelProviderManifest, ModelProviderManifest, ModelProviderManifest>;
  /** Outcome of the save-time connection check; null when no check has run */
  last_check: JSONColumnType<ModelProviderCheck, ModelProviderCheck | null, ModelProviderCheck | null> | null;
  created_at: Date;
  updated_at: Date;
}

/**
 * Configured skills — mirrors the Postgres `skill` table.
 * PRIMARY KEY (tenant_id, name)
 */
export interface SkillTable {
  /** key */
  tenant_id: string;
  /** key: natural key within tenant; also duplicated inside `manifest` */
  name: string;
  /** SkillManifest document; replaced whole on every upsert */
  manifest: JSONColumnType<SkillManifest, SkillManifest, SkillManifest>;
  /** The person's approved site list for this skill's network access, or null when not approved */
  network_approval: JSONColumnType<string[], string[], string[]> | null;
  /** The code version the approval is pinned to, or null when there is no pin */
  network_approval_code_sha: string | null;
  /** Sites the person allowed one by one for this skill */
  network_allowed_hosts: JSONColumnType<string[], string[], string[]>;
  /** Sites the person turned down for this skill */
  network_denied_hosts: JSONColumnType<string[], string[], string[]>;
  created_at: Date;
  updated_at: Date;
}

/**
 * Configured sandbox provider — mirrors the Postgres `sandbox_provider` table.
 * PRIMARY KEY (tenant_id) — at most one row per tenant.
 */
export interface SandboxProviderTable {
  /** key */
  tenant_id: string;
  /** StoredSandboxProviderManifest document; replaced whole on every upsert */
  manifest: JSONColumnType<StoredSandboxProviderManifest, StoredSandboxProviderManifest, StoredSandboxProviderManifest>;
  /** Last persisted build status of the release sandbox image. */
  status: SandboxBuildStatus;
  /** Human-readable detail for `status`; null when ready. */
  status_reason: string | null;
  /** SandboxBuildMetadata document (opaque string map); null when the provider has none. */
  build_metadata: JSONColumnType<SandboxBuildMetadata | null, SandboxBuildMetadata | null, SandboxBuildMetadata | null>;
  created_at: Date;
  updated_at: Date;
}

/**
 * Configured agents — immutable ULID `id` PK; UNIQUE immutable (tenant_id, name).
 * PRIMARY KEY (id)
 */
export interface AgentTable {
  /** application-generated (ulid); never re-derived from tenant_id/name */
  id: string;
  tenant_id: string;
  /** immutable natural uniqueness target within a tenant */
  name: string;
  description: string;
  /** AgentSpec document; replaced whole on every upsert */
  manifest: JSONColumnType<AgentSpec, AgentSpec, AgentSpec>;
  external_id: string | null;
  /** True for an agent the host made to run a chat's schedules; agent lists leave these out. */
  host_managed: Generated<boolean>;
  created_by_subject: JSONColumnType<CreatedBySubject, CreatedBySubject, CreatedBySubject>;
  created_at: Date;
  updated_at: Date;
}

/**
 * Configured schedules — immutable ULID `id` PK.
 * PRIMARY KEY (id)
 * CREATE INDEX schedule_agent_idx ON schedule (tenant_id, agent_name)
 * CREATE INDEX schedule_agent_id_idx ON schedule (tenant_id, agent_id)
 * FK (agent_id) → agent(id) ON DELETE CASCADE
 */
export interface ScheduleTable {
  /** application-generated (ulid); FK target for schedule_run */
  id: string;
  tenant_id: string;
  /** FK → agent(id). Immutable. */
  agent_id: string;
  /** Create-time snapshot of registry agent name. */
  agent_name: string;
  /** Display label; not unique. */
  name: string;
  /** Persona a schedule made in a chat runs as; null runs the agent's own assistant. */
  persona_id: string | null;
  /** ScheduleManifest document ({ task, cron, timezone }); replaced whole on update */
  manifest: JSONColumnType<ScheduleManifest, ScheduleManifest, ScheduleManifest>;
  /** `paused` stops triggering and drops the pending run; in-flight runs continue */
  status: ScheduleStatus;
  created_by_subject: JSONColumnType<CreatedBySubject, CreatedBySubject, CreatedBySubject>;
  created_at: Date;
  updated_at: Date;
}

/**
 * One row per run, pending or historical.
 * PRIMARY KEY (id)
 */
export interface ScheduleRunTable {
  /** application-generated (ulid) */
  id: string;
  tenant_id: string;
  /** FK -> schedule.id, ON DELETE CASCADE */
  schedule_id: string;
  /** unique per trigger time: `sched-<unixSeconds>` for cron, `manual-<token>` for run-now */
  name: string;
  scheduled_for: Date;
  /** `scheduled` | `triggered` | `failed` | `missed` — varchar(16) */
  status: ScheduleRunStatus;
  created_by_subject: JSONColumnType<CreatedBySubject, CreatedBySubject, CreatedBySubject>;
  triggered_at: Date | null;
  reason: string | null;
  created_at: Date;
  updated_at: Date;
}

/** One explicitly user-owned profile per tenant/user identity. */
export interface PersonalizationProfileTable {
  tenant_id: string;
  created_by: string;
  assistant_name: string | null;
  assistant_identity: string | null;
  voice_guidance: string | null;
  user_name: string | null;
  address_as: string | null;
  user_profile: string | null;
  pinned_preferences: JSONColumnType<string[], string[] | string, string[] | string>;
  help_areas: JSONColumnType<HelpAreaId[], HelpAreaId[] | string, HelpAreaId[] | string>;
  /** Host-maintained learned document; null until the learning pass writes one. */
  learned_profile: string | null;
  /** User switch for the learning pass. */
  learning_enabled: boolean;
  revision: number;
  digest: string;
  created_at: Date;
  updated_at: Date;
  updated_by: string;
}

/** A user-configured persona: identity, role, and the model selected for it. */
export interface PersonaTable {
  tenant_id: string;
  id: string;
  created_by: string;
  display_name: string;
  aliases: JSONColumnType<string[], string[] | string, string[] | string>;
  instructions: string;
  model_name: string;
  context_authorization: JSONColumnType<
    import('../../personas/persona').PersonaContextAuthorization,
    import('../../personas/persona').PersonaContextAuthorization | string,
    import('../../personas/persona').PersonaContextAuthorization | string
  >;
  authorization_revision: number;
  created_at: Date;
  updated_at: Date;
  updated_by: string;
}

/** One canonical invocation key. The primary key enforces owner-scoped uniqueness. */
export interface PersonaNameKeyTable {
  tenant_id: string;
  created_by: string;
  normalized_key: string;
  persona_id: string;
}

/**
 * Append-only persona decision log for one chat. Highest `seq` = active
 * persona; a row with `turn_id` records the selection made for that turn. No
 * FK to `persona`: deleting a persona must not rewrite historical selections.
 * FK to `session`: deleting a session removes its private selection history.
 * PRIMARY KEY (tenant_id, session_id, seq)
 */
export interface SessionPersonaTable {
  tenant_id: string;
  session_id: string;
  /** Per-session ordering; assigned by the store, never derived from a clock. */
  seq: number;
  /** Stable opaque identifier for the wire. */
  id: string;
  turn_id: string | null;
  persona_id: string | null;
  persona_name: string | null;
  model_name: string | null;
  source: string;
  created_at: Date;
}

/**
 * PRIMARY KEY (id)
 * UNIQUE (tenant_id, name) — the natural lookup key.
 */
export interface McpServerTable {
  id: string;
  tenant_id: string;
  /** the uniqueness target; also duplicated inside `manifest` */
  name: string;
  manifest: JSONColumnType<McpServerManifest, McpServerManifest, McpServerManifest>;
  /** OAuthServer — { authorization_endpoint, token_endpoint, code_challenge_methods_supported }.
   * RFC 8414 authorization-server metadata, discovered once at registration time.
   */
  oauth_server: JSONColumnType<OAuthServer, OAuthServer, OAuthServer> | null;
  /** OAuthClient — { client_id, client_secret }. RFC 7591 DCR response.
   * Token auth is form-body (client_secret_post) when client_secret is set; presence of secret
   * alone decides the method (same as servicefoundry outbound DCR). Both oauth_server and
   * oauth_client are null until first successful DCR.
   */
  oauth_client: JSONColumnType<OAuthClient, OAuthClient, OAuthClient> | null;
  /** Defaults to false, never client-supplied: true only for a connector the product's own setup provisioned. */
  first_party: Generated<boolean>;
  created_at: Date;
  updated_at: Date;
}

/**
 * PRIMARY KEY (oauth_server_id, user_id)
 * No `tenant_id` — already scoped to tenant via the FK. Tokens are per harness user
 * (`user_id` = `RequestContext.subject.id`); any tenant-scoped read resolves `oauth_server_id`
 * through mcp_server (by tenant_id + name) first.
 */
export interface OAuthTokenTable {
  /** FK -> mcp_server.id, ON DELETE CASCADE */
  oauth_server_id: string;
  user_id: string;
  /** access_token, refresh_token, expires_at, scope. */
  token: JSONColumnType<OAuthToken, OAuthToken, OAuthToken>;
  updated_at: Date;
}

/**
 * PRIMARY KEY (id)
 *
 * `id` is this table's own identity column, used as the OAuth wire `state` query
 * parameter.
 */
export interface OAuthPendingAuthorizationTable {
  id: string;
  /** FK -> mcp_server.id, ON DELETE CASCADE */
  oauth_server_id: string;
  user_id: string;
  auth_data: JSONColumnType<
    OAuthPendingAuthorizationData,
    OAuthPendingAuthorizationData,
    OAuthPendingAuthorizationData
  >;
  /** filtered against `PENDING_AUTHORIZATION_TTL_MS` on read, no sweep job */
  created_at: Date;
}

/** Repository metadata owned by one tenant user. */
export interface RepositoryTable {
  id: string;
  tenant_id: string;
  created_by: string;
  name: string;
  clone_url: string;
  default_branch: string | null;
  package_downloads_allowed: Generated<boolean>;
  revision: Generated<number>;
  created_at: Date;
  updated_at: Date;
}

/** A confirmed command is the only persisted executable authority. */
export interface RepositoryVerifyCommandTable {
  repository_id: string;
  command_id: string;
  purpose: string;
  command: string;
  timeout_ms: number;
  created_at: Date;
  updated_at: Date;
}

/** Untrusted command suggestions awaiting explicit confirmation. */
export interface RepositoryVerifyCommandProposalTable {
  id: string;
  repository_id: string;
  purpose: string;
  command: string;
  source_kind: string;
  source_path: string;
  source_fingerprint: string;
  created_at: Date;
}

/** Durable lifecycle for one registered verification command. */
export interface CommandExecutionTable {
  session_id: string;
  turn_id: string;
  thread_id: string;
  tool_call_id: string;
  tool_name: string;
  repository_id: string;
  repository_revision: number;
  command_id: string;
  command: string;
  cwd: string;
  timeout_ms: number;
  status: string;
  disposition: string | null;
  owner_id: string;
  lease_id: string;
  lease_expires_at: Date;
  started_at: Date;
  completed_at: Date | null;
}

export interface RepositoryWorkspaceVerificationTable {
  repository_id: string;
  workspace_cwd: string;
  mutation_epoch: number;
  lease_owner_id: string | null;
  lease_id: string | null;
  lease_expires_at: Date | null;
  observation_pending: boolean;
  receipt_state_sha256: string | null;
  receipt_command: string | null;
  receipt_created_at: Date | null;
  receipt_result_session_id: string | null;
  receipt_result_turn_id: string | null;
  receipt_result_thread_id: string | null;
  receipt_result_tool_call_id: string | null;
  receipt_result_event_id: string | null;
}

/**
 * Write-heat summary: `turn_thread` is the one deliberately-hot table with its hot
 * columns (`context_ids`, `current_context_usage`) isolated from the pointer-carried
 * big ones (`agent_info`, `checkpoint`); `session`, `turn`, and
 * `thread_capability_state` take small bounded HOT-friendly updates; the two logs
 * are pure insert. Nothing ever rewrites a large value except the array concat
 * itself — the documented, bounded cost of the raw-array model. `model_provider`,
 * `skill`, `sandbox_provider`, `agent`, `mcp_server`, and the two `oauth_*` tables
 * are low-write, low-volume (one row per tenant/resource, or short-lived).
 * `schedule` is low-write; `schedule_run` takes a handful of bounded updates per
 * trigger and is otherwise append-only.
 *
 * Canonical Kysely database.
 */
export interface Database {
  session: SessionTable;
  session_folder: SessionFolderTable;
  space_aggregate: SpaceAggregateTable;
  space: SpaceTable;
  space_revision: SpaceRevisionTable;
  space_folder: SpaceFolderTable;
  space_folder_assignment: SpaceFolderAssignmentTable;
  sentinel_audit: SentinelAuditTable;
  brief_item_completion: BriefItemCompletionTable;
  recall_exclusion: RecallExclusionTable;
  delivery: DeliveryTable;
  delivery_attempt: DeliveryAttemptTable;
  goal: GoalTable;
  goal_step: GoalStepTable;
  goal_evidence: GoalEvidenceTable;
  goal_event: GoalEventTable;
  goal_cycle: GoalCycleTable;
  goal_action: GoalActionTable;
  goal_claim: GoalClaimTable;
  goal_fencing_counter: GoalFencingCounterTable;
  goal_wakeup: GoalWakeupTable;
  reach_settings: ReachSettingsTable;
  person_timezone: PersonTimezoneTable;
  text_contact: TextContactTable;
  phone_call: PhoneCallTable;
  text_send_count: TextSendCountTable;
  text_word: TextWordTable;
  noticing_event: NoticingEventTable;
  noticing_checkpoint: NoticingCheckpointTable;
  reach_lease: ReachLeaseTable;
  push_subscription: PushSubscriptionTable;
  local_user: LocalUserTable;
  telegram_connection: TelegramConnectionTable;
  telegram_pending_reply: TelegramPendingReplyTable;
  telegram_pending_approval: TelegramPendingApprovalTable;
  approval_token: ApprovalTokenTable;
  sentinel_user_settings: SentinelUserSettingsTable;
  implementation_plan_grant: ImplementationPlanGrantTable;
  implementation_plan_dispatch: ImplementationPlanDispatchTable;
  turn: TurnTable;
  turn_thread: TurnThreadTable;
  session_event: SessionEventTable;
  thread_context_log: ThreadContextLogTable;
  thread_capability_state: ThreadCapabilityStateTable;
  model_provider: ModelProviderTable;
  model_privacy_designation: ModelPrivacyDesignationTable;
  skill: SkillTable;
  sandbox_provider: SandboxProviderTable;
  agent: AgentTable;
  schedule: ScheduleTable;
  schedule_run: ScheduleRunTable;
  personalization_profile: PersonalizationProfileTable;
  persona: PersonaTable;
  persona_name_key: PersonaNameKeyTable;
  session_persona: SessionPersonaTable;
  mcp_server: McpServerTable;
  mcp_tool_grant: McpToolGrantTable;
  mcp_connector_read_grant: McpConnectorReadGrantTable;
  google_connection: GoogleConnectionTable;
  google_oauth_pending: GoogleOAuthPendingTable;
  oauth_token: OAuthTokenTable;
  oauth_pending_authorization: OAuthPendingAuthorizationTable;
  repository: RepositoryTable;
  repository_verify_command: RepositoryVerifyCommandTable;
  repository_verify_command_proposal: RepositoryVerifyCommandProposalTable;
  command_execution: CommandExecutionTable;
  repository_workspace_verification: RepositoryWorkspaceVerificationTable;
  artifact_blob: ArtifactBlobTable;
  turn_artifact: TurnArtifactTable;
  chat_image: ChatImageTable;
  approval_dismissal: ApprovalDismissalTable;
  chat_search_document: ChatSearchDocumentTable;
  global_settings: GlobalSettingsTable;
  token_factory_usage: TokenFactoryUsageTable;
  token_factory_model_usage: TokenFactoryModelUsageTable;
  deleted_chat_model_usage: DeletedChatModelUsageTable;
}
