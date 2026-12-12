import {
  AgentSpecSchema,
  type AgentSpec,
  type SessionMetadata,
  type TurnInputItem,
  type TurnState,
} from '@truefoundry/trueforge-core/agent-session';
import type { SessionFolderRecord } from '@truefoundry/trueforge-core/agent-session/models/SessionFolderRecord';
import type { SessionRecord } from '@truefoundry/trueforge-core/agent-session/models/SessionRecord';
import type { TurnRecord } from '@truefoundry/trueforge-core/agent-session/models/TurnRecord';
import type { PersistedTurnEvent, SessionEventItem } from '@truefoundry/trueforge-core/agent-session/schemas/events';
import type { TokenPagination } from '@truefoundry/trueforge-core/agent-session/schemas/pagination';
import type { TaskChecklist } from '@truefoundry/trueforge-core/agent-session/schemas/taskChecklist';
import { emptyTaskChecklist } from '@truefoundry/trueforge-core/agent-session/schemas/taskChecklist';
import type {
  AddThreadsAndAppendEventsInput,
  AddThreadsInput,
  AppendCommandExecutionResultInput,
  AppendCommandExecutionStartedInput,
  AppendToEventsInput,
  AppendToThreadContextInput,
  ApprovalDismissalRecord,
  BeginImplementationPlanDispatchInput,
  BeginImplementationPlanDispatchResult,
  ChatBySandboxId,
  ChatSearchHit,
  ClearChatSearchIndexInput,
  CommandExecutionRecord,
  CompleteImplementationPlanDispatchInput,
  CreateSessionFolderInput,
  CreateSessionInput,
  CreateTurnInput,
  DeleteSessionFolderInput,
  DeleteSessionInput,
  EstablishSessionPrivacyInput,
  ExpiredPrivateSession,
  FindChatsBySandboxIdsInput,
  FreezeAndGetTurnInput,
  GetCommandExecutionInput,
  GetOwnedIdsInput,
  GetSessionByExternalIdInput,
  GetSessionFolderInput,
  GetSessionInput,
  GetTaskChecklistInput,
  GetTurnInput,
  ISessionStore,
  IndexChatMessagesInput,
  ListApprovalDismissalsInput,
  ListExpiredPrivateSessionsInput,
  ListImplementationPlanGrantsInput,
  ListSessionEventsInput,
  ListSessionFoldersInput,
  ListSessionsInput,
  ListTurnEventsInput,
  ListTurnsInput,
  MergeSessionMetadataInput,
  OverwriteThreadContextInput,
  PatchMCPServersInput,
  PatchSandboxInfoInput,
  PatchThreadCapabilityStateInput,
  PersistImplementationPlanGrantInput,
  RecordApprovalDismissalInput,
  RecoverRunningCommandExecutionsInput,
  RemoveThreadsInput,
  RenewCommandExecutionLeaseInput,
  ReplaceSessionTitleIfCurrentInput,
  ReplaceTaskChecklistInput,
  RevokeImplementationPlanGrantInput,
  RevokeImplementationPlanGrantResult,
  SearchChatHistoryInput,
  SetPrivateExpiryInput,
  SetSessionFolderInput,
  StampImportedSessionInput,
  TurnRecordWithoutSnapshot,
  UpdateSessionFolderInput,
  UpdateSessionInput,
  UpdateTurnStateInput,
} from '@truefoundry/trueforge-core/agent-session/store/ISessionStore';
import {
  decodeOffsetPageToken,
  encodeOffsetPageToken,
} from '@truefoundry/trueforge-core/agent-session/store/OffsetPageToken';
import type { AgentInfo, ContextMessage, ImplementationPlanGrant, JsonValue } from '@truefoundry/trueforge-core/core';
import type { CurrentContextUsage } from '@truefoundry/trueforge-core/core/runtime/contextUsage';
import { sql, type Kysely } from 'kysely';
import type { ImportSessionRequest } from '../../../schemas/agentImport';
import type { AppendPassthroughEventsInput, ICompletedTurnEventStore } from '../../completedTurnEvents';
import type { SessionCustom, TurnCustom } from '../../sessionCustom';
import { json, jsonUnknown } from '../sqlExpressions';
import type { Database, TurnCheckpoint, TurnThreadCheckpoint } from '../types';
import {
  listApprovalDismissals as listApprovalDismissalsQuery,
  recordApprovalDismissal as recordApprovalDismissalQuery,
} from './queries/approvalDismissals';
import { patchThreadCapabilityState as patchThreadCapabilityStateQuery } from './queries/capabilities';
import {
  clearChatSearchIndex as clearChatSearchIndexQuery,
  indexChatMessages as indexChatMessagesQuery,
  searchChatHistory as searchChatHistoryQuery,
} from './queries/chatSearch';
import {
  appendCommandExecutionResult as appendCommandExecutionResultQuery,
  appendCommandExecutionStarted as appendCommandExecutionStartedQuery,
  getCommandExecution as getCommandExecutionQuery,
  listRunningCommandExecutionOwnerIds as listRunningCommandExecutionOwnerIdsQuery,
  recoverRunningCommandExecutions as recoverRunningCommandExecutionsQuery,
  renewCommandExecutionLease as renewCommandExecutionLeaseQuery,
} from './queries/commandExecutions';
import {
  appendEventsToDoneTurn as appendEventsToDoneTurnQuery,
  appendToEvents as appendToEventsQuery,
  listSessionEvents as listSessionEventsQuery,
  listTurnEvents as listTurnEventsQuery,
} from './queries/events';
import {
  beginImplementationPlanDispatch as beginImplementationPlanDispatchQuery,
  completeImplementationPlanDispatch as completeImplementationPlanDispatchQuery,
  listImplementationPlanGrants as listImplementationPlanGrantsQuery,
  persistImplementationPlanGrant as persistImplementationPlanGrantQuery,
  revokeImplementationPlanGrant as revokeImplementationPlanGrantQuery,
} from './queries/implementationPlanGrants';
import {
  createSessionFolder as createSessionFolderQuery,
  deleteSessionFolder as deleteSessionFolderQuery,
  getSessionFolder as getSessionFolderQuery,
  listSessionFolders as listSessionFoldersQuery,
  setSessionFolder as setSessionFolderQuery,
  updateSessionFolder as updateSessionFolderQuery,
} from './queries/sessionFolders';
import {
  createSession as createSessionQuery,
  deleteSession as deleteSessionQuery,
  establishSessionPrivacy as establishSessionPrivacyQuery,
  findChatsBySandboxIds as findChatsBySandboxIdsQuery,
  getOwnedIds as getOwnedIdsQuery,
  getSessionByExternalId as getSessionByExternalIdQuery,
  getSession as getSessionQuery,
  listExpiredPrivateSessions as listExpiredPrivateSessionsQuery,
  listSessions as listSessionsQuery,
  mergeSessionMetadata as mergeSessionMetadataQuery,
  replaceSessionTitleIfCurrent as replaceSessionTitleIfCurrentQuery,
  setPrivateExpiry as setPrivateExpiryQuery,
  stampImportedSession as stampImportedSessionQuery,
  updateSession as updateSessionQuery,
} from './queries/sessions';
import {
  getTaskChecklist as getTaskChecklistQuery,
  replaceTaskChecklist as replaceTaskChecklistQuery,
} from './queries/taskChecklist';
import {
  addThreadsAndAppendEvents as addThreadsAndAppendEventsQuery,
  addThreads as addThreadsQuery,
  appendToThreadContext as appendToThreadContextQuery,
  overwriteThreadContext as overwriteThreadContextQuery,
  patchMCPServers as patchMCPServersQuery,
  patchSandboxInfo as patchSandboxInfoQuery,
  removeThreads as removeThreadsQuery,
} from './queries/threads';
import type { NewThreadRegistration } from './queries/turns';
import {
  createTurn as createTurnQuery,
  freezeAndGetTurn as freezeAndGetTurnQuery,
  getTurn as getTurnQuery,
  listTurns as listTurnsQuery,
  updateTurnState as updateTurnStateQuery,
} from './queries/turns';

