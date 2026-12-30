import type { JsonValue } from '../../core/capabilities/AgentCapability';
import type {
  MCPServerInitInfo,
  ModelMessageEvent,
  ThreadOverwriteContextEvent,
  ToolExecutionStartedEvent,
  ToolResponseEventV2,
  ToolResultDisposition,
} from '../../core/events/schema';
import type { RegisteredCommandExecution } from '../../core/llm/LLMTypes';
import type { ToolCallMemoSnapshot } from '../../core/mcp/executeToolCalls';
import type { ImplementationPlanGrant, ImplementationPlanGrantOwner } from '../../core/mcp/implementationPlanGrant';
import type {
  AgentThreadSnapshot,
  ContextMessage,
  SubAgentCompletionMarker,
} from '../../core/runtime/AgentThread.types';
import type { CurrentContextUsage } from '../../core/runtime/contextUsage';
import type { TaskStateSnapshot } from '../../core/runtime/taskState';
import type { SandboxInfo } from '../../core/sandbox/Sandbox';
import type { SessionFolderRecord } from '../models/SessionFolderRecord';
import type { SessionRecord } from '../models/SessionRecord';
import type { TurnRecord } from '../models/TurnRecord';
import type { PersistedTurnEvent, SessionEventItem, TurnDoneEvent } from '../schemas/events';
import type { TokenPagination } from '../schemas/pagination';
import type { SessionMetadata, SessionMetrics } from '../schemas/session';
import type { TaskChecklist, TaskChecklistItem } from '../schemas/taskChecklist';
import type { CancellationReason, TerminalTurnState } from '../schemas/turn';

/**
 * Caller-supplied fields for creating a session; the store owns timestamps and tip state.
 * `agent` is a discriminated reference | inline binding. A private chat (`is_incognito`) carries
 * its first deletion time; any other chat carries null.
 */
export type CreateSessionInput<TSessionCustom extends object = Record<string, never>> = Pick<
  SessionRecord<TSessionCustom>,
  | 'tenant_id'
  | 'session_id'
  | 'agent'
  | 'created_by_subject'
  | 'external_id'
  | 'metadata'
  | 'source'
  | 'is_incognito'
  | 'private_expires_at'
  | 'privacy_established'
> & {
  custom: TSessionCustom | null;
};

/**
 * PATCH fields for an existing session; `undefined` fields are left unchanged.
 * `agent` may be set only on inline sessions, and only as an inline arm (`{ type: 'inline', spec }`).
 * `metadata` when set fully replaces the stored map (`{}` clears).
 */
export type UpdateSessionInput<TSessionCustom extends object = Record<string, never>> = Pick<
  SessionRecord<TSessionCustom>,
  'tenant_id' | 'session_id'
> & {
  agent: Extract<SessionRecord<TSessionCustom>['agent'], { type: 'inline' }> | undefined;
  title: SessionRecord<TSessionCustom>['title'] | undefined;
  metadata: SessionRecord<TSessionCustom>['metadata'] | undefined;
};

/** One metadata key to set on an existing session, merged atomically by the store. */
export interface MergeSessionMetadataInput {
  tenant_id: string;
  session_id: string;
  key: string;
  value: string;
}

/** Input for {@link ISessionStore.replaceSessionTitleIfCurrent}. */
export interface ReplaceSessionTitleIfCurrentInput {
  tenant_id: string;
  session_id: string;
  /** The title the caller expects the session to still carry. */
  current_title: string;
  /** The title stored when the stored title still equals `current_title`. */
  title: string;
}

/** Archived timestamps and metrics for a session that data import has just replayed. */
export interface StampImportedSessionInput {
  tenant_id: string;
  session_id: string;
  created_at: Date;
  updated_at: Date;
  last_activity_timestamp_ms: number;
  metrics: SessionMetrics;
  /** One entry per replayed turn; each turn must already exist in the session. */
  turns: { turn_id: string; created_at: Date; updated_at: Date }[];
}

export interface GetSessionInput {
  tenant_id: string;
  session_id: string;
}

export interface FindChatsBySandboxIdsInput {
  tenant_id: string;
  /** Sandbox ids exactly as chats record them; pass each form a chat may have stored. */
  sandbox_ids: readonly string[];
}

/** A chat whose latest turn holds one of the asked sandbox ids. */
export interface ChatBySandboxId {
  session_id: string;
  title: string | null;
  created_by_subject_id: string;
  /** True for a private chat, which listings show without its title. */
  is_private: boolean;
  /** The sandbox id as the chat recorded it. */
  sandbox_id: string;
}

export interface GetOwnedIdsInput {
  tenant_id: string;
  ids: readonly string[];
  subject_id: string;
}

export interface GetSessionByExternalIdInput {
  tenant_id: string;
  external_id: string;
}

export interface DeleteSessionInput {
  tenant_id: string;
  session_id: string;
}

export interface SetPrivateExpiryInput {
  tenant_id: string;
  session_id: string;
  private_expires_at: Date;
}

