/**
 * Writes the server's OpenAPI document to `.github/fern/openapi/openapi.json`
 * (Fern) and `docs/openapi.json` (Mintlify). Both copies must stay identical;
 * CI's Generate SDK workflow commits both after this script runs.
 *
 * The real app is built in-process and asked for its document, so the committed
 * spec cannot drift from what the server serves. Nothing listens or dials out:
 * `.env.test` supplies dummy connection strings.
 */
import type { TurnStreamingEvent } from '@truefoundry/trueforge-core/agent-session';
import { Sessions } from '@truefoundry/trueforge-core/agent-session';
import { DEFAULT_PINNED_PATH, defaultSentinelServices } from '@truefoundry/trueforge-core/core';
import { RequestReplyRouter } from '@truefoundry/trueforge-core/request-reply';
import type { Kysely } from 'kysely';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import winston from 'winston';
import { buildOpenApiDocument, createServerApp } from '../src/app';
import { TrueForgeAuthorizer } from '../src/auth/authorizer';
import { StandaloneAuthenticator } from '../src/auth/standaloneAuthenticator';
import { McpCatalog } from '../src/catalog/McpCatalog';
import { ModelCatalog } from '../src/catalog/ModelCatalog';
import { SandboxCatalog } from '../src/catalog/SandboxCatalog';
import { SkillCatalog } from '../src/catalog/SkillCatalog';
import configuration from '../src/config';
import { McpServerWithAuthStore } from '../src/db/McpServerWithAuthStore';
import { BriefItemCompletionStore } from '../src/db/briefItemCompletionStore';
import { DeliveryStore } from '../src/db/deliveryStore';
import { ModelPrivacyStore } from '../src/db/modelPrivacyStore';
import { NoticingStore } from '../src/db/noticingStore';
import { PushSubscriptionStore } from '../src/db/pushSubscriptionStore';
import { ReachSettingsStore } from '../src/db/reachSettingsStore';
import { RecallExclusionStore } from '../src/db/recallExclusionStore';
import { SentinelAuditStore, type SentinelAuditDatabase } from '../src/db/sentinelAuditStore';
import { SqliteAgentStore } from '../src/db/sqlite/agent-store/SqliteAgentStore';
import { SqliteChatDeletionStore } from '../src/db/sqlite/chat-deletion-store/SqliteChatDeletionStore';
import { SqliteChatImageStore } from '../src/db/sqlite/chat-image-store/SqliteChatImageStore';
import { createSqliteDb } from '../src/db/sqlite/client';
import { SqliteGlobalSettingsStore } from '../src/db/sqlite/global-settings-store/SqliteGlobalSettingsStore';
import { SqliteGoogleConnectionStore } from '../src/db/sqlite/google-connection-store/SqliteGoogleConnectionStore';
import { SqliteMcpConnectorReadGrantStore } from '../src/db/sqlite/mcp-connector-read-grant-store/SqliteMcpConnectorReadGrantStore';
import { SqliteMcpServerStore } from '../src/db/sqlite/mcp-server-store/SqliteMcpServerStore';
import { SqliteMcpToolGrantStore } from '../src/db/sqlite/mcp-tool-grant-store/SqliteMcpToolGrantStore';
import { SqliteModelProviderStore } from '../src/db/sqlite/model-provider-store/SqliteModelProviderStore';
import { SqlitePersonaStore } from '../src/db/sqlite/persona-store/SqlitePersonaStore';
import { SqlitePersonalizationStore } from '../src/db/sqlite/personalization-store/SqlitePersonalizationStore';
import { SqliteRepositoryStore } from '../src/db/sqlite/repository-store/SqliteRepositoryStore';
import { SqliteSandboxProviderStore } from '../src/db/sqlite/sandbox-provider-store/SqliteSandboxProviderStore';
import { SqliteScheduleStore } from '../src/db/sqlite/schedule-store/SqliteScheduleStore';
import { SqliteSentinelSettingsStore } from '../src/db/sqlite/sentinel-settings-store/SqliteSentinelSettingsStore';
import { SqliteSessionMetricsStore } from '../src/db/sqlite/session-metrics/SqliteSessionMetricsStore';
import { SqliteSessionStore } from '../src/db/sqlite/session-store/SqliteSessionStore';
import { SqliteSkillStore } from '../src/db/sqlite/skill-store/SqliteSkillStore';
import { SqliteSpaceStore } from '../src/db/sqlite/space-store/SqliteSpaceStore';
import { SqliteTokenFactoryUsageStore } from '../src/db/sqlite/token-factory-usage-store/SqliteTokenFactoryUsageStore';
import { SqliteOAuthTokenStore } from '../src/db/sqlite/token-store/SqliteOAuthTokenStore';
import { SqliteTurnArtifactStore } from '../src/db/sqlite/turn-artifact-store/SqliteTurnArtifactStore';
import { TelegramStore } from '../src/db/telegramStore';
import { TextContactStore } from '../src/db/textContactStore';
import { ActiveTurnRegistry } from '../src/runtime/activeTurns';
import { createChatImageService } from '../src/runtime/chatImages/chatImageService';
import { createImageReencoder } from '../src/runtime/chatImages/reencodeInSandbox';
import { ChatSearchIndexer } from '../src/runtime/chatSearchIndexing';
import { createDeliveryService } from '../src/runtime/delivery/deliveryService';
import { EventSubscriptionRegistry } from '../src/runtime/event-subscription';
import { NO_PHONE_CHANNELS } from '../src/runtime/noticing/reachChannels';
import { createReminderReach } from '../src/runtime/noticing/reminderReach';
import { createTelegramSendQueue } from '../src/runtime/telegram/telegramSendQueue';
import { createTelegramService } from '../src/runtime/telegram/telegramService';
import { createTextNumberService } from '../src/runtime/texts/textNumber';
import { createTokenFactoryBudget } from '../src/runtime/tokenFactoryBudget';
import { TurnDrainRegistry } from '../src/runtime/turnDrains';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Sorts object keys so the committed document depends only on the API, not on
 * the order Zod happened to register schemas in. Arrays keep their order, since
 * position carries meaning in `required`, `enum` and `anyOf`.
 */