/** Prefix on session.agent_id when the SF agent is not yet imported locally. */
const IMPORT_UNRESOLVED_AGENT_ID_PREFIX = 'tfy-import:';

/** Client/data rejection for session import — map to HTTP 4xx (not retryable). */
export class SessionImportValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SessionImportValidationError';
  }
}

/**
 * ## Design: append-only context log + per-turn id arrays
 *
 * Message bodies live in `thread_context_log`, append-only, written exactly
 * once; ids are store-assigned (`append_id` identity — the delta createTurn
 * interface tells the store what's new, so identity needs no hashing).
 * A turn's context per thread is `turn_thread.context_ids` — the explicit
 * ordered array of log ids. Turns share no mutable structure: linear
 * continuation and fork are the same pointer-copy (`parent_array || new_ids`),
 * overwrite replaces the array, and a still-running ancestor's late appends
 * touch only its OWN rows — structural leaks are impossible by construction.
 *
 * Hard invariants (violations proven by failing tests during prototyping —
 * see the freeze/fence tests):
 * 1. A turn cannot be used as `previous_turn_id` while it is still `running` —
 *    `createTurn` rejects that with PreviousTurnRunningError; callers must
 *    `freezeAndGetTurn` first (barge-in IS cancellation of that predecessor).
 *    Tip-equality is NOT required: new roots and concurrent forks from a
 *    finished tip can leave more than one turn `running` at once.
 * 2. Every turn-scoped write is fenced on `state->>'status' = 'running'`.
 * 3. Terminal turns are IMMUTABLE: a terminal read is a final read. One
 *    narrow exception: `appendEventsToDoneTurn` (db/completedTurnEvents.ts)
 *    may add passthrough audit rows to a `done` turn's event log.
 */