/** Establishes one-way conversation privacy (PRIV-02) on an existing session. */
export interface EstablishSessionPrivacyInput {
  tenant_id: string;
  session_id: string;
}

export interface ListExpiredPrivateSessionsInput {
  /** Private chats whose deletion time is at or before this instant are returned. */
  now: Date;
  limit: number;
}

/** A private chat past its deletion time, named across tenants for the sweep that deletes it. */
export interface ExpiredPrivateSession {
  tenant_id: string;
  session_id: string;
}

export interface ImplementationPlanTurnOwner extends ImplementationPlanGrantOwner {
  turn_id: string;
}

export type ListImplementationPlanGrantsInput = ImplementationPlanGrantOwner;

export interface PersistImplementationPlanGrantInput {
  grant: ImplementationPlanGrant;
  turn_id: string;
}

export interface RevokeImplementationPlanGrantInput extends ImplementationPlanGrantOwner {
  grant_id: string;
}

export type RevokeImplementationPlanGrantResult = { status: 'revoked' } | { status: 'absent' } | { status: 'pending' };

export interface BeginImplementationPlanDispatchInput extends ImplementationPlanTurnOwner {
  grant_id: string;
  checkout_id: string;
  dispatch_id: string;
}

export type BeginImplementationPlanDispatchResult = { status: 'admitted' } | { status: 'blocked' };

export interface CompleteImplementationPlanDispatchInput extends ImplementationPlanTurnOwner {
  grant_id: string;
  dispatch_id: string;
}

export interface GetTaskChecklistInput {
  tenant_id: string;
  session_id: string;
}

export interface ReplaceTaskChecklistInput extends GetTaskChecklistInput {
  expected_revision: number;
  items: TaskChecklistItem[];
}

export interface CreateSessionFolderInput {
  tenant_id: string;
  folder_id: string;
  created_by: string;
  name: string;
}

export interface GetSessionFolderInput {
  tenant_id: string;
  folder_id: string;
  created_by: string;
}

export interface ListSessionFoldersInput {
  tenant_id: string;
  created_by: string;
}

export interface UpdateSessionFolderInput {
  tenant_id: string;
  folder_id: string;
  created_by: string;
  name: string;
}

export interface DeleteSessionFolderInput {
  tenant_id: string;
  folder_id: string;
  created_by: string;
}

/** A card whose request already ended and was cleared. It can never run, so this only hides it. */
export interface ApprovalDismissalRecord {
  thread_id: string;
  tool_call_id: string;
  dismissed_at: string;
}

export interface RecordApprovalDismissalInput extends ApprovalDismissalRecord {
  session_id: string;
}

export interface ListApprovalDismissalsInput {
  session_id: string;
}

export interface SetSessionFolderInput {
  tenant_id: string;
  session_id: string;
  created_by: string;
  folder_id: string | null;
}

export interface ListSessionsInput {
  tenant_id: string;
  limit: number;
  page_token: string | undefined;
  order: 'asc' | 'desc' | undefined;
  /** Inclusive lower bound on `created_at` (instant). */
  start_timestamp: Date | undefined;
  /** Inclusive upper bound on `created_at` (instant). */
  end_timestamp: Date | undefined;
  /** When set, only sessions bound to this named agent id. */
  agent_id: string | undefined;
  /** When set, only sessions filed in this folder. */
  folder_id: string | undefined;
  /** When true, only sessions with no folder. Never combined with `folder_id`. */
  no_folder: boolean;
  /** When set, match creator or named-agent binding. Empty `agent_ids` means creator-only. */
  created_by_or_agent_ids:
    | {
        created_by_subject_id: string;
        agent_ids: readonly string[];
      }
    | undefined;
  /**
   * When set, only sessions whose metadata contains all key/value pairs
   * (exact string equality; extra session keys are allowed).
   * `undefined` means no metadata filter; `{}` matches only sessions with empty metadata.
   */
  metadata: SessionMetadata | undefined;
  /** When set, only sessions whose `source.type` matches. */
  source_type: string | undefined;
  /**
   * When set, only sessions whose `source.id` matches.
   * Requires `source_type`.
   */
  source_id: string | undefined;
  /** When false, private chats (`is_incognito`) are left out. */
  include_private: boolean;
}

/** Turn row fields without assembled snapshot (create input / listTurns). */
export type TurnRecordWithoutSnapshot<TTurnCustom extends object = Record<string, never>> = Omit<
  TurnRecord<TTurnCustom>,
  'snapshot'
>;

/** Thread registration; mutable per-turn data arrives through dedicated createTurn fields. */
export type NewThreadInit = Omit<
  AgentThreadSnapshot,
  'context' | 'current_context_usage' | 'completion' | 'capability_state'
>;

/** Complete canonical tool-call memo for one resulting thread. */
export type ThreadToolCallMemoInit = Pick<AgentThreadSnapshot, 'thread_id' | 'tool_call_memo'>;

/** Complete host-owned task-state scratchpad for one resulting thread. */
export type ThreadTaskStateInit = Pick<AgentThreadSnapshot, 'thread_id' | 'task_state'>;

