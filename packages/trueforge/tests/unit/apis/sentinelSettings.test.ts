import type { SearchChatHistoryInput } from '@truefoundry/trueforge-core/agent-session/store/ISessionStore';
import { HTTPException } from 'hono/http-exception';
import { makeAgentSpec } from '../../../../trueforge-core/tests/agent-session/testHelpers';
import type { Authenticator } from '../../../src/auth/authenticator';
import type { RequestContext } from '../../../src/auth/identity';
import { SqliteGlobalSettingsStore } from '../../../src/db/sqlite/global-settings-store/SqliteGlobalSettingsStore';
import { packageMirrorTokens } from '../../../src/sandbox/mirrors/packageMirrorTokens';
import { GetSentinelUserSettingsResponseSchema } from '../../../src/schemas/sentinelSettings';
import { startApprovalTestServer, type ApprovalTestServer } from '../../fixtures/approvalTestServer';

const SETTINGS_PATH = '/api/v1/user/settings/sentinel';

/** Identifies the caller by `x-test-user`; a request without it is unauthenticated. */
const headerAuthenticator: Authenticator = {
  authenticate: c => {
    const user = c.req.header('x-test-user');
    if (user === undefined) {
      return Promise.reject(new HTTPException(401, { message: 'Authentication required' }));
    }
    const context: RequestContext = {
      tenant_id: 'default',
      subject: { id: user, type: 'user', display_name: user },
      roles: [],
      user_credential: null,
    };
    return Promise.resolve(context);
  },
};

function asUser(user: string, init?: RequestInit): RequestInit {
  const headers = new Headers(init?.headers);
  headers.set('x-test-user', user);
  if (init?.body !== undefined) {
    headers.set('content-type', 'application/json');
  }
  return { ...init, headers };
}

function patch(user: string, body: unknown): RequestInit {
  return asUser(user, { method: 'PATCH', body: JSON.stringify(body) });
}

