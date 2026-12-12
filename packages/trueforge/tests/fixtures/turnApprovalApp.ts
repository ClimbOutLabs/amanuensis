/** A turns router over an in-memory database, seeded with a chat that waits on, or already answered, a held action. */
import { OpenAPIHono } from '@hono/zod-openapi';
import type { CreateTurnInput, TurnInputItem } from '@truefoundry/trueforge-core/agent-session';
import {
  AgentSpecSchema,
  EventType,
  MAIN_THREAD_ID,
  SessionHandle,
  Sessions,
} from '@truefoundry/trueforge-core/agent-session';
import { createHash } from 'node:crypto';
import { createLogger } from 'winston';
import { TENANT_ID } from '../../src/apis/sessions';
import { createTurnsRouter } from '../../src/apis/turns';
import { TrueForgeAuthorizer } from '../../src/auth/authorizer';
import { STANDALONE_REQUEST_CONTEXT, type RequestContext } from '../../src/auth/identity';
import { McpCatalog } from '../../src/catalog/McpCatalog';
import { McpServerWithAuthStore } from '../../src/db/McpServerWithAuthStore';
import { migrateSqliteToLatest } from '../../src/db/migrateSqlite';
import { ModelPrivacyStore } from '../../src/db/modelPrivacyStore';
import { SqliteAgentStore } from '../../src/db/sqlite/agent-store/SqliteAgentStore';
import { createSqliteDb } from '../../src/db/sqlite/client';
import { SqliteGlobalSettingsStore } from '../../src/db/sqlite/global-settings-store/SqliteGlobalSettingsStore';
import { SqliteMcpServerStore } from '../../src/db/sqlite/mcp-server-store/SqliteMcpServerStore';
import { SqliteModelProviderStore } from '../../src/db/sqlite/model-provider-store/SqliteModelProviderStore';
import { SqlitePersonaStore } from '../../src/db/sqlite/persona-store/SqlitePersonaStore';
import { SqlitePersonalizationStore } from '../../src/db/sqlite/personalization-store/SqlitePersonalizationStore';
import { SqliteRepositoryStore } from '../../src/db/sqlite/repository-store/SqliteRepositoryStore';
import { SqliteSandboxProviderStore } from '../../src/db/sqlite/sandbox-provider-store/SqliteSandboxProviderStore';
import { SqliteSessionStore } from '../../src/db/sqlite/session-store/SqliteSessionStore';
import { SqliteSkillStore } from '../../src/db/sqlite/skill-store/SqliteSkillStore';
import { SqliteSpaceStore } from '../../src/db/sqlite/space-store/SqliteSpaceStore';
import { SqliteOAuthTokenStore } from '../../src/db/sqlite/token-store/SqliteOAuthTokenStore';
import { SqliteTurnArtifactStore } from '../../src/db/sqlite/turn-artifact-store/SqliteTurnArtifactStore';
import { ActiveTurnRegistry } from '../../src/runtime/activeTurns';
import { EventSubscriptionRegistry } from '../../src/runtime/event-subscription/index.js';
import { TurnDrainRegistry } from '../../src/runtime/turnDrains';
import { browserTurnTimezone } from './browserTurnTimezone';
import { uncappedTokenFactoryBudget } from './uncappedTokenFactoryBudget';

export const SESSION_ID = 's1';
export const TIP_TURN_ID = 'turn-tip';
export const TOOL_CALL_ID = 'tc-1';

export type RecordedApproval = { status: 'allow' } | { status: 'deny'; reason: string };

export const FIRST_TURN_ID = 'turn-first';

export const TOOL_CALL_MESSAGE = {
  role: 'assistant' as const,
  content: '',
  tool_calls: [
    {
      id: TOOL_CALL_ID,
      type: 'function' as const,
      function: { name: 'write_file', arguments: '{}' },
      tool_info: {
        type: 'mcp' as const,
        mcp_server_id: 'files',
        mcp_server_name: 'files',
        original_tool_name: 'write_file',
        is_approval_required: true,
      },
    },
  ],
};

/** A call a scheduled run held for the owner: closed with a "held" result, never dispatched. */
export const HELD_CALL_MESSAGE = {
  ...TOOL_CALL_MESSAGE,
  tool_calls: TOOL_CALL_MESSAGE.tool_calls.map(call => ({
    ...call,
    tool_info: {
      ...call.tool_info,
      is_approval_required: false,
      tier: 3 as const,
      held_for_owner: { expires_at: new Date(Date.now() + 60_000).toISOString() },
    },
  })),
};
export const HELD_RESULT_MESSAGE = {
  role: 'tool' as const,
  tool_call_id: TOOL_CALL_ID,
  content: JSON.stringify({ held: 'waiting for the owner' }),
};