/** Full post-send capability map for one thread. */
export type ThreadCapabilityStateInit = Pick<AgentThreadSnapshot, 'thread_id' | 'capability_state'>;

/** One drained send() append batch for one thread; writer = the new turn. */
export interface TurnContextAppend {
  thread_id: string;
  context: ContextMessage[];
  current_context_usage: CurrentContextUsage | null;
}

export interface CreateTurnInput<TTurnCustom extends object = Record<string, never>> {
  turn: TurnRecordWithoutSnapshot<TTurnCustom>;
  /** Sandbox identity resolved before thread construction, or null when this turn has none. */
  sandbox_info: SandboxInfo | null;
  /** Complete session-scoped approval grant set after applying this turn's decisions. */
  approval_grants: string[];
  /** Complete session-scoped browser refusal set after applying this turn's decisions. */
  approval_refusals: string[];
  /** Approval continuations must consume the current session tip exactly once. */
  require_previous_turn_is_tip: boolean;
  /**
   * Previous-turn threads that remain live in the new snapshot. The store
   * validates this as a subset of the actual predecessor and carries only
   * these rows forward; omitted terminal children remain in historical turns.
   */
  retained_previous_thread_ids: string[];
  /** Threads absent on the previous turn (turn 1: the root thread; else empty). */
  new_threads: NewThreadInit[];
  /**
   * All new messages, for new and carried-forward threads alike — collected by
   * draining orchestrator.send() BEFORE this call. Draining without persisting is
   * safe: send() mutates only in-memory threads, and if createTurn fails the whole
   * in-memory state (orchestrator, threads, resolver) is discarded — so either this
   * turn commits atomically with its appends, or nothing was persisted at all.
   */
  new_context_appends: TurnContextAppend[];
  /**
   * Complete post-send capability maps: exactly one entry per turn thread.
   * Authoritative for this turn; the store does not carry capability rows forward.
   */
  capability_states: ThreadCapabilityStateInit[];
  /** Complete canonical tool-call memos for all resulting threads. */
  tool_call_memos: ThreadToolCallMemoInit[];
  /** Complete host-owned task-state scratchpads for all resulting threads. */
  task_states: ThreadTaskStateInit[];
  /** Set only if session.title is NULL (first write wins). */
  update_session_title_if_not_exist: string | null;
}

export interface FreezeAndGetTurnInput {
  session_id: string;
  turn_id: string;
  /**
   * T5 compatibility field. When supplied, it must match the reason in the
   * cancelled event state. T7 callers may derive the reason from that state.
   */
  reason?: CancellationReason;
  /** Caller-built cancelled turn.done event with a handoff; its state is persisted atomically and verbatim. */
  turn_done_event: TurnDoneEvent;
}

export interface GetTurnInput {
  session_id: string;
  turn_id: string;
}

export interface ListTurnsInput {
  session_id: string;
  limit: number;
  page_token: string | undefined;
}

export interface UpdateTurnStateInput {
  session_id: string;
  turn_id: string;
  state: TerminalTurnState;
  /** Caller-built turn.done; written atomically with the state flip in the same tx. */
  turn_done_event: PersistedTurnEvent;
}

export interface AppendToEventsInput {
  session_id: string;
  turn_id: string;
  events: PersistedTurnEvent[];
}

export interface CommandExecutionRecord extends RegisteredCommandExecution {
  session_id: string;
  turn_id: string;
  thread_id: string;
  tool_call_id: string;
  tool_name: string;
  status: 'running' | 'terminal';
  disposition: ToolResultDisposition | null;
  owner_id: string;
  lease_id: string;
  lease_expires_at: Date;
  started_at: Date;
  completed_at: Date | null;
}

export interface AppendCommandExecutionStartedInput {
  session_id: string;
  turn_id: string;
  event: ToolExecutionStartedEvent & { command_execution: RegisteredCommandExecution };
  ownership: {
    owner_id: string;
    lease_id: string;
    lease_expires_at: Date;
  };
}

export interface AppendCommandExecutionResultInput {
  session_id: string;
  turn_id: string;
  event: ToolResponseEventV2;
  lease_id: string;
}

export interface RenewCommandExecutionLeaseInput {
  session_id: string;
  turn_id: string;
  thread_id: string;
  tool_call_id: string;
  lease_id: string;
  lease_expires_at: Date;
}

export interface GetCommandExecutionInput {
  session_id: string;
  turn_id: string;
  thread_id: string;
  tool_call_id: string;
}

export interface RecoverRunningCommandExecutionsInput {
  completed_at: Date;
  owner_ids: readonly string[] | null;
  require_expired_lease: boolean;
}

export interface AddThreadsInput {
  session_id: string;
  turn_id: string;
  threads: AgentThreadSnapshot[];
}

/** Atomically records child snapshots with their corresponding thread-created events. */
export interface AddThreadsAndAppendEventsInput extends AddThreadsInput {
  events: PersistedTurnEvent[];
}

