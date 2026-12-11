import { OpenAPIHono } from '@hono/zod-openapi';
import {
  AgentSpecSchema,
  InMemorySessionStore,
  Sessions,
  type TurnStreamingEvent,
} from '@truefoundry/trueforge-core/agent-session';
import type { AuditRecordInput } from '@truefoundry/trueforge-core/core';
import { HTTPException } from 'hono/http-exception';
import winston from 'winston';
import { createScheduleExecutionRouter, createSchedulesRouter } from '../../../src/apis/schedules';
import { startTurnInProcess } from '../../../src/apis/turns';
import { TrueForgeAuthorizer, type Authorizer } from '../../../src/auth/authorizer';
import type { RequestContext } from '../../../src/auth/identity';
import { McpCatalog } from '../../../src/catalog/McpCatalog';
import { ScheduleAgentNotFoundError, startScheduleRun } from '../../../src/controller/scheduleDispatch';
import { BriefItemCompletionStore } from '../../../src/db/briefItemCompletionStore';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { ModelPrivacyStore } from '../../../src/db/modelPrivacyStore';
import type { SessionCustom, TurnCustom } from '../../../src/db/sessionCustom';
import { SqliteAgentStore } from '../../../src/db/sqlite/agent-store/SqliteAgentStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteGlobalSettingsStore } from '../../../src/db/sqlite/global-settings-store/SqliteGlobalSettingsStore';
import { SqlitePersonaStore } from '../../../src/db/sqlite/persona-store/SqlitePersonaStore';
import { SqliteScheduleStore } from '../../../src/db/sqlite/schedule-store/SqliteScheduleStore';
import { SqliteSentinelSettingsStore } from '../../../src/db/sqlite/sentinel-settings-store/SqliteSentinelSettingsStore';
import { SqliteSessionStore } from '../../../src/db/sqlite/session-store/SqliteSessionStore';
import { ActiveTurnRegistry } from '../../../src/runtime/activeTurns';
import { CHAT_ASSISTANT_DESCRIPTION, getOrCreateChatAssistantAgent } from '../../../src/runtime/chatAssistant';
import { ChatSearchIndexer } from '../../../src/runtime/chatSearchIndexing';
import { EventSubscriptionRegistry } from '../../../src/runtime/event-subscription';
import { validateAgentSpec } from '../../../src/runtime/sessionResources';
import { TurnDrainRegistry } from '../../../src/runtime/turnDrains';
import {
  CreateScheduleRunResponseSchema,
  GetScheduleResponseSchema,
  GetScheduleToolsResponseSchema,
  ListScheduleRunsResponseSchema,
  ListSchedulesResponseSchema,
  ScheduleManifestSchema,
} from '../../../src/schemas/schedule';
import { deliveryDeps } from '../../fixtures/deliveryDeps';
import { FakeTurnArtifactStore } from '../../fixtures/fakeTurnArtifactStore';
import { uncappedTokenFactoryBudget } from '../../fixtures/uncappedTokenFactoryBudget';

jest.mock('../../../src/controller/scheduleDispatch', () => {
  const actual = jest.requireActual<typeof import('../../../src/controller/scheduleDispatch')>(
    '../../../src/controller/scheduleDispatch',
  );
  return {
    ...actual,
    startScheduleRun: jest.fn().mockResolvedValue(undefined),
  };
});

