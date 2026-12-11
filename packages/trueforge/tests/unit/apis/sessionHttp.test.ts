import { OpenAPIHono } from '@hono/zod-openapi';
import { AgentSpecSchema, Sessions } from '@truefoundry/trueforge-core/agent-session';
import { ImplementationPlanGrantSchema, mintImplementationPlanGrant } from '@truefoundry/trueforge-core/core';
import { RequestReplyRouter } from '@truefoundry/trueforge-core/request-reply';
import { createClient } from 'redis';
import { createLogger } from 'winston';
import { z } from 'zod';
import {
  makeCreateTurnInput,
  makeDoneTurnState,
  makeTurnDoneEvent,
} from '../../../../trueforge-core/tests/agent-session/testHelpers';
import { createSessionFolderAssignmentsRouter, createSessionFoldersRouter } from '../../../src/apis/sessionFolders';
import { createInternalMetricsRouter } from '../../../src/apis/sessionMetrics';
import {
  createInternalSessionsRouter,
  createSessionsRouter,
  TENANT_ID,
  type SessionsRouterDeps,
} from '../../../src/apis/sessions';
import { TrueForgeAuthorizer, type Authorizer } from '../../../src/auth/authorizer';
import { STANDALONE_REQUEST_CONTEXT } from '../../../src/auth/identity';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { ModelPrivacyStore } from '../../../src/db/modelPrivacyStore';
import { SentinelAuditStore } from '../../../src/db/sentinelAuditStore';
import { SqliteAgentStore } from '../../../src/db/sqlite/agent-store/SqliteAgentStore';
import { SqliteChatDeletionStore } from '../../../src/db/sqlite/chat-deletion-store/SqliteChatDeletionStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteMcpServerStore } from '../../../src/db/sqlite/mcp-server-store/SqliteMcpServerStore';
import { SqliteModelProviderStore } from '../../../src/db/sqlite/model-provider-store/SqliteModelProviderStore';
import { SqliteSandboxProviderStore } from '../../../src/db/sqlite/sandbox-provider-store/SqliteSandboxProviderStore';
import { SqliteSessionMetricsStore } from '../../../src/db/sqlite/session-metrics/SqliteSessionMetricsStore';
import { SqliteSessionStore } from '../../../src/db/sqlite/session-store/SqliteSessionStore';
import { SqliteSkillStore } from '../../../src/db/sqlite/skill-store/SqliteSkillStore';
import { SqliteTurnArtifactStore } from '../../../src/db/sqlite/turn-artifact-store/SqliteTurnArtifactStore';
import { ActiveTurnRegistry } from '../../../src/runtime/activeTurns';
import { TurnDrainRegistry } from '../../../src/runtime/turnDrains';
import { ListSessionsResponseSchema } from '../../../src/schemas/session';
import {
  GetSessionMetricsChartDataResponseSchema,
  GetSessionMetricsChartResponseSchema,
  GetSessionMetricsMeterResponseSchema,
} from '../../../src/schemas/sessionMetrics';

const inlineSpec = AgentSpecSchema.parse({
  model: { name: 'anthropic/claude-sonnet-4-6' },
  instructions: 'inline',
});

const SessionIdResponseSchema = z.object({ data: z.object({ id: z.string() }) });
const ImplementationPlanGrantListResponseSchema = z.object({
  data: z.array(ImplementationPlanGrantSchema),
});