function canonicalise(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalise);
  }
  if (!isRecord(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map(key => [key, canonicalise(value[key])]),
  );
}

// Unconnected stand-ins suffice: route registration never reads a dependency.
const db = createSqliteDb(':memory:');
const sessionStore = new SqliteSessionStore(db);
const tokenStore = new SqliteOAuthTokenStore(db);
const agentStore = new SqliteAgentStore(db);
const skillStore = new SqliteSkillStore(db);
const sandboxProviderStore = new SqliteSandboxProviderStore(db);
const modelProviderStore = new SqliteModelProviderStore(db);
const modelPrivacyStore = new ModelPrivacyStore(db);
const turnArtifactStore = new SqliteTurnArtifactStore(db);
const chatDeletionStore = new SqliteChatDeletionStore({ db, turnArtifactStore });
const deliveryStore = new DeliveryStore(db);
const telegramStore = new TelegramStore(db);
const personaStore = new SqlitePersonaStore(db);
const globalSettingsStore = new SqliteGlobalSettingsStore(db);
const sentinelSettingsStore = new SqliteSentinelSettingsStore(db);
const logger = winston.createLogger({ silent: true });
const app = createServerApp({
  chatSearchIndexer: new ChatSearchIndexer({
    sessionStore,
    globalSettingsStore,
    sentinelSettingsStore,
    personaStore,
    logger,
  }),
  modelCatalog: ModelCatalog.load(),
  mcpCatalog: McpCatalog.load(configuration.MCP_CATALOG_PATH),
  skillCatalog: SkillCatalog.load(),
  sandboxCatalog: SandboxCatalog.load(),
  sandboxProviderStore,
  agentStore,
  skillStore,
  mcpToolGrantStore: new SqliteMcpToolGrantStore(db),
  mcpConnectorReadGrantStore: new SqliteMcpConnectorReadGrantStore(db),
  googleConnectionStore: new SqliteGoogleConnectionStore(db),
  personalizationStore: new SqlitePersonalizationStore(db),
  personaStore,
  modelPrivacyStore,
  modelProviderStore,
  spaceStore: new SqliteSpaceStore(db),
  repositoryStore: new SqliteRepositoryStore(db),
  resolveModelProviderStore: () => modelProviderStore,
  resolveMcpServerStore: () =>
    new McpServerWithAuthStore({
      store: new SqliteMcpServerStore(db),
      tokenStore,
      clientName: configuration.MCP_DCR_OAUTH_CLIENT_NAME,
    }),
  resolveSkillStore: () => skillStore,
  resolveSandboxProviderStore: () => sandboxProviderStore,
  resolveAgentStore: () => agentStore,
  resolveImportAgentStore: () => agentStore,
  withTransaction: callback => db.transaction().execute(callback),
  scheduleStore: new SqliteScheduleStore(db),
  turnArtifactStore,
  chatDeletionStore,
  globalSettingsStore,
  tokenFactoryBudget: createTokenFactoryBudget({ store: new SqliteTokenFactoryUsageStore(db), cap: undefined }),
  memoryTidy: { tidyNow: () => undefined, tidyState: () => ({ status: 'idle' }) },
  tokenStore,
  sessionStore,
  sessionMetricsStore: new SqliteSessionMetricsStore(db),
  sentinelAuditStore: new SentinelAuditStore(db as Kysely<SentinelAuditDatabase>),
  sentinelSettingsStore,
  briefItemStore: new BriefItemCompletionStore(db),
  recallExclusionStore: new RecallExclusionStore(db),
  deliveryStore,
  pushSubscriptionStore: new PushSubscriptionStore(db),
  deliveryService: createDeliveryService({
    store: deliveryStore,
    senders: [],
    audit: { record: () => Promise.resolve() },
    logger,
  }),
  reachSettingsStore: new ReachSettingsStore(db),
  turnTimezone: () => Promise.resolve(undefined),
  noticingStore: new NoticingStore(db),
  noticingService: { run: () => Promise.resolve({ owners: 0, raised: 0 }) },
  reminderReach: createReminderReach({
    reachSettings: new ReachSettingsStore(db),
    store: new NoticingStore(db),
    history: deliveryStore,
    channels: () => NO_PHONE_CHANNELS,
    logger,
  }),
  reachChannels: () => NO_PHONE_CHANNELS,
  isInstanceOwner: () => false,
  textContactStore: new TextContactStore(db),
  textNumbers: createTextNumberService({
    store: new TextContactStore(db),
    reachSettings: new ReachSettingsStore(db),
    personalization: new SqlitePersonalizationStore(db),
    provider: undefined,
    audit: { record: () => Promise.resolve() },
    logger,
    codeKey: 'openapi',
  }),
  webPushPublicKey: undefined,
  telegramStore,
  telegramService: createTelegramService({ store: telegramStore, publicBaseUrl: 'http://localhost' }),
  telegramQueue: createTelegramSendQueue(),
  sessions: new Sessions({ sessionStore }),
  chatImages: createChatImageService({
    store: new SqliteChatImageStore(db),
    sessionStore,
    turnArtifactStore,
    reencode: createImageReencoder({ resolveSandbox: () => null }),
    sentinel: defaultSentinelServices({ pinned_path: DEFAULT_PINNED_PATH }),
    fetchDeps: { fetchImpl: undefined, resolveAddresses: undefined },
  }),
  activeTurns: new ActiveTurnRegistry(),
  turnDrains: new TurnDrainRegistry(),
  requestReplyRouter: new RequestReplyRouter(),
  eventSubscriptions: new EventSubscriptionRegistry<TurnStreamingEvent>(undefined),
  logger,
  oidcDiscovery: undefined,
  localUserStore: undefined,
  authenticator: new StandaloneAuthenticator(),
  authorizer: new TrueForgeAuthorizer(),
  outboundSecrets: () => Promise.resolve([]),
  schedulerStatus: () => 'elsewhere',
});

// Runtime apps only advertise BearerAuth when OIDC is configured. The committed
// Fern OpenAPI still documents optional Bearer so the SDK keeps `token` support
// (`buildOpenApiDocument` registers the scheme when authEnabled).
const document = buildOpenApiDocument(app, { authEnabled: true });
const sdkOutputPath = path.join(import.meta.dirname, '../../../.github/fern/openapi/openapi.json');
mkdirSync(path.dirname(sdkOutputPath), { recursive: true });
writeFileSync(sdkOutputPath, `${JSON.stringify(canonicalise(document), null, 2)}\n`);
console.log(`Wrote ${String(Object.keys(document.paths ?? {}).length)} paths to ${sdkOutputPath}`);

// Mintlify cannot consume the Fern path; keep a second identical copy for docs.
const docsOutputPath = path.join(import.meta.dirname, '../../../docs/openapi.json');
mkdirSync(path.dirname(docsOutputPath), { recursive: true });
writeFileSync(docsOutputPath, `${JSON.stringify(canonicalise(document), null, 2)}\n`);
console.log(`Wrote ${String(Object.keys(document.paths ?? {}).length)} paths to ${docsOutputPath}`);