export class PostgresSessionStore implements ISessionStore<SessionCustom, TurnCustom>, ICompletedTurnEventStore {
  constructor(private readonly db: Kysely<Database>) {}

  createSession(input: CreateSessionInput<SessionCustom>): Promise<void> {
    return createSessionQuery(this.db, input);
  }

  stampImportedSession(input: StampImportedSessionInput): Promise<void> {
    return stampImportedSessionQuery(this.db, input);
  }

  deleteSession(input: DeleteSessionInput): Promise<void> {
    return deleteSessionQuery(this.db, input);
  }

  setPrivateExpiry(input: SetPrivateExpiryInput): Promise<void> {
    return setPrivateExpiryQuery(this.db, input);
  }

  establishSessionPrivacy(input: EstablishSessionPrivacyInput): Promise<SessionRecord<SessionCustom>> {
    return establishSessionPrivacyQuery(this.db, input);
  }

  listExpiredPrivateSessions(input: ListExpiredPrivateSessionsInput): Promise<ExpiredPrivateSession[]> {
    return listExpiredPrivateSessionsQuery(this.db, input);
  }

  listImplementationPlanGrants(input: ListImplementationPlanGrantsInput): Promise<ImplementationPlanGrant[]> {
    return listImplementationPlanGrantsQuery(this.db, input);
  }

  persistImplementationPlanGrant(input: PersistImplementationPlanGrantInput): Promise<void> {
    return persistImplementationPlanGrantQuery(this.db, input);
  }

  revokeImplementationPlanGrant(
    input: RevokeImplementationPlanGrantInput,
  ): Promise<RevokeImplementationPlanGrantResult> {
    return revokeImplementationPlanGrantQuery(this.db, input);
  }

  beginImplementationPlanDispatch(
    input: BeginImplementationPlanDispatchInput,
  ): Promise<BeginImplementationPlanDispatchResult> {
    return beginImplementationPlanDispatchQuery(this.db, input);
  }

  completeImplementationPlanDispatch(input: CompleteImplementationPlanDispatchInput): Promise<void> {
    return completeImplementationPlanDispatchQuery(this.db, input);
  }

  getSession(input: GetSessionInput): Promise<SessionRecord<SessionCustom> | undefined> {
    return getSessionQuery(this.db, input);
  }