jest.mock('../../../src/runtime/sessionResources', () => ({
  ...jest.requireActual<typeof import('../../../src/runtime/sessionResources')>(
    '../../../src/runtime/sessionResources',
  ),
  validateAgentSpec: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../../src/apis/turns', () => {
  const actual = jest.requireActual<typeof import('../../../src/apis/turns')>('../../../src/apis/turns');
  return { ...actual, startTurnInProcess: jest.fn() };
});

const mockedStartScheduleRun = startScheduleRun as jest.MockedFunction<typeof startScheduleRun>;
const mockedValidateAgentSpec = jest.mocked(validateAgentSpec);
const mockedStartTurnInProcess = jest.mocked(startTurnInProcess);

const ALICE: RequestContext = {
  tenant_id: 'default',
  subject: { id: 'alice', type: 'user', display_name: 'alice' },
  roles: [],
  user_credential: null,
};
const BOB: RequestContext = {
  tenant_id: 'default',
  subject: { id: 'bob', type: 'user', display_name: 'bob' },
  roles: [],
  user_credential: null,
};
const ADMIN: RequestContext = {
  tenant_id: 'default',
  subject: { id: 'root', type: 'user', display_name: 'root' },
  roles: ['admin'],
  user_credential: null,
};

const scheduleBody = {
  agent_name: 'reporter',
  name: 'daily-report',
  manifest: { task: 'Say hi', cron: '0 13 * * *', timezone: 'UTC' },
};

function stubTurnExecutionDeps(
  agentStore: SqliteAgentStore,
  scheduleStore: SqliteScheduleStore,
  db: ReturnType<typeof createSqliteDb>,
) {
  const sessionStore = new InMemorySessionStore<SessionCustom, TurnCustom>();
  return {
    mcpCatalog: McpCatalog.loadShipped(),
    chatDeletionStore: { listDeletedChatModelUsage: () => Promise.resolve([]) },
    scheduleStore,
    briefItemStore: new BriefItemCompletionStore(db),
    ...deliveryDeps(db),
    sessions: new Sessions<SessionCustom, TurnCustom>({ sessionStore }),
    agentStore,
    personaStore: { getPersona: () => Promise.resolve(undefined) },
    personalizationStore: { getProfile: () => Promise.resolve(undefined) },
    activeTurns: new ActiveTurnRegistry(),
    turnDrains: new TurnDrainRegistry(),
    eventSubscriptions: new EventSubscriptionRegistry<TurnStreamingEvent>(undefined),
    logger: winston.createLogger({ silent: true }),
    resolveModelProviderStore: () => ({}) as never,
    modelPrivacyStore: new ModelPrivacyStore(db),
    resolveMcpServerStore: () => ({}) as never,
    resolveSkillStore: () => ({ resolveTurnSkills: async () => [] }) as never,
    resolveSandboxProviderStore: () => ({}) as never,
    tokenStore: {} as never,
    repositoryStore: {} as never,
    sessionStore: {} as never,
    spaceStore: {} as never,
    turnArtifactStore: new FakeTurnArtifactStore(),
    globalSettingsStore: new SqliteGlobalSettingsStore(db),
    tokenFactoryBudget: uncappedTokenFactoryBudget,
  };
}

async function setup(authorizer: Authorizer = new TrueForgeAuthorizer()) {
  const db = createSqliteDb(':memory:');
  await migrateSqliteToLatest(db);
  const agentStore = new SqliteAgentStore(db);
  const scheduleStore = new SqliteScheduleStore(db);
  await agentStore.createAgent({
    host_managed: false,
    tenant_id: 'default',
    created_by_subject: {
      subject_id: 'alice',
      subject_type: 'user',
      subject_display_name: 'alice',
    },
    name: 'reporter',
    description: 'Test agent.',
    manifest: AgentSpecSchema.parse({ model: { name: 'test-provider/test-model' }, instructions: 'test' }),
    external_id: 'reporter-external-id',
  });

  let current: RequestContext = ALICE;
  let currentAuthorizer = authorizer;
  mockedStartScheduleRun.mockReset();
  mockedStartScheduleRun.mockResolvedValue(undefined);
  mockedValidateAgentSpec.mockReset();
  mockedValidateAgentSpec.mockResolvedValue(undefined);
  const turnDeps = stubTurnExecutionDeps(agentStore, scheduleStore, db);
  const app = new OpenAPIHono();
  app.route(
    '/',
    createSchedulesRouter({
      ...turnDeps,
      resolveAgentStore: () => agentStore,
      withTransaction: callback => db.transaction().execute(callback),
      resolveRequestContext: () => current,
      authorizer: {
        listAgentAccess: input => currentAuthorizer.listAgentAccess(input),
        canAccessAgent: input => currentAuthorizer.canAccessAgent(input),
        getPermissions: input => currentAuthorizer.getPermissions(input),
      },
    }),
  );

  const asUser = (user: RequestContext) => {
    current = user;
  };
  const setAuthorizer = (next: Authorizer) => {
    currentAuthorizer = next;
  };
  const postJson = (path: string, method: string, body: unknown) =>
    app.request(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  return { app, asUser, setAuthorizer, postJson, agentStore, scheduleStore, sessions: turnDeps.sessions, db };
}

describe('schedule RBAC', () => {
  it("hides another user's schedule from get, update, delete, list, and run trigger", async () => {
    const { app, asUser, postJson } = await setup();

    asUser(ALICE);
    const created = await postJson('/', 'POST', scheduleBody);
    expect(created.status).toBe(201);
    const { id } = ((await created.json()) as { data: { id: string } }).data;

    asUser(BOB);
    expect((await app.request(`/${id}`)).status).toBe(403);
    expect((await postJson(`/${id}`, 'PUT', { name: 'renamed', manifest: scheduleBody.manifest })).status).toBe(403);
    expect((await app.request(`/${id}`, { method: 'DELETE' })).status).toBe(403);

    const bobList = await app.request('/');
    expect(bobList.status).toBe(200);
    expect(ListSchedulesResponseSchema.parse(await bobList.json()).data).toEqual([]);

    expect((await app.request(`/${id}/runs`)).status).toBe(403);
    expect((await postJson('/runs', 'POST', { schedule_id: id })).status).toBe(403);
    expect(mockedStartScheduleRun).not.toHaveBeenCalled();
  });

  it('lets the creator see and manage their own schedule', async () => {
    const { app, asUser, postJson } = await setup();

    asUser(ALICE);
    const created = await postJson('/', 'POST', scheduleBody);
    const { id } = ((await created.json()) as { data: { id: string } }).data;

    expect((await app.request(`/${id}`)).status).toBe(200);
    const aliceList = await app.request('/');
    expect(ListSchedulesResponseSchema.parse(await aliceList.json()).data).toHaveLength(1);
    const aliceRuns = await app.request(`/${id}/runs`);
    expect(aliceRuns.status).toBe(200);
    const aliceRunsBody = ListScheduleRunsResponseSchema.parse(await aliceRuns.json());
    expect(aliceRunsBody.data).toEqual([expect.objectContaining({ schedule_id: id })]);
    expect(aliceRunsBody.pagination.next_page_token).toBeUndefined();
    expect((await app.request(`/${id}`, { method: 'DELETE' })).status).toBe(200);
  });

  it('rejects an invalid page_token when listing runs', async () => {
    const { app, asUser, postJson } = await setup();
    asUser(ALICE);
    const created = await postJson('/', 'POST', scheduleBody);
    const { id } = ((await created.json()) as { data: { id: string } }).data;
    const res = await app.request(`/${id}/runs?page_token=not-a-token`);
    expect(res.status).toBe(400);
  });

  it('does not leak existence: a missing schedule is 404, not 403', async () => {
    const { app, asUser, postJson } = await setup();
    asUser(BOB);
    expect((await app.request('/01jqzz000000000000000nope')).status).toBe(404);
    expect((await app.request('/01jqzz000000000000000nope/runs')).status).toBe(404);
    expect((await postJson('/runs', 'POST', { schedule_id: '01jqzz000000000000000nope' })).status).toBe(404);
  });

  it("does not let an OIDC settings admin access another user's schedule", async () => {
    const { app, asUser, postJson } = await setup();

    asUser(ALICE);
    const created = await postJson('/', 'POST', scheduleBody);
    const { id } = ((await created.json()) as { data: { id: string } }).data;

    asUser(ADMIN);
    expect((await app.request(`/${id}`)).status).toBe(403);
    const adminList = await app.request('/');
    expect(ListSchedulesResponseSchema.parse(await adminList.json()).data).toEqual([]);
    expect((await app.request(`/${id}/runs`)).status).toBe(403);
    expect((await postJson(`/${id}`, 'PUT', { name: 'admin-renamed', manifest: scheduleBody.manifest })).status).toBe(
      403,
    );
    expect((await app.request(`/${id}`, { method: 'DELETE' })).status).toBe(403);
    expect((await postJson('/runs', 'POST', { schedule_id: id })).status).toBe(403);
  });

  it('lets an agent manager read schedules and runs but keeps mutations creator-only', async () => {
    const { app, asUser, setAuthorizer, postJson } = await setup();
    asUser(ALICE);
    const created = await postJson('/', 'POST', scheduleBody);
    const id = ((await created.json()) as { data: { id: string } }).data.id;
    setAuthorizer({
      listAgentAccess: input =>
        Promise.resolve(
          input.action === 'manage'
            ? { kind: 'agent_external_ids', agent_external_ids: ['reporter-external-id'] }
            : { kind: 'agent_external_ids', agent_external_ids: [] },
        ),
      canAccessAgent: () => Promise.resolve(false),
      getPermissions: async ({ resourceIds }) => Object.fromEntries(resourceIds.map(id => [id, []])),
    });
    asUser(BOB);
    expect((await app.request(`/${id}`)).status).toBe(200);
    expect(ListSchedulesResponseSchema.parse(await (await app.request('/')).json()).data).toHaveLength(1);
    expect(
      ListSchedulesResponseSchema.parse(await (await app.request('/?created_by_me=true')).json()).data,
    ).toHaveLength(0);
    expect(ListScheduleRunsResponseSchema.parse(await (await app.request(`/${id}/runs`)).json()).data).toHaveLength(1);
    expect((await postJson(`/${id}`, 'PUT', { name: 'renamed', manifest: scheduleBody.manifest })).status).toBe(403);
    expect((await app.request(`/${id}`, { method: 'DELETE' })).status).toBe(403);
    expect((await postJson('/runs', 'POST', { schedule_id: id })).status).toBe(403);

    asUser(ALICE);
    expect(
      ListSchedulesResponseSchema.parse(await (await app.request('/?created_by_me=true')).json()).data.map(
        row => row.id,
      ),
    ).toEqual([id]);
  });
});

describe('the chat a reminder lands in', () => {
  const reminderManifest = {
    task: 'Take the medicine',
    run_at: '2099-01-01T09:00:00.000Z',
    timezone: 'UTC',
    kind: 'reminder',
  };

  it('refuses a caller that names the chat on create or edit', async () => {
    const { asUser, postJson } = await setup();
    asUser(ALICE);
    const named = { ...reminderManifest, origin_session_id: 'someone-elses-chat' };

    expect((await postJson('/', 'POST', { ...scheduleBody, name: 'r-named', manifest: named })).status).toBe(400);
    const created = await postJson('/', 'POST', { ...scheduleBody, name: 'r-plain', manifest: reminderManifest });
    expect(created.status).toBe(201);
    const { id, manifest } = GetScheduleResponseSchema.parse(await created.json()).data;
    expect(manifest.origin_session_id).toBeNull();
    expect((await postJson(`/${id}`, 'PUT', { name: 'r-plain', manifest: named })).status).toBe(400);
  });

  it('keeps the chat a reminder was set in when the reminder is edited', async () => {
    const { asUser, postJson, agentStore, scheduleStore } = await setup();
    asUser(ALICE);
    const agent = await agentStore.getAgent({ tenant_id: 'default', name: 'reporter' });
    if (agent === undefined) {
      throw new Error('Expected the test agent');
    }
    const { schedule } = await scheduleStore.createScheduleAndRun({
      tenant_id: 'default',
      agent_id: agent.id,
      agent_name: agent.name,
      persona_id: null,
      name: 'r-set-in-chat',
      manifest: ScheduleManifestSchema.parse({ ...reminderManifest, origin_session_id: 'alice-chat' }),
      created_by_subject: { subject_id: 'alice', subject_type: 'user', subject_display_name: 'alice' },
      runFrom: new Date(),
    });

    const edited = await postJson(`/${schedule.id}`, 'PUT', {
      name: 'r-set-in-chat',
      manifest: { ...reminderManifest, task: 'Take the blue pill' },
    });

    expect(edited.status).toBe(200);
    const stored = await scheduleStore.getSchedule({ tenant_id: 'default', id: schedule.id });
    expect(stored?.manifest).toMatchObject({ task: 'Take the blue pill', origin_session_id: 'alice-chat' });
  });
});

describe('who a schedule runs as', () => {
  it('names a saved agent by its name and a chat-made schedule by its assistant, never the stored agent name', async () => {
    const { app, asUser, postJson, agentStore, scheduleStore } = await setup();
    asUser(ALICE);
    const fromPage = await postJson('/', 'POST', scheduleBody);
    expect(GetScheduleResponseSchema.parse(await fromPage.json()).data.runs_as).toBe('reporter');

    const alice = { subject_id: 'alice', subject_type: 'user' as const, subject_display_name: 'alice' };
    const chatAgent = await agentStore.createAgent({
      host_managed: true,
      tenant_id: 'default',
      created_by_subject: alice,
      name: 'assistant-0123456789abcdef',
      description: CHAT_ASSISTANT_DESCRIPTION,
      manifest: AgentSpecSchema.parse({ model: { name: 'test-provider/test-model' } }),
      external_id: null,
    });
    await scheduleStore.createScheduleAndRun({
      tenant_id: 'default',
      agent_id: chatAgent.id,
      agent_name: chatAgent.name,
      persona_id: null,
      name: 'lobster-joke',
      manifest: {
        task: 'Tell me a lobster joke.',
        cron: '0 8 * * *',
        timezone: 'UTC',
        status: 'active',
        run_at: null,
        kind: 'task',
        urgent: false,
        origin_session_id: null,
      },
      created_by_subject: alice,
      runFrom: new Date(),
    });

    const listed = ListSchedulesResponseSchema.parse(await (await app.request('/')).json()).data;
    const chatMade = listed.find(schedule => schedule.name === 'lobster-joke');
    expect(chatMade?.runs_as).toBe('Your assistant');
    expect(listed.map(schedule => schedule.runs_as)).not.toContain(chatAgent.name);
  });
});

describe('schedule list agent_names filter', () => {
  it('filters by a single agent_names value and by comma-separated agent_names', async () => {
    const { app, asUser, agentStore, postJson } = await setup();
    await agentStore.createAgent({
      host_managed: false,
      tenant_id: 'default',
      created_by_subject: {
        subject_id: 'alice',
        subject_type: 'user',
        subject_display_name: 'alice',
      },
      name: 'reporter-two',
      description: 'Test agent.',
      manifest: AgentSpecSchema.parse({ model: { name: 'test-provider/test-model' }, instructions: 'test' }),
      external_id: null,
    });

    asUser(ALICE);
    const aliceCreated = await postJson('/', 'POST', scheduleBody);
    const aliceId = ((await aliceCreated.json()) as { data: { id: string } }).data.id;
    const secondCreated = await postJson('/', 'POST', {
      ...scheduleBody,
      agent_name: 'reporter-two',
      name: 'daily-report-two',
    });
    const secondId = ((await secondCreated.json()) as { data: { id: string } }).data.id;

    const single = await app.request('/?agent_names=reporter');
    expect(single.status).toBe(200);
    expect(ListSchedulesResponseSchema.parse(await single.json()).data.map(row => row.id)).toEqual([aliceId]);

    const multi = await app.request('/?agent_names=reporter,reporter-two');
    expect(multi.status).toBe(200);
    expect(
      ListSchedulesResponseSchema.parse(await multi.json())
        .data.map(row => row.id)
        .sort(),
    ).toEqual([aliceId, secondId].sort());

    const withGaps = await app.request('/?agent_names=reporter,,reporter-two');
    expect(withGaps.status).toBe(200);
    expect(
      ListSchedulesResponseSchema.parse(await withGaps.json())
        .data.map(row => row.id)
        .sort(),
    ).toEqual([aliceId, secondId].sort());

    const omitted = await app.request('/');
    expect(ListSchedulesResponseSchema.parse(await omitted.json()).data).toHaveLength(2);

    // Present but empty / comma-only values fail validation.
    for (const query of ['/?agent_names=', '/?agent_names=,,,', '/?agent_names=%20,%20']) {
      const empty = await app.request(query);
      expect(empty.status).toBe(400);
    }
  });
});

describe('create schedule run', () => {
  it('creates a triggered run with a manual-* name and leaves the cron pending run alone', async () => {
    const { asUser, postJson, scheduleStore } = await setup();

    asUser(ALICE);
    const created = await postJson('/', 'POST', scheduleBody);
    const { id: scheduleId } = ((await created.json()) as { data: { id: string } }).data;

    const pendingBefore = await scheduleStore.getScheduledRunFor({ tenant_id: 'default', schedule_id: scheduleId });
    expect(pendingBefore?.status).toBe('scheduled');

    const res = await postJson('/runs', 'POST', { schedule_id: scheduleId });
    expect(res.status).toBe(201);
    const body = CreateScheduleRunResponseSchema.parse(await res.json());
    expect(body.data).toEqual(
      expect.objectContaining({
        schedule_id: scheduleId,
        status: 'triggered',
        reason: null,
        created_by_subject: {
          subject_id: 'alice',
          subject_type: 'user',
          subject_display_name: 'alice',
        },
        name: expect.stringMatching(/^manual-/),
      }),
    );
    expect(body.data.triggered_at).not.toBeNull();

    expect(mockedStartScheduleRun).toHaveBeenCalledWith(
      expect.objectContaining({
        item: expect.objectContaining({ run: expect.objectContaining({ id: body.data.id }) }),
      }),
    );

    const pendingAfter = await scheduleStore.getScheduledRunFor({ tenant_id: 'default', schedule_id: scheduleId });
    expect(pendingAfter?.id).toBe(pendingBefore?.id);
    expect(pendingAfter?.status).toBe('scheduled');

    const runs = await scheduleStore.listRuns({
      tenant_id: 'default',
      schedule_id: scheduleId,
      limit: 25,
      page_token: undefined,
    });
    expect(runs.data.map(r => r.status).sort()).toEqual(['scheduled', 'triggered']);
  });

  it('does not let an OIDC settings admin trigger another creator schedule', async () => {
    const { asUser, postJson } = await setup();

    asUser(ALICE);
    const created = await postJson('/', 'POST', scheduleBody);
    const { id: scheduleId } = ((await created.json()) as { data: { id: string } }).data;

    asUser(ADMIN);
    const res = await postJson('/runs', 'POST', { schedule_id: scheduleId });
    expect(res.status).toBe(403);
    expect(mockedStartScheduleRun).not.toHaveBeenCalled();
  });

  it('marks the run failed and returns 404 when startScheduleRun reports a missing agent', async () => {
    const { asUser, postJson, scheduleStore } = await setup();
    mockedStartScheduleRun.mockRejectedValue(new ScheduleAgentNotFoundError('reporter'));

    asUser(ALICE);
    const created = await postJson('/', 'POST', scheduleBody);
    const { id: scheduleId } = ((await created.json()) as { data: { id: string } }).data;

    const res = await postJson('/runs', 'POST', { schedule_id: scheduleId });
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: { message: string } }).error.message).toBe('Agent not found: reporter');

    const runs = await scheduleStore.listRuns({
      tenant_id: 'default',
      schedule_id: scheduleId,
      limit: 25,
      page_token: undefined,
    });
    const runNow = runs.data.find(r => r.name.startsWith('manual-'));
    expect(runNow?.status).toBe('failed');
    expect(runNow?.reason).toBe('Agent not found: reporter');
  });

  it('returns 404 when creating a schedule for an agent the caller cannot use', async () => {
    const canAccessAgent = jest.fn((_input: Parameters<Authorizer['canAccessAgent']>[0]) => Promise.resolve(false));
    const denyAll: Authorizer = {
      listAgentAccess: () => Promise.resolve({ kind: 'agent_external_ids', agent_external_ids: [] }),
      canAccessAgent,
      getPermissions: async ({ resourceIds }) => Object.fromEntries(resourceIds.map(id => [id, []])),
    };
    const { postJson } = await setup(denyAll);
    const res = await postJson('/', 'POST', scheduleBody);
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: { message: string } }).error.message).toBe('Agent not found: reporter');
    expect(canAccessAgent.mock.calls.map(([input]) => input.action)).toEqual(['use']);
  });

  it('returns 404 on run-now when the caller can access the schedule but not the agent', async () => {
    const { asUser, setAuthorizer, postJson, scheduleStore } = await setup();

    asUser(ALICE);
    const created = await postJson('/', 'POST', scheduleBody);
    const { id: scheduleId } = ((await created.json()) as { data: { id: string } }).data;

    const canAccessAgent = jest.fn((_input: Parameters<Authorizer['canAccessAgent']>[0]) => Promise.resolve(false));
    setAuthorizer({
      listAgentAccess: () => Promise.resolve({ kind: 'agent_external_ids', agent_external_ids: [] }),
      canAccessAgent,
      getPermissions: async ({ resourceIds }) => Object.fromEntries(resourceIds.map(id => [id, []])),
    });

    const res = await postJson('/runs', 'POST', { schedule_id: scheduleId });
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: { message: string } }).error.message).toBe('Agent not found: reporter');
    expect(mockedStartScheduleRun).not.toHaveBeenCalled();

    const runs = await scheduleStore.listRuns({
      tenant_id: 'default',
      schedule_id: scheduleId,
      limit: 25,
      page_token: undefined,
    });
    expect(runs.data.some(r => r.name.startsWith('manual-'))).toBe(false);
    expect(canAccessAgent.mock.calls.map(([input]) => input.action)).toEqual(['use']);
  });
});