export interface RemoveThreadsInput {
  session_id: string;
  turn_id: string;
  thread_ids: string[];
}

export interface AppendToThreadContextInput {
  session_id: string;
  turn_id: string;
  thread_id: string;
  context: ContextMessage[];
  current_context_usage: CurrentContextUsage | null;
  completion: SubAgentCompletionMarker | null;
  tool_call_memo: ToolCallMemoSnapshot | undefined;
  /** Host-owned task-state snapshot; undefined leaves the persisted state untouched. */
  task_state: TaskStateSnapshot | undefined;
}

/**
 * A thread context append bundled with the output events it publishes, where
 * the events carry the thread's final answer. See commitThreadAnswer.
 */
export interface CommitThreadAnswerInput extends AppendToThreadContextInput {
  events: PersistedTurnEvent[];
  /**
   * The accepted answer's content in the durable form the caller's context
   * sanitizer produced, when that form goes beyond the canonical durable
   * form (citation markers removed, line ends trimmed). The caller derives
   * it by running its own sanitizer over the accepted answer, never by
   * restating the stored context. Null when the caller applied no sanitizer,
   * or one whose output is the canonical form.
   */
  durable_answer_content: ModelMessageEvent['content'] | null;
}

export interface OverwriteThreadContextInput {
  session_id: string;
  turn_id: string;
  event: ThreadOverwriteContextEvent;
}

export interface PatchMCPServersInput {
  session_id: string;
  turn_id: string;
  mcp_servers: MCPServerInitInfo[];
}

export interface PatchSandboxInfoInput {
  session_id: string;
  turn_id: string;
  sandbox_info: SandboxInfo;
}

export interface PatchThreadCapabilityStateInput {
  session_id: string;
  turn_id: string;
  thread_id: string;
  key: string;
  state: JsonValue;
}

export interface ListTurnEventsInput {
  session_id: string;
  turn_id: string;
  limit: number;
  page_token: string | undefined;
  order: 'asc' | 'desc' | undefined;
}

export interface ListSessionEventsInput {
  session_id: string;
  limit: number;
  page_token: string | undefined;
  last_turn_id: string | undefined;
  /** Event `type` values to keep; `undefined` keeps every type and an empty list keeps none. */
  types: readonly PersistedTurnEvent['type'][] | undefined;
  /** Exclusive lower bound on `event.id`, so a caller can fetch only events newer than one it has seen. */
  after_event_id: string | undefined;
}

/** One searchable piece of a finished turn: words the person typed, or the assistant's final reply. */
export interface ChatSearchDocument {
  /** Stable within the turn; the caller keys it to the message it came from, so a re-index replaces it. */
  message_id: string;
  role: 'user' | 'assistant';
  text: string;
  /** When the message was written: the turn's start for the person's words, its end for the reply. */
  created_at: Date;
}

export interface IndexChatMessagesInput {
  tenant_id: string;
  session_id: string;
  turn_id: string;
  /** The persona the turn ran under, or `null` for the main assistant. Search scopes by it. */
  persona_id: string | null;
  /** The turn's complete document set; the rows stored for the turn are replaced by it. */
  documents: readonly ChatSearchDocument[];
}

/**
 * Whose persona chats a search may return. Messages written with no persona always count.
 * 'only' limits persona messages to the listed ids, for an assistant reading another persona's
 * chats; 'all' returns every persona's, for the person searching their own chat list.
 */
export type ChatSearchPersonaScope =
  { kind: 'all' } | { kind: 'only'; persona_ids: readonly string[]; include_main_assistant: boolean };

export interface SearchChatHistoryInput {
  tenant_id: string;
  /** Free text; a chat matches when one of its indexed messages holds every query word (see chatSearchText). */
  query: string;
  /** Only chats this subject created are searched. */
  created_by_subject_id: string;
  /** Which personas' messages may be returned. */
  personas: ChatSearchPersonaScope;
  /** The chat the search runs from; never among the hits. `null` excludes nothing. */
  exclude_session_id: string | null;
  /** Inclusive lower bound on the matched message's time; `null` is unbounded. */
  from: Date | null;
  /** Exclusive upper bound on the matched message's time; `null` is unbounded. */
  to: Date | null;
  /** Most hits to return; at most one hit per chat. */
  limit: number;
}

export interface ClearChatSearchIndexInput {
  tenant_id: string;
  /** Every indexed message of the chats this subject created is removed. */
  created_by_subject_id: string;
}

export interface ChatSearchHit {
  session_id: string;
  title: string | null;
  /** When the chat was created. */
  created_at: Date;
  /** Excerpt of the chat's best-matching message, at most 300 characters. */
  snippet: string;
  /** When the matched message was written. */
  matched_at: Date;
}

/**
 * Session/turn persistence contract. Pure durability: no streaming, SSE, or
 * subscription members. Callers authorize the parent session before using
 * turn-scoped operations, which rely on globally unique session_id values.
 * Capability maps are initialized atomically by createTurn and subsequently
 * updated through patchThreadCapabilityState. Agent binding is session-scoped
 * as a discriminated `agent` (ref | value); named agents are not hydrated on read.
 */