  getTaskChecklist(input: GetTaskChecklistInput): Promise<TaskChecklist> {
    return getTaskChecklistQuery(this.db, input);
  }

  replaceTaskChecklist(input: ReplaceTaskChecklistInput): Promise<TaskChecklist> {
    return replaceTaskChecklistQuery(this.db, input);
  }

  getOwnedIds(input: GetOwnedIdsInput): Promise<readonly string[]> {
    return getOwnedIdsQuery(this.db, input);
  }

  findChatsBySandboxIds(input: FindChatsBySandboxIdsInput): Promise<readonly ChatBySandboxId[]> {
    return findChatsBySandboxIdsQuery(this.db, input);
  }

  getSessionByExternalId(input: GetSessionByExternalIdInput): Promise<SessionRecord<SessionCustom> | undefined> {
    return getSessionByExternalIdQuery(this.db, input);
  }

  updateSession(input: UpdateSessionInput<SessionCustom>): Promise<void> {
    return updateSessionQuery(this.db, input);
  }

  mergeSessionMetadata(input: MergeSessionMetadataInput): Promise<void> {
    return mergeSessionMetadataQuery(this.db, input);
  }

  replaceSessionTitleIfCurrent(input: ReplaceSessionTitleIfCurrentInput): Promise<boolean> {
    return replaceSessionTitleIfCurrentQuery(this.db, input);
  }

  createSessionFolder(input: CreateSessionFolderInput): Promise<SessionFolderRecord> {
    return createSessionFolderQuery(this.db, input);
  }

  getSessionFolder(input: GetSessionFolderInput): Promise<SessionFolderRecord | undefined> {
    return getSessionFolderQuery(this.db, input);
  }

  listSessionFolders(input: ListSessionFoldersInput): Promise<SessionFolderRecord[]> {
    return listSessionFoldersQuery(this.db, input);
  }

  updateSessionFolder(input: UpdateSessionFolderInput): Promise<SessionFolderRecord | undefined> {
    return updateSessionFolderQuery(this.db, input);
  }

  deleteSessionFolder(input: DeleteSessionFolderInput): Promise<void> {
    return deleteSessionFolderQuery(this.db, input);
  }

  recordApprovalDismissal(input: RecordApprovalDismissalInput): Promise<void> {
    return recordApprovalDismissalQuery(this.db, input);
  }

  listApprovalDismissals(input: ListApprovalDismissalsInput): Promise<ApprovalDismissalRecord[]> {
    return listApprovalDismissalsQuery(this.db, input);
  }

  indexChatMessages(input: IndexChatMessagesInput): Promise<void> {
    return indexChatMessagesQuery(this.db, input);
  }

  searchChatHistory(input: SearchChatHistoryInput): Promise<ChatSearchHit[]> {
    return searchChatHistoryQuery(this.db, input);
  }

  clearChatSearchIndex(input: ClearChatSearchIndexInput): Promise<void> {
    return clearChatSearchIndexQuery(this.db, input);
  }

  setSessionFolder(input: SetSessionFolderInput): Promise<void> {
    return setSessionFolderQuery(this.db, input);
  }

  async listSessions(
    input: ListSessionsInput,
  ): Promise<{ data: SessionRecord<SessionCustom>[]; pagination: TokenPagination }> {
    const result = await listSessionsQuery(this.db, input);
    return {
      data: result.data,
      pagination: {
        limit: input.limit,
        ...result.pagination,
      },
    };
  }