describe('internal schedule execution', () => {
  async function seedRun({ timezone = 'UTC' }: { timezone?: string } = {}) {
    mockedStartScheduleRun.mockReset();
    mockedStartScheduleRun.mockResolvedValue(undefined);
    const db = createSqliteDb(':memory:');
    await migrateSqliteToLatest(db);
    const agentStore = new SqliteAgentStore(db);
    const scheduleStore = new SqliteScheduleStore(db);
    const alice = { subject_id: 'alice', subject_type: 'user' as const, subject_display_name: 'alice' };
    const agent = await agentStore.createAgent({
      host_managed: false,
      tenant_id: 'default',
      created_by_subject: alice,
      name: 'reporter',
      description: 'reporter description',
      manifest: AgentSpecSchema.parse({ model: { name: 'test-provider/test-model' }, instructions: 'test' }),
      external_id: 'reporter-external-id',
    });
    const { schedule } = await scheduleStore.createScheduleAndRun({
      tenant_id: 'default',
      agent_id: agent.id,
      agent_name: agent.name,
      persona_id: null,
      name: 'daily-report',
      manifest: {
        task: 'Say hi',
        cron: '0 13 * * *',
        timezone,
        status: 'active',
        run_at: null,
        kind: 'task',
        urgent: false,
        origin_session_id: null,
      },
      created_by_subject: alice,
      runFrom: new Date(),
    });
    const run = await scheduleStore.createRun({
      tenant_id: 'default',
      schedule_id: schedule.id,
      name: 'manual-test',
      scheduled_for: new Date(),
      status: 'triggered',
      created_by_subject: alice,
      triggered_at: new Date(),
    });
    const app = createScheduleExecutionRouter(stubTurnExecutionDeps(agentStore, scheduleStore, db));
    const execute = (scheduleRunId: string) =>
      app.request('/runs/execute', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ schedule_run_id: scheduleRunId }),
      });
    return { agent, run, execute };
  }

  it('executes the persisted run id', async () => {
    const { run, execute } = await seedRun();

    const response = await execute(run.id);

    expect(response.status).toBe(204);
    expect(mockedStartScheduleRun).toHaveBeenCalledWith(
      expect.objectContaining({ item: expect.objectContaining({ run: expect.objectContaining({ id: run.id }) }) }),
    );
  });

  it('starts the run unattended, so it holds what would ask instead of stopping at a card', async () => {
    const { agent, run, execute } = await seedRun();
    const session = await new Sessions<SessionCustom, TurnCustom>({
      sessionStore: new InMemorySessionStore<SessionCustom, TurnCustom>(),
    }).create({
      tenant_id: 'default',
      session_id: 'run-session',
      created_by_subject: { subject_id: 'alice', subject_type: 'user', subject_display_name: 'alice' },
      agent: { type: 'reference', id: agent.id, name: agent.name },
      external_id: run.id,
      source: null,
    });
    mockedStartScheduleRun.mockResolvedValue({
      session,
      input: [{ type: 'user.message', content: 'Say hi' }],
      previous_turn_id: 'none',
      userRef: 'alice',
      agent,
      persona: undefined,
      session_title: 'Daily report · Monday, August 31',
    });
    mockedStartTurnInProcess.mockReset();

    const response = await execute(run.id);

    expect(response.status).toBe(204);
    expect(mockedStartTurnInProcess).toHaveBeenCalledWith(expect.objectContaining({ unattended: true }));
  });

  it('names the run chat for its schedule, from the prepared title, never from its task', async () => {
    const { agent, run, execute } = await seedRun();
    const session = await new Sessions<SessionCustom, TurnCustom>({
      sessionStore: new InMemorySessionStore<SessionCustom, TurnCustom>(),
    }).create({
      tenant_id: 'default',
      session_id: 'run-session-title',
      created_by_subject: { subject_id: 'alice', subject_type: 'user', subject_display_name: 'alice' },
      agent: { type: 'reference', id: agent.id, name: agent.name },
      external_id: run.id,
      source: null,
    });
    mockedStartScheduleRun.mockResolvedValue({
      session,
      input: [{ type: 'user.message', content: 'Say hi' }],
      previous_turn_id: 'none',
      userRef: 'alice',
      agent,
      persona: undefined,
      session_title: 'Daily report · Monday, August 31',
    });
    mockedStartTurnInProcess.mockReset();

    const response = await execute(run.id);

    expect(response.status).toBe(204);
    expect(mockedStartTurnInProcess).toHaveBeenCalledTimes(1);
    expect(mockedStartTurnInProcess.mock.calls[0]?.[0]).toHaveProperty(
      'session_title',
      'Daily report · Monday, August 31',
    );
  });

  it("runs the turn in the schedule's own time zone, so today and times match the owner's day", async () => {
    const { agent, run, execute } = await seedRun({ timezone: 'Asia/Kolkata' });
    const session = await new Sessions<SessionCustom, TurnCustom>({
      sessionStore: new InMemorySessionStore<SessionCustom, TurnCustom>(),
    }).create({
      tenant_id: 'default',
      session_id: 'run-session-tz',
      created_by_subject: { subject_id: 'alice', subject_type: 'user', subject_display_name: 'alice' },
      agent: { type: 'reference', id: agent.id, name: agent.name },
      external_id: run.id,
      source: null,
    });
    mockedStartScheduleRun.mockResolvedValue({
      session,
      input: [{ type: 'user.message', content: 'Say hi' }],
      previous_turn_id: 'none',
      userRef: 'alice',
      agent,
      persona: undefined,
      session_title: 'Daily report · Monday, August 31',
    });
    mockedStartTurnInProcess.mockReset();

    const response = await execute(run.id);

    expect(response.status).toBe(204);
    expect(mockedStartTurnInProcess).toHaveBeenCalledWith(
      expect.objectContaining({ deps: expect.objectContaining({ clientTimezone: 'Asia/Kolkata' }) }),
    );
  });

  it('answers as the persona the schedule kept from its chat, like a chat turn would', async () => {
    const { agent, run, execute } = await seedRun();
    const session = await new Sessions<SessionCustom, TurnCustom>({
      sessionStore: new InMemorySessionStore<SessionCustom, TurnCustom>(),
    }).create({
      tenant_id: 'default',
      session_id: 'run-session-persona',
      created_by_subject: { subject_id: 'alice', subject_type: 'user', subject_display_name: 'alice' },
      agent: { type: 'reference', id: agent.id, name: agent.name },
      external_id: run.id,
      source: null,
    });
    mockedStartScheduleRun.mockResolvedValue({
      session,
      input: [{ type: 'user.message', content: 'Say hi' }],
      previous_turn_id: 'none',
      userRef: 'alice',
      agent,
      persona: {
        tenant_id: 'default',
        id: 'persona-1',
        display_name: 'Zara',
        aliases: [],
        instructions: 'Be brief.',
        model_name: 'openai/gpt-5.2',
        created_by: 'alice',
        created_at: '2026-08-31T00:00:00.000Z',
        updated_at: '2026-08-31T00:00:00.000Z',
        updated_by: 'alice',
        context_authorization: {
          general_memory: { status: 'unconfigured', destination_fingerprint: null },
          learned_profile: { status: 'unconfigured', destination_fingerprint: null },
        },
        authorization_revision: 0,
      },
      session_title: 'Daily report · Monday, August 31',
    });
    mockedStartTurnInProcess.mockReset();

    const response = await execute(run.id);

    expect(response.status).toBe(204);
    expect(mockedStartTurnInProcess).toHaveBeenCalledWith(
      expect.objectContaining({
        deps: expect.objectContaining({
          personaContext: expect.objectContaining({ persona_id: 'persona-1', persona_name: 'Zara' }),
        }),
      }),
    );
  });

  it('maps an unknown run to 404', async () => {
    mockedStartScheduleRun.mockReset();
    mockedStartScheduleRun.mockResolvedValue(undefined);
    const db = createSqliteDb(':memory:');
    await migrateSqliteToLatest(db);
    const agentStore = new SqliteAgentStore(db);
    const scheduleStore = new SqliteScheduleStore(db);
    const app = createScheduleExecutionRouter(stubTurnExecutionDeps(agentStore, scheduleStore, db));

    const response = await app.request('/runs/execute', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ schedule_run_id: 'missing' }),
    });

    expect(response.status).toBe(404);
    expect(mockedStartScheduleRun).not.toHaveBeenCalled();
  });
});

