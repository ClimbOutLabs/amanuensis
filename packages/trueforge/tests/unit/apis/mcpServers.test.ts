import winston from 'winston';
import { createCatalogRouter } from '../../../src/apis/catalog';
import { createMcpServersRouter, createSettingsMcpServersRouter } from '../../../src/apis/mcpServers';
import { TENANT_ID } from '../../../src/apis/sessions';
import { STANDALONE_REQUEST_CONTEXT } from '../../../src/auth/identity';
import { McpCatalog } from '../../../src/catalog/McpCatalog';
import { ModelCatalog } from '../../../src/catalog/ModelCatalog';
import { SandboxCatalog } from '../../../src/catalog/SandboxCatalog';
import { SkillCatalog } from '../../../src/catalog/SkillCatalog';
import configuration from '../../../src/config';
import { McpServerWithAuthStore } from '../../../src/db/McpServerWithAuthStore';
import type { IMcpServerWithAuthStore } from '../../../src/db/mcpServerStore';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteMcpConnectorReadGrantStore } from '../../../src/db/sqlite/mcp-connector-read-grant-store/SqliteMcpConnectorReadGrantStore';
import { SqliteMcpServerStore } from '../../../src/db/sqlite/mcp-server-store/SqliteMcpServerStore';
import { SqliteMcpToolGrantStore } from '../../../src/db/sqlite/mcp-tool-grant-store/SqliteMcpToolGrantStore';
import { SqliteOAuthTokenStore } from '../../../src/db/sqlite/token-store/SqliteOAuthTokenStore';
import { mcpOAuthCallbackUrl } from '../../../src/mcp/auth/mcpOAuthHelpers';
import { connectorGrantBinding } from '../../../src/mcp/connectorGrantBinding';
import { RequestErrorResponseSchema } from '../../../src/schemas/errors';
import { GetMcpConnectorReadGrantResponseSchema, type McpConnectorReadGrant } from '../../../src/schemas/mcpServer';
import { startInertMcpServer } from '../../fixtures/inertMcpServer';

// Name resolution is stubbed for the whole suite: a name with 'unresolvable' in it does not
// resolve, localhost resolves to loopback, and every other name resolves to a public address.
// The address checks judge names by what they resolve to, so the suite's answer cannot depend
// on the DNS of the machine running it.
jest.mock('node:os', () => ({
  ...jest.requireActual<typeof import('node:os')>('node:os'),
  networkInterfaces: () => ({}),
}));

jest.mock('node:dns/promises', () => {
  const actual = jest.requireActual<typeof import('node:dns/promises')>('node:dns/promises');
  return {
    ...actual,
    lookup: async (hostname: string, options?: { all?: boolean | undefined }) => {
      if (hostname.includes('unresolvable')) {
        const error = new Error(`getaddrinfo ENOTFOUND ${hostname}`);
        Reflect.set(error, 'code', 'ENOTFOUND');
        throw error;
      }
      const entry = { address: hostname === 'localhost' ? '127.0.0.1' : '93.184.216.34', family: 4 };
      return options?.all === true ? [entry] : entry;
    },
  };
});

const putBody = {
  type: 'remote' as const,
  name: 'deepwiki',
  url: 'https://mcp.deepwiki.com/mcp',
  description: 'DeepWiki MCP server.',
};

const putBodyWithDcr = {
  type: 'remote' as const,
  name: 'linear',
  url: 'https://mcp.linear.app/mcp',
  description: 'Linear MCP server.',
  auth: { type: 'dcr' as const },
};

const HEADER_TOKEN = 'Bearer test-token';
/** Wire form of HEADER_TOKEN: the fixed mask, with no prefix or suffix of the secret. */
const HEADER_TOKEN_REDACTED = '***REDACTED***';

const putBodyWithHeaderAuth = {
  type: 'remote' as const,
  name: 'private-mcp',
  url: 'https://mcp.example.com/mcp',
  description: 'Private MCP server.',
  auth: {
    type: 'header' as const,
    headers: { Authorization: HEADER_TOKEN },
  },
};

const putBodyWithHeaderAuthWire = {
  ...putBodyWithHeaderAuth,
  auth: {
    type: 'header' as const,
    headers: { Authorization: HEADER_TOKEN_REDACTED },
  },
};

function wrapManifest(manifest: unknown) {
  return { manifest };
}

function configured(manifest: { name: string } & Record<string, unknown>, status: string) {
  return {
    name: manifest.name,
    manifest,
    auth_status: { status },
  };
}