  async createTurn(input: CreateTurnInput<TurnCustom>): Promise<void> {
    await createTurnQuery(this.db, {
      session_id: input.turn.session_id,
      approval_grants: input.approval_grants,
      approval_refusals: input.approval_refusals,
      require_previous_turn_is_tip: input.require_previous_turn_is_tip,
      retained_previous_thread_ids: input.retained_previous_thread_ids,
      turn: {
        turn_id: input.turn.turn_id,
        first_turn_id: input.turn.first_turn_id,
        previous_turn_id: input.turn.previous_turn_id,
        ancestor_ids: input.turn.ancestor_ids,
        input: input.turn.input,
        state: input.turn.state,
        custom: input.turn.custom,
      },
      new_threads: input.new_threads.map((thread): NewThreadRegistration => ({
        thread_id: thread.thread_id,
        parent: thread.parent,
        agent_info: thread.agent_info,
        tool_call_memo: thread.tool_call_memo,
        task_state: thread.task_state,
      })),
      new_context_appends: input.new_context_appends,
      capability_states: input.capability_states,
      tool_call_memos: input.tool_call_memos,
      task_states: input.task_states,
      last_activity_timestamp_ms: Date.now(),
      update_session_title_if_not_exist: input.update_session_title_if_not_exist,
      mcp_servers: null,
      sandbox_info: input.sandbox_info,
    });
  }

  freezeAndGetTurn(input: FreezeAndGetTurnInput): Promise<TurnRecord<TurnCustom>> {
    return freezeAndGetTurnQuery(this.db, input);
  }

  getTurn(input: GetTurnInput): Promise<TurnRecord<TurnCustom> | undefined> {
    return getTurnQuery(this.db, input);
  }

  async listTurns(
    input: ListTurnsInput,
  ): Promise<{ data: TurnRecordWithoutSnapshot<TurnCustom>[]; pagination: TokenPagination }> {
    const offset = decodeOffsetPageToken(input.page_token);
    const result = await listTurnsQuery(this.db, {
      session_id: input.session_id,
      limit: input.limit,
      offset,
    });
    const pagination: TokenPagination = { limit: input.limit };
    if (result.next_offset !== null) {
      pagination.next_page_token = encodeOffsetPageToken(result.next_offset);
    }
    if (offset > 0) {
      pagination.previous_page_token = encodeOffsetPageToken(Math.max(0, offset - input.limit));
    }
    return { data: result.turns, pagination };
  }

  updateTurnState(input: UpdateTurnStateInput): Promise<void> {
    return updateTurnStateQuery(this.db, input);
  }

  appendToEvents(input: AppendToEventsInput): Promise<void> {
    return appendToEventsQuery(this.db, input);
  }

  appendEventsToDoneTurn(input: AppendPassthroughEventsInput): Promise<void> {
    return appendEventsToDoneTurnQuery(this.db, input);
  }

  appendCommandExecutionStarted(input: AppendCommandExecutionStartedInput): Promise<void> {
    return appendCommandExecutionStartedQuery(this.db, input);
  }

  appendCommandExecutionResult(input: AppendCommandExecutionResultInput): Promise<void> {
    return appendCommandExecutionResultQuery(this.db, input);
  }

  getCommandExecution(input: GetCommandExecutionInput): Promise<CommandExecutionRecord | undefined> {
    return getCommandExecutionQuery(this.db, input);
  }

  renewCommandExecutionLease(input: RenewCommandExecutionLeaseInput): Promise<boolean> {
    return renewCommandExecutionLeaseQuery(this.db, input);
  }

  listRunningCommandExecutionOwnerIds(): Promise<string[]> {
    return listRunningCommandExecutionOwnerIdsQuery(this.db);
  }

  recoverRunningCommandExecutions(input: RecoverRunningCommandExecutionsInput): Promise<number> {
    return recoverRunningCommandExecutionsQuery(this.db, input);
  }

  addThreads(input: AddThreadsInput): Promise<void> {
    return addThreadsQuery(this.db, input);
  }

  addThreadsAndAppendEvents(input: AddThreadsAndAppendEventsInput): Promise<void> {
    return addThreadsAndAppendEventsQuery(this.db, input);
  }

  removeThreads(input: RemoveThreadsInput): Promise<void> {
    return removeThreadsQuery(this.db, input);
  }

  appendToThreadContext(input: AppendToThreadContextInput): Promise<void> {
    return appendToThreadContextQuery(this.db, input);
  }

  overwriteThreadContext(input: OverwriteThreadContextInput): Promise<void> {
    return overwriteThreadContextQuery(this.db, input);
  }

  patchMCPServers(input: PatchMCPServersInput): Promise<void> {
    return patchMCPServersQuery(this.db, input);
  }