export type ContextAppend = CreateTurnInput['new_context_appends'][number];
export type DoneRequiredActions = Extract<CreateTurnInput['turn']['state'], { status: 'done' }>['required_actions'];

/** A sub-agent's approval card, paused on the first turn of the session. */
export const CHILD_THREAD_ID = 'thread-child';
export const CHILD_CALL_ID = 'call-send';
export const CHILD_CARD: DoneRequiredActions = [
  {
    type: EventType.TOOL_APPROVAL_REQUIRED,
    id: 'action-child',
    created_at: '2026-10-22T10:00:00.000Z',
    thread_id: CHILD_THREAD_ID,
    tool_calls: [{ id: CHILD_CALL_ID, source_event_id: 'event-child' }],
  },
];

export function contextAppend(context: ContextAppend['context']): ContextAppend {
  return {
    thread_id: MAIN_THREAD_ID,
    current_context_usage: { prompt_tokens: 0, completion_tokens: 0 },
    context,
  };
}

/** A decision as the host records it: bound to the call's approval token (none here) and arguments. */
export function decisionMessage(approval: RecordedApproval) {
  return {
    type: EventType.USER_TOOL_APPROVAL,
    tool_call_id: TOOL_CALL_ID,
    approval,
    approval_token_id: null,
    arguments_hash: createHash('sha256').update('{}').digest('hex'),
  };
}

/** The decided tool call the tip turn already recorded, in the shape the store persists. */
export function decidedApprovalAppend(approval: RecordedApproval) {
  return contextAppend([TOOL_CALL_MESSAGE, decisionMessage(approval)]);
}

export function turnInput({
  turnId,
  previousTurnId,
  appends,
  requiredActions = [],
}: {
  turnId: string;
  previousTurnId: string | null;
  appends: ContextAppend[];
  requiredActions?: DoneRequiredActions;
}): CreateTurnInput {
  const now = new Date();
  return {
    turn: {
      turn_id: turnId,
      session_id: SESSION_ID,
      first_turn_id: previousTurnId === null ? turnId : FIRST_TURN_ID,
      ancestor_ids: previousTurnId === null ? [] : [previousTurnId],
      previous_turn_id: previousTurnId,
      state: { status: 'done', output: null, required_actions: requiredActions, completed_at: now.toISOString() },
      input: [],
      created_at: now,
      updated_at: now,
      custom: null,
    },
    approval_grants: [],
    approval_refusals: [],
    require_previous_turn_is_tip: false,
    retained_previous_thread_ids: previousTurnId === null ? [] : [MAIN_THREAD_ID],
    new_threads:
      previousTurnId === null
        ? [
            {
              thread_id: MAIN_THREAD_ID,
              parent: null,
              agent_info: null,
              tool_call_memo: undefined,
              task_state: undefined,
            },
          ]
        : [],
    new_context_appends: appends,
    capability_states: [{ thread_id: MAIN_THREAD_ID, capability_state: null }],
    tool_call_memos: [],
    task_states: [],
    sandbox_info: null,
    update_session_title_if_not_exist: null,
  };
}

/**
 * `pausedFirstTurn` seeds the real sequence: turn one asks for the approval, and turn two, created by
 * the user's answer, records the decision. Otherwise the single tip turn carries both.
 */