describe('what a schedule runs with', () => {
  const ALICE_SUBJECT = { subject_id: 'alice', subject_type: 'user' as const, subject_display_name: 'alice' };
  const CHAT_SPEC = AgentSpecSchema.parse({
    model: { name: 'test-provider/chat-model' },
    instructions: 'Be brief.',
    mcp_servers: [{ name: 'calendar', enable_tools: ['@read-only'] }],
    config: { sandbox: { enabled: false } },
  });
  const TOOLS = { connectors: ['mail', 'calendar'], skills: ['digest'], sandbox_enabled: true };

  type Built = Awaited<ReturnType<typeof setup>>;

  /** A schedule made in a chat, which runs as the agent the host made from that chat's own setup. */
  async function chatSchedule(built: Built, name = 'morning-brief') {
    const agent = await getOrCreateChatAssistantAgent({
      tenant_id: 'default',
      owner: ALICE_SUBJECT,
      name: 'assistant-chat0001',
      spec: CHAT_SPEC,
      agentStore: built.agentStore,
    });
    const { schedule } = await built.scheduleStore.createScheduleAndRun({
      tenant_id: 'default',
      agent_id: agent.id,
      agent_name: agent.name,
      name,
      persona_id: null,
      manifest: ScheduleManifestSchema.parse({ task: 'Say hi', cron: '0 13 * * *', timezone: 'UTC' }),
      created_by_subject: ALICE_SUBJECT,
      runFrom: new Date(),
    });
    return { schedule, agent };
  }

  it("shows the tools a chat's schedule runs with, as its own", async () => {
    const built = await setup();
    const { schedule, agent } = await chatSchedule(built);
    const response = await built.app.request(`/${schedule.id}/tools`);
    expect(response.status).toBe(200);
    expect(GetScheduleToolsResponseSchema.parse(await response.json()).data).toEqual({
      source: 'schedule',
      agent_name: agent.name,
      connectors: ['calendar'],
      skills: [],
      sandbox_enabled: false,
    });
  });

  it('saves new tools on the schedule, and the next run has exactly those tools', async () => {
    const built = await setup();
    const { schedule, agent } = await chatSchedule(built);
    const other = await chatSchedule(built, 'evening-brief');

    const saved = await built.postJson(`/${schedule.id}/tools`, 'PUT', TOOLS);
    expect(saved.status).toBe(200);
    expect(GetScheduleToolsResponseSchema.parse(await saved.json()).data).toMatchObject(TOOLS);

    const reread = await built.app.request(`/${schedule.id}/tools`);
    expect(GetScheduleToolsResponseSchema.parse(await reread.json()).data).toMatchObject(TOOLS);

    // The run is prepared from the stored schedule, the way the dispatcher does it.
    const actual = jest.requireActual<typeof import('../../../src/controller/scheduleDispatch')>(
      '../../../src/controller/scheduleDispatch',
    );
    const stored = await built.scheduleStore.getSchedule({ tenant_id: 'default', id: schedule.id });
    const pending = await built.scheduleStore.getScheduledRunFor({ tenant_id: 'default', schedule_id: schedule.id });
    if (stored === undefined || pending === undefined) {
      throw new Error('The schedule or its run was not saved.');
    }
    const prepared = await actual.startScheduleRun({
      item: { run: pending, schedule: stored },
      sessions: built.sessions,
      agentStore: built.agentStore,
      personaStore: { getPersona: () => Promise.resolve(undefined) },
      briefItems: { listCompletedSince: () => Promise.resolve([]) },
    });
    const runSpec = prepared?.agent.manifest;
    expect(runSpec?.mcp_servers?.map(server => server.name)).toEqual(['mail', 'calendar']);
    expect(runSpec?.skills?.map(skill => skill.name)).toEqual(['digest']);
    expect(runSpec?.config.sandbox.enabled).toBe(true);
    // What the chat set up besides the tools carries over, including a kept connector's own settings.
    expect(runSpec?.instructions).toBe('Be brief.');
    expect(runSpec?.model.name).toBe('test-provider/chat-model');
    expect(runSpec?.mcp_servers?.find(server => server.name === 'calendar')?.enable_tools).toEqual(['@read-only']);

    // The agent the chat made is not edited, and a sibling schedule keeps running with it.
    expect(prepared?.agent.id).not.toBe(agent.id);
    const untouched = await built.agentStore.getAgent({ tenant_id: 'default', id: agent.id });
    expect(untouched?.manifest).toEqual(CHAT_SPEC);
    expect((await built.scheduleStore.getSchedule({ tenant_id: 'default', id: other.schedule.id }))?.agent_id).toBe(
      agent.id,
    );
    expect(stored.manifest).toEqual(schedule.manifest);
  });

  it('still runs unattended after the tools change, so a send is held and never runs', async () => {
    const built = await setup();
    const { schedule } = await chatSchedule(built);
    await built.postJson(`/${schedule.id}/tools`, 'PUT', TOOLS);
    const run = await built.scheduleStore.createRun({
      tenant_id: 'default',
      schedule_id: schedule.id,
      name: 'manual-test',
      scheduled_for: new Date(),
      status: 'triggered',
      created_by_subject: ALICE_SUBJECT,
      triggered_at: new Date(),
    });
    const actual = jest.requireActual<typeof import('../../../src/controller/scheduleDispatch')>(
      '../../../src/controller/scheduleDispatch',
    );
    mockedStartScheduleRun.mockImplementation(actual.startScheduleRun);
    mockedStartTurnInProcess.mockReset();
    const execution = createScheduleExecutionRouter(
      stubTurnExecutionDeps(built.agentStore, built.scheduleStore, built.db),
    );

    const response = await execution.request('/runs/execute', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ schedule_run_id: run.id }),
    });

    expect(response.status).toBe(204);
    const started = mockedStartTurnInProcess.mock.calls[0]?.[0];
    expect(started?.unattended).toBe(true);
    // The run's chat is named for the schedule, never for its task text.
    expect(started?.session_title).toContain('Morning brief');
    expect(started?.session_title).not.toContain('Say hi');
    // The tools changed what the run can reach, not how it asks: the dispatcher's own flag still decides.
    expect(started).toEqual(expect.objectContaining({ unattended: true, userRef: 'alice' }));
  });

  it('shares one agent between schedules saved with the same tools', async () => {
    const built = await setup();
    const first = await chatSchedule(built);
    const second = await chatSchedule(built, 'evening-brief');
    await built.postJson(`/${first.schedule.id}/tools`, 'PUT', TOOLS);
    await built.postJson(`/${second.schedule.id}/tools`, 'PUT', TOOLS);
    const [one, two] = await Promise.all(
      [first, second].map(({ schedule }) => built.scheduleStore.getSchedule({ tenant_id: 'default', id: schedule.id })),
    );
    expect(one?.agent_id).toBe(two?.agent_id);
  });

  it('says where the tools come from for a schedule that runs as a saved agent, and does not change that agent', async () => {
    const built = await setup();
    const created = await built.postJson('/', 'POST', scheduleBody);
    const { id } = ((await created.json()) as { data: { id: string } }).data;

    const shown = await built.app.request(`/${id}/tools`);
    expect(GetScheduleToolsResponseSchema.parse(await shown.json()).data).toMatchObject({
      source: 'saved_agent',
      agent_name: 'reporter',
    });

    const refused = await built.postJson(`/${id}/tools`, 'PUT', TOOLS);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({
      error: {
        message: "The tools of this schedule come from the agent reporter. Change them on that agent's page.",
      },
    });
    const agent = await built.agentStore.getAgent({ tenant_id: 'default', name: 'reporter' });
    expect(agent?.manifest.mcp_servers).toBeUndefined();
    expect((await built.scheduleStore.getSchedule({ tenant_id: 'default', id }))?.agent_name).toBe('reporter');
  });

  it('refuses skills without the sandbox and saves nothing', async () => {
    const built = await setup();
    const { schedule, agent } = await chatSchedule(built);
    const response = await built.postJson(`/${schedule.id}/tools`, 'PUT', { ...TOOLS, sandbox_enabled: false });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      error: { message: 'Skills need the sandbox. Turn the sandbox on or remove the skills.' },
    });
    expect((await built.scheduleStore.getSchedule({ tenant_id: 'default', id: schedule.id }))?.agent_id).toBe(agent.id);
  });

  it('refuses tools the server does not have, with the next step, and saves nothing', async () => {
    const built = await setup();
    const { schedule, agent } = await chatSchedule(built);
    mockedValidateAgentSpec.mockRejectedValueOnce(new HTTPException(422, { message: 'Unknown MCP server "mail"' }));
    const response = await built.postJson(`/${schedule.id}/tools`, 'PUT', TOOLS);
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      error: { message: 'Unknown MCP server "mail". Pick from the tools the form lists, then save again.' },
    });
    expect((await built.scheduleStore.getSchedule({ tenant_id: 'default', id: schedule.id }))?.agent_id).toBe(agent.id);
  });

  it('keeps the tools of one person private to them', async () => {
    const built = await setup();
    const { schedule } = await chatSchedule(built);
    built.asUser(BOB);
    expect((await built.app.request(`/${schedule.id}/tools`)).status).toBe(403);
    expect((await built.postJson(`/${schedule.id}/tools`, 'PUT', TOOLS)).status).toBe(403);
  });

  it('keeps the schedule when another schedule already has its name with these tools', async () => {
    const built = await setup();
    const first = await chatSchedule(built);
    const second = await chatSchedule(built, 'evening-brief');
    await built.postJson(`/${first.schedule.id}/tools`, 'PUT', TOOLS);
    // Same name as the first schedule, now on the agent with these tools.
    const { schedule: clash } = await built.scheduleStore.createScheduleAndRun({
      tenant_id: 'default',
      agent_id:
        (await built.scheduleStore.getSchedule({ tenant_id: 'default', id: first.schedule.id }))?.agent_id ?? '',
      agent_name:
        (await built.scheduleStore.getSchedule({ tenant_id: 'default', id: first.schedule.id }))?.agent_name ?? '',
      name: 'evening-brief',
      persona_id: null,
      manifest: second.schedule.manifest,
      created_by_subject: ALICE_SUBJECT,
      runFrom: new Date(),
    });
    expect(clash.name).toBe('evening-brief');
    const response = await built.postJson(`/${second.schedule.id}/tools`, 'PUT', TOOLS);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: { message: 'You already have a schedule with this name and these tools. Rename one, then try again.' },
    });
    expect((await built.scheduleStore.getSchedule({ tenant_id: 'default', id: second.schedule.id }))?.agent_id).toBe(
      second.agent.id,
    );
  });
});