describe('Sentinel user settings routes', () => {
  let server: ApprovalTestServer;

  beforeAll(async () => {
    server = await startApprovalTestServer({ authenticator: headerAuthenticator });
  }, 60_000);

  afterAll(async () => {
    await server.close();
  });

  async function read(user: string) {
    const response = await server.request(SETTINGS_PATH, asUser(user));
    expect(response.status).toBe(200);
    // Parsed through the wire schema so a drifting response fails here, not only on a wrong value.
    return GetSentinelUserSettingsResponseSchema.parse(await response.json()).data;
  }

  it('requires authentication on both verbs', async () => {
    expect((await server.request(SETTINGS_PATH)).status).toBe(401);
    const unauthenticatedPatch = await server.request(SETTINGS_PATH, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ offline_mode: true }),
    });
    expect(unauthenticatedPatch.status).toBe(401);
  });

  it('reads the defaults for a user who saved nothing', async () => {
    expect(await read('fresh-user')).toEqual({
      offline_mode: false,
      tier2_auto_allow: [],
      search_without_asking: true,
      maps_without_asking: true,
      sandbox_without_asking: true,
      chat_search_enabled: false,
      package_downloads_without_project_allowed: false,
    });
  });

  it('saves a patch, merges later patches and keeps users isolated', async () => {
    const saved = await server.request(SETTINGS_PATH, patch('alice', { tier2_auto_allow: ['file_write'] }));
    expect(saved.status).toBe(200);
    expect(GetSentinelUserSettingsResponseSchema.parse(await saved.json()).data).toEqual({
      offline_mode: false,
      tier2_auto_allow: ['file_write'],
      search_without_asking: true,
      maps_without_asking: true,
      sandbox_without_asking: true,
      chat_search_enabled: false,
      package_downloads_without_project_allowed: false,
    });

    await server.request(SETTINGS_PATH, patch('alice', { offline_mode: true }));
    await server.request(SETTINGS_PATH, patch('alice', { search_without_asking: false }));
    expect(await read('alice')).toEqual({
      offline_mode: true,
      tier2_auto_allow: ['file_write'],
      search_without_asking: false,
      maps_without_asking: true,
      sandbox_without_asking: true,
      chat_search_enabled: false,
      package_downloads_without_project_allowed: false,
    });
    expect(await read('bob')).toEqual({
      offline_mode: false,
      tier2_auto_allow: [],
      search_without_asking: true,
      maps_without_asking: true,
      sandbox_without_asking: true,
      chat_search_enabled: false,
      package_downloads_without_project_allowed: false,
    });
  });

  it('round-trips the maps setting in snake_case and leaves the other fields alone', async () => {
    const saved = await server.request(SETTINGS_PATH, patch('dana', { maps_without_asking: true }));
    expect(saved.status).toBe(200);
    expect(await read('dana')).toEqual({
      offline_mode: false,
      tier2_auto_allow: [],
      search_without_asking: true,
      maps_without_asking: true,
      sandbox_without_asking: true,
      chat_search_enabled: false,
      package_downloads_without_project_allowed: false,
    });

    await server.request(SETTINGS_PATH, patch('dana', { maps_without_asking: false }));
    expect((await read('dana')).maps_without_asking).toBe(false);
  });

  it('runs the sandbox without asking by default and round-trips the sandbox setting in snake_case', async () => {
    expect((await read('erin')).sandbox_without_asking).toBe(true);

    const saved = await server.request(SETTINGS_PATH, patch('erin', { sandbox_without_asking: false }));
    expect(saved.status).toBe(200);
    expect(await read('erin')).toEqual({
      offline_mode: false,
      tier2_auto_allow: [],
      search_without_asking: true,
      maps_without_asking: true,
      sandbox_without_asking: false,
      chat_search_enabled: false,
      package_downloads_without_project_allowed: false,
    });

    await server.request(SETTINGS_PATH, patch('erin', { sandbox_without_asking: true }));
    expect((await read('erin')).sandbox_without_asking).toBe(true);
  });

  it('rejects an unknown Tier 2 kind and a non-boolean offline, search or maps setting', async () => {
    const unknownKind = await server.request(SETTINGS_PATH, patch('carol', { tier2_auto_allow: ['reformat_disk'] }));
    expect(unknownKind.status).toBe(400);
    const badOffline = await server.request(SETTINGS_PATH, patch('carol', { offline_mode: 'yes' }));
    expect(badOffline.status).toBe(400);
    const badSearch = await server.request(SETTINGS_PATH, patch('carol', { search_without_asking: 'no' }));
    expect(badSearch.status).toBe(400);
    const badMaps = await server.request(SETTINGS_PATH, patch('carol', { maps_without_asking: 'yes' }));
    expect(badMaps.status).toBe(400);
    const badSandbox = await server.request(SETTINGS_PATH, patch('carol', { sandbox_without_asking: 'yes' }));
    expect(badSandbox.status).toBe(400);
    expect(await read('carol')).toEqual({
      offline_mode: false,
      tier2_auto_allow: [],
      search_without_asking: true,
      maps_without_asking: true,
      sandbox_without_asking: true,
      chat_search_enabled: false,
      package_downloads_without_project_allowed: false,
    });
  });

  it('saves the download allowance for chats without a project on its own', async () => {
    const saved = await server.request(
      SETTINGS_PATH,
      patch('fran', { package_downloads_without_project_allowed: true }),
    );
    expect(saved.status).toBe(200);
    expect((await read('fran')).package_downloads_without_project_allowed).toBe(true);
    expect((await read('fran')).offline_mode).toBe(false);

    const bad = await server.request(
      SETTINGS_PATH,
      patch('fran', { package_downloads_without_project_allowed: 'yes' }),
    );
    expect(bad.status).toBe(400);
  });

  it('turning the allowance off takes back the person\u2019s live project-less download grants at once', async () => {
    await server.request(SETTINGS_PATH, patch('gwen', { package_downloads_without_project_allowed: true }));
    const withoutProject = packageMirrorTokens.issue({
      tenant_id: 'default',
      created_by: 'gwen',
      session_id: 'gwen-chat',
    });
    const withProject = packageMirrorTokens.issue({
      tenant_id: 'default',
      created_by: 'gwen',
      session_id: 'gwen-chat',
      repository_id: 'repo-1',
    });
    expect(packageMirrorTokens.resolve(withoutProject)).toBeDefined();

    const saved = await server.request(
      SETTINGS_PATH,
      patch('gwen', { package_downloads_without_project_allowed: false }),
    );
    expect(saved.status).toBe(200);
    expect(packageMirrorTokens.resolve(withoutProject)).toBeUndefined();
    expect(packageMirrorTokens.resolve(withProject)).toBeDefined();
    packageMirrorTokens.revokeSession('gwen-chat');
  });

  it('removes the person index when the past-chat search is turned off, and asks for a pass when it is turned on', async () => {
    const store = server.sessionStore();
    await store.createSession({
      tenant_id: 'default',
      session_id: 'chat-searchable',
      created_by_subject: { subject_id: 'searcher', subject_type: 'user', subject_display_name: 'searcher' },
      agent: { type: 'inline', spec: makeAgentSpec() },
      custom: null,
      metadata: {},
      external_id: null,
      source: null,
      is_incognito: false,
      private_expires_at: null,
      privacy_established: false,
    });
    await store.indexChatMessages({
      tenant_id: 'default',
      session_id: 'chat-searchable',
      turn_id: 'turn-1',
      persona_id: null,
      documents: [{ message_id: 'user', role: 'user', text: 'the ferry leaves at nine', created_at: new Date() }],
    });
    const search: SearchChatHistoryInput = {
      tenant_id: 'default',
      query: 'ferry',
      created_by_subject_id: 'searcher',
      exclude_session_id: null,
      personas: { kind: 'only', persona_ids: [], include_main_assistant: true },
      from: null,
      to: null,
      limit: 8,
    };
    expect(await store.searchChatHistory(search)).toHaveLength(1);

    expect((await server.request(SETTINGS_PATH, patch('searcher', { chat_search_enabled: true }))).status).toBe(200);
    const globalSettings = new SqliteGlobalSettingsStore(server.db());
    expect((await globalSettings.getSetting({ key: 'chat_search_backfill_pending' }))?.value).toContain('searcher');

    expect((await server.request(SETTINGS_PATH, patch('searcher', { chat_search_enabled: false }))).status).toBe(200);
    expect(await store.searchChatHistory(search)).toEqual([]);
    expect(await globalSettings.getSetting({ key: 'chat_search_backfill_pending' })).toBeUndefined();
  });
});