function jsonInit(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

const deniedCanAccessAgent = jest.fn((_input: Parameters<Authorizer['canAccessAgent']>[0]) => Promise.resolve(false));
const denyAllAuthorizer: Authorizer = {
  listAgentAccess: () => Promise.resolve({ kind: 'agent_external_ids', agent_external_ids: [] }),
  canAccessAgent: deniedCanAccessAgent,
  getPermissions: async ({ resourceIds }) => Object.fromEntries(resourceIds.map(id => [id, []])),
};

describe('sessions HTTP agent binding', () => {
  let app: OpenAPIHono;
  let agentStore: SqliteAgentStore;
  let db: ReturnType<typeof createSqliteDb>;
  let sessionStore: SqliteSessionStore;
  let sessionMetricsStore: SqliteSessionMetricsStore;
  let sessionDeps: SessionsRouterDeps;

  beforeEach(async () => {
    db = createSqliteDb(':memory:');
    await migrateSqliteToLatest(db);
    sessionStore = new SqliteSessionStore(db);
    sessionMetricsStore = new SqliteSessionMetricsStore(db);
    const sessions = new Sessions({ sessionStore });
    const modelProviderStore = new SqliteModelProviderStore(db);
    const mcpServerStore = new SqliteMcpServerStore(db);
    const skillStore = new SqliteSkillStore(db);
    const sandboxProviderStore = new SqliteSandboxProviderStore(db);
    agentStore = new SqliteAgentStore(db);

    await modelProviderStore.upsertProvider({
      tenant_id: 'default',
      name: 'anthropic',
      manifest: {
        type: 'anthropic',
        base_url: 'https://api.anthropic.com/v1',
        auth: { api_key: 'sk-ant-secret' },
        models: [
          {
            model_id: 'claude-sonnet-4-6',
            name: 'claude-sonnet-4-6',
            properties: { context_length: 200000, max_output_tokens: 32768 },
          },
        ],
      },
    });

    const deps: SessionsRouterDeps = {
      chatDeletionStore: new SqliteChatDeletionStore({ db, turnArtifactStore: new SqliteTurnArtifactStore(db) }),
      turnDrains: new TurnDrainRegistry(),
      sessions,
      sessionStore,
      sentinelAuditStore: new SentinelAuditStore(db),
      activeTurns: new ActiveTurnRegistry(),
      resolveModelProviderStore: () => modelProviderStore,
      modelPrivacyStore: new ModelPrivacyStore(db),
      resolveMcpServerStore: () => mcpServerStore,
      resolveSkillStore: () => skillStore,
      resolveAgentStore: () => agentStore,
      resolveSandboxProviderStore: () => sandboxProviderStore,
      redis: createClient(),
      requestReplyRouter: new RequestReplyRouter(),
      resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
      logger: createLogger({ silent: true }),
      authorizer: new TrueForgeAuthorizer(),
    };
    sessionDeps = deps;
    app = new OpenAPIHono();
    app.route('/', createSessionsRouter(deps));
    app.route('/api/internal/sessions', createInternalSessionsRouter(deps));
    // A distinct top-level prefix, mirroring production's /api/v1/session-folders alongside
    // /api/v1/sessions (app.ts): sessions' GET /{session_id} is mounted at root here too, and a
    // shared '/folders' prefix would collide with it, since it also matches one path segment.
    app.route(
      '/api/session-folders',
      createSessionFoldersRouter({
        sessionStore,
        resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
      }),
    );
    app.route(
      '/api/internal/metrics',
      createInternalMetricsRouter({
        sessionMetricsStore,
        resolveRequestContext: deps.resolveRequestContext,
        resolveAgentStore: deps.resolveAgentStore,
        authorizer: deps.authorizer,
      }),
    );
    app.route(
      '/',
      createSessionFolderAssignmentsRouter({
        sessionStore,
        resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
      }),
    );
  });

  it('creates a session from an inline AgentSpec', async () => {
    const res = await app.request('/', jsonInit('POST', { agent: { spec: inlineSpec } }));
    expect(res.status).toBe(201);
    const json = (await res.json()) as {
      data: {
        id: string;
        created_by_subject: {
          subject_id: string;
          subject_type: string;
          subject_display_name: string;
        };
        agent: { type: 'inline'; spec: { instructions?: string } };
        metrics: unknown;
      };
    };
    expect(json.data.agent.type).toBe('inline');
    expect(json.data.agent.spec.instructions).toBe('inline');
    expect(json.data.created_by_subject).toEqual({
      subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
      subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
      subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
    });
    expect(json.data.metrics).toEqual({ total_duration_ms: 0, total_turns: 0 });
  });

  it('returns 404 when creating a session for an unknown agent name', async () => {
    const missing = await app.request('/', jsonInit('POST', { agent: { name: 'does-not-exist' } }));
    expect(missing.status).toBe(404);
  });

  it('creates a named session and filters list by agent_id', async () => {
    const agent = await agentStore.createAgent({
      host_managed: false,
      tenant_id: 'default',
      created_by_subject: {
        subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
        subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
        subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
      },
      name: 'named-agent',
      description: 'Test agent.',
      manifest: AgentSpecSchema.parse({
        model: { name: 'anthropic/claude-sonnet-4-6' },
        instructions: 'from-registry',
      }),
      external_id: null,
    });

    const created = await app.request('/', jsonInit('POST', { agent: { name: agent.name } }));
    expect(created.status).toBe(201);
    const json = (await created.json()) as {
      data: { id: string; agent: { type: 'reference'; id: string; name: string | null } };
    };
    expect(json.data.agent).toEqual({ type: 'reference', id: agent.id, name: agent.name });

    const listed = await app.request(`/?agent_id=${encodeURIComponent(agent.id)}`);
    expect(listed.status).toBe(200);
    const listJson = (await listed.json()) as {
      data: Array<{ id: string; agent: { type: 'reference'; id: string; name: string | null } }>;
    };
    expect(listJson.data.every(row => row.agent.id === agent.id)).toBe(true);
    expect(listJson.data.some(row => row.id === json.data.id)).toBe(true);
  });

  it('refuses a list page size past the API limit and serves the largest allowed one', async () => {
    // The reminders poller's exact ask: 50 per page, newest first. The API
    // caps a page at 25, so this is refused before any store work.
    const refused = await app.request('/?limit=50&order=desc');
    expect(refused.status).toBe(400);

    const served = await app.request('/?limit=25&order=desc');
    expect(served.status).toBe(200);
  });

  it('returns caller-scoped metrics for a named agent', async () => {
    const agent = await agentStore.createAgent({
      host_managed: false,
      tenant_id: 'default',
      created_by_subject: {
        subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
        subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
        subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
      },
      name: 'metrics-agent',
      description: 'Test agent.',
      manifest: inlineSpec,
      external_id: null,
    });
    await sessionStore.createSession({
      tenant_id: 'default',
      session_id: 'my-metrics-session',
      created_by_subject: {
        subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
        subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
        subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
      },
      agent: { type: 'reference', id: agent.id, name: agent.name },
      custom: null,
      metadata: {},
      external_id: null,
      source: null,
      is_incognito: false,
      private_expires_at: null,
      privacy_established: false,
    });
    await sessionStore.createSession({
      tenant_id: 'default',
      session_id: 'other-user-metrics-session',
      created_by_subject: { subject_id: 'someone-else', subject_type: 'user', subject_display_name: 'someone-else' },
      agent: { type: 'reference', id: agent.id, name: agent.name },
      custom: null,
      metadata: {},
      external_id: null,
      source: null,
      is_incognito: false,
      private_expires_at: null,
      privacy_established: false,
    });
    const start = new Date(Date.now() - 60 * 60 * 1000);
    const end = new Date(Date.now() + 60 * 60 * 1000);
    const query = new URLSearchParams({
      agent_id: agent.id,
      start_timestamp: start.toISOString(),
      end_timestamp: end.toISOString(),
    });

    const response = await app.request(`/api/internal/metrics/meters?${query.toString()}`);

    expect(response.status).toBe(200);
    const meters = GetSessionMetricsMeterResponseSchema.parse(await response.json());
    expect(meters.data.meters).toHaveLength(12);
    expect(meters.data.meters.find(meter => meter.name === 'total_sessions')?.aggregate_value).toBe(1);
    expect(meters.data.meters.find(meter => meter.name === 'total_turns')?.aggregate_value).toBe(0);
    expect(meters.data.meters.find(meter => meter.name === 'total_cost_in_usd')?.aggregate_value).toBe(0);
    expect(meters.data.meters.find(meter => meter.name === 'avg_turns_per_session')?.aggregate_value).toBe(0);
    expect(meters.data.meters.find(meter => meter.name === 'p95_session_duration_ms')?.aggregate_value).toBe(0);

    const sessionsChartResponse = await app.request(
      `/api/internal/metrics/charts-data?${query.toString()}&chart_name=sessions_over_time`,
    );
    expect(sessionsChartResponse.status).toBe(200);
    const sessionsChart = GetSessionMetricsChartDataResponseSchema.parse(await sessionsChartResponse.json());
    expect(sessionsChart.data.graphs[0]?.graph_lines[0]?.values.reduce((sum, point) => sum + point.value, 0)).toBe(1);
  });

  it('lets an agent manager read named sessions, events, and metrics but not mutate them', async () => {
    const agent = await agentStore.createAgent({
      host_managed: false,
      tenant_id: 'default',
      created_by_subject: { subject_id: 'owner', subject_type: 'user', subject_display_name: 'Owner' },
      name: 'managed-agent',
      description: 'Test agent.',
      manifest: inlineSpec,
      external_id: 'managed-agent-external',
    });
    await sessionStore.createSession({
      tenant_id: 'default',
      session_id: 'managed-session',
      created_by_subject: { subject_id: 'owner', subject_type: 'user', subject_display_name: 'Owner' },
      agent: { type: 'reference', id: agent.id, name: agent.name },
      custom: null,
      metadata: {},
      external_id: null,
      source: null,
      is_incognito: false,
      private_expires_at: null,
      privacy_established: false,
    });
    const managerAuthorizer: Authorizer = {
      listAgentAccess: input =>
        Promise.resolve(
          input.action === 'manage'
            ? { kind: 'agent_external_ids', agent_external_ids: ['managed-agent-external'] }
            : { kind: 'agent_external_ids', agent_external_ids: [] },
        ),
      canAccessAgent: () => Promise.resolve(false),
      getPermissions: async ({ resourceIds }) => Object.fromEntries(resourceIds.map(id => [id, []])),
    };
    const managerDeps = {
      ...sessionDeps,
      requestReplyRouter: new RequestReplyRouter(),
      authorizer: managerAuthorizer,
    };
    const managerApp = new OpenAPIHono();
    managerApp.route('/', createSessionsRouter(managerDeps));
    managerApp.route(
      '/api/internal/metrics',
      createInternalMetricsRouter({
        sessionMetricsStore,
        resolveRequestContext: managerDeps.resolveRequestContext,
        resolveAgentStore: managerDeps.resolveAgentStore,
        authorizer: managerAuthorizer,
      }),
    );

    expect((await managerApp.request('/managed-session')).status).toBe(200);
    expect((await managerApp.request('/managed-session/events')).status).toBe(200);
    const listed = await managerApp.request('/');
    expect(ListSessionsResponseSchema.parse(await listed.json()).data.map(session => session.id)).toContain(
      'managed-session',
    );
    const listedMine = await managerApp.request('/?created_by_me=true');
    expect(listedMine.status).toBe(200);
    expect(ListSessionsResponseSchema.parse(await listedMine.json()).data.map(session => session.id)).not.toContain(
      'managed-session',
    );
    expect((await managerApp.request('/?created_by_me=maybe')).status).toBe(400);

    const own = await app.request('/', jsonInit('POST', { agent: { spec: inlineSpec } }));
    expect(own.status).toBe(201);
    const ownId = ((await own.json()) as { data: { id: string } }).data.id;
    expect(
      ListSessionsResponseSchema.parse(await (await app.request('/?created_by_me=true')).json()).data.map(
        session => session.id,
      ),
    ).toContain(ownId);

    const query = new URLSearchParams({
      agent_id: agent.id,
      start_timestamp: new Date(Date.now() - 60_000).toISOString(),
      end_timestamp: new Date(Date.now() + 60_000).toISOString(),
    });
    const metrics = GetSessionMetricsMeterResponseSchema.parse(
      await (await managerApp.request(`/api/internal/metrics/meters?${query.toString()}`)).json(),
    );
    expect(metrics.data.meters.find(meter => meter.name === 'total_sessions')?.aggregate_value).toBe(1);

    expect((await managerApp.request('/managed-session', jsonInit('PATCH', {}))).status).toBe(403);
    expect((await managerApp.request('/managed-session', { method: 'DELETE' })).status).toBe(403);
    expect((await managerApp.request('/managed-session/cancel', { method: 'POST' })).status).toBe(403);
  });

  it('returns the static session metrics charts', async () => {
    const response = await app.request('/api/internal/metrics/charts');

    expect(response.status).toBe(200);
    const payload = GetSessionMetricsChartResponseSchema.parse(await response.json());
    expect(payload.data.charts).toHaveLength(3);
    expect(payload.data.charts.map(chart => chart.name)).toEqual([
      'sessions_over_time',
      'sessions_cost_over_time',
      'turns_over_time',
    ]);
  });

  it('rejects session metrics windows longer than 30 days', async () => {
    const query = new URLSearchParams({
      agent_id: 'agent-1',
      start_timestamp: '2026-01-01T00:00:00.000Z',
      end_timestamp: '2026-02-01T00:00:00.000Z',
    });

    const response = await app.request(`/api/internal/metrics/meters?${query.toString()}`);

    expect(response.status).toBe(400);
  });

  it("rejects access to another user's session on get/update/delete/cancel/events and scopes list", async () => {
    await sessionStore.createSession({
      tenant_id: 'default',
      session_id: 'other-user-session',
      created_by_subject: { subject_id: 'someone-else', subject_type: 'user', subject_display_name: 'someone-else' },
      agent: { type: 'inline', spec: inlineSpec },
      custom: null,
      metadata: {},
      external_id: null,
      source: null,
      is_incognito: false,
      private_expires_at: null,
      privacy_established: false,
    });

    const created = await app.request('/', jsonInit('POST', { agent: { spec: inlineSpec } }));
    expect(created.status).toBe(201);
    const json = (await created.json()) as {
      data: {
        id: string;
        created_by_subject: {
          subject_id: string;
          subject_type: string;
          subject_display_name: string;
        };
      };
    };
    expect(json.data.created_by_subject).toEqual({
      subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
      subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
      subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
    });

    const listed = await app.request('/');
    expect(listed.status).toBe(200);
    const listedJson = (await listed.json()) as {
      data: Array<{
        id: string;
        created_by_subject: { subject_id: string };
      }>;
    };
    expect(listedJson.data.map(row => row.id)).toEqual([json.data.id]);
    expect(
      listedJson.data.every(row => row.created_by_subject.subject_id === STANDALONE_REQUEST_CONTEXT.subject.id),
    ).toBe(true);

    const forbiddenBody = { error: { message: 'Only the session creator can access this session' } };

    const getForbidden = await app.request('/other-user-session');
    expect(getForbidden.status).toBe(403);
    expect(await getForbidden.json()).toEqual(forbiddenBody);

    const patchForbidden = await app.request('/other-user-session', jsonInit('PATCH', {}));
    expect(patchForbidden.status).toBe(403);
    expect(await patchForbidden.json()).toEqual(forbiddenBody);

    const deleteForbidden = await app.request('/other-user-session', { method: 'DELETE' });
    expect(deleteForbidden.status).toBe(403);
    expect(await deleteForbidden.json()).toEqual(forbiddenBody);

    const cancelForbidden = await app.request('/other-user-session/cancel', { method: 'POST' });
    expect(cancelForbidden.status).toBe(403);
    expect(await cancelForbidden.json()).toEqual(forbiddenBody);

    const eventsForbidden = await app.request('/other-user-session/events');
    expect(eventsForbidden.status).toBe(403);
    expect(await eventsForbidden.json()).toEqual(forbiddenBody);

    const grantsForbidden = await app.request('/other-user-session/implementation-plan-grants');
    expect(grantsForbidden.status).toBe(403);
    expect(await grantsForbidden.json()).toEqual(forbiddenBody);

    const revokeForbidden = await app.request('/other-user-session/implementation-plan-grants/plan-forbidden', {
      method: 'DELETE',
    });
    expect(revokeForbidden.status).toBe(403);
    expect(await revokeForbidden.json()).toEqual(forbiddenBody);

    const allowed = await app.request(`/${json.data.id}`);
    expect(allowed.status).toBe(200);
  });

  it('lists and durably revokes implementation-plan grants for the session owner', async () => {
    const created = await app.request('/', jsonInit('POST', { agent: { spec: inlineSpec } }));
    expect(created.status).toBe(201);
    const session = SessionIdResponseSchema.parse(await created.json());
    await db
      .updateTable('session')
      .set({ repository_id: 'repo-api', workspace_cwd: '/repo' })
      .where('session_id', '=', session.data.id)
      .execute();
    const grant = mintImplementationPlanGrant({
      tenant_id: TENANT_ID,
      created_by: STANDALONE_REQUEST_CONTEXT.subject.id,
      session_id: session.data.id,
      workspace_cwd: '/repo',
      checkout_id: `sha256:${'1'.repeat(64)}`,
      plan: {
        repository_id: 'repo-api',
        repository_revision: 7,
        branch: 'codex/api-plan',
        head_sha: 'abcdef0123456789',
        file_globs: ['src/**/*.ts'],
        approach: 'Exercise the durable grant API.',
        verify_command_ids: ['verify'],
      },
    });
    await sessionStore.createTurn(makeCreateTurnInput({ sessionId: session.data.id, turnId: 'running-plan-turn' }));
    await sessionStore.persistImplementationPlanGrant({ grant, turn_id: 'running-plan-turn' });

    const listed = await app.request(`/${session.data.id}/implementation-plan-grants`);
    expect(listed.status).toBe(200);
    expect(ImplementationPlanGrantListResponseSchema.parse(await listed.json())).toEqual({ data: [grant] });

    const owner = {
      tenant_id: TENANT_ID,
      created_by: STANDALONE_REQUEST_CONTEXT.subject.id,
      session_id: session.data.id,
    };
    await expect(
      sessionStore.beginImplementationPlanDispatch({
        ...owner,
        turn_id: 'running-plan-turn',
        grant_id: grant.grant_id,
        checkout_id: grant.checkout_id,
        dispatch_id: 'api-in-flight',
      }),
    ).resolves.toEqual({ status: 'admitted' });
    const pendingRevoke = await app.request(
      `/${session.data.id}/implementation-plan-grants/${encodeURIComponent(grant.grant_id)}`,
      { method: 'DELETE' },
    );
    expect(pendingRevoke.status).toBe(409);
    expect(await pendingRevoke.json()).toEqual({
      error: {
        message: 'The grant is revoked for future admissions, but an already-admitted dispatch is still pending.',
      },
    });

    await sessionStore.completeImplementationPlanDispatch({
      ...owner,
      turn_id: 'running-plan-turn',
      grant_id: grant.grant_id,
      dispatch_id: 'api-in-flight',
    });
    const revoked = await app.request(
      `/${session.data.id}/implementation-plan-grants/${encodeURIComponent(grant.grant_id)}`,
      { method: 'DELETE' },
    );
    expect(revoked.status).toBe(200);
    expect(await revoked.json()).toEqual({});

    await sessionStore.persistImplementationPlanGrant({ grant, turn_id: 'running-plan-turn' });

    const afterRevoke = await app.request(`/${session.data.id}/implementation-plan-grants`);
    expect(afterRevoke.status).toBe(200);
    expect(ImplementationPlanGrantListResponseSchema.parse(await afterRevoke.json())).toEqual({ data: [grant] });

    const doneState = makeDoneTurnState();
    await sessionStore.updateTurnState({
      session_id: session.data.id,
      turn_id: 'running-plan-turn',
      state: doneState,
      turn_done_event: makeTurnDoneEvent(doneState),
    });
    const idleList = await app.request(`/${session.data.id}/implementation-plan-grants`);
    expect(idleList.status).toBe(200);
    expect(ImplementationPlanGrantListResponseSchema.parse(await idleList.json())).toEqual({ data: [grant] });
    const idleRevoke = await app.request(
      `/${session.data.id}/implementation-plan-grants/${encodeURIComponent(grant.grant_id)}`,
      { method: 'DELETE' },
    );
    expect(idleRevoke.status).toBe(200);
    await sessionStore.createTurn(
      makeCreateTurnInput({
        sessionId: session.data.id,
        turnId: 'future-plan-turn',
        previousTurnId: 'running-plan-turn',
        firstTurnId: 'running-plan-turn',
      }),
    );
    await expect(
      sessionStore.beginImplementationPlanDispatch({
        ...owner,
        turn_id: 'future-plan-turn',
        grant_id: grant.grant_id,
        checkout_id: grant.checkout_id,
        dispatch_id: 'revoked-idle-grant',
      }),
    ).resolves.toEqual({ status: 'blocked' });
  });

  it('rejects PATCH agent on a named session', async () => {
    const agent = await agentStore.createAgent({
      host_managed: false,
      tenant_id: 'default',
      created_by_subject: {
        subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
        subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
        subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
      },
      name: 'named-agent',
      description: 'Test agent.',
      manifest: AgentSpecSchema.parse({
        model: { name: 'anthropic/claude-sonnet-4-6' },
        instructions: 'from-registry',
      }),
      external_id: null,
    });

    const created = await app.request('/', jsonInit('POST', { agent: { name: agent.name } }));
    expect(created.status).toBe(201);
    const json = (await created.json()) as { data: { id: string } };

    const patchNamed = await app.request(
      `/${json.data.id}`,
      jsonInit('PATCH', { agent: { spec: { ...inlineSpec, instructions: 'nope' } } }),
    );
    expect(patchNamed.status).toBe(422);
  });

  it('allows PATCH agent.spec on inline sessions', async () => {
    const created = await app.request('/', jsonInit('POST', { agent: { spec: inlineSpec } }));
    expect(created.status).toBe(201);
    const { data } = (await created.json()) as { data: { id: string } };

    const patched = await app.request(
      `/${data.id}`,
      jsonInit('PATCH', { agent: { spec: { ...inlineSpec, instructions: 'updated' } } }),
    );
    expect(patched.status).toBe(200);
    const patchedJson = (await patched.json()) as {
      data: { agent: { type: 'inline'; spec: { instructions?: string } } };
    };
    expect(patchedJson.data.agent.spec.instructions).toBe('updated');
  });

  it('creates, renames, assigns, unassigns, and deletes owner-scoped folders without reordering sessions', async () => {
    const createdSession = await app.request('/', jsonInit('POST', { agent: { spec: inlineSpec } }));
    const session = (await createdSession.json()) as {
      data: { id: string; folder_id: string | null; updated_at: string };
    };
    expect(session.data.folder_id).toBeNull();

    const createdFolder = await app.request('/api/session-folders', jsonInit('POST', { name: '  Projects  ' }));
    expect(createdFolder.status).toBe(201);
    const folder = (await createdFolder.json()) as {
      data: { id: string; name: string; created_at: string; updated_at: string };
    };
    expect(folder.data.name).toBe('Projects');

    const listed = await app.request('/api/session-folders');
    expect(await listed.json()).toEqual({ data: [folder.data] });

    const assigned = await app.request(`/${session.data.id}/folder`, jsonInit('PUT', { folder_id: folder.data.id }));
    expect(assigned.status).toBe(200);
    expect(await assigned.json()).toEqual({});

    const afterAssign = await app.request(`/${session.data.id}`);
    const assignedSession = (await afterAssign.json()) as {
      data: { folder_id: string | null; updated_at: string };
    };
    expect(assignedSession.data.folder_id).toBe(folder.data.id);
    expect(assignedSession.data.updated_at).toBe(session.data.updated_at);

    const renamed = await app.request(
      `/api/session-folders/${folder.data.id}`,
      jsonInit('PUT', { name: '  Active  ' }),
    );
    expect(renamed.status).toBe(200);
    await expect(renamed.json()).resolves.toMatchObject({ data: { id: folder.data.id, name: 'Active' } });

    const cleared = await app.request(`/${session.data.id}/folder`, { method: 'DELETE' });
    expect(cleared.status).toBe(200);
    expect(await cleared.json()).toEqual({});

    await app.request(`/${session.data.id}/folder`, jsonInit('PUT', { folder_id: folder.data.id }));
    const deleted = await app.request(`/api/session-folders/${folder.data.id}`, { method: 'DELETE' });
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({});

    const afterDelete = await app.request(`/${session.data.id}`);
    const unassignedSession = (await afterDelete.json()) as {
      data: { folder_id: string | null; updated_at: string };
    };
    expect(unassignedSession.data.folder_id).toBeNull();
    expect(unassignedSession.data.updated_at).toBe(session.data.updated_at);

    const invalid = await app.request('/api/session-folders', jsonInit('POST', { name: '   ' }));
    expect(invalid.status).toBe(400);
  });

  it('lists only the sessions filed in a folder when folder_id is given', async () => {
    const createSession = async () => {
      const created = await app.request('/', jsonInit('POST', { agent: { spec: inlineSpec } }));
      expect(created.status).toBe(201);
      const { data } = (await created.json()) as { data: { id: string } };
      return data.id;
    };
    const createFolder = async (name: string) => {
      const created = await app.request('/api/session-folders', jsonInit('POST', { name }));
      expect(created.status).toBe(201);
      const { data } = (await created.json()) as { data: { id: string } };
      return data.id;
    };
    const listSessions = async (query: string) => {
      const res = await app.request(`/?${query}`);
      expect(res.status).toBe(200);
      return ListSessionsResponseSchema.parse(await res.json());
    };

    const workId = await createFolder('Work');
    const filedIds: string[] = [];
    for (let i = 0; i < 3; i++) {
      const id = await createSession();
      const assigned = await app.request(`/${id}/folder`, jsonInit('PUT', { folder_id: workId }));
      expect(assigned.status).toBe(200);
      filedIds.push(id);
    }
    const otherFolderId = await createFolder('Other');
    const otherId = await createSession();
    await app.request(`/${otherId}/folder`, jsonInit('PUT', { folder_id: otherFolderId }));
    const unfiledId = await createSession();

    const all = await listSessions(`folder_id=${workId}`);
    expect(all.data.map(s => s.id).sort()).toEqual([...filedIds].sort());
    expect(all.data.every(s => s.folder_id === workId)).toBe(true);

    const page1 = await listSessions(`folder_id=${workId}&limit=2`);
    expect(page1.data).toHaveLength(2);
    const next = page1.pagination.next_page_token;
    expect(next).toBeDefined();
    const page2 = await listSessions(`folder_id=${workId}&limit=2&page_token=${encodeURIComponent(next ?? '')}`);
    expect(page2.data).toHaveLength(1);
    const pagedIds = [...page1.data, ...page2.data].map(s => s.id).sort();
    expect(pagedIds).toEqual([...filedIds].sort());

    const empty = await listSessions(`folder_id=${await createFolder('Empty')}`);
    expect(empty.data).toEqual([]);

    const unfiltered = await listSessions('');
    expect(unfiltered.data.map(s => s.id)).toEqual(expect.arrayContaining([...filedIds, otherId, unfiledId]));
  });

  it('lists only the sessions with no folder when no_folder is given', async () => {
    const createSession = async () => {
      const created = await app.request('/', jsonInit('POST', { agent: { spec: inlineSpec } }));
      expect(created.status).toBe(201);
      const { data } = (await created.json()) as { data: { id: string } };
      return data.id;
    };
    const createFolder = async (name: string) => {
      const created = await app.request('/api/session-folders', jsonInit('POST', { name }));
      expect(created.status).toBe(201);
      const { data } = (await created.json()) as { data: { id: string } };
      return data.id;
    };
    const listSessions = async (query: string) => {
      const res = await app.request(`/?${query}`);
      expect(res.status).toBe(200);
      return ListSessionsResponseSchema.parse(await res.json());
    };

    const workId = await createFolder('Work');
    const filedId = await createSession();
    const assigned = await app.request(`/${filedId}/folder`, jsonInit('PUT', { folder_id: workId }));
    expect(assigned.status).toBe(200);
    const looseIds = [await createSession(), await createSession()];

    const all = await listSessions('no_folder=true');
    expect(all.data.map(s => s.id).sort()).toEqual([...looseIds].sort());
    expect(all.data.every(s => s.folder_id === null)).toBe(true);

    const page1 = await listSessions('no_folder=true&limit=1');
    expect(page1.data).toHaveLength(1);
    const next = page1.pagination.next_page_token;
    expect(next).toBeDefined();
    const page2 = await listSessions(`no_folder=true&limit=1&page_token=${encodeURIComponent(next ?? '')}`);
    expect(page2.data).toHaveLength(1);
    expect([...page1.data, ...page2.data].map(s => s.id).sort()).toEqual([...looseIds].sort());

    const off = await listSessions('no_folder=false');
    expect(off.data.map(s => s.id)).toEqual(expect.arrayContaining([filedId, ...looseIds]));

    const combined = await app.request(`/?no_folder=true&folder_id=${workId}`);
    expect(combined.status).toBe(400);
  });

  it("does not assign another user's folder", async () => {
    const createdSession = await app.request('/', jsonInit('POST', { agent: { spec: inlineSpec } }));
    const session = (await createdSession.json()) as { data: { id: string } };
    await sessionStore.createSessionFolder({
      tenant_id: TENANT_ID,
      folder_id: 'private-folder',
      created_by: 'someone-else',
      name: 'Private',
    });

    const response = await app.request(`/${session.data.id}/folder`, jsonInit('PUT', { folder_id: 'private-folder' }));
    expect(response.status).toBe(404);
    const sessionResponse = await app.request(`/${session.data.id}`);
    await expect(sessionResponse.json()).resolves.toMatchObject({
      data: { folder_id: null },
    });
  });

  it('create and PATCH round-trip session metadata', async () => {
    const created = await app.request(
      '/',
      jsonInit('POST', { agent: { spec: inlineSpec }, metadata: { env: 'dev', ticket: 'T-1' } }),
    );
    expect(created.status).toBe(201);
    const createdJson = (await created.json()) as {
      data: { id: string; metadata: Record<string, string> };
    };
    expect(createdJson.data.metadata).toEqual({ env: 'dev', ticket: 'T-1' });

    const omitPatch = await app.request(`/${createdJson.data.id}`, jsonInit('PATCH', {}));
    expect(omitPatch.status).toBe(200);
    const omitJson = (await omitPatch.json()) as { data: { metadata: Record<string, string> } };
    expect(omitJson.data.metadata).toEqual({ env: 'dev', ticket: 'T-1' });

    const replace = await app.request(`/${createdJson.data.id}`, jsonInit('PATCH', { metadata: { env: 'prod' } }));
    expect(replace.status).toBe(200);
    const replaceJson = (await replace.json()) as { data: { metadata: Record<string, string> } };
    expect(replaceJson.data.metadata).toEqual({ env: 'prod' });

    const clear = await app.request(`/${createdJson.data.id}`, jsonInit('PATCH', { metadata: {} }));
    expect(clear.status).toBe(200);
    const clearJson = (await clear.json()) as { data: { metadata: Record<string, string> } };
    expect(clearJson.data.metadata).toEqual({});

    const omittedCreate = await app.request('/', jsonInit('POST', { agent: { spec: inlineSpec } }));
    expect(omittedCreate.status).toBe(201);
    const omittedJson = (await omittedCreate.json()) as { data: { metadata: Record<string, string> } };
    expect(omittedJson.data.metadata).toEqual({});
  });

  it('PATCH title trims, rejects blank/oversized values, and round-trips', async () => {
    const created = await app.request('/', jsonInit('POST', { agent: { spec: inlineSpec } }));
    expect(created.status).toBe(201);
    const createdJson = (await created.json()) as { data: { id: string; title: string | null } };
    expect(createdJson.data.title).toBeNull();

    const renamed = await app.request(`/${createdJson.data.id}`, jsonInit('PATCH', { title: '  Renamed chat  ' }));
    expect(renamed.status).toBe(200);
    const renamedJson = (await renamed.json()) as { data: { title: string | null } };
    expect(renamedJson.data.title).toBe('Renamed chat');

    const reread = await app.request(`/${createdJson.data.id}`);
    const rereadJson = (await reread.json()) as { data: { title: string | null } };
    expect(rereadJson.data.title).toBe('Renamed chat');

    const blank = await app.request(`/${createdJson.data.id}`, jsonInit('PATCH', { title: '   ' }));
    expect(blank.status).toBe(400);

    const tooLong = await app.request(`/${createdJson.data.id}`, jsonInit('PATCH', { title: 'x'.repeat(201) }));
    expect(tooLong.status).toBe(400);

    const stillRenamed = await app.request(`/${createdJson.data.id}`);
    const stillRenamedJson = (await stillRenamed.json()) as { data: { title: string | null } };
    expect(stillRenamedJson.data.title).toBe('Renamed chat');

    const omitPatch = await app.request(`/${createdJson.data.id}`, jsonInit('PATCH', {}));
    expect(omitPatch.status).toBe(200);
    const omitJson = (await omitPatch.json()) as { data: { title: string | null } };
    expect(omitJson.data.title).toBe('Renamed chat');
  });

  it('rejects invalid session metadata on create', async () => {
    const tooLongKey = await app.request(
      '/',
      jsonInit('POST', {
        agent: { spec: inlineSpec },
        metadata: { ['k'.repeat(33)]: 'v' },
      }),
    );
    expect(tooLongKey.status).toBe(400);

    const badCharsetKey = await app.request(
      '/',
      jsonInit('POST', {
        agent: { spec: inlineSpec },
        metadata: { 'env[prod]': 'v' },
      }),
    );
    expect(badCharsetKey.status).toBe(400);

    const tooLongValue = await app.request(
      '/',
      jsonInit('POST', {
        agent: { spec: inlineSpec },
        metadata: { k: 'v'.repeat(129) },
      }),
    );
    expect(tooLongValue.status).toBe(400);
  });

  it('lists by metadata[key]=value containment and rejects bare metadata', async () => {
    const prod = await app.request(
      '/',
      jsonInit('POST', { agent: { spec: inlineSpec }, metadata: { env: 'prod', team: 'platform' } }),
    );
    expect(prod.status).toBe(201);
    const prodId = ((await prod.json()) as { data: { id: string } }).data.id;

    const staging = await app.request(
      '/',
      jsonInit('POST', { agent: { spec: inlineSpec }, metadata: { env: 'staging' } }),
    );
    expect(staging.status).toBe(201);
    const stagingId = ((await staging.json()) as { data: { id: string } }).data.id;

    const filtered = await app.request('/?metadata[env]=prod&metadata[team]=platform');
    expect(filtered.status).toBe(200);
    const filteredIds = ListSessionsResponseSchema.parse(await filtered.json()).data.map(session => session.id);
    expect(filteredIds).toContain(prodId);
    expect(filteredIds).not.toContain(stagingId);

    const bare = await app.request(`/?metadata=${encodeURIComponent(JSON.stringify({ env: 'prod' }))}`);
    expect(bare.status).toBe(400);
  });

  it('POST get-or-create-by-external-id is idempotent and 403s for another creator', async () => {
    const publicPath = await app.request(
      '/get-or-create-by-external-id',
      jsonInit('POST', { external_id: 'run-abc', agent: { spec: inlineSpec } }),
    );
    expect(publicPath.status).toBe(404);

    const created = await app.request(
      '/api/internal/sessions/get-or-create-by-external-id',
      jsonInit('POST', { external_id: 'run-abc', agent: { spec: inlineSpec } }),
    );
    expect(created.status).toBe(201);
    const createdJson = (await created.json()) as {
      data: { id: string; agent: { type: 'inline'; spec: { instructions?: string } } };
    };
    expect(createdJson.data.agent.spec.instructions).toBe('inline');

    const again = await app.request(
      '/api/internal/sessions/get-or-create-by-external-id',
      jsonInit('POST', {
        external_id: 'run-abc',
        agent: { spec: { ...inlineSpec, instructions: 'ignored-on-get' } },
      }),
    );
    expect(again.status).toBe(200);
    const againJson = (await again.json()) as {
      data: { id: string; agent: { type: 'inline'; spec: { instructions?: string } } };
    };
    expect(againJson.data.id).toBe(createdJson.data.id);
    expect(againJson.data.agent.spec.instructions).toBe('inline');

    await sessionStore.createSession({
      tenant_id: 'default',
      session_id: 'someone-elses-session',
      created_by_subject: { subject_id: 'someone-else', subject_type: 'user', subject_display_name: 'someone-else' },
      agent: { type: 'inline', spec: inlineSpec },
      custom: null,
      metadata: {},
      external_id: 'run-theirs',
      source: null,
      is_incognito: false,
      private_expires_at: null,
      privacy_established: false,
    });
    const forbidden = await app.request(
      '/api/internal/sessions/get-or-create-by-external-id',
      jsonInit('POST', { external_id: 'run-theirs', agent: { spec: inlineSpec } }),
    );
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toEqual({
      error: { message: 'Only the session creator can access this session' },
    });
  });

  it('returns 404 when creating a session for a named agent the caller cannot use', async () => {
    deniedCanAccessAgent.mockClear();
    const agent = await agentStore.createAgent({
      host_managed: false,
      tenant_id: 'default',
      created_by_subject: {
        subject_id: STANDALONE_REQUEST_CONTEXT.subject.id,
        subject_type: STANDALONE_REQUEST_CONTEXT.subject.type,
        subject_display_name: STANDALONE_REQUEST_CONTEXT.subject.display_name,
      },
      name: 'forbidden-agent',
      description: 'Test agent.',
      manifest: inlineSpec,
      external_id: null,
    });

    const denyApp = new OpenAPIHono();
    const deniedDeps = {
      ...sessionDeps,
      requestReplyRouter: new RequestReplyRouter(),
      authorizer: denyAllAuthorizer,
    };
    denyApp.route('/', createSessionsRouter(deniedDeps));
    denyApp.route('/api/internal/sessions', createInternalSessionsRouter(deniedDeps));

    const created = await denyApp.request('/', jsonInit('POST', { agent: { name: agent.name } }));
    expect(created.status).toBe(404);
    expect(await created.json()).toEqual({ error: { message: `Agent not found: ${agent.name}` } });

    const getOrCreate = await denyApp.request(
      '/api/internal/sessions/get-or-create-by-external-id',
      jsonInit('POST', { external_id: 'denied-run', agent: { name: agent.name } }),
    );
    expect(getOrCreate.status).toBe(404);
    expect(await getOrCreate.json()).toEqual({ error: { message: `Agent not found: ${agent.name}` } });
    expect(deniedCanAccessAgent.mock.calls.map(([input]) => input.action)).toEqual(['use', 'use']);
  });

  it('rejects create bodies that mix name and AgentSpec fields', async () => {
    const both = await app.request('/', jsonInit('POST', { agent: { name: 'named-agent', ...inlineSpec } }));
    expect(both.status).toBe(400);
  });
});