function putInit(body: unknown): RequestInit {
  return {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

function postInit(body: unknown): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

describe('mcp-servers routers', () => {
  let settingsRouter: ReturnType<typeof createSettingsMcpServersRouter>;
  let catalogRouter: ReturnType<typeof createCatalogRouter>;
  let mcpServersRouter: ReturnType<typeof createMcpServersRouter>;
  let mcpServerStore: IMcpServerWithAuthStore;
  let tokenStore: SqliteOAuthTokenStore;
  let toolGrantStore: SqliteMcpToolGrantStore;
  let connectorReadGrantStore: SqliteMcpConnectorReadGrantStore;
  let withTransaction: <T>(callback: (transaction: unknown) => Promise<T>) => Promise<T>;
  let logger: ReturnType<typeof winston.createLogger>;
  const originalFetch = globalThis.fetch;

  beforeAll(async () => {
    // Eager DCR dials the authorization server. Fail that outbound call fast so hermetic tests
    // without an OAuth mock hit the "DCR before write" path and must not create rows. The one
    // exception is loopback, where this suite's own MCP fixture listens.
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (new URL(url).hostname === '127.0.0.1') {
        return await originalFetch(input, init);
      }
      throw new Error('network disabled in tests');
    }) as typeof fetch;
    const db = createSqliteDb(':memory:');
    await migrateSqliteToLatest(db);
    tokenStore = new SqliteOAuthTokenStore(db);
    toolGrantStore = new SqliteMcpToolGrantStore(db);
    connectorReadGrantStore = new SqliteMcpConnectorReadGrantStore(db);
    mcpServerStore = new McpServerWithAuthStore({
      store: new SqliteMcpServerStore(db),
      tokenStore,
      clientName: configuration.MCP_DCR_OAUTH_CLIENT_NAME,
    });
    withTransaction = callback => db.transaction().execute(callback);
    logger = winston.createLogger({ silent: true });
    settingsRouter = createSettingsMcpServersRouter({
      mcpCatalog: McpCatalog.loadShipped(),
      resolveMcpServerStore: () => mcpServerStore,
      tokenStore,
      toolGrantStore,
      connectorReadGrantStore,
      withTransaction,
      logger,
      resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
    });
    catalogRouter = createCatalogRouter({
      modelCatalog: ModelCatalog.load(),
      mcpCatalog: McpCatalog.loadShipped(),
      skillCatalog: SkillCatalog.load(),
      sandboxCatalog: SandboxCatalog.load(),
    });
    mcpServersRouter = createMcpServersRouter({
      resolveMcpServerStore: () => mcpServerStore,
      tokenStore,
      toolGrantStore,
      connectorReadGrantStore,
      withTransaction,
      logger,
      resolveRequestContext: () => STANDALONE_REQUEST_CONTEXT,
    });
  });

  /** Persist a DCR server + stub client without calling the authorization server. */
  async function seedDcrServerWithClient(body: typeof putBodyWithDcr = putBodyWithDcr) {
    const record = await mcpServerStore.upsertServer({
      tenant_id: 'default',
      name: body.name,
      manifest: body,
      first_party: false,
    });
    await mcpServerStore.saveClient({
      id: record.id,
      record: {
        server: {
          issuer: null,
          issuerResponseRequired: false,
          resource: null,
          revocation: null,
          authorizationEndpoint: 'https://auth.example.com/authorize',
          tokenEndpoint: 'https://auth.example.com/token',
          codeChallengeMethodsSupported: ['S256'],
        },
        client: {
          clientId: 'seed-client',
          clientSecret: 'seed-secret',
          tokenAuthMethod: 'client_secret_post',
        },
      },
    });
    return record;
  }

  afterAll(() => {
    globalThis.fetch = originalFetch;
  });

  it('GET /catalogs/mcp-servers returns the shipped catalog verbatim', async () => {
    const response = await catalogRouter.request('/mcp-servers');
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: { name: string }[] };
    expect(body.data.map(server => server.name)).toEqual(
      McpCatalog.loadShipped()
        .list()
        .map(server => server.name),
    );
  });

  it('PUT upserts a server and returns not_required auth_status for no-auth servers', async () => {
    const response = await settingsRouter.request('/', putInit(wrapManifest(putBody)));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: configured(putBody, 'not_required'),
    });

    const list = await settingsRouter.request('/');
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual({
      data: [configured(putBody, 'not_required')],
    });
  });

  it('POST creates a server and returns 409 on name clash', async () => {
    const createBody = {
      type: 'remote' as const,
      name: 'create-only-mcp',
      url: 'https://mcp.example.com/create-only',
      description: 'Create-only MCP server.',
    };
    const created = await settingsRouter.request('/', postInit(wrapManifest(createBody)));
    expect(created.status).toBe(201);
    expect(await created.json()).toEqual({
      data: configured(createBody, 'not_required'),
    });

    const clash = await settingsRouter.request('/', postInit(wrapManifest(createBody)));
    expect(clash.status).toBe(409);
    expect(await clash.json()).toEqual({
      error: { message: 'MCP server name already exists: create-only-mcp' },
    });
  });

  it('GET /{name} returns the configured server and 404s unknowns', async () => {
    const response = await settingsRouter.request(`/${putBody.name}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: configured(putBody, 'not_required'),
    });

    const missing = await settingsRouter.request('/missing');
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({
      error: { message: 'MCP server not found: missing' },
    });
  });

  it('PUT with DCR fails registration without writing a server row', async () => {
    const response = await settingsRouter.request('/', putInit(wrapManifest(putBodyWithDcr)));
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      error: {
        message: "Failed to discover OAuth authorization server for MCP server 'linear'",
      },
    });
    expect(await mcpServerStore.getServer({ tenant_id: 'default', name: putBodyWithDcr.name })).toBeUndefined();
  });

  it('POST with DCR fails registration without writing a server row', async () => {
    const createDcr = {
      type: 'remote' as const,
      name: 'create-dcr-fail',
      url: 'https://mcp.example.com/dcr-fail',
      description: 'Create DCR fail MCP server.',
      auth: { type: 'dcr' as const },
    };
    const response = await settingsRouter.request('/', postInit(wrapManifest(createDcr)));
    expect(response.status).toBe(422);
    expect(await mcpServerStore.getServer({ tenant_id: 'default', name: createDcr.name })).toBeUndefined();
  });

  it('DCR server reads authenticated when a token row exists, auth_required once deleted', async () => {
    const record = await seedDcrServerWithClient();

    await tokenStore.saveToken({
      id: record.id,
      userRef: STANDALONE_REQUEST_CONTEXT.subject.id,
      token: {
        accessToken: 'access-1',
        refreshToken: 'refresh-1',
        expiresAt: '2099-01-01T00:00:00.000Z',
        scope: null,
      },
    });

    const authed = await settingsRouter.request('/');
    const authedBody = (await authed.json()) as { data: { name: string; auth_status: { status: string } }[] };
    expect(authedBody.data.find(server => server.name === putBodyWithDcr.name)?.auth_status).toEqual({
      status: 'authenticated',
    });

    // List auth_status is presence-based; expiry is handled at resolve/refresh time.
    await tokenStore.saveToken({
      id: record.id,
      userRef: STANDALONE_REQUEST_CONTEXT.subject.id,
      token: {
        accessToken: 'access-1',
        refreshToken: 'refresh-1',
        expiresAt: '2000-01-01T00:00:00.000Z',
        scope: null,
      },
    });

    const expired = await settingsRouter.request('/');
    const expiredBody = (await expired.json()) as { data: { name: string; auth_status: { status: string } }[] };
    expect(expiredBody.data.find(server => server.name === putBodyWithDcr.name)?.auth_status).toEqual({
      status: 'authenticated',
    });

    await tokenStore.deleteToken({ id: record.id, userRef: STANDALONE_REQUEST_CONTEXT.subject.id });

    const cleared = await settingsRouter.request('/');
    const clearedBody = (await cleared.json()) as { data: { name: string; auth_status: { status: string } }[] };
    expect(clearedBody.data.find(server => server.name === putBodyWithDcr.name)?.auth_status).toEqual({
      status: 'auth_required',
    });
  });

  it('PUT re-upsert of a DCR server reports authenticated when a usable token already exists', async () => {
    // Existing client skips DCR over the wire so network-disabled tests only exercise the DB path.
    const record = await seedDcrServerWithClient();

    await tokenStore.saveToken({
      id: record.id,
      userRef: STANDALONE_REQUEST_CONTEXT.subject.id,
      token: {
        accessToken: 'access-1',
        refreshToken: 'refresh-1',
        expiresAt: '2099-01-01T00:00:00.000Z',
        scope: null,
      },
    });

    // A re-upsert preserves the id, so the PUT response must reflect the carried-over token.
    const response = await settingsRouter.request('/', putInit(wrapManifest(putBodyWithDcr)));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: configured(putBodyWithDcr, 'authenticated'),
    });

    await tokenStore.deleteToken({ id: record.id, userRef: STANDALONE_REQUEST_CONTEXT.subject.id });
  });

  it('PUT URL change re-registers DCR and clears tokens and pending authorizations', async () => {
    const record = await seedDcrServerWithClient();
    await tokenStore.saveToken({
      id: record.id,
      userRef: STANDALONE_REQUEST_CONTEXT.subject.id,
      token: {
        accessToken: 'stale-for-old-url',
        refreshToken: 'stale-refresh',
        expiresAt: '2099-01-01T00:00:00.000Z',
        scope: null,
      },
    });
    await tokenStore.saveToken({
      id: record.id,
      userRef: 'other-user',
      token: {
        accessToken: 'stale-other-user',
        refreshToken: 'stale-other-refresh',
        expiresAt: '2099-01-01T00:00:00.000Z',
        scope: null,
      },
    });
    await tokenStore.savePendingAuthorization({
      state: 'stale-pending-state',
      id: record.id,
      userRef: STANDALONE_REQUEST_CONTEXT.subject.id,
      mcpServerUrl: putBodyWithDcr.url,
      redirectUri: null,
      codeVerifier: 'stale-verifier',
      returnTo: null,
    });

    const newUrl = 'https://mcp.linear.app/v2/mcp';
    const asOrigin = 'https://auth.example.com';
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      if (url.includes('oauth-protected-resource')) {
        return new Response(JSON.stringify({ resource: newUrl, authorization_servers: [asOrigin] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('oauth-authorization-server') || url.includes('openid-configuration')) {
        return new Response(
          JSON.stringify({
            issuer: asOrigin,
            authorization_endpoint: `${asOrigin}/authorize`,
            token_endpoint: `${asOrigin}/token`,
            registration_endpoint: `${asOrigin}/register`,
            response_types_supported: ['code'],
            code_challenge_methods_supported: ['S256'],
            grant_types_supported: ['authorization_code', 'refresh_token'],
            token_endpoint_auth_methods_supported: ['client_secret_post', 'none'],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/register') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            client_id: 'new-url-client',
            client_secret: 'new-url-secret',
            token_endpoint_auth_method: 'client_secret_post',
            // Absolute URLs only — SDK parses registration responses with SafeUrlSchema.
            redirect_uris: [mcpOAuthCallbackUrl()],
            grant_types: ['authorization_code', 'refresh_token'],
            response_types: ['code'],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(`unexpected url: ${url}`, { status: 404 });
    }) as typeof fetch;

    try {
      const response = await settingsRouter.request(
        '/',
        putInit(
          wrapManifest({
            ...putBodyWithDcr,
            url: newUrl,
          }),
        ),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        data: configured({ ...putBodyWithDcr, url: newUrl }, 'auth_required'),
      });
      expect(
        await tokenStore.getToken({ id: record.id, userRef: STANDALONE_REQUEST_CONTEXT.subject.id }),
      ).toBeUndefined();
      expect(await tokenStore.getToken({ id: record.id, userRef: 'other-user' })).toBeUndefined();
      expect(await tokenStore.consumePendingAuthorization({ state: 'stale-pending-state' })).toBeUndefined();
      expect(await mcpServerStore.getClient({ id: record.id })).toMatchObject({
        client: { clientId: 'new-url-client' },
      });
    } finally {
      globalThis.fetch = realFetch;
      // Restore baseline for later suite cases that still expect original linear URL / no token.
      await mcpServerStore.upsertServer({
        tenant_id: 'default',
        name: putBodyWithDcr.name,
        manifest: putBodyWithDcr,
        first_party: false,
      });
      await mcpServerStore.saveClient({
        id: record.id,
        record: {
          server: {
            issuer: null,
            issuerResponseRequired: false,
            resource: null,
            revocation: null,
            authorizationEndpoint: 'https://auth.example.com/authorize',
            tokenEndpoint: 'https://auth.example.com/token',
            codeChallengeMethodsSupported: ['S256'],
          },
          client: {
            clientId: 'seed-client',
            clientSecret: 'seed-secret',
            tokenAuthMethod: 'client_secret_post',
          },
        },
      });
    }
  });

  it('PUT with header auth stores plaintext and returns redacted headers', async () => {
    const response = await settingsRouter.request('/', putInit(wrapManifest(putBodyWithHeaderAuth)));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: configured(putBodyWithHeaderAuthWire, 'authenticated'),
    });

    const stored = await mcpServerStore.getServer({ tenant_id: 'default', name: putBodyWithHeaderAuth.name });
    expect(stored?.manifest.auth).toEqual(putBodyWithHeaderAuth.auth);
  });

  it('PUT create with a redacted header value returns 400', async () => {
    const redactedOnly = {
      ...putBodyWithHeaderAuth,
      name: 'redacted-only-mcp',
      auth: {
        type: 'header' as const,
        headers: { Authorization: HEADER_TOKEN_REDACTED },
      },
    };
    const response = await settingsRouter.request('/', putInit(wrapManifest(redactedOnly)));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: { message: 'Header secret is required' } });
  });

  it('PUT with a redacted header value keeps the stored secret', async () => {
    await settingsRouter.request('/', putInit(wrapManifest(putBodyWithHeaderAuth)));

    const keep = {
      ...putBodyWithHeaderAuth,
      url: 'https://mcp.example.com/v2/mcp',
      auth: {
        type: 'header' as const,
        headers: { Authorization: HEADER_TOKEN_REDACTED },
      },
    };
    const response = await settingsRouter.request('/', putInit(wrapManifest(keep)));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: configured(
        {
          ...keep,
          auth: {
            type: 'header',
            headers: { Authorization: HEADER_TOKEN_REDACTED },
          },
        },
        'authenticated',
      ),
    });

    const stored = await mcpServerStore.getServer({ tenant_id: 'default', name: putBodyWithHeaderAuth.name });
    expect(stored?.manifest).toEqual({
      ...putBodyWithHeaderAuth,
      url: keep.url,
      auth: putBodyWithHeaderAuth.auth,
    });
  });

  it('PUT with a different redacted header value still keeps the stored secret', async () => {
    await settingsRouter.request('/', putInit(wrapManifest(putBodyWithHeaderAuth)));

    // Any value containing ***REDACTED*** is treated as keep, so masks from older GETs still round-trip.
    const keep = {
      ...putBodyWithHeaderAuth,
      url: 'https://mcp.example.com/v3/mcp',
      auth: {
        type: 'header' as const,
        headers: { Authorization: 'oth-***REDACTED***-xxx' },
      },
    };
    const response = await settingsRouter.request('/', putInit(wrapManifest(keep)));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: configured(
        {
          ...keep,
          auth: {
            type: 'header',
            headers: { Authorization: HEADER_TOKEN_REDACTED },
          },
        },
        'authenticated',
      ),
    });

    const stored = await mcpServerStore.getServer({ tenant_id: 'default', name: putBodyWithHeaderAuth.name });
    expect(stored?.manifest).toEqual({
      ...putBodyWithHeaderAuth,
      url: keep.url,
      auth: putBodyWithHeaderAuth.auth,
    });
  });

  it('PUT with a real header value rotates the stored secret', async () => {
    await settingsRouter.request('/', putInit(wrapManifest(putBodyWithHeaderAuth)));

    const rotatedToken = 'Bearer rotated-token';
    const rotatedTokenRedacted = '***REDACTED***';
    const rotated = {
      ...putBodyWithHeaderAuth,
      auth: {
        type: 'header' as const,
        headers: { Authorization: rotatedToken },
      },
    };
    const response = await settingsRouter.request('/', putInit(wrapManifest(rotated)));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: configured(
        {
          ...rotated,
          auth: {
            type: 'header',
            headers: { Authorization: rotatedTokenRedacted },
          },
        },
        'authenticated',
      ),
    });

    const stored = await mcpServerStore.getServer({ tenant_id: 'default', name: putBodyWithHeaderAuth.name });
    expect(stored?.manifest.auth).toEqual(rotated.auth);
  });

  describe('header auth with a secret reference value', () => {
    const REF_ENV_VAR = 'MCP_SERVERS_TEST_REFERENCE_TOKEN';

    afterEach(() => {
      delete process.env[REF_ENV_VAR];
    });

    it('PUT with a secret reference stores and returns it unredacted (it is a pointer, not a secret)', async () => {
      process.env[REF_ENV_VAR] = 'plaintext-secret-must-never-be-stored';
      const referenceBody = {
        type: 'remote' as const,
        name: 'reference-mcp',
        url: 'https://mcp.example.com/reference',
        description: 'Reference-auth MCP server.',
        auth: { type: 'header' as const, headers: { Authorization: `\${env:${REF_ENV_VAR}}` } },
      };

      const response = await settingsRouter.request('/', putInit(wrapManifest(referenceBody)));
      expect(response.status).toBe(200);
      // Unredacted in the wire response: a reference is safe to display and edit as-is.
      expect(await response.json()).toEqual({ data: configured(referenceBody, 'authenticated') });

      const get = await settingsRouter.request(`/${referenceBody.name}`);
      expect(await get.json()).toEqual({ data: configured(referenceBody, 'authenticated') });

      // Store round-trip: the persisted document carries the reference string verbatim, and the
      // secret it points at never appears in it.
      const stored = await mcpServerStore.getServer({ tenant_id: TENANT_ID, name: referenceBody.name });
      expect(stored?.manifest.auth).toEqual(referenceBody.auth);
      const persistedDocument = JSON.stringify(stored?.manifest);
      expect(persistedDocument).toContain(`\${env:${REF_ENV_VAR}}`);
      expect(persistedDocument).not.toContain('plaintext-secret-must-never-be-stored');
    });

    it('PUT with a literal header value later replaced by a reference stores the reference, not the literal', async () => {
      const literalBody = {
        type: 'remote' as const,
        name: 'literal-then-reference-mcp',
        url: 'https://mcp.example.com/literal-then-reference',
        description: 'Starts literal, becomes a reference.',
        auth: { type: 'header' as const, headers: { Authorization: 'Bearer literal-token-value' } },
      };
      await settingsRouter.request('/', putInit(wrapManifest(literalBody)));

      const referenceBody = {
        ...literalBody,
        auth: { type: 'header' as const, headers: { Authorization: `\${env:${REF_ENV_VAR}}` } },
      };
      const response = await settingsRouter.request('/', putInit(wrapManifest(referenceBody)));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ data: configured(referenceBody, 'authenticated') });

      const stored = await mcpServerStore.getServer({ tenant_id: TENANT_ID, name: literalBody.name });
      expect(stored?.manifest.auth).toEqual(referenceBody.auth);
      expect(JSON.stringify(stored?.manifest)).not.toContain('literal-token-value');
    });

    it('PUT with a new reference replaces a previously stored reference (no redacted-stand-in confusion)', async () => {
      const firstReference = {
        type: 'remote' as const,
        name: 'reference-rotation-mcp',
        url: 'https://mcp.example.com/reference-rotation',
        description: 'Reference rotated to another reference.',
        auth: { type: 'header' as const, headers: { Authorization: `\${env:${REF_ENV_VAR}}` } },
      };
      await settingsRouter.request('/', putInit(wrapManifest(firstReference)));

      const secondReference = {
        ...firstReference,
        auth: { type: 'header' as const, headers: { Authorization: '${file:/data/secrets/other-token}' } },
      };
      const response = await settingsRouter.request('/', putInit(wrapManifest(secondReference)));
      expect(response.status).toBe(200);
      // A reference never contains the redaction sentinel, so this is an ordinary value change —
      // not treated as a "keep the stored secret" no-op.
      expect(await response.json()).toEqual({ data: configured(secondReference, 'authenticated') });

      const stored = await mcpServerStore.getServer({ tenant_id: TENANT_ID, name: firstReference.name });
      expect(stored?.manifest.auth).toEqual(secondReference.auth);
    });

    it('GET /{name}/tools surfaces a clear, value-free error when the referenced env var is missing', async () => {
      delete process.env[REF_ENV_VAR];
      const brokenBody = {
        type: 'remote' as const,
        name: 'broken-reference-mcp',
        url: 'https://mcp.example.com/broken-reference',
        description: 'References a variable that is not set.',
        auth: { type: 'header' as const, headers: { Authorization: `\${env:${REF_ENV_VAR}}` } },
      };
      await settingsRouter.request('/', putInit(wrapManifest(brokenBody)));

      // Same getMcpConnection choke point as turn execution; the resolver rejects before any
      // network call, so this needs no live/mocked MCP transport to observe the degraded behavior.
      const response = await mcpServersRouter.request(`/${brokenBody.name}/tools`);
      expect(response.status).toBe(502);
      const body = (await response.json()) as { error: { message: string } };
      expect(body.error.message).toContain('Authorization');
      expect(body.error.message).toContain(`\${env:${REF_ENV_VAR}}`);
    });
  });

  it('GET / on the chat router returns per-user auth_status and public auth type', async () => {
    const response = await mcpServersRouter.request('/');
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: {
        name: string;
        url: string;
        auth?: { type: string };
        auth_status: { status: string };
      }[];
    };
    const byName = new Map(body.data.map(server => [server.name, server]));

    expect(byName.get('deepwiki')).toEqual({
      name: 'deepwiki',
      url: putBody.url,
      auth_status: { status: 'not_required' },
    });
    expect(byName.get('linear')).toEqual({
      name: 'linear',
      url: putBodyWithDcr.url,
      auth: { type: 'dcr' },
      auth_status: { status: 'auth_required' },
    });
    expect(byName.get('private-mcp')).toEqual({
      name: 'private-mcp',
      url: putBodyWithHeaderAuth.url,
      auth: { type: 'header' },
      auth_status: { status: 'authenticated' },
    });
  });

  it('GET /{name} on the chat router returns the slim projection with live auth_status', async () => {
    const missing = await mcpServersRouter.request('/missing-server');
    expect(missing.status).toBe(404);

    const noAuth = await mcpServersRouter.request('/deepwiki');
    expect(noAuth.status).toBe(200);
    expect(await noAuth.json()).toEqual({
      data: {
        name: 'deepwiki',
        url: putBody.url,
        auth_status: { status: 'not_required' },
      },
    });

    const dcr = await mcpServersRouter.request('/linear');
    expect(dcr.status).toBe(200);
    expect(await dcr.json()).toEqual({
      data: {
        name: 'linear',
        url: putBodyWithDcr.url,
        auth: { type: 'dcr' },
        auth_status: { status: 'auth_required' },
      },
    });

    const headerAuth = await mcpServersRouter.request('/private-mcp');
    expect(headerAuth.status).toBe(200);
    expect(await headerAuth.json()).toEqual({
      data: {
        name: 'private-mcp',
        url: putBodyWithHeaderAuth.url,
        auth: { type: 'header' },
        auth_status: { status: 'authenticated' },
      },
    });
  });

  it('GET / chat list auth_status is scoped to the calling user', async () => {
    const record = await mcpServerStore.getServer({ tenant_id: 'default', name: putBodyWithDcr.name });
    if (record === undefined) throw new Error('expected DCR server to exist');
    await tokenStore.saveToken({
      id: record.id,
      userRef: STANDALONE_REQUEST_CONTEXT.subject.id,
      token: {
        accessToken: 'access-1',
        refreshToken: 'refresh-1',
        expiresAt: '2099-01-01T00:00:00.000Z',
        scope: null,
      },
    });

    const forLocal = await mcpServersRouter.request('/');
    const localBody = (await forLocal.json()) as {
      data: { name: string; auth_status: { status: string } }[];
    };
    expect(localBody.data.find(server => server.name === putBodyWithDcr.name)?.auth_status).toEqual({
      status: 'authenticated',
    });

    const otherRouter = createMcpServersRouter({
      resolveMcpServerStore: () => mcpServerStore,
      tokenStore,
      toolGrantStore,
      connectorReadGrantStore,
      withTransaction,
      logger,
      resolveRequestContext: () => ({
        tenant_id: 'default',
        subject: { id: 'other-user', type: 'user', display_name: 'other-user' },
        roles: [],
        user_credential: null,
      }),
    });
    const forOther = await otherRouter.request('/');
    const otherBody = (await forOther.json()) as {
      data: { name: string; auth_status: { status: string } }[];
    };
    expect(otherBody.data.find(server => server.name === putBodyWithDcr.name)?.auth_status).toEqual({
      status: 'auth_required',
    });

    await tokenStore.deleteToken({ id: record.id, userRef: STANDALONE_REQUEST_CONTEXT.subject.id });
  });

  it('PUT rejects invalid bodies at the Zod layer', async () => {
    const { url: _, ...withoutUrl } = putBody;
    const missingUrl = await settingsRouter.request('/', putInit(wrapManifest(withoutUrl)));
    expect(missingUrl.status).toBe(400);

    const badName = await settingsRouter.request('/', putInit(wrapManifest({ ...putBody, name: 'Not A Name' })));
    expect(badName.status).toBe(400);

    const emptyHeaders = await settingsRouter.request(
      '/',
      putInit(
        wrapManifest({
          ...putBodyWithHeaderAuth,
          name: 'bad-empty-headers',
          auth: { type: 'header', headers: {} },
        }),
      ),
    );
    expect(emptyHeaders.status).toBe(400);
  });

  it('GET /{name}/authorize short-circuits non-DCR servers and 404s unknowns', async () => {
    const noAuth = await mcpServersRouter.request('/deepwiki/authorize?return_to=/settings');
    expect(noAuth.status).toBe(200);
    expect(await noAuth.json()).toEqual({ status: 'not_required' });

    const headerAuth = await mcpServersRouter.request('/private-mcp/authorize?return_to=/settings');
    expect(headerAuth.status).toBe(200);
    expect(await headerAuth.json()).toEqual({ status: 'authenticated' });

    const missing = await mcpServersRouter.request('/missing/authorize?return_to=/settings');
    expect(missing.status).toBe(404);
  });

  it('GET /{name}/authorize rejects unsafe return_to values with 400', async () => {
    await seedDcrServerWithClient();

    for (const returnTo of [
      'https://evil.example.com/phish',
      '//evil.example.com/phish',
      '/api/v1/sessions',
      '/api',
      'relative-not-absolute',
    ]) {
      const response = await mcpServersRouter.request(
        `/${putBodyWithDcr.name}/authorize?return_to=${encodeURIComponent(returnTo)}`,
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: { message: 'Invalid return_to: must be a same-origin relative path' },
      });
    }
  });

  it('GET /{name}/authorize returns 424 when upstream DCR registration fails', async () => {
    const asOrigin = 'https://auth-failure.example.com';
    const mcpUrl = 'https://mcp-failure.example.com/sse';
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async input => {
      const url = String(input);
      if (url.includes('oauth-protected-resource')) {
        return new Response(JSON.stringify({ resource: mcpUrl, authorization_servers: [asOrigin] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('oauth-authorization-server') || url.includes('openid-configuration')) {
        return new Response(
          JSON.stringify({
            issuer: asOrigin,
            authorization_endpoint: `${asOrigin}/authorize`,
            token_endpoint: `${asOrigin}/token`,
            registration_endpoint: `${asOrigin}/register`,
            response_types_supported: ['code'],
            code_challenge_methods_supported: ['S256'],
            grant_types_supported: ['authorization_code', 'refresh_token'],
            token_endpoint_auth_methods_supported: ['client_secret_post', 'none'],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/register')) {
        return new Response('upstream unavailable', { status: 500 });
      }
      return new Response(`unexpected url: ${url}`, { status: 404 });
    }) as typeof fetch;

    try {
      const put = await settingsRouter.request(
        '/',
        putInit(
          wrapManifest({
            type: 'remote',
            name: 'failing-oauth-mcp',
            url: mcpUrl,
            description: 'Failing OAuth MCP server.',
            auth: { type: 'dcr' },
          }),
        ),
      );
      // Registration fails before any DB write — no server exists to authorize.
      expect(put.status).toBe(422);
      expect(await mcpServerStore.getServer({ tenant_id: 'default', name: 'failing-oauth-mcp' })).toBeUndefined();

      const authorize = await mcpServersRouter.request('/failing-oauth-mcp/authorize');
      expect(authorize.status).toBe(404);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it('GET /{name}/authorize for DCR returns auth_required with an authorization_url', async () => {
    const asOrigin = 'https://auth.example.com';
    const mcpUrl = 'https://mcp.example.com/sse';
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      if (url.includes('oauth-protected-resource')) {
        return new Response(JSON.stringify({ resource: mcpUrl, authorization_servers: [asOrigin] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('oauth-authorization-server') || url.includes('openid-configuration')) {
        return new Response(
          JSON.stringify({
            issuer: asOrigin,
            authorization_endpoint: `${asOrigin}/authorize`,
            token_endpoint: `${asOrigin}/token`,
            registration_endpoint: `${asOrigin}/register`,
            response_types_supported: ['code'],
            code_challenge_methods_supported: ['S256'],
            grant_types_supported: ['authorization_code', 'refresh_token'],
            token_endpoint_auth_methods_supported: ['client_secret_post', 'none'],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/register') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            client_id: 'dyn-client-1',
            client_secret: 'dyn-secret-1',
            token_endpoint_auth_method: 'client_secret_post',
            redirect_uris: [mcpOAuthCallbackUrl()],
            grant_types: ['authorization_code', 'refresh_token'],
            response_types: ['code'],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(`unexpected url: ${url}`, { status: 404 });
    }) as typeof fetch;

    try {
      const put = await settingsRouter.request(
        '/',
        putInit(
          wrapManifest({
            type: 'remote',
            name: 'oauth-mcp',
            url: mcpUrl,
            description: 'OAuth MCP server.',
            auth: { type: 'dcr' },
          }),
        ),
      );
      expect(put.status).toBe(200);

      const authorize = await mcpServersRouter.request('/oauth-mcp/authorize?return_to=/settings/after-oauth');
      expect(authorize.status).toBe(200);
      const body = (await authorize.json()) as { status: string; authorization_url?: string };
      expect(body.status).toBe('auth_required');
      expect(body.authorization_url).toBeDefined();
      const authUrl = new URL(body.authorization_url ?? '');
      expect(authUrl.origin).toBe(asOrigin);
      expect(authUrl.searchParams.get('client_id')).toBe('dyn-client-1');
      expect(authUrl.searchParams.get('state')).toBeTruthy();
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it('DELETE /{name}/authorize removes the DCR token, keeps the client, and reports auth_required', async () => {
    const record = await seedDcrServerWithClient();

    await mcpServerStore.saveClient({
      id: record.id,
      record: {
        server: {
          issuer: null,
          issuerResponseRequired: false,
          resource: null,
          revocation: null,
          authorizationEndpoint: 'https://auth.example.com/authorize',
          tokenEndpoint: 'https://auth.example.com/token',
          codeChallengeMethodsSupported: ['S256'],
        },
        client: {
          clientId: 'keep-me',
          clientSecret: 'keep-secret',
          tokenAuthMethod: 'client_secret_post',
        },
      },
    });
    await tokenStore.saveToken({
      id: record.id,
      userRef: STANDALONE_REQUEST_CONTEXT.subject.id,
      token: {
        accessToken: 'access-1',
        refreshToken: 'refresh-1',
        expiresAt: '2099-01-01T00:00:00.000Z',
        scope: null,
      },
    });

    const response = await mcpServersRouter.request(`/${putBodyWithDcr.name}/authorize`, { method: 'DELETE' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: configured(putBodyWithDcr, 'auth_required'),
    });
    expect(
      await tokenStore.getToken({ id: record.id, userRef: STANDALONE_REQUEST_CONTEXT.subject.id }),
    ).toBeUndefined();
    expect(await mcpServerStore.getClient({ id: record.id })).toEqual({
      server: {
        issuer: null,
        issuerResponseRequired: false,
        resource: null,
        revocation: null,
        authorizationEndpoint: 'https://auth.example.com/authorize',
        tokenEndpoint: 'https://auth.example.com/token',
        codeChallengeMethodsSupported: ['S256'],
      },
      client: {
        clientId: 'keep-me',
        clientSecret: 'keep-secret',
        tokenAuthMethod: 'client_secret_post',
      },
    });
  });

  it('DELETE /{name}/authorize is a no-op for non-DCR servers and 404s unknowns', async () => {
    const noAuth = await mcpServersRouter.request('/deepwiki/authorize', { method: 'DELETE' });
    expect(noAuth.status).toBe(200);
    expect(await noAuth.json()).toEqual({
      data: configured(putBody, 'not_required'),
    });

    // Ensure header-auth fixture is present with a known secret (later tests may have rotated it).
    await settingsRouter.request('/', putInit(wrapManifest(putBodyWithHeaderAuth)));
    const headerAuth = await mcpServersRouter.request('/private-mcp/authorize', { method: 'DELETE' });
    expect(headerAuth.status).toBe(200);
    expect(await headerAuth.json()).toEqual({
      data: configured(putBodyWithHeaderAuthWire, 'authenticated'),
    });

    const missing = await mcpServersRouter.request('/missing/authorize', { method: 'DELETE' });
    expect(missing.status).toBe(404);
  });

  describe('search provider single-flag enforcement', () => {
    function searchManifest(name: string, extra: Record<string, unknown> = {}) {
      return {
        type: 'remote' as const,
        name,
        url: 'https://search.parallel.ai/mcp',
        description: `Search connector "${name}".`,
        ...extra,
      };
    }

    it('PUT creates the first search provider and keeps the flag on the wire', async () => {
      const response = await settingsRouter.request(
        '/',
        putInit(wrapManifest(searchManifest('search-primary', { search_provider: true }))),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        data: { name: 'search-primary', manifest: { search_provider: true } },
      });
    });

    it('POST create rejects a second search provider with 409 naming the existing one', async () => {
      const response = await settingsRouter.request(
        '/',
        postInit(wrapManifest(searchManifest('search-secondary', { search_provider: true }))),
      );
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({
        error: { message: 'search provider already set on search-primary; disable it first' },
      });
      expect(await mcpServerStore.getServer({ tenant_id: TENANT_ID, name: 'search-secondary' })).toBeUndefined();
    });

    it('PUT rejects flagging a second, already-existing server with 409 and leaves it unflagged', async () => {
      const created = await settingsRouter.request('/', putInit(wrapManifest(searchManifest('search-secondary'))));
      expect(created.status).toBe(200);

      const response = await settingsRouter.request(
        '/',
        putInit(wrapManifest(searchManifest('search-secondary', { search_provider: true }))),
      );
      expect(response.status).toBe(409);
      const stored = await mcpServerStore.getServer({ tenant_id: TENANT_ID, name: 'search-secondary' });
      expect(stored?.manifest.type === 'remote' ? stored.manifest.search_provider : undefined).toBeUndefined();
    });

    it('PUT re-saving the holder is not a conflict with itself, and designation moves in two steps', async () => {
      const resave = await settingsRouter.request(
        '/',
        putInit(wrapManifest(searchManifest('search-primary', { search_provider: true, description: 'Renamed.' }))),
      );
      expect(resave.status).toBe(200);

      const disable = await settingsRouter.request('/', putInit(wrapManifest(searchManifest('search-primary'))));
      expect(disable.status).toBe(200);
      const enable = await settingsRouter.request(
        '/',
        putInit(wrapManifest(searchManifest('search-secondary', { search_provider: true }))),
      );
      expect(enable.status).toBe(200);
      expect(await enable.json()).toMatchObject({
        data: { name: 'search-secondary', manifest: { search_provider: true } },
      });
    });
  });

  /**
   * Lists a fixture server's origin as the operator's own for the length of a test, and
   * returns the restore. The address check does not second-guess the operator's own list,
   * which is what lets a save dial a loopback fixture the way a person reaches a server on
   * their own network.
   */
  function listAsOwnService(url: string): () => void {
    const original = configuration.FIRST_PARTY_MCP_ORIGINS;
    configuration.FIRST_PARTY_MCP_ORIGINS = [new URL(url).origin];
    return () => {
      configuration.FIRST_PARTY_MCP_ORIGINS = original;
    };
  }

  describe('the search declaration of the designated provider', () => {
    const PARALLEL_URL = 'https://search.parallel.ai/mcp';

    function providerManifest(extra: Record<string, unknown>) {
      return {
        type: 'remote' as const,
        name: 'catalog-search',
        url: PARALLEL_URL,
        description: 'A connector the user designates as the search provider.',
        ...extra,
      };
    }

    async function save(manifest: Record<string, unknown>) {
      const response = await settingsRouter.request('/', putInit(wrapManifest(manifest)));
      expect(response.status).toBe(200);
      const stored = await mcpServerStore.getServer({ tenant_id: TENANT_ID, name: 'catalog-search' });
      return stored?.manifest.type === 'remote' ? stored.manifest : undefined;
    }

    beforeAll(async () => {
      // Another test of this file may still hold the single role.
      for (const holder of await mcpServerStore.listServers({ tenant_id: TENANT_ID, names: undefined })) {
        if (holder.manifest.type === 'remote' && holder.manifest.search_provider === true) {
          await mcpServerStore.upsertServer({
            tenant_id: TENANT_ID,
            name: holder.name,
            manifest: { ...holder.manifest, search_provider: undefined },
            first_party: false,
          });
        }
      }
    });

    it('fills the declaration for a connector at a known provider’s address once it is designated', async () => {
      const stored = await save(providerManifest({ search_provider: true }));
      expect(stored?.search_tools).toEqual(['web_search']);
      expect(stored?.page_read_tools).toEqual(['web_fetch']);
      expect(stored?.search_plumbing_fields).toEqual(['session_id', 'model_name']);
      expect(stored?.search_in_process).toBeUndefined();
      const read = await settingsRouter.request('/catalog-search');
      expect(await read.json()).toMatchObject({
        data: { manifest: { search_tools: ['web_search'], page_read_tools: ['web_fetch'] } },
      });
    });

    it('replaces a declaration the request carried, so a client cannot widen what runs without asking', async () => {
      const stored = await save(
        providerManifest({
          search_provider: true,
          search_tools: ['delete_everything'],
          page_read_tools: ['delete_everything'],
          search_in_process: true,
        }),
      );
      expect(stored?.search_tools).toEqual(['web_search']);
      expect(stored?.page_read_tools).toEqual(['web_fetch']);
      expect(stored?.search_in_process).toBeUndefined();
    });

    it('saves the designation with no declaration when the tools cannot be read, whatever the request carried', async () => {
      const response = await settingsRouter.request(
        '/',
        putInit(
          wrapManifest(
            providerManifest({
              url: 'https://search.unknown.example.com/mcp',
              search_provider: true,
              search_tools: ['create_issue', 'delete_file'],
            }),
          ),
        ),
      );
      expect(response.status).toBe(200);
      const stored = await mcpServerStore.getServer({ tenant_id: TENANT_ID, name: 'catalog-search' });
      expect(stored?.manifest.type === 'remote' ? stored.manifest.url : undefined).toBe(
        'https://search.unknown.example.com/mcp',
      );
      // The names the request carried are never stored: a declaration is read off the server
      // itself or not at all, and this server could not be read.
      expect(stored?.manifest.type === 'remote' ? stored.manifest.search_tools : undefined).toBeUndefined();
      expect(stored?.manifest.type === 'remote' ? stored.manifest.page_read_tools : undefined).toBeUndefined();
    });

    it('drops the declaration when the role is turned off', async () => {
      await save(providerManifest({ search_provider: true }));
      const roleOff = await save(providerManifest({ search_tools: ['web_search'] }));
      expect(roleOff?.search_provider).toBeUndefined();
      expect(roleOff?.search_tools).toBeUndefined();
      expect(roleOff?.page_read_tools).toBeUndefined();
    });

    it('moving a designated connector to an address whose tools cannot be read drops the declaration until they are read there', async () => {
      await save(providerManifest({ search_provider: true }));
      const response = await settingsRouter.request(
        '/',
        putInit(wrapManifest(providerManifest({ search_provider: true, url: 'https://other.example.com/mcp' }))),
      );
      expect(response.status).toBe(200);
      const stored = await mcpServerStore.getServer({ tenant_id: TENANT_ID, name: 'catalog-search' });
      expect(stored?.manifest.type === 'remote' ? stored.manifest.url : undefined).toBe(
        'https://other.example.com/mcp',
      );
      expect(stored?.manifest.type === 'remote' ? stored.manifest.search_tools : undefined).toBeUndefined();
      expect(stored?.manifest.type === 'remote' ? stored.manifest.page_read_tools : undefined).toBeUndefined();
    });

    it('matches the address the way the catalog does, so a key in the query string still counts', async () => {
      const stored = await save(
        providerManifest({ search_provider: true, url: 'https://mcp.tavily.com/mcp/?tavilyApiKey=synthetic' }),
      );
      expect(stored?.search_tools).toEqual(['tavily_search']);
      expect(stored?.page_read_tools).toEqual(['tavily_extract']);
      expect(stored?.search_in_process).toBe(true);
    });

    it('captures the declaration from the tool list of a self-hosted server nobody shipped a preset for', async () => {
      await save(providerManifest({}));
      const inert = await startInertMcpServer({ searchProvider: true });
      const unlist = listAsOwnService(inert.url);
      try {
        const response = await settingsRouter.request(
          '/',
          putInit(
            wrapManifest({
              type: 'remote',
              name: 'home-search',
              url: inert.url,
              description: 'A search server run at home.',
              search_provider: true,
            }),
          ),
        );
        expect(response.status).toBe(200);
        const stored = await mcpServerStore.getServer({ tenant_id: TENANT_ID, name: 'home-search' });
        // The fixture's own web_search takes queries and its web_fetch takes page addresses,
        // both declared read-only by the server itself, and no preset names either.
        expect(stored?.manifest.type === 'remote' ? stored.manifest.search_tools : undefined).toEqual(['web_search']);
        expect(stored?.manifest.type === 'remote' ? stored.manifest.page_read_tools : undefined).toEqual(['web_fetch']);
        expect(stored?.manifest.type === 'remote' ? stored.manifest.search_plumbing_fields : undefined).toBeUndefined();
        expect(stored?.manifest.type === 'remote' ? stored.manifest.search_in_process : undefined).toBeUndefined();
      } finally {
        unlist();
        await inert.stop();
      }
    });

    it('stores no declaration for the same self-hosted server while it is not designated', async () => {
      const inert = await startInertMcpServer({ searchProvider: true });
      const unlist = listAsOwnService(inert.url);
      try {
        const response = await settingsRouter.request(
          '/',
          putInit(
            wrapManifest({
              type: 'remote',
              name: 'home-search',
              url: inert.url,
              description: 'A search server run at home.',
            }),
          ),
        );
        expect(response.status).toBe(200);
        const stored = await mcpServerStore.getServer({ tenant_id: TENANT_ID, name: 'home-search' });
        expect(stored?.manifest.type === 'remote' ? stored.manifest.search_tools : undefined).toBeUndefined();
        expect(stored?.manifest.type === 'remote' ? stored.manifest.page_read_tools : undefined).toBeUndefined();
      } finally {
        unlist();
        await inert.stop();
      }
    });

    it('captures the declaration when the tools of a designated server are read, if designation could not read them', async () => {
      const inert = await startInertMcpServer({ searchProvider: true });
      const unlist = listAsOwnService(inert.url);
      try {
        // Seeded through the store, as a record designated while its server could not be
        // read: the designation stands and no declaration is stored yet.
        await mcpServerStore.upsertServer({
          tenant_id: TENANT_ID,
          name: 'home-search',
          manifest: {
            type: 'remote',
            name: 'home-search',
            url: inert.url,
            description: 'A search server run at home.',
            search_provider: true,
          },
          first_party: false,
        });
        const response = await mcpServersRouter.request('/home-search/tools');
        expect(response.status).toBe(200);
        const stored = await mcpServerStore.getServer({ tenant_id: TENANT_ID, name: 'home-search' });
        expect(stored?.manifest.type === 'remote' ? stored.manifest.search_tools : undefined).toEqual(['web_search']);
        expect(stored?.manifest.type === 'remote' ? stored.manifest.page_read_tools : undefined).toEqual(['web_fetch']);
      } finally {
        unlist();
        await inert.stop();
      }
    });
  });

  describe('the Home Assistant change declaration on the connector record', () => {
    const HA_URL = 'http://homeassistant.local:8123/mcp_server/sse';

    function storedManifest(name: string) {
      return mcpServerStore
        .getServer({ tenant_id: TENANT_ID, name })
        .then(record => (record?.manifest.type === 'remote' ? record.manifest : undefined));
    }

    it('replaces a change declaration the request carried, so a client cannot widen what runs without asking', async () => {
      const response = await settingsRouter.request(
        '/',
        putInit(
          wrapManifest({
            type: 'remote',
            name: 'home-assistant',
            url: HA_URL,
            description: 'The house.',
            declared_change_tools: ['HassEverything'],
          }),
        ),
      );
      expect(response.status).toBe(200);
      expect((await storedManifest('home-assistant'))?.declared_change_tools).toBeUndefined();
    });

    it('keeps the stored declaration across a re-save at the same address, and drops it at a new one', async () => {
      await mcpServerStore.upsertServer({
        tenant_id: TENANT_ID,
        name: 'home-assistant',
        manifest: {
          type: 'remote',
          name: 'home-assistant',
          url: HA_URL,
          description: 'The house.',
          declared_change_tools: ['inert_write'],
        },
        first_party: false,
      });
      const sameAddress = await settingsRouter.request(
        '/',
        putInit(
          wrapManifest({ type: 'remote', name: 'home-assistant', url: HA_URL, description: 'The house, renamed.' }),
        ),
      );
      expect(sameAddress.status).toBe(200);
      expect((await storedManifest('home-assistant'))?.declared_change_tools).toEqual(['inert_write']);

      const newAddress = await settingsRouter.request(
        '/',
        putInit(
          wrapManifest({
            type: 'remote',
            name: 'home-assistant',
            url: 'http://other-house.local:8123/mcp_server/sse',
            description: 'Another house.',
          }),
        ),
      );
      expect(newAddress.status).toBe(200);
      expect((await storedManifest('home-assistant'))?.declared_change_tools).toBeUndefined();
    });

    it('captures the declaration from the server’s own tool list when its connection is checked', async () => {
      const inert = await startInertMcpServer();
      const unlist = listAsOwnService(inert.url);
      try {
        await mcpServerStore.upsertServer({
          tenant_id: TENANT_ID,
          name: 'home-assistant',
          manifest: { type: 'remote', name: 'home-assistant', url: inert.url, description: 'The house.' },
          first_party: false,
        });
        const response = await mcpServersRouter.request('/home-assistant/home-assistant-check', { method: 'POST' });
        expect(response.status).toBe(200);
        // Of the fixture's tools only inert_write declares itself a change (readOnlyHint false).
        expect((await storedManifest('home-assistant'))?.declared_change_tools).toEqual(['inert_write']);
      } finally {
        unlist();
        await inert.stop();
      }
    });
  });

  describe('DELETE /{name}', () => {
    it('deletes a server; a subsequent GET 404s', async () => {
      const body = {
        type: 'remote' as const,
        name: 'delete-target-mcp',
        url: 'https://mcp.example.com/delete-target',
        description: 'Server created only to be deleted.',
      };
      const put = await settingsRouter.request('/', putInit(wrapManifest(body)));
      expect(put.status).toBe(200);

      const response = await settingsRouter.request(`/${body.name}`, { method: 'DELETE' });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({});

      const get = await settingsRouter.request(`/${body.name}`);
      expect(get.status).toBe(404);
    });

    it('404s for an unknown name', async () => {
      const response = await settingsRouter.request('/missing-delete-target', { method: 'DELETE' });
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        error: { message: 'MCP server not found: missing-delete-target' },
      });
    });

    it("purges every user's stored OAuth tokens before removing a DCR server, not just the caller's", async () => {
      const dcrBody = {
        type: 'remote' as const,
        name: 'delete-target-dcr-mcp',
        url: 'https://mcp.example.com/delete-target-dcr',
        description: 'DCR server created only to be deleted.',
        auth: { type: 'dcr' as const },
      };
      const record = await seedDcrServerWithClient(dcrBody);
      const otherUserRef = 'user:someone-else';
      for (const userRef of [STANDALONE_REQUEST_CONTEXT.subject.id, otherUserRef]) {
        await tokenStore.saveToken({
          id: record.id,
          userRef,
          token: {
            accessToken: `access-${userRef}`,
            refreshToken: `refresh-${userRef}`,
            expiresAt: '2099-01-01T00:00:00.000Z',
            scope: null,
          },
        });
      }

      const response = await settingsRouter.request(`/${dcrBody.name}`, { method: 'DELETE' });
      expect(response.status).toBe(200);
      // The connector row is shared, so deletion must not leave another user's
      // credentials behind under the deleted server id.
      expect(
        await tokenStore.getToken({ id: record.id, userRef: STANDALONE_REQUEST_CONTEXT.subject.id }),
      ).toBeUndefined();
      expect(await tokenStore.getToken({ id: record.id, userRef: otherUserRef })).toBeUndefined();

      const get = await settingsRouter.request(`/${dcrBody.name}`);
      expect(get.status).toBe(404);
    });
  });

  describe('Always allow tool grants', () => {
    const OTHER_USER = 'user:someone-else';
    const notesBody = {
      type: 'remote' as const,
      name: 'grant-notes-mcp',
      url: 'https://notes.example.com/mcp',
      description: 'Notes connector used by the grant tests.',
    };

    function grantFor(input: { created_by: string; tool_name: string }) {
      return { tenant_id: TENANT_ID, mcp_server_name: notesBody.name, connector_binding: 'setup-of-notes', ...input };
    }

    async function listedGrants(): Promise<string[]> {
      const response = await mcpServersRouter.request(`/${notesBody.name}/tool-grants`);
      expect(response.status).toBe(200);
      const body = (await response.json()) as { data: { tool_name: string; created_at: string }[] };
      return body.data.map(grant => grant.tool_name);
    }

    beforeEach(async () => {
      const put = await settingsRouter.request('/', putInit(wrapManifest(notesBody)));
      expect(put.status).toBe(200);
      await toolGrantStore.recordToolGrant(
        grantFor({ created_by: STANDALONE_REQUEST_CONTEXT.subject.id, tool_name: 'lookup_note' }),
      );
      await toolGrantStore.recordToolGrant(grantFor({ created_by: OTHER_USER, tool_name: 'lookup_note' }));
    });

    afterEach(async () => {
      await settingsRouter.request(`/${notesBody.name}`, { method: 'DELETE' });
    });

    it("lists only the caller's grants", async () => {
      await toolGrantStore.recordToolGrant(grantFor({ created_by: OTHER_USER, tool_name: 'list_notes' }));
      expect(await listedGrants()).toEqual(['lookup_note']);
    });

    it("revokes one of the caller's grants and leaves other users' grants alone", async () => {
      const response = await mcpServersRouter.request(`/${notesBody.name}/tool-grants/lookup_note`, {
        method: 'DELETE',
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({});
      expect(await listedGrants()).toEqual([]);
      expect(await toolGrantStore.hasToolGrant(grantFor({ created_by: OTHER_USER, tool_name: 'lookup_note' }))).toBe(
        true,
      );
    });

    it('404s for an unknown connector', async () => {
      const list = await mcpServersRouter.request('/missing-grant-mcp/tool-grants');
      expect(list.status).toBe(404);
      const revoke = await mcpServersRouter.request('/missing-grant-mcp/tool-grants/lookup_note', { method: 'DELETE' });
      expect(revoke.status).toBe(404);
    });

    it('drops the grants of every user when the connector URL changes, but not on an unrelated edit', async () => {
      const described = await settingsRouter.request(
        '/',
        putInit(wrapManifest({ ...notesBody, description: 'Same server, new words.' })),
      );
      expect(described.status).toBe(200);
      expect(await listedGrants()).toEqual(['lookup_note']);

      const moved = await settingsRouter.request(
        '/',
        putInit(wrapManifest({ ...notesBody, url: 'https://elsewhere.example.com/mcp' })),
      );
      expect(moved.status).toBe(200);
      expect(await listedGrants()).toEqual([]);
      expect(await toolGrantStore.hasToolGrant(grantFor({ created_by: OTHER_USER, tool_name: 'lookup_note' }))).toBe(
        false,
      );
    });

    it('drops the grants of every user when the connector signs in another way on the same URL', async () => {
      const resigned = await settingsRouter.request(
        '/',
        putInit(
          wrapManifest({ ...notesBody, auth: { type: 'header', headers: { 'X-Api-Key': 'another-key-value' } } }),
        ),
      );
      expect(resigned.status).toBe(200);
      expect(await listedGrants()).toEqual([]);
    });

    it('drops the grants of every user when the connector is deleted', async () => {
      const response = await settingsRouter.request(`/${notesBody.name}`, { method: 'DELETE' });
      expect(response.status).toBe(200);
      for (const created_by of [STANDALONE_REQUEST_CONTEXT.subject.id, OTHER_USER]) {
        expect(await toolGrantStore.hasToolGrant(grantFor({ created_by, tool_name: 'lookup_note' }))).toBe(false);
      }
    });
  });

  describe('Connector read grants', () => {
    const OTHER_USER = 'user:someone-else';
    const NAME = 'read-grant-mcp';

    async function seedServer(url: string): Promise<void> {
      await mcpServerStore.upsertServer({
        tenant_id: TENANT_ID,
        name: NAME,
        manifest: { type: 'remote', name: NAME, url, description: 'Connector used by the read grant tests.' },
        first_party: false,
      });
    }

    async function readGrant(): Promise<McpConnectorReadGrant> {
      const response = await mcpServersRouter.request(`/${NAME}/read-grant`);
      expect(response.status).toBe(200);
      const body = GetMcpConnectorReadGrantResponseSchema.parse(await response.json());
      return body.data;
    }

    async function recordFor(created_by: string): Promise<void> {
      const record = await mcpServerStore.getServer({ tenant_id: TENANT_ID, name: NAME });
      if (record === undefined) {
        throw new Error('read grant test server was not seeded');
      }
      await connectorReadGrantStore.recordConnectorReadGrant({
        tenant_id: TENANT_ID,
        created_by,
        mcp_server_name: NAME,
        connector_binding: connectorGrantBinding(record),
        tool_names: ['inert_echo'],
      });
    }

    async function hasEcho(created_by: string): Promise<boolean> {
      const record = await mcpServerStore.getServer({ tenant_id: TENANT_ID, name: NAME });
      if (record === undefined) {
        return false;
      }
      return await connectorReadGrantStore.hasConnectorReadGrant({
        tenant_id: TENANT_ID,
        created_by,
        mcp_server_name: NAME,
        tool_name: 'inert_echo',
        connector_binding: connectorGrantBinding(record),
      });
    }

    /** Whether a grant row survives under the setup binding the connector had before a change. */
    async function hasEchoUnder(binding: string | null, created_by: string): Promise<boolean> {
      return await connectorReadGrantStore.hasConnectorReadGrant({
        tenant_id: TENANT_ID,
        created_by,
        mcp_server_name: NAME,
        tool_name: 'inert_echo',
        connector_binding: binding,
      });
    }

    async function seededBinding(): Promise<string | null> {
      const record = await mcpServerStore.getServer({ tenant_id: TENANT_ID, name: NAME });
      if (record === undefined) {
        throw new Error('read grant test server was not seeded');
      }
      return connectorGrantBinding(record);
    }

    afterEach(async () => {
      await settingsRouter.request(`/${NAME}`, { method: 'DELETE' });
    });

    it('starts empty, and granting records the read tools the connector has now', async () => {
      const inert = await startInertMcpServer();
      const unlist = listAsOwnService(inert.url);
      try {
        await seedServer(inert.url);
        expect(await readGrant()).toEqual({ tool_names: [], created_at: null });

        const response = await mcpServersRouter.request(`/${NAME}/read-grant`, { method: 'POST' });
        expect(response.status).toBe(201);
        const granted = GetMcpConnectorReadGrantResponseSchema.parse(await response.json());
        // The fixture's read tools, and only those: inert_write declares itself a write and
        // inert_unannotated declares nothing, so neither is covered.
        expect(granted.data.tool_names).toEqual(['ask_memory', 'inert_echo', 'inert_read', 'search_memory']);
        expect(granted.data.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
        expect(await readGrant()).toEqual(granted.data);
        expect(await hasEcho(STANDALONE_REQUEST_CONTEXT.subject.id)).toBe(true);
      } finally {
        unlist();
        await inert.close();
      }
    });

    it('revoking the grant removes it, so the reads ask again', async () => {
      const inert = await startInertMcpServer();
      const unlist = listAsOwnService(inert.url);
      try {
        await seedServer(inert.url);
        const grant = await mcpServersRouter.request(`/${NAME}/read-grant`, { method: 'POST' });
        expect(grant.status).toBe(201);

        const response = await mcpServersRouter.request(`/${NAME}/read-grant`, { method: 'DELETE' });
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({});
        expect(await readGrant()).toEqual({ tool_names: [], created_at: null });
        expect(await hasEcho(STANDALONE_REQUEST_CONTEXT.subject.id)).toBe(false);
      } finally {
        unlist();
        await inert.close();
      }
    });

    it('404s for an unknown connector', async () => {
      const get = await mcpServersRouter.request('/missing-read-grant-mcp/read-grant');
      expect(get.status).toBe(404);
      const create = await mcpServersRouter.request('/missing-read-grant-mcp/read-grant', { method: 'POST' });
      expect(create.status).toBe(404);
      const revoke = await mcpServersRouter.request('/missing-read-grant-mcp/read-grant', { method: 'DELETE' });
      expect(revoke.status).toBe(404);
    });

    it('drops the read grants of every user when the connector is deleted', async () => {
      await seedServer('https://notes.example.com/mcp');
      await recordFor(STANDALONE_REQUEST_CONTEXT.subject.id);
      await recordFor(OTHER_USER);
      const binding = await seededBinding();
      expect(await hasEchoUnder(binding, OTHER_USER)).toBe(true);

      const response = await settingsRouter.request(`/${NAME}`, { method: 'DELETE' });
      expect(response.status).toBe(200);
      expect(await hasEchoUnder(binding, STANDALONE_REQUEST_CONTEXT.subject.id)).toBe(false);
      expect(await hasEchoUnder(binding, OTHER_USER)).toBe(false);
    });

    it('drops the read grants of every user when the connector URL changes', async () => {
      await seedServer('https://notes.example.com/mcp');
      await recordFor(STANDALONE_REQUEST_CONTEXT.subject.id);
      await recordFor(OTHER_USER);
      const binding = await seededBinding();
      expect(await hasEchoUnder(binding, OTHER_USER)).toBe(true);

      const moved = await settingsRouter.request(
        '/',
        putInit(
          wrapManifest({
            type: 'remote',
            name: NAME,
            url: 'https://elsewhere.example.com/mcp',
            description: 'Connector used by the read grant tests.',
          }),
        ),
      );
      expect(moved.status).toBe(200);
      expect(await hasEchoUnder(binding, STANDALONE_REQUEST_CONTEXT.subject.id)).toBe(false);
      expect(await hasEchoUnder(binding, OTHER_USER)).toBe(false);
    });
  });

  describe('the address check', () => {
    function remoteBody(name: string, url: string) {
      return { type: 'remote' as const, name, url, description: 'Address check case.' };
    }

    async function errorMessage(response: Response): Promise<string> {
      return RequestErrorResponseSchema.parse(await response.json()).error.message;
    }

    it('refuses to create a server at a loopback address, and saves nothing', async () => {
      const response = await settingsRouter.request(
        '/',
        postInit(wrapManifest(remoteBody('loopback-create', 'http://127.0.0.1:9999/mcp'))),
      );

      expect(response.status).toBe(400);
      expect(await errorMessage(response)).toContain('home network or the internet');
      const missing = await settingsRouter.request('/loopback-create');
      expect(missing.status).toBe(404);
    });

    it('refuses to replace a server with the cloud metadata address', async () => {
      const response = await settingsRouter.request(
        '/',
        putInit(wrapManifest(remoteBody('metadata-put', 'http://169.254.169.254/mcp'))),
      );

      expect(response.status).toBe(400);
      expect(await errorMessage(response)).toContain(
        'That address is on this computer, so the server cannot connect to it',
      );
    });

    it('refuses an address carrying a name and password', async () => {
      const response = await settingsRouter.request(
        '/',
        postInit(wrapManifest(remoteBody('credentialed-create', 'https://user:secret@8.8.8.8/mcp'))),
      );

      expect(response.status).toBe(400);
      expect(await errorMessage(response)).toContain('without a name and password in it');
    });

    it('creates a server at a public address', async () => {
      const response = await settingsRouter.request(
        '/',
        postInit(wrapManifest(remoteBody('public-create', 'https://8.8.8.8/mcp'))),
      );

      expect(response.status).toBe(201);
      await settingsRouter.request('/public-create', { method: 'DELETE' });
    });

    it('creates a server at a loopback address the operator listed as their own origin', async () => {
      const originalOrigins = configuration.FIRST_PARTY_MCP_ORIGINS;
      configuration.FIRST_PARTY_MCP_ORIGINS = ['http://127.0.0.1:9999'];
      try {
        const response = await settingsRouter.request(
          '/',
          postInit(wrapManifest(remoteBody('own-loopback-create', 'http://127.0.0.1:9999/mcp'))),
        );

        expect(response.status).toBe(201);
      } finally {
        configuration.FIRST_PARTY_MCP_ORIGINS = originalOrigins;
        await settingsRouter.request('/own-loopback-create', { method: 'DELETE' });
      }
    });

    it('refuses the tools listing for a stored server at a loopback address', async () => {
      await mcpServerStore.upsertServer({
        tenant_id: TENANT_ID,
        name: 'loopback-tools',
        manifest: remoteBody('loopback-tools', 'http://127.0.0.1:9999/mcp'),
        first_party: false,
      });
      try {
        const response = await mcpServersRouter.request('/loopback-tools/tools');

        expect(response.status).toBe(422);
        expect(await errorMessage(response)).toContain(
          'has an address on this computer, so the server cannot connect to it',
        );
      } finally {
        await mcpServerStore.deleteServer({ tenant_id: TENANT_ID, name: 'loopback-tools' });
      }
    });

    it('refuses to start sign-in for a stored server at a loopback address', async () => {
      await mcpServerStore.upsertServer({
        tenant_id: TENANT_ID,
        name: 'loopback-authorize',
        manifest: remoteBody('loopback-authorize', 'http://127.0.0.1:9999/mcp'),
        first_party: false,
      });
      try {
        const response = await mcpServersRouter.request('/loopback-authorize/authorize?return_to=/settings');

        expect(response.status).toBe(422);
        expect(await errorMessage(response)).toContain(
          'That address is on this computer, so the server cannot connect to it',
        );
      } finally {
        await mcpServerStore.deleteServer({ tenant_id: TENANT_ID, name: 'loopback-authorize' });
      }
    });
  });
});