export async function buildApp(
  recordedApproval: RecordedApproval | undefined,
  options: {
    pausedFirstTurn?: boolean;
    heldAction?: boolean;
    endedCard?: boolean;
    liveCardOnTip?: boolean;
    requester?: RequestContext;
  } = {},
) {
  const db = createSqliteDb(':memory:');
  await migrateSqliteToLatest(db);
  const sessionStore = new SqliteSessionStore(db);
  const sessions = new Sessions({ sessionStore });
  await sessions.create({
    tenant_id: TENANT_ID,
    session_id: SESSION_ID,
    created_by_subject: {
      subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
      subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
      subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
    },
    external_id: null,
    agent: {
      type: 'inline',
      spec: AgentSpecSchema.parse({
        model: { name: 'test-provider/test-model' },
        instructions: 'You are a test agent.',
      }),
    },
  });
  if (options.liveCardOnTip === true) {
    // The tip is paused on the child's card right now; the first turn never asked for it.
    await sessionStore.createTurn(turnInput({ turnId: FIRST_TURN_ID, previousTurnId: null, appends: [] }));
    await sessionStore.createTurn(
      turnInput({ turnId: TIP_TURN_ID, previousTurnId: FIRST_TURN_ID, appends: [], requiredActions: CHILD_CARD }),
    );
  } else if (options.endedCard === true) {
    // The child paused on its card on the first turn; the person then chatted on, so the tip no longer waits.
    await sessionStore.createTurn(
      turnInput({ turnId: FIRST_TURN_ID, previousTurnId: null, appends: [], requiredActions: CHILD_CARD }),
    );
    await sessionStore.createTurn(turnInput({ turnId: TIP_TURN_ID, previousTurnId: FIRST_TURN_ID, appends: [] }));
  } else if (options.heldAction === true) {
    // The scheduled run ended with the call held; the answer, if any, was recorded on the tip.
    await sessionStore.createTurn(
      turnInput({
        turnId: TIP_TURN_ID,
        previousTurnId: null,
        appends: [
          contextAppend([
            HELD_CALL_MESSAGE,
            HELD_RESULT_MESSAGE,
            ...(recordedApproval === undefined ? [] : [decisionMessage(recordedApproval)]),
          ]),
        ],
      }),
    );
  } else if (recordedApproval === undefined) {
    throw new Error('a recorded approval is required unless the call is held');
  } else if (options.pausedFirstTurn === true) {
    await sessionStore.createTurn(
      turnInput({ turnId: FIRST_TURN_ID, previousTurnId: null, appends: [contextAppend([TOOL_CALL_MESSAGE])] }),
    );
    await sessionStore.createTurn(
      turnInput({
        turnId: TIP_TURN_ID,
        previousTurnId: FIRST_TURN_ID,
        appends: [contextAppend([decisionMessage(recordedApproval)])],
      }),
    );
  } else {
    await sessionStore.createTurn(
      turnInput({ turnId: TIP_TURN_ID, previousTurnId: null, appends: [decidedApprovalAppend(recordedApproval)] }),
    );
  }

  const tokenStore = new SqliteOAuthTokenStore(db);
  const app = new OpenAPIHono();
  app.onError((_error, c) => c.json({ error: { message: 'Internal server error' } }, 500));
  app.route(
    '/',
    createTurnsRouter({
      turnTimezone: browserTurnTimezone,
      chatDeletionStore: { listDeletedChatModelUsage: () => Promise.resolve([]) },
      mcpCatalog: McpCatalog.loadShipped(),
      globalSettingsStore: new SqliteGlobalSettingsStore(db),
      tokenFactoryBudget: uncappedTokenFactoryBudget,
      sessions,
      sessionStore,
      activeTurns: new ActiveTurnRegistry(),
      turnDrains: new TurnDrainRegistry(),
      tokenStore,
      resolveModelProviderStore: () => new SqliteModelProviderStore(db),
      modelPrivacyStore: new ModelPrivacyStore(db),
      resolveMcpServerStore: () =>
        new McpServerWithAuthStore({ store: new SqliteMcpServerStore(db), tokenStore, clientName: 'test-client' }),
      resolveSkillStore: () => new SqliteSkillStore(db),
      resolveAgentStore: () => new SqliteAgentStore(db),
      personalizationStore: new SqlitePersonalizationStore(db),
      personaStore: new SqlitePersonaStore(db),
      spaceStore: new SqliteSpaceStore(db),
      repositoryStore: new SqliteRepositoryStore(db),
      turnArtifactStore: new SqliteTurnArtifactStore(db),
      eventSubscriptions: new EventSubscriptionRegistry(undefined),
      resolveSandboxProviderStore: () => new SqliteSandboxProviderStore(db),
      logger: createLogger({ silent: true }),
      resolveRequestContext: () => options.requester ?? STANDALONE_REQUEST_CONTEXT,
      authorizer: new TrueForgeAuthorizer(),
    }),
  );
  return app;
}

export async function postTurn(app: OpenAPIHono, input: TurnInputItem[], previousTurnId?: string): Promise<Response> {
  return app.request(`/${SESSION_ID}/turns`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      input,
      stream: false,
      ...(previousTurnId === undefined ? {} : { previous_turn_id: previousTurnId }),
    }),
  });
}

export function approvalInput(approval: { status: 'allow' } | { status: 'deny'; reason: string }): TurnInputItem[] {
  return [
    {
      type: EventType.USER_TOOL_APPROVAL,
      thread_id: MAIN_THREAD_ID,
      tool_call_id: TOOL_CALL_ID,
      approval,
    },
  ];
}

/** Every rejection under test comes from createTurn, so the test drives it directly. */
export function rejectCreateTurnWith(error: Error): void {
  jest.spyOn(SessionHandle.prototype, 'createTurn').mockRejectedValue(error);
}