  patchSandboxInfo(input: PatchSandboxInfoInput): Promise<void> {
    return patchSandboxInfoQuery(this.db, input);
  }

  patchThreadCapabilityState(input: PatchThreadCapabilityStateInput): Promise<void> {
    return patchThreadCapabilityStateQuery(this.db, input);
  }

  listTurnEvents(input: ListTurnEventsInput): Promise<{ data: PersistedTurnEvent[]; pagination: TokenPagination }> {
    return listTurnEventsQuery(this.db, input);
  }

  listSessionEvents(input: ListSessionEventsInput): Promise<{ data: SessionEventItem[]; pagination: TokenPagination }> {
    return listSessionEventsQuery(this.db, input);
  }

  // --- temporary SF→TrueForge migration (remove after backfill) ---

  async getImportSessionsCheckpoint(input: { tenant_id: string }): Promise<{ created_at: string | null }> {
    const row = await this.db
      .selectFrom('session')
      .select(sql<string | null>`min(created_at)`.as('created_at'))
      .where('tenant_id', '=', input.tenant_id)
      .where(sql<boolean>`metadata @> ${json({ imported: 'true' })}`)
      .executeTakeFirst();
    if (row?.created_at == null) {
      return { created_at: null };
    }
    return { created_at: new Date(row.created_at).toISOString() };
  }