export interface ISessionStore<
  TSessionCustom extends object = Record<string, never>,
  TTurnCustom extends object = Record<string, never>,
> {
  /**
   * Persists a discriminated `agent` (ref | value). SQL backends may flatten to columns.
   * `session_id` is globally unique across tenants.
   * Persists caller-supplied `created_by_subject` (immutable after create).
   * Sets `last_activity_timestamp_ms` (= now) on create.
   * `is_incognito` is fixed here for the session's life. A private chat must carry a
   * `private_expires_at` and any other chat must carry null, or the create rejects with
   * `SessionStoreInvariantError` and writes nothing.
   */
  createSession(input: CreateSessionInput<TSessionCustom>): Promise<void>;

  /**
   * Import-only. Overwrites the clock-stamped fields that createSession,
   * createTurn and the turn-state writes set to "now" (session and turn
   * `created_at` / `updated_at`, `last_activity_timestamp_ms`, `metrics`) with
   * the archived values, so a restored chat keeps its original dates and
   * totals. Bypasses the terminal-turn fence; nothing else calls it.
   * Missing session or turn rejects with the matching not-found error and
   * writes nothing.
   */
  stampImportedSession(input: StampImportedSessionInput): Promise<void>;

  /** Permanently removes a session and all related data; missing sessions are a no-op. */
  deleteSession(input: DeleteSessionInput): Promise<void>;

  /**
   * Moves a private chat's deletion time. A chat that is not private rejects with
   * `SessionStoreInvariantError`; a missing one with `SessionNotFoundError`. Not session activity:
   * `updated_at` and `last_activity_timestamp_ms` are left alone.
   */
  setPrivateExpiry(input: SetPrivateExpiryInput): Promise<void>;

  /**
   * Establishes one-way conversation privacy: flips `privacy_established`
   * false→true and never back (PRIV-02). Idempotent: an already-established
   * session returns unchanged. A missing session rejects with
   * `SessionNotFoundError`. Returns the session as stored after the call.
   * Not session activity: `updated_at` and `last_activity_timestamp_ms` are
   * left alone.
   */
  establishSessionPrivacy(input: EstablishSessionPrivacyInput): Promise<SessionRecord<TSessionCustom>>;

  /**
   * Private chats in every tenant whose deletion time is at or before `now`, soonest first,
   * at most `limit`. Read path: nothing is changed.
   */
  listExpiredPrivateSessions(input: ListExpiredPrivateSessionsInput): Promise<ExpiredPrivateSession[]>;

  /**
   * Replaces one turn's rows in the past-chat search index with `documents`. The index is
   * derived data: it is never exported, and after an import it is rebuilt by indexing the
   * restored turns again. Indexing a session that does not exist is a no-op, so a chat
   * deleted while its turn was finishing leaves nothing behind.
   */
  indexChatMessages(input: IndexChatMessagesInput): Promise<void>;

  /**
   * Word search over the indexed messages of the chats `created_by_subject_id` created in the
   * tenant, limited to the personas `personas` allows. At most one hit per chat, its newest
   * matching message; chats with the newest match come first, ties by session id. `from` / `to`
   * bound the matched message's time. A query with no searchable words matches nothing.
   */
  searchChatHistory(input: SearchChatHistoryInput): Promise<ChatSearchHit[]>;

  /** Removes every indexed message of the chats the subject created in the tenant. */
  clearChatSearchIndex(input: ClearChatSearchIndexInput): Promise<void>;

  /** Lists active grants for the owner-scoped session and its current repository binding, including between turns. */
  listImplementationPlanGrants(input: ListImplementationPlanGrantsInput): Promise<ImplementationPlanGrant[]>;

  /** Durably activates an integrity-checked grant from the owner-scoped current running turn. */
  persistImplementationPlanGrant(input: PersistImplementationPlanGrantInput): Promise<void>;

  /**
   * Owner-scoped revocation remains available between turns and linearizes when
   * the durable grant row is marked revoked. `revoked`
   * means no admitted dispatch can still begin; `pending` means an invocation had
   * already crossed the durable dispatch boundary and has not acknowledged a
   * terminal provider outcome yet. Both states block every future admission.
   */
  revokeImplementationPlanGrant(
    input: RevokeImplementationPlanGrantInput,
  ): Promise<RevokeImplementationPlanGrantResult>;

  /**
   * Atomically checks owner, current running turn, active grant, and checkout,
   * then inserts the turn-scoped unique dispatch reservation. The commit is
   * the dispatch linearization point; provider execution may begin only after
   * `admitted`.
   */
  beginImplementationPlanDispatch(
    input: BeginImplementationPlanDispatchInput,
  ): Promise<BeginImplementationPlanDispatchResult>;

  /** Durably acknowledges that a reserved requested provider invocation reached a terminal outcome. */
  completeImplementationPlanDispatch(input: CompleteImplementationPlanDispatchInput): Promise<void>;

  /**
   * Returns the session as stored (ref agents are not hydrated to a value).
   * Does **not** bump `last_activity_timestamp_ms` (read path).
   */
  getSession(input: GetSessionInput): Promise<SessionRecord<TSessionCustom> | undefined>;

  /** Returns the session-owned checklist or rejects when the tenant/session is absent. */
  getTaskChecklist(input: GetTaskChecklistInput): Promise<TaskChecklist>;

  /** Replaces the complete checklist atomically; the store owns the next revision. */
  replaceTaskChecklist(input: ReplaceTaskChecklistInput): Promise<TaskChecklist>;

  /**
   * Session ids among `ids` owned by `subject_id`. Empty `ids` → `[]`.
   * Does **not** bump `last_activity_timestamp_ms`.
   */
  getOwnedIds(input: GetOwnedIdsInput): Promise<readonly string[]>;

  /**
   * Chats in the tenant whose latest turn recorded one of `sandbox_ids`, in one read. Empty `sandbox_ids` → `[]`.
   * Does **not** bump `last_activity_timestamp_ms`.
   */
  findChatsBySandboxIds(input: FindChatsBySandboxIdsInput): Promise<readonly ChatBySandboxId[]>;

  /**
   * Lookup by tenant-scoped `external_id`. Missing or null external ids are not found.
   * Does **not** bump `last_activity_timestamp_ms` (read path).
   */
  getSessionByExternalId(input: GetSessionByExternalIdInput): Promise<SessionRecord<TSessionCustom> | undefined>;

  /**
   * PATCH semantics — update only the provided fields:
   * - agent: replace inline binding (inline sessions only; reference → invariant error).
   * - title: set/replace the session title.
   * - metadata: full replace of the caller-owned string map when set.
   * Bumps `last_activity_timestamp_ms` (= now) in the same update.
   */
  updateSession(input: UpdateSessionInput<TSessionCustom>): Promise<void>;

  /**
   * Sets one metadata key atomically, leaving every other key as it is: the merge
   * happens inside the store's update, never as a caller read-modify-write, so a
   * concurrent session update cannot be clobbered or silently lose keys.
   * Throws `SessionNotFoundError` when the session is absent.
   * Bumps `last_activity_timestamp_ms` (= now) in the same update, like `updateSession`.
   */
  mergeSessionMetadata(input: MergeSessionMetadataInput): Promise<void>;

  /**
   * Atomically replaces the session title only when the stored title still equals
   * `current_title`; returns whether the replacement happened. A title that no longer
   * matches (a rename landed first, or the session is gone) is left untouched and the
   * call resolves `false` rather than throwing for a missing session. Bumps
   * `updated_at`; does **not** bump `last_activity_timestamp_ms`, because the caller is
   * background work, not chat activity.
   */
  replaceSessionTitleIfCurrent(input: ReplaceSessionTitleIfCurrentInput): Promise<boolean>;

  /** Creates an owner-scoped folder. The caller supplies its globally unique id. */
  createSessionFolder(input: CreateSessionFolderInput): Promise<SessionFolderRecord>;

  /** Returns a folder only when it belongs to the supplied owner. */
  getSessionFolder(input: GetSessionFolderInput): Promise<SessionFolderRecord | undefined>;

  /** Lists one owner's folders alphabetically. */
  listSessionFolders(input: ListSessionFoldersInput): Promise<SessionFolderRecord[]>;

  /** Renames an owner-scoped folder, returning undefined when it is absent or belongs to another owner. */
  updateSessionFolder(input: UpdateSessionFolderInput): Promise<SessionFolderRecord | undefined>;

  /** Deletes an owner-scoped folder. Assigned sessions become unassigned through the database FK. */
  deleteSessionFolder(input: DeleteSessionFolderInput): Promise<void>;

  /**
   * Assigns or unassigns one owner-scoped folder. The session and non-null folder
   * must both belong to `created_by`. This does not change either session activity timestamp.
   */
  setSessionFolder(input: SetSessionFolderInput): Promise<void>;

  /**
   * Paginated list of the tenant's sessions ordered by `updated_at`
   * (`order` defaults to `desc`, `session_id` tie-break). `page_token` is a
   * keyset cursor on `(updated_at, session_id)`. `start_timestamp` /
   * `end_timestamp` are inclusive instant bounds on `created_at`. Optional
   * `agent_id` filters ref-bound sessions. `created_by_or_agent_ids` matches
   * rows created by its subject OR bound to one of its agent ids; optional
   * `source_type` / `source_id` filter by JSON `source` (expression-indexed,
   * no scalar columns). Private chats are returned only with `include_private`.
   * Does **not** bump `last_activity_timestamp_ms` (read path).
   */
  listSessions(
    input: ListSessionsInput,
  ): Promise<{ data: SessionRecord<TSessionCustom>[]; pagination: TokenPagination }>;

  /**
   * Creates the turn AND advances `session.last_turn_id`. Context merging is the
   * store's responsibility: `new_context_appends` and `new_threads` are applied
   * on top of `retained_previous_thread_ids` from the previous turn's snapshot
   * when `turn.previous_turn_id` is set. Omitted predecessor threads remain in
   * history and are not revived in the new snapshot.
   * `capability_states` is the complete authoritative map for every resulting
   * thread and is persisted directly without store-side carry-forward.
   *
   * Atomicity (store contract): insert turn + set `last_turn_id` (+ session
   * turn-list append if the backend has one) MUST be one atomic unit per
   * session. Concurrent createTurn on the same session must not drop a turn
   * row or leave `last_turn_id` pointing at a turn that was never created.
   * The implementation supplies the mechanism (session lock, row lock/tx, …).
   *
   * Also bumps `session.last_activity_timestamp_ms` and increments
   * `session.metrics.total_turns` in that same atomic unit.
   *
   * One reply at a time: while the session's tip is `running`, reject with
   * `PreviousTurnRunningError` naming the tip, whatever `previous_turn_id` is.
   * Only a Cancel or the turn's own end frees the chat. Of two concurrent
   * creates on one session, only the first commits.
   *
   * Fork semantics for `turn.previous_turn_id`:
   * - `null` — new root turn (no parent).
   * - string — fork/chain from that turn when it exists. Tip-equality is NOT
   *   required. Unknown id is allowed (relaxed) and treated as no inheritance.
   *   If that turn exists and is still `running`, reject the same way.
   * `last_turn_id` always advances to the new turn in the same atomic unit.
   *
   * `update_session_title_if_not_exist`: when set AND `session.title` is
   * unset/null, set it in the same atomic unit; an existing title is NEVER
   * overwritten (first write wins). The caller derives the value; the store
   * only conditionally sets it.
   */
  createTurn(input: CreateTurnInput<TTurnCustom>): Promise<void>;

  /**
   * One tx: (a) conditionally cancel a running turn with `reason`; (b) if it
   * did cancel, insert the caller-built `turn_done_event` and fold cost/duration
   * into `session.metrics` — already-terminal turns skip the event insert and
   * the metrics fold; (c) close any still-running registered command records as
   * `outcome_unknown`; (d) return the now-immutable turn record.
   * Missing turn → {@link TurnNotFoundError}.
   */
  freezeAndGetTurn(input: FreezeAndGetTurnInput): Promise<TurnRecord<TTurnCustom>>;

  /** Returns the turn record, or undefined if not found in this session. */
  getTurn(input: GetTurnInput): Promise<TurnRecord<TTurnCustom> | undefined>;

  /** Paginated list of turn rows (no snapshot); use getTurn for assembled snapshot. */
  listTurns(
    input: ListTurnsInput,
  ): Promise<{ data: TurnRecordWithoutSnapshot<TTurnCustom>[]; pagination: TokenPagination }>;

  /**
   * Writes the terminal state and `turn_done_event` atomically. Store contract —
   * **first terminal write wins**:
   * - Allowed: `running` → `done` | `cancelled` | `error`.
   * - Rejected with **409** (or equivalent conflict): any write when status is already
   *   terminal — including done→cancelled, cancelled→done, error→*, terminal→running.
   * - Missing turn → 404 / not-found.
   *
   * Check under the same concurrency control as other turn mutations (lock/CAS) —
   * not a racy read-then-write outside the critical section.
   * The same atomic unit closes any still-running registered command records for
   * this turn as `outcome_unknown`; a terminal turn never retains a running command.
   * The winning write also folds cost/duration into `session.metrics`.
   */
  updateTurnState(input: UpdateTurnStateInput): Promise<void>;

  /**
   * Durable event log for the turn. MUST include lifecycle rows: a
   * `TurnCreatedEvent` at the start of the stream and a terminal `TurnDoneEvent`
   * (or its cancelled/error shape) at the end. Every turn written through this
   * API persists lifecycle in the stream — implementations never synthesize
   * missing created/done rows on read. Every event MUST carry `id` and
   * `created_at`; `id` is a monotonic ULID and is the primary within-turn sort
   * key. `created_at` records event creation time but is not the order key.
   */
  appendToEvents(input: AppendToEventsInput): Promise<void>;

  /** Atomically writes the public start event and its durable registered-command record. */
  appendCommandExecutionStarted(input: AppendCommandExecutionStartedInput): Promise<void>;

  /** Atomically writes a terminal tool result and closes its durable registered-command record. */
  appendCommandExecutionResult(input: AppendCommandExecutionResultInput): Promise<void>;

  /** Extends only the matching running ownership lease; false means ownership was lost. */
  renewCommandExecutionLease(input: RenewCommandExecutionLeaseInput): Promise<boolean>;

  getCommandExecution(input: GetCommandExecutionInput): Promise<CommandExecutionRecord | undefined>;

  /** Distinct durable owners with a registered command still marked running. */
  listRunningCommandExecutionOwnerIds(): Promise<string[]>;

  /** Fails closed selected records left running by a prior process; providers cannot be reattached. */
  recoverRunningCommandExecutions(input: RecoverRunningCommandExecutionsInput): Promise<number>;

  /**
   * Records that a card whose request ended was cleared. Nothing runs and no turn is created.
   * Recording the same thread and tool call again keeps the first record.
   */
  recordApprovalDismissal(input: RecordApprovalDismissalInput): Promise<void>;

  /** Every dismissal recorded for the session, so a reload does not show cleared cards again. */
  listApprovalDismissals(input: ListApprovalDismissalsInput): Promise<ApprovalDismissalRecord[]>;

  /** Adds thread snapshots to the turn (sub-agent spawns). */
  addThreads(input: AddThreadsInput): Promise<void>;

  /** Atomically adds child snapshots and their durable thread-created events. */
  addThreadsAndAppendEvents(input: AddThreadsAndAppendEventsInput): Promise<void>;

  /** Removes threads from the turn by id. */
  removeThreads(input: RemoveThreadsInput): Promise<void>;

  /** Appends messages to a thread's context; optionally updates usage / completion marker. */
  appendToThreadContext(input: AppendToThreadContextInput): Promise<void>;

  /**
   * Commits a thread's accepted answer: the context append and its output
   * events land as one transaction, so a crash can never persist one without
   * the other. Store contract, **first final wins**, mirroring the terminal
   * state rule on updateTurnState:
   * - The events carry exactly one final model message for the thread (a
   *   model message with no tool calls); that message is the turn's accepted
   *   answer for the thread.
   * - Repeating the same commit (same answer event, same content) returns
   *   success and writes nothing twice, even after the turn has gone
   *   terminal: a caller whose acknowledgment was lost can retry safely.
   * - A commit carrying a different answer for the same turn and thread, or
   *   the same answer event id with different content, is rejected with
   *   TurnAnswerConflictError and leaves the accepted answer intact.
   * - A single commit whose events carry more than one final model message
   *   for the thread is rejected with SessionStoreInvariantError and writes
   *   nothing: one commit accepts exactly one answer, never a batch of them.
   * - The stored context in the same commit must agree with that answer: it
   *   may carry at most one assistant answer message, and when it carries
   *   one, that message must be the accepted answer (same content, and no
   *   tool calls, since a message with tool calls is an intermediate step),
   *   or the answer in its durable form: the canonical form with citation
   *   markers removed and line ends trimmed, or the form the caller declares
   *   in durable_answer_content when its context sanitizer produced one.
   *   A commit whose context carries two assistant answers, or one that
   *   matches none of those forms, is rejected with
   *   SessionStoreInvariantError and writes nothing. Other messages in the
   *   context, such as tool results, are not answers and are stored as
   *   they are.
   * - A first commit for a missing turn is rejected as not found, and for a
   *   turn that is no longer running as not running, under the same
   *   concurrency control as the write itself, never as a racy read-then-write
   *   outside the critical section.
   */
  commitThreadAnswer(input: CommitThreadAnswerInput): Promise<void>;

  /** Replaces a thread's context wholesale (context-overwrite event). */
  overwriteThreadContext(input: OverwriteThreadContextInput): Promise<void>;

  /** Patches the turn snapshot's MCP server init info (by source id). */
  patchMCPServers(input: PatchMCPServersInput): Promise<void>;

  /** Patches the turn snapshot's sandbox info (id for cross-turn reattach). */
  patchSandboxInfo(input: PatchSandboxInfoInput): Promise<void>;

  /** Generic capability KV — store has zero Plan/feature knowledge. */
  patchThreadCapabilityState(input: PatchThreadCapabilityStateInput): Promise<void>;

  /** Paginated read ordered lexically by monotonic `event.id` (asc default). */
  listTurnEvents(input: ListTurnEventsInput): Promise<{
    data: PersistedTurnEvent[];
    pagination: TokenPagination;
  }>;

  /**
   * Paginated session-wide feed of persisted events across turns, including
   * turn.created / turn.done lifecycle rows. Reads only — never synthesizes.
   *
   * Includes events from **running** turns (the HTTP layer may 409 separately;
   * that is not store semantics). Ordering: newest turn first, then monotonic
   * `event.id` descending within each turn. `last_turn_id` anchors the window
   * to that turn plus its ancestors; when omitted, the session's current
   * `last_turn_id` selects the active branch. Continuation page tokens are
   * keyset cursors that encode that anchor and take precedence over
   * `last_turn_id`, so later session activity cannot move an in-progress
   * pagination walk to another branch, nor repeat or skip rows on it.
   * `types` and `after_event_id` filter every page and are not encoded in the
   * token, so callers resend them with each continuation.
   * `ancestor_ids` may include only the previous N ancestors and need not reach
   * the root — implementations must spill through older turns' own
   * `ancestor_ids` when needed. Sibling branches from forks are excluded.
   */
  listSessionEvents(input: ListSessionEventsInput): Promise<{
    data: SessionEventItem[];
    pagination: TokenPagination;
  }>;
}