describe('audit rows for schedule firings', () => {
  const ALICE_SUBJECT = { subject_id: 'alice', subject_type: 'user' as const, subject_display_name: 'alice' };

  function auditRecorder() {
    const records: AuditRecordInput[] = [];
    return {
      records,
      audit: {
        record: (input: AuditRecordInput) => {
          records.push(input);
          return Promise.resolve();
        },
      },
    };
  }

  it('writes one logged row for a schedule firing, keyed on the run chat', async () => {
    const built = await setup();
    const { schedule } = await built.scheduleStore.createScheduleAndRun({
      tenant_id: 'default',
      agent_id: (await built.agentStore.getAgent({ tenant_id: 'default', name: 'reporter' }))?.id ?? '',
      agent_name: 'reporter',
      name: 'daily-report',
      persona_id: null,
      manifest: ScheduleManifestSchema.parse({ task: 'Say hi', cron: '0 13 * * *', timezone: 'UTC' }),
      created_by_subject: ALICE_SUBJECT,
      runFrom: new Date(),
    });
    const run = await built.scheduleStore.createRun({
      tenant_id: 'default',
      schedule_id: schedule.id,
      name: 'manual-test',
      scheduled_for: new Date(),
      status: 'triggered',
      created_by_subject: ALICE_SUBJECT,
      triggered_at: new Date(),
    });
    const actual = jest.requireActual<typeof import('../../../src/controller/scheduleDispatch')>(
      '../../../src/controller/scheduleDispatch',
    );
    mockedStartScheduleRun.mockImplementation(actual.startScheduleRun);
    mockedStartTurnInProcess.mockReset();
    const { records, audit } = auditRecorder();
    const deps = { ...stubTurnExecutionDeps(built.agentStore, built.scheduleStore, built.db), audit };
    const execution = createScheduleExecutionRouter(deps);

    const response = await execution.request('/runs/execute', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ schedule_run_id: run.id }),
    });

    expect(response.status).toBe(204);
    const runSession = await deps.sessions.getByExternalId({ tenant_id: 'default', external_id: run.id });
    expect(runSession).toBeDefined();
    expect(records).toEqual([
      expect.objectContaining({
        tenant_id: 'default',
        created_by: 'alice',
        conversation_id: runSession?.session_id,
        tier: 1,
        tool_name: 'create_schedule',
        description: 'The schedule "daily-report" ran.',
        outcome: 'logged',
        auto_deny_reason: null,
      }),
    ]);
  });

  it('writes the delivery row and the firing row for a reminder, both keyed on the chat it was set in', async () => {
    const built = await setup();
    const agent = await built.agentStore.getAgent({ tenant_id: 'default', name: 'reporter' });
    if (agent === undefined) {
      throw new Error('The reporter agent was not created.');
    }
    const originStore = new SqliteSessionStore(built.db);
    await originStore.createSession({
      tenant_id: 'default',
      session_id: 'origin-chat',
      created_by_subject: ALICE_SUBJECT,
      agent: { type: 'reference', id: agent.id, name: agent.name },
      custom: null,
      metadata: {},
      external_id: null,
      source: null,
      is_incognito: false,
      private_expires_at: null,
      privacy_established: false,
    });
    const { schedule, pendingRun } = await built.scheduleStore.createScheduleAndRun({
      tenant_id: 'default',
      agent_id: agent.id,
      agent_name: agent.name,
      name: 'reminder-medicine',
      persona_id: null,
      manifest: ScheduleManifestSchema.parse({
        task: 'Take the medicine',
        run_at: '2026-10-19T18:00:00-04:00',
        timezone: 'America/New_York',
        kind: 'reminder',
        origin_session_id: 'origin-chat',
      }),
      created_by_subject: ALICE_SUBJECT,
      runFrom: new Date('2026-10-18T12:00:00.000Z'),
    });
    if (pendingRun === undefined) {
      throw new Error('Expected the reminder to queue a run');
    }
    expect(schedule.manifest.kind).toBe('reminder');
    const sessionStore = new SqliteSessionStore(built.db);
    const { records, audit } = auditRecorder();
    const execution = createScheduleExecutionRouter({
      ...stubTurnExecutionDeps(built.agentStore, built.scheduleStore, built.db),
      sessions: new Sessions<SessionCustom, TurnCustom>({ sessionStore }),
      sessionStore,
      audit,
      deliveryService: deliveryDeps(built.db, audit).deliveryService,
      reminderReach: deliveryDeps(built.db, audit).reminderReach,
    });

    const response = await execution.request('/runs/execute', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ schedule_run_id: pendingRun.id }),
    });

    expect(response.status).toBe(204);
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({
      tenant_id: 'default',
      created_by: 'alice',
      tier: 1,
      tool_name: 'delivery.created',
      outcome: 'logged',
    });
    expect(records[0]?.description).toContain('Take the medicine');
    expect(records[1]).toMatchObject({
      tenant_id: 'default',
      created_by: 'alice',
      tier: 1,
      tool_name: 'set_reminder',
      description: 'The reminder ran: Take the medicine',
      outcome: 'logged',
    });
    expect(records[0]?.conversation_id).toBe('origin-chat');
    expect(records[1]?.conversation_id).toBe(records[0]?.conversation_id);
  });

  it('still runs a reminder whose origin chat was deleted, and leaves a feed item with no link', async () => {
    const built = await setup();
    const agent = await built.agentStore.getAgent({ tenant_id: 'default', name: 'reporter' });
    if (agent === undefined) {
      throw new Error('The reporter agent was not created.');
    }
    const originStore = new SqliteSessionStore(built.db);
    await originStore.createSession({
      tenant_id: 'default',
      session_id: 'origin-chat',
      created_by_subject: ALICE_SUBJECT,
      agent: { type: 'reference', id: agent.id, name: agent.name },
      custom: null,
      metadata: {},
      external_id: null,
      source: null,
      is_incognito: false,
      private_expires_at: null,
      privacy_established: false,
    });
    const { pendingRun } = await built.scheduleStore.createScheduleAndRun({
      tenant_id: 'default',
      agent_id: agent.id,
      agent_name: agent.name,
      name: 'reminder-medicine',
      persona_id: null,
      manifest: ScheduleManifestSchema.parse({
        task: 'Take the medicine',
        run_at: '2026-10-19T18:00:00-04:00',
        timezone: 'America/New_York',
        kind: 'reminder',
        origin_session_id: 'origin-chat',
      }),
      created_by_subject: ALICE_SUBJECT,
      runFrom: new Date('2026-10-18T12:00:00.000Z'),
    });
    if (pendingRun === undefined) {
      throw new Error('Expected the reminder to queue a run');
    }
    await originStore.deleteSession({ tenant_id: 'default', session_id: 'origin-chat' });
    const { records, audit } = auditRecorder();
    const deps = deliveryDeps(built.db, audit);
    const execution = createScheduleExecutionRouter({
      ...stubTurnExecutionDeps(built.agentStore, built.scheduleStore, built.db),
      sessions: new Sessions<SessionCustom, TurnCustom>({ sessionStore: originStore }),
      sessionStore: originStore,
      audit,
      deliveryService: deps.deliveryService,
    });

    const response = await execution.request('/runs/execute', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ schedule_run_id: pendingRun.id }),
    });

    expect(response.status).toBe(204);
    const page = await deps.deliveryStore.list({ tenant_id: 'default', created_by: 'alice', limit: 10 });
    expect(page.deliveries).toHaveLength(1);
    expect(page.deliveries[0]).toMatchObject({ kind: 'reminder', text: 'Take the medicine', link: null });
    expect(records.map(record => record.tool_name)).toEqual(['delivery.created', 'set_reminder']);
    expect(records[1]?.conversation_id).toBe('');
    await expect(originStore.getSession({ tenant_id: 'default', session_id: 'origin-chat' })).resolves.toBeUndefined();
  });

  it('adds a delivered reminder to the past-chat search as soon as it is written', async () => {
    const built = await setup();
    const agent = await built.agentStore.getAgent({ tenant_id: 'default', name: 'reporter' });
    if (agent === undefined) {
      throw new Error('The reporter agent was not created.');
    }
    const { pendingRun } = await built.scheduleStore.createScheduleAndRun({
      tenant_id: 'default',
      agent_id: agent.id,
      agent_name: agent.name,
      name: 'reminder-medicine',
      persona_id: null,
      manifest: ScheduleManifestSchema.parse({
        task: 'Take the medicine',
        run_at: '2026-10-19T18:00:00-04:00',
        timezone: 'America/New_York',
        kind: 'reminder',
        origin_session_id: 'origin-chat',
      }),
      created_by_subject: ALICE_SUBJECT,
      runFrom: new Date('2026-10-18T12:00:00.000Z'),
    });
    if (pendingRun === undefined) {
      throw new Error('Expected the reminder to queue a run');
    }
    const sessionStore = new SqliteSessionStore(built.db);
    await sessionStore.createSession({
      tenant_id: 'default',
      session_id: 'origin-chat',
      created_by_subject: ALICE_SUBJECT,
      agent: { type: 'reference', id: agent.id, name: agent.name },
      custom: null,
      metadata: {},
      external_id: null,
      source: null,
      is_incognito: false,
      private_expires_at: null,
      privacy_established: false,
    });
    const sentinelSettingsStore = new SqliteSentinelSettingsStore(built.db);
    await sentinelSettingsStore.patch({
      tenant_id: 'default',
      created_by: 'alice',
      offline_mode: undefined,
      tier2_auto_allow: undefined,
      search_without_asking: undefined,
      maps_without_asking: undefined,
      sandbox_without_asking: undefined,
      chat_search_enabled: true,
      package_downloads_without_project_allowed: undefined,
    });
    const execution = createScheduleExecutionRouter({
      ...stubTurnExecutionDeps(built.agentStore, built.scheduleStore, built.db),
      sessions: new Sessions<SessionCustom, TurnCustom>({ sessionStore }),
      sessionStore,
      chatSearchIndexer: new ChatSearchIndexer({
        sessionStore,
        globalSettingsStore: new SqliteGlobalSettingsStore(built.db),
        sentinelSettingsStore,
        personaStore: new SqlitePersonaStore(built.db),
        logger: winston.createLogger({ silent: true }),
      }),
    });

    const response = await execution.request('/runs/execute', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ schedule_run_id: pendingRun.id }),
    });

    expect(response.status).toBe(204);
    const hits = await sessionStore.searchChatHistory({
      tenant_id: 'default',
      query: 'medicine',
      created_by_subject_id: 'alice',
      exclude_session_id: null,
      personas: { kind: 'only', persona_ids: [], include_main_assistant: true },
      from: null,
      to: null,
      limit: 8,
    });
    expect(hits).toHaveLength(1);
    expect(hits[0]?.snippet).toContain('Take the medicine');
  });
});