  async importSessionSnapshot(input: ImportSessionRequest): Promise<{ imported: boolean; session_id: string }> {
    const sessionId = input.session.session_id;
    const agentName = input.session.agent_name;
    const agentSpec = input.session.agent_spec;
    const sfAgentId = input.session.agent_id;
    const hasName = typeof agentName === 'string' && agentName.length > 0;
    const hasSpec = agentSpec != null;
    const hasSfAgentId = typeof sfAgentId === 'string' && sfAgentId.length > 0;

    if (!hasName && !hasSpec) {
      throw new SessionImportValidationError('Provide agent_name and/or agent_spec');
    }

    let agentId: string | null = null;
    let resolvedAgentName: string | null = null;
    let resolvedAgentSpec: AgentSpec | null = null;
    const metadata: SessionMetadata = { imported: 'true' };

    if (hasSpec) {
      // Draft XOR: agent_spec on columns. SF may also send name/id — stash in metadata.
      const parsedSpec = AgentSpecSchema.safeParse(agentSpec);
      if (!parsedSpec.success) {
        // Ops must fix the transformed spec; do not persist — session reads parse with AgentSpecSchema.
        throw new Error(`Invalid agent_spec for session import: ${parsedSpec.error.message}`);
      }
      resolvedAgentSpec = parsedSpec.data;
      if (hasName) {
        metadata['agent_name'] = agentName;
      }
      if (hasSfAgentId) {
        metadata['agent_id'] = sfAgentId;
      }
    } else if (hasName) {
      const agent = await this.db
        .selectFrom('agent')
        .select(['id', 'name'])
        .where('tenant_id', '=', input.session.tenant_id)
        .where('name', '=', agentName)
        .executeTakeFirst();
      if (agent !== undefined) {
        agentId = agent.id;
        resolvedAgentName = agent.name;
      } else {
        if (!hasSfAgentId) {
          throw new SessionImportValidationError(
            `Named session import requires agent_id when agent "${agentName}" does not exist locally`,
          );
        }
        // Stale ref until the agent is imported; prefix so it never collides with a TrueForge ULID.
        agentId = `${IMPORT_UNRESOLVED_AGENT_ID_PREFIX}${sfAgentId}`;
        resolvedAgentName = agentName;
        metadata['agent_id'] = sfAgentId;
      }
    }

    return this.db.transaction().execute(async trx => {
      const { session, turns } = input;
      // ON CONFLICT DO NOTHING + RETURNING yields no row when session_id already exists
      // (does not select the existing row) → inserted === undefined → imported: false.
      const inserted = await trx
        .insertInto('session')
        .values({
          tenant_id: session.tenant_id,
          session_id: sessionId,
          created_by_subject: json(session.created_by_subject),
          source: null,
          agent_id: agentId,
          agent_name: resolvedAgentName,
          agent_spec: resolvedAgentSpec !== null ? jsonUnknown<AgentSpec>(resolvedAgentSpec) : null,
          title: session.title,
          last_turn_id: session.last_turn_id,
          // Bind via json(): a bare [] is encoded by node-pg as the Postgres array
          // literal '{}', which then casts to jsonb as an empty OBJECT, not [].
          approval_grants: json([]),
          approval_refusals: json([]),
          task_checklist: json(emptyTaskChecklist()),
          custom: session.custom !== null ? json(session.custom) : null,
          metadata: json(metadata),
          external_id: null,
          is_incognito: false,
          private_expires_at: null,
          privacy_established: session.privacy_established ?? false,
          metrics: json({ total_duration_ms: 0, total_turns: turns.length }),
          last_activity_timestamp_ms: session.last_activity_timestamp_ms,
          created_at: new Date(session.created_at),
          updated_at: new Date(session.updated_at),
        })
        .onConflict(oc => oc.column('session_id').doNothing())
        .returning('session_id')
        .executeTakeFirst();
      if (inserted === undefined) {
        return { imported: false, session_id: sessionId };
      }

      for (const turn of turns) {
        const turnId = turn.turn_id;
        const updatedAt = new Date(turn.updated_at);
        await trx
          .insertInto('turn')
          .values({
            session_id: sessionId,
            turn_id: turnId,
            first_turn_id: turn.first_turn_id,
            previous_turn_id: turn.previous_turn_id,
            ancestor_ids: turn.ancestor_ids,
            input: jsonUnknown<TurnInputItem[]>(turn.input),
            state: jsonUnknown<TurnState>(turn.state),
            checkpoint: jsonUnknown<TurnCheckpoint>(turn.checkpoint ?? { mcp_servers: null, sandbox_info: null }),
            custom: turn.custom !== null ? json(turn.custom) : null,
            created_at: new Date(turn.created_at),
            updated_at: updatedAt,
          })
          .execute();

        for (const thread of turn.threads) {
          const threadId = thread.thread_id;
          const contextIds: number[] = [];
          if (thread.context.length > 0) {
            const rows = await trx
              .insertInto('thread_context_log')
              .values(
                thread.context.map(msg => ({
                  session_id: sessionId,
                  thread_id: threadId,
                  turn_id: turnId,
                  body: jsonUnknown<ContextMessage>(msg),
                  created_at: updatedAt,
                })),
              )
              .returning(['append_id'])
              .execute();
            for (const row of rows) {
              contextIds.push(row.append_id);
            }
          }

          await trx
            .insertInto('turn_thread')
            .values({
              session_id: sessionId,
              turn_id: turnId,
              thread_id: threadId,
              checkpoint: jsonUnknown<TurnThreadCheckpoint>({
                parent: thread.parent,
                completion: thread.completion,
              }),
              agent_info: thread.agent_info !== null ? jsonUnknown<AgentInfo>(thread.agent_info) : null,
              current_context_usage: jsonUnknown<CurrentContextUsage>(thread.current_context_usage),
              context_ids: contextIds,
              updated_at: updatedAt,
            })
            .execute();

          if (thread.capability_state !== null && Object.keys(thread.capability_state).length > 0) {
            await trx
              .insertInto('thread_capability_state')
              .values(
                Object.entries(thread.capability_state).map(([key, state]) => ({
                  session_id: sessionId,
                  turn_id: turnId,
                  thread_id: threadId,
                  key,
                  state: jsonUnknown<JsonValue>(state),
                  updated_at: updatedAt,
                })),
              )
              .execute();
          }
        }

        if (turn.events.length > 0) {
          await trx
            .insertInto('session_event')
            .values(
              turn.events.map(event => ({
                session_id: sessionId,
                turn_id: turnId,
                event_id: event.id,
                event: jsonUnknown<PersistedTurnEvent>(event),
                created_at: new Date(event.created_at),
              })),
            )
            .execute();
        }
      }

      return { imported: true, session_id: sessionId };
    });
  }
}
