/**
 * DB-backed turns API (mounted at /api/v1/sessions).
 */
import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import type {
  ISessionStore,
  Sessions,
  TerminalTurnState,
  Turn,
  TurnStreamingEvent,
} from '@truefoundry/trueforge-core/agent-session';
import {
  ApprovalRequestEndedError,
  CancellationReason,
  EventType,
  PreviousTurnRunningError,
  SessionStoreConflictError,
  SessionStoreNotFoundError,
  StaleApprovalContinuationError,
  TurnAlreadyExistsError,
  withoutClearedApprovals,
  type SessionHandle,
  type SessionRecord,
  type TurnHandle,
  type TurnInputItem,
  type TurnRecordWithoutSnapshot,
} from '@truefoundry/trueforge-core/agent-session';
import {
  AgentHarnessError,
  callReadsMemoryPages,
  callResultSource,
  chatSawOutsideText,
  existingSandboxIdForProvider,
  extractErrorLogFields,
  HeldActionRefusedError,
  isAgentInputUserMessage,
  isFileContentPart,
  McpConnectionError,
  newEventId,
  PromiseTimeoutError,
  rawSandboxId,
  redisKey,
  SandboxError,
  SandboxFileNotFoundError,
  SandboxNotAvailableError,
  VercelAILLM,
  withTimeout,
  type BoundRepository,
  type HeldRefusalReason,
} from '@truefoundry/trueforge-core/core';
import { readTurnedOffConnectorKeys } from '@truefoundry/trueforge-core/core/connectors/chatConnectorChoice';
import { MAIL_CONNECTOR_NAME } from '@truefoundry/trueforge-core/core/email/mailConnector/toolContract';
import type { RawToolCall } from '@truefoundry/trueforge-core/core/llm/LLMTypes';
import { upgradeStoredTurnState } from '@truefoundry/trueforge-core/core/permissions/storedCards';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { streamSSE } from 'hono/streaming';
import { ulid } from 'ulid';
import type { Logger } from 'winston';
import type { Authorizer } from '../auth/authorizer';
import { createdBySubjectFromRequestContext, type ResolveRequestContext } from '../auth/identity';
import type { McpCatalog } from '../catalog/McpCatalog';
import type { SkillCatalog } from '../catalog/SkillCatalog';
import configuration, { getRunCodeToolCallTimeoutMs, isTrueFoundryModeEnabled } from '../config';
import type { AgentRecord, IAgentStore } from '../db/agentStore';
import type { ICompletedTurnEventStore } from '../db/completedTurnEvents';
import type { IGlobalSettingsStore } from '../db/globalSettingsStore';
import type { IGoogleConnectionStore } from '../db/googleConnectionStore';
import type { IMcpServerWithAuthStore } from '../db/mcpServerStore';
import type { IModelPrivacyStore } from '../db/modelPrivacyStore';
import type { IModelProviderStore } from '../db/modelProviderStore';
import type { IPersonalizationStore } from '../db/personalizationStore';
import type { IPersonaStore } from '../db/personaStore';
import type { IRecallExclusionStore } from '../db/recallExclusionStore';
import type { IRepositoryStore } from '../db/repositoryStore';
import type { ISandboxProviderStore } from '../db/sandboxProviderStore';
import type { ISentinelSettingsStore } from '../db/sentinelSettingsStore';
import type { SessionCustom, TurnCustom } from '../db/sessionCustom';
import type { ISkillStore } from '../db/skillStore';
import type { ISpaceStore } from '../db/spaceStore';
import type { ITelegramStore } from '../db/telegramStore';
import type { ITurnArtifactStore } from '../db/turnArtifactStore';
import { gateEvalApprovals } from '../eval/approvalGate';
import { evalPageFixtures } from '../eval/pageFixtures';
import type { IOAuthTokenStore } from '../mcp/auth/types';
import { storeHomeAssistantDeclaredChangeTools } from '../mcp/homeAssistant';
import { setUpConnectorNamesOf } from '../mcp/hostConnectors';
import type { PersonaKnowledgeHit } from '../personaKnowledge/knowledgeRetrieval';
import { personalizationFactLines, type PersonalizationProfile } from '../personalization/profile';
import type { PersonaContext } from '../personas/persona';
import {
  createAndExecuteTurnRoute,
  downloadSandboxFileRoute,
  getTurnRoute,
  listTurnArtifactsRoute,
  listTurnEventsRoute,
  listTurnsRoute,
  subscribeTurnRoute,
} from '../routes/turnRoutes';
import type { ActiveTurnRegistry, TurnAdmission } from '../runtime/activeTurns';
import { findTurnArtifact } from '../runtime/artifacts/findTurnArtifact';
import { submitArtifactPersistence } from '../runtime/artifacts/persistTurnArtifacts';
import { getCalendarAccountState } from '../runtime/calendarAccount';
import { chatModelName, resolveChatAssistant, scheduleRunsAs, type ChatRunner } from '../runtime/chatAssistant';
import type { ChatSearchIndexer } from '../runtime/chatSearchIndexing';
import { readChatSearchEnabled } from '../runtime/chatSearchSettings';
import {
  capChatTitle,
  resolveChatTitleContext,
  runChatTitleFollowUp,
  type ChatTitleDrainMember,
} from '../runtime/chatTitle';
import { StreamGoneError, type EventSubscription, type EventSubscriptionRegistry } from '../runtime/event-subscription';
import { effectiveGitCommitIdentity, readStoredGitCommitIdentity } from '../runtime/gitCommitIdentitySettings';
import type { GoalTurnAccess, GoalTurnContext } from '../runtime/goals/goalCapability';
import { buildInternalSourceToolPolicy, type InternalSourceState } from '../runtime/internalSourceGuard';
import { stampLatestAnswer, type LatestAnswerSessionStore } from '../runtime/latestAnswer';
import { placeOfModelHost } from '../runtime/localModels';
import { getMailAccountState } from '../runtime/mailAccount';
import { mailAccountDirectory } from '../runtime/mailConnector';
import { createMemoryClient } from '../runtime/memory/createMemoryClient';
import { sanitizeNamespace, vaultReadNamespaces, vaultWriteNamespace } from '../runtime/memory/markdownMemoryFiles';
import type { MemoryClient } from '../runtime/memory/memoryClient';
import type { TurnToolResult } from '../runtime/memory/memoryNotesSummarize';
import {
  markRetainUnderWay,
  noteUnfinishedTurnOwesNoSummary,
  submitRetainWithVerification,
  type RetainOutcomeLog,
  type SummarizeTurnContext,
} from '../runtime/memory/memoryRetain';
import { serverMemoryConfig, withMemoryScreenOverride } from '../runtime/memory/memorySettings';
import type { ProfileLineSuggestion } from '../runtime/memory/memorySummarize';
import { saveSentMail, sentMailFromCall, sentMailWentThrough } from '../runtime/memory/sentMail';
import { createOutsideInputTracker, inputAttachesFiles } from '../runtime/memory/turnOutsideInput';
import { resolveMemoryItemTrackingEnabled } from '../runtime/memoryItemTrackingSettings';
import { readMemoryRecallSetting } from '../runtime/memoryRecallSettings';
import { readMemoryScreenSetting } from '../runtime/memoryScreenSettings';
import { resolveTurnSummarizeContext } from '../runtime/memorySummarizeSettings';
import { resolveModelContextLength } from '../runtime/modelContextLength';
import {
  flushModelUsage,
  modelIdentity,
  TurnModelUsageLedger,
  UsageRecordingLLM,
  type ModelUsageDrainMember,
  type TurnModelUsage,
} from '../runtime/modelUsage';
import { notesFolderServiceDeps, sharedNotesFolderService } from '../runtime/notesFolder/notesFolderRuntime';
import { mintPeeredTurnId } from '../runtime/peeringIds';
import type { PersonaTurnContext } from '../runtime/personaCapability';
import type { PersonaSwitchNotice } from '../runtime/PersonaTurnResourceResolver';
import {
  classifyModelFqn,
  dispatchEligible,
  grantMatchesRecipient,
  memoryReadPlanForActor,
  PrivacyDispatchGuardLLM,
  resolveTurnForegroundModelFqn,
} from '../runtime/privacyPolicy';
import { privateChatExpiry, sessionKeepsNothing } from '../runtime/privateChat';
import {
  profileLearningForTurn,
  submitProfileLearning,
  type ProfileLearningDrainMember,
} from '../runtime/profileLearning';
import { synchronizeRepositoryCommandProposals } from '../runtime/repositoryCommandProposals';
import { validateSandboxFilePath } from '../runtime/sandboxFilePath';
import type { ScheduleStoreAccess, ScheduleTurnContext } from '../runtime/scheduleCapability';
import { scheduleAgentChoices } from '../runtime/scheduleTools';
import {
  buildGatewayMetadata,
  buildTurnSandbox,
  gatewayMetadataHeaders,
  getMcpConnection,
  getModelDetails,
  isGithubConnectorAttached,
  isWebConnectorAttached,
  modelRequestGate,
  RemoteAddressRefusedError,
  RepositoryBindingResolutionError,
  resolveBoundRepository,
  resolveGithubGitToken,
  resolveGitSkills,
  resolveSandboxProvider,
  withGatewayMetadataHeaders,
} from '../runtime/sessionResources';
import { chatSkillSwitch, type SkillTurnContext } from '../runtime/skillCapability';
import { readSkillFilesFromGit } from '../runtime/skillWebsites';
import { SPACE_WRITE_TOOL_ARGUMENT_LIMITS, SpaceTurnResourceResolver } from '../runtime/spaceCapability';
import { queueAppTurnForTelegram } from '../runtime/telegram/telegramMirror';
import { TokenFactoryMeteredLLM, tokenFactoryRole, type TokenFactoryBudget } from '../runtime/tokenFactoryBudget';
import { resolveToolOutputScreenEnabled } from '../runtime/toolOutputScreenSettings';
import type { TurnDrainRegistry } from '../runtime/turnDrains';
import { TurnExecutionDeadline } from '../runtime/turnExecutionDeadline';
import { resolveTurnInternalSources } from '../runtime/turnInternalSources';
import { isTurnPersonaResolutionCurrent, resolveTurnPersona } from '../runtime/turnPersona';
import {
  raceTurnSetup,
  TURN_COULD_NOT_START_MESSAGE,
  TurnCouldNotStartError,
  TurnStartBound,
} from '../runtime/turnStartBound';
import type { TurnTimezone } from '../runtime/turnTimezone';
import type { DeletedChatUsageReader } from '../runtime/usageSummaryCapability';
import { extractUserMessageText } from '../runtime/userMessageText';
import { packageMirrorTokens } from '../sandbox/mirrors/packageMirrorTokens';
import { checkSnapshotStatus } from '../sandbox/providerUtils';
import { drainSkillNetworkCards, resolveSkillNetworkGrant } from '../sandbox/skillnet/skillNetworkGrant';
import { skillNetworkTokens } from '../sandbox/skillnet/skillNetworkTokens';
import { canReadSession } from './agentAccess';
import { approvedToolCalls, toolCallKey } from './approvedToolCalls';
import { readServerSandboxAvailable } from './capabilities';

export function toWireTurn<TCustom extends object>(record: TurnRecordWithoutSnapshot<TCustom>): Turn {
  return {
    id: record.turn_id,
    session_id: record.session_id,
    previous_turn_id: record.previous_turn_id,
    input: record.input,
    state: upgradeStoredTurnState(record.state),
    created_at: record.created_at.toISOString(),
  };
}

/**
 * Copies into a standalone ArrayBuffer for the response body: a pooled Buffer's
 * backing store is shared and typed as ArrayBufferLike, which is not a body.
 * Bounded by SANDBOX_FILE_MAX_BYTES_FOR_DOWNLOAD.
 */
function toArrayBuffer(content: Buffer): ArrayBuffer {
  const buffer = new ArrayBuffer(content.byteLength);
  new Uint8Array(buffer).set(content);
  return buffer;
}

/** What a person is told when the reply that offered a file is not in this chat. */
const MISSING_REPLY_MESSAGE = 'This reply could not be found. Reload the chat, then try again.';

/** What a person is told when no sandbox is set up to hold the file. */
const NO_SANDBOX_MESSAGE = 'The sandbox is turned off, so this file is not available. Turn on the sandbox in Settings.';

/** What a person is told when a file was never copied out of a workspace that has since been cleared. */
const CLEARED_WORKSPACE_MESSAGE =
  'This file was in a temporary workspace that has been cleared. Ask Aman to make it again.';

/**
 * Builds the Content-Disposition telling the browser to save the file under its sandbox name.
 *
 * A sandbox file can be named in any script, but an HTTP header can only carry bytes, so a name
 * like `中文.csv` cannot be written into the header as-is — doing so throws when the response is
 * constructed. RFC 6266's `filename*` exists for this: percent-encode the UTF-8 name so the value
 * stays plain ASCII, and the client decodes it back. Encoding also defuses quotes and newlines,
 * which could otherwise close the value or inject another header.
 */
export function toContentDisposition(path: string): string {
  // Trailing separators are dropped so a path ending in `/` still yields its last real segment.
  const fileName = path.split('/').filter(Boolean).pop() ?? 'download';
  // encodeURIComponent covers everything except these four, which RFC 5987 also disallows here.
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename*=UTF-8''${encoded}`;
}

/**
 * Machine-readable `error.code` values for a create-turn conflict. A client that resumes a
 * chat has to tell "your decision is stale, re-read the session" apart from "you contradicted
 * a decision already on record", and an HTTP status alone cannot say which.
 */
export const TurnConflictCode = {
  STALE_APPROVAL_CONTINUATION: 'stale_approval_continuation',
  PREVIOUS_TURN_RUNNING: 'previous_turn_running',
  TURN_ALREADY_EXISTS: 'turn_already_exists',
  APPROVAL_CONFLICT: 'approval_conflict',
  APPROVAL_REQUEST_ENDED: 'approval_request_ended',
  TURN_COULD_NOT_START: 'turn_could_not_start',
} as const;

/** What a person reads when the chat refuses a new message because its last reply is still running. */
const PREVIOUS_TURN_RUNNING_MESSAGE =
  'This chat is still working on your last message. Wait for it to finish, or press Cancel, then send again.';

/** An answer to a held action that cannot run now; `error.code` says why, e.g. `held_action_expired`. */
export type HeldActionConflictCode = `held_action_${HeldRefusalReason}`;

export type TurnConflictCode = (typeof TurnConflictCode)[keyof typeof TurnConflictCode] | HeldActionConflictCode;

/** The conflict code for a store rejection, or null when the store raised one we do not name. */
export function turnConflictCodeFor(error: SessionStoreConflictError): TurnConflictCode | null {
  if (error instanceof StaleApprovalContinuationError) {
    return TurnConflictCode.STALE_APPROVAL_CONTINUATION;
  }
  if (error instanceof PreviousTurnRunningError) {
    return TurnConflictCode.PREVIOUS_TURN_RUNNING;
  }
  if (error instanceof TurnAlreadyExistsError) {
    return TurnConflictCode.TURN_ALREADY_EXISTS;
  }
  if (error instanceof ApprovalRequestEndedError) {
    return TurnConflictCode.APPROVAL_REQUEST_ENDED;
  }
  return null;
}

export interface TurnsRouterDeps {
  /** Shipped MCP catalog: tells a designated search provider's search tools and plumbing arguments. */
  mcpCatalog: McpCatalog;
  sessions: Sessions<SessionCustom, TurnCustom>;
  /** Post-completion passthrough appends ride the same store (see db/completedTurnEvents.ts). */
  sessionStore: ISessionStore<SessionCustom, TurnCustom> & ICompletedTurnEventStore;
  activeTurns: ActiveTurnRegistry;
  /** Tracks in-flight turn event drains so shutdown can wait for them. */
  turnDrains: TurnDrainRegistry;
  resolveModelProviderStore: (c: Context, runAsAgent?: AgentRecord) => IModelProviderStore;
  modelPrivacyStore: IModelPrivacyStore;
  resolveMcpServerStore: (c: Context, runAsAgent?: AgentRecord) => IMcpServerWithAuthStore;
  resolveSkillStore: (c: Context) => ISkillStore;
  /** The starter skills a chat can add; absent, no skill tools mount. */
  skillCatalog?: SkillCatalog | undefined;
  /** The zone each turn reads the person's day in. */
  turnTimezone: TurnTimezone;
  resolveAgentStore: (c: Context) => IAgentStore;
  /** Fork-only: not agent-scoped upstream, so these stay directly injected rather than resolved per-request. */
  tokenStore: IOAuthTokenStore;
  personalizationStore: IPersonalizationStore;
  personaStore: IPersonaStore;
  spaceStore: ISpaceStore;
  /** Per-user Google logins; absent, no Gmail tools mount. */
  googleConnectionStore?: IGoogleConnectionStore | undefined;
  /** Copies messages typed in the app's Telegram chat to Telegram; absent where Telegram is not wired. */
  telegramStore?: Pick<ITelegramStore, 'getConnection' | 'addPendingReply'> | undefined;
  repositoryStore: IRepositoryStore;
  turnArtifactStore: ITurnArtifactStore;
  /** Not tenant-scoped: the persisted live tool-output screen override is global. */
  globalSettingsStore: IGlobalSettingsStore;
  /**
   * Per-person settings, for the past-chat search switch and the package download allowance of
   * chats without a project. Absent, the search tool stays off and those chats get no download wiring.
   */
  sentinelSettingsStore?: ISentinelSettingsStore | undefined;
  /** Adds finished turns to the past-chat search for people who turned it on; absent, nothing is added. */
  chatSearchIndexer?: ChatSearchIndexer | undefined;
  /** Per-instance daily Token Factory counters; refuses new turns past `TOKEN_FACTORY_DAILY_TOKEN_CAP`. */
  tokenFactoryBudget: TokenFactoryBudget;
  /** The usage counts deleted chats left, for the usage tool. */
  chatDeletionStore: DeletedChatUsageReader;
  /** Facts pulled out of a chat's recall, read by the recall path. Absent, nothing is excluded. */
  recallExclusionStore?: Pick<IRecallExclusionStore, 'listForSession'> | undefined;
  /** Resumable live turn-event transport: create-turn writes, subscribe polls. */
  eventSubscriptions: EventSubscriptionRegistry<TurnStreamingEvent>;
  resolveSandboxProviderStore: (c: Context) => ISandboxProviderStore;
  /** Composition seam for provider-backed integration tests and alternative hosts. */
  sandboxProviderResolver?: typeof resolveSandboxProvider | undefined;
  logger: Logger;
  resolveRequestContext: ResolveRequestContext;
  authorizer: Authorizer;
  /** Present only where schedules run (standalone): chat turns then get the schedule tools. */
  schedules?: ScheduleStoreAccess | undefined;
  /** Present only where goals run (standalone with a goal store): chat turns then get the goal tools. */
  goals?: GoalTurnAccess | undefined;
}

/** Names only, bounded: enough for the model to know the host's catalog exists without inflating the prompt. */
const CONFIGURED_MODELS_PROMPT_LIMIT = 20;

/**
 * Deps needed to create a turn and drain events in-process (no HTTP). Carries already-resolved
 * stores; callers must resolve them from the request context (e.g. schedule `resolveTurnDeps(c, agent)`)
 * so TrueFoundry mode stays token-bound for models, MCP, and skills.
 */
export type BeginTurnExecutionDeps = Pick<
  TurnsRouterDeps,
  | 'activeTurns'
  | 'turnDrains'
  | 'eventSubscriptions'
  | 'logger'
  | 'globalSettingsStore'
  | 'mcpCatalog'
  | 'tokenFactoryBudget'
  | 'chatDeletionStore'
> & {
  agentStore: IAgentStore;
  modelProviderStore: IModelProviderStore;
  modelPrivacyStore: IModelPrivacyStore;
  mcpServerStore: IMcpServerWithAuthStore;
  sandboxProviderStore: ISandboxProviderStore;
  skillStore: ISkillStore;
  /** Fork-only: required unconditionally by createTurnResolver's memory/repository wiring. */
  tokenStore: IOAuthTokenStore;
  repositoryStore: IRepositoryStore;
  sessionStore: ISessionStore<SessionCustom, TurnCustom> & ICompletedTurnEventStore;
  spaceStore: ISpaceStore;
  /** Per-user Google logins; absent, no Gmail tools mount. */
  googleConnectionStore?: IGoogleConnectionStore | undefined;
  /** Facts pulled out of a chat's recall, read by the recall path. Absent, nothing is excluded. */
  recallExclusionStore?: Pick<IRecallExclusionStore, 'listForSession'> | undefined;
  /**
   * Per-person settings, for the past-chat search switch and the package download allowance of
   * chats without a project. Absent, the search tool stays off and those chats get no download wiring.
   */
  sentinelSettingsStore?: ISentinelSettingsStore | undefined;
  /** Lists the person's personas for the past-chat search; absent, the search tool stays off. */
  personaStore?: Pick<IPersonaStore, 'listPersonas' | 'getPersona'> | undefined;
  /** Adds finished turns to the past-chat search for people who turned it on; absent, nothing is added. */
  chatSearchIndexer?: ChatSearchIndexer | undefined;
  /** persists run_code's harvested result files as turn artifacts at harvest time. */
  turnArtifactStore: ITurnArtifactStore;
  /** Same override point as the chat path's `TurnsRouterDeps.sandboxProviderResolver`; defaults to {@link resolveSandboxProvider}. */
  sandboxProviderResolver?: typeof resolveSandboxProvider | undefined;
  /** Optional: absent for callers (e.g. schedule run-now) that do not resolve a memory/persona context. */
  personalizationProfile?: PersonalizationProfile | undefined;
  personaContext?: PersonaContext | undefined;
  boundRepository?: BoundRepository | undefined;
  memoryClient?: MemoryClient | undefined;
  /** The Settings switch for the recall screen, when the person set one. */
  memoryScreenOverride?: boolean | undefined;
  previousTurnId?: string | null;
  /** The person's zone for this turn, or a schedule's own time zone for its runs. */
  clientTimezone?: string | undefined;
  /** From CreateTurnRequest.spoken_reply. */
  spokenReply?: boolean | undefined;
};

/**
 * Builds the per-turn resolver. Agent / MCP / sandbox / LLM lookups are wired
 * the same way: async factories over the corresponding stores.
 */
function createTurnResolver(deps: {
  mcpCatalog: McpCatalog;
  mcpServerStore: IMcpServerWithAuthStore;
  tokenStore: IOAuthTokenStore;
  skillStore: ISkillStore;
  sandboxProviderStore: ISandboxProviderStore;
  sandboxProviderResolver: typeof resolveSandboxProvider;
  agentStore: IAgentStore;
  modelProviderStore: IModelProviderStore;
  modelPrivacyStore: IModelPrivacyStore;
  logger: Logger;
  signal: AbortSignal;
  userRef: string;
  session: SessionHandle<SessionCustom, TurnCustom>;
  turnId: string;
  /** The turn's input holds a new message from the person, not only approvals or tool responses. */
  startsAnswer: boolean;
  personalizationProfile?: PersonalizationProfile | undefined;
  personaContext?: PersonaContext | undefined;
  personaKnowledgeBlock?: string | undefined;
  personaKnowledgeHits?: readonly PersonaKnowledgeHit[] | undefined;
  switchNotice?: PersonaSwitchNotice | undefined;
  /** The person's own message already switched the chat before the model ran, so a reply may say so. */
  switchedByMessage?: boolean | undefined;
  /** Per-turn internal-source state shared by the knowledge lookup, recall, and the web_search policy. */
  internalSourceState: InternalSourceState;
  boundRepository?: BoundRepository | undefined;
  /** Whether this server has a sandbox at all, from the persisted sandbox status. See readServerSandboxAvailable. */
  serverSandboxAvailable: boolean;
  repositoryStore: IRepositoryStore;
  /**
   * Per-person settings, for the package download allowance of chats without a project. Absent,
   * those chats get no download wiring, exactly as before this allowance existed.
   */
  sentinelSettingsStore?: ISentinelSettingsStore | undefined;
  sessionStore: ISessionStore<SessionCustom, TurnCustom>;
  memoryClient?: MemoryClient | undefined;
  /** The Settings switch for the recall screen, when the person set one. */
  memoryScreenOverride?: boolean | undefined;
  /** Facts pulled out of a chat's recall, read by the recall path. Absent, nothing is excluded. */
  recallExclusionStore?: Pick<IRecallExclusionStore, 'listForSession'> | undefined;
  /** No person watches this turn (a scheduled run): recall stays off, so a recalled earlier task cannot fingerprint-block the run's own searches. Retain and summarize still run. */
  unattended?: boolean | undefined;
  previousTurnId?: string | null;
  /** Present when summaries are on for the turn, so a recovered earlier turn is summarized, never stored raw. */
  memorySummarize: SummarizeTurnContext | undefined;
  /** The person's "use memories in replies" switch when they set it; absent, the agent's own setting applies. */
  memoryRecallEnabled: boolean | undefined;
  /** The person's item-tracking switch for this turn: off, no tracked items are folded into recall. */
  memoryItemTrackingEnabled: boolean;
  /** The person's past-chat search switch for this turn; off, the search tool is not offered. */
  chatSearchEnabled: boolean;
  /** PRIV-09 mount gate: the effective foreground recipient is designated private. */
  chatSearchForegroundPrivate: boolean;
  /** Lists the person's personas, so the search keeps to the chats this persona may recall; absent, the tool is not offered. */
  personaStore: Pick<IPersonaStore, 'listPersonas' | 'getPersona'> | undefined;
  spaceStore: ISpaceStore;
  /** Per-user Google logins; absent, no Gmail tools mount. */
  googleConnectionStore?: IGoogleConnectionStore | undefined;
  /** Instance settings: the connection offer remembers a person's no in them, and the notes folder choice lives in them too. */
  globalSettingsStore: IGlobalSettingsStore;
  /** The person's zone for this turn. See ITurnResourceResolver.clientTimezone. */
  clientTimezone?: string | undefined;
  /** From CreateTurnRequest.spoken_reply. See ITurnResourceResolver.spokenReply. */
  spokenReply?: boolean | undefined;
  /** persists run_code's harvested result files as turn artifacts at harvest time. */
  turnArtifactStore: ITurnArtifactStore;
  /**
   * Effective live tool-output screen on/off for this turn: the persisted override when one is
   * stored, else `TOOL_OUTPUT_SCREEN_ENABLED`, ANDed with a configured screening service —
   * unconfigured (no `MEMORY_SCREEN_URL`) is effectively off. Resolved once per turn by the
   * caller, never per tool call.
   */
  toolOutputScreenEnabled: boolean;
  /** Limits and counts the turn's Token Factory calls against the daily cap. */
  tokenFactoryBudget: TokenFactoryBudget;
  /** The usage counts deleted chats left, for the usage tool. */
  chatDeletionStore: DeletedChatUsageReader;
  /** Receives every model call the turn makes, for the usage shown under the answer. */
  modelUsage: TurnModelUsage;
  /** Chat turns where schedules run; absent, no schedule tools mount. */
  schedules?: ScheduleTurnContext | undefined;
  /** Chat turns where goals run; absent, no goal tools mount. */
  goals?: GoalTurnContext | undefined;
  /** Chat turns that have a model to answer with; absent, no persona tool mounts. */
  personas?: PersonaTurnContext | undefined;
  /** Chat turns where this app keeps the skills itself; absent, no skill tools mount. */
  skills?: SkillTurnContext | undefined;
}): SpaceTurnResourceResolver {
  const {
    mcpCatalog,
    mcpServerStore,
    tokenStore,
    skillStore,
    sandboxProviderStore,
    sandboxProviderResolver,
    agentStore,
    modelProviderStore,
    modelPrivacyStore,
    logger,
    signal,
    userRef,
    session,
    turnId,
    startsAnswer,
    personalizationProfile,
    personaContext,
    personaKnowledgeBlock,
    personaKnowledgeHits,
    switchNotice,
    switchedByMessage,
    internalSourceState,
    boundRepository,
    serverSandboxAvailable,
    repositoryStore,
    sentinelSettingsStore,
    sessionStore,
    memoryClient,
    memoryScreenOverride,
    recallExclusionStore,
    previousTurnId,
    memorySummarize,
    memoryRecallEnabled,
    memoryItemTrackingEnabled,
    chatSearchEnabled,
    chatSearchForegroundPrivate,
    personaStore,
    spaceStore,
    googleConnectionStore,
    globalSettingsStore,
    turnArtifactStore,
    clientTimezone,
    spokenReply,
    toolOutputScreenEnabled,
    tokenFactoryBudget,
    chatDeletionStore,
    modelUsage,
    schedules,
    goals,
    personas,
    skills,
  } = deps;
  const tenant_id = session.tenant_id;
  const sessionId = session.session_id;
  const metadataHeaders = isTrueFoundryModeEnabled()
    ? gatewayMetadataHeaders(buildGatewayMetadata({ session, turnId }))
    : {};
  const resolver = new SpaceTurnResourceResolver(
    {
      llm: async (name, role) => {
        const resolved = await getModelDetails({
          tenant_id,
          name,
          store: modelProviderStore,
        });
        // Token Factory routing is retired (DEC-13): the configured model is
        // the serving model, so privacy evaluation applies to it directly.
        const routed = { providerConfig: resolved.providerConfig, fallbackProviderConfig: undefined };
        // Gateway metadata is only meaningful to the TrueFoundry gateway, so it is
        // never sent to Token Factory (a different external party).
        const withMetadataHeaders = (providerConfig: typeof routed.providerConfig) => ({
          ...providerConfig,
          headers: {
            ...providerConfig.headers,
            ...(providerConfig.provider.type === 'tokenfactory' ? {} : metadataHeaders),
          },
        });
        const primaryIdentity = modelIdentity({ name, providerConfig: routed.providerConfig });
        // No routing fallback remains (DEC-13): the configured provider serves the call.
        const buildClient = (_options: { withFailover: boolean; onFailover: () => void }) => {
          void _options;
          const client = new VercelAILLM({
            providerConfig: withMetadataHeaders(routed.providerConfig),
            logger,
            signal,
            streamTimeout: resolved.streamTimeout,
            toolCallChunkMs: configuration.MODEL_STREAM_TOOL_CALL_IDLE_TIMEOUT_MS,
            toolArgumentLimits: SPACE_WRITE_TOOL_ARGUMENT_LIMITS,
            placeOfModelHost,
          });
          return new UsageRecordingLLM({
            llm: client,
            onCall: usage => {
              modelUsage.record({ role, identity: primaryIdentity, usage });
            },
          });
        };
        const tokenFactoryRoleOfModel = tokenFactoryRole({
          primaryType: routed.providerConfig.provider.type,
          fallbackType: undefined,
        });
        const tokenFactoryConfig = tokenFactoryRoleOfModel === 'primary' ? routed.providerConfig : undefined;
        // A new turn on a Token Factory model is refused up front once today's budget is gone; the
        // metered client re-checks before every model call after that.
        if (tokenFactoryRoleOfModel === 'primary') {
          await tokenFactoryBudget.assertWithinCap();
        }
        const innerClient =
          tokenFactoryRoleOfModel === undefined || tokenFactoryConfig === undefined
            ? buildClient({ withFailover: true, onFailover: () => undefined })
            : new TokenFactoryMeteredLLM({
                role: tokenFactoryRoleOfModel,
                modelId: tokenFactoryConfig.model.id,
                budget: tokenFactoryBudget,
                logger,
                build: buildClient,
              });
        // Captured at resolve time: the destination this client was built for.
        // The final-send check compares against it, so a provider or designation
        // change between assembly and send refuses instead of silently retargeting.
        const capturedClassified = await classifyModelFqn({
          tenant_id,
          fqn: name,
          modelProviderStore,
          modelPrivacyStore,
        }).catch(() => undefined);
        // Final-send privacy check (PRIV-02/07): re-read sticky state and the
        // actual destination immediately before each dispatch, so a
        // reclassification between assembly and send cannot slip through. An
        // unresolved check refuses: it is never permission to send.
        const authorizeDispatch = async (): Promise<void> => {
          const dispatchRefused = (message: string): Error => {
            const refusal = new Error(message);
            refusal.name = 'PrivacyDispatchRefusedError';
            return refusal;
          };
          const record = await sessionStore.getSession({ tenant_id, session_id: sessionId });
          if (record === undefined) {
            throw dispatchRefused('This chat could not be verified before sending. Nothing was sent. Try again.');
          }
          const classified = await classifyModelFqn({
            tenant_id,
            fqn: name,
            modelProviderStore,
            modelPrivacyStore,
          });
          if (classified === undefined) {
            throw dispatchRefused(
              'This chat needs a model that can be verified before sending. Nothing was sent. Choose the model again, or start a new chat.',
            );
          }
          if (
            capturedClassified !== undefined &&
            classified.class_fingerprint !== capturedClassified.class_fingerprint
          ) {
            throw dispatchRefused(
              'The model destination changed before this could send. Nothing was sent. Review the destination, then try again.',
            );
          }
          let isPrivate = record.privacy_established;
          if (!isPrivate && classified.classification === 'private' && role === 'chat') {
            await sessionStore.establishSessionPrivacy({ tenant_id, session_id: sessionId });
            isPrivate = true;
          }
          if (!dispatchEligible({ conversation_private: isPrivate, classification: classified.classification })) {
            throw dispatchRefused(
              'This chat is private, so it needs a model you marked private. Choose a private model, or start a new chat for an external model.',
            );
          }
          // Source authority at the actual send (CTX-04/V3): the foreground persona
          // model's General Memory / Learned Profile decisions, re-read now, must
          // still match the destination receiving this assembled body.
          const sendPersona: PersonaContext | undefined =
            role === 'chat' && personaContext?.model_name === name ? personaContext : undefined;
          if (sendPersona !== undefined && personaStore !== undefined) {
            const current = await personaStore.getPersona({
              tenant_id,
              created_by: userRef,
              id: sendPersona.persona_id,
            });
            if (current === undefined) {
              throw dispatchRefused('This persona could not be verified before sending. Nothing was sent. Try again.');
            }
            for (const source of ['general_memory', 'learned_profile'] as const) {
              const decision = current.context_authorization[source];
              if (
                decision.status === 'granted' &&
                !grantMatchesRecipient({
                  granted_fingerprint: decision.destination_fingerprint,
                  recipient_class_fingerprint: classified.class_fingerprint,
                })
              ) {
                throw dispatchRefused(
                  'Context access changed before this could send. Nothing was sent. Review the persona context card, then try again.',
                );
              }
            }
          }
        };
        return {
          modelClient: new PrivacyDispatchGuardLLM({ llm: innerClient, authorize: authorizeDispatch }),
          defaultModelParams: resolved.defaultModelParams,
          // The per-model request limit, keyed by the configured model whatever provider ends
          // up serving it: a step on this model waits for a place before it sends.
          modelRequestGate:
            resolved.maxConcurrentRequests === undefined
              ? undefined
              : { gate: modelRequestGate, key: name, limit: resolved.maxConcurrentRequests },
          // The upstream identifier actually sent to the provider, not
          // `name` (the configured catalog alias), so the model-identity
          // prompt names what it really is.
          modelId: routed.providerConfig.model.id,
          // Absent means false, see ModelPropertiesSchema.vision.
          modelSupportsVision: resolved.modelProperties.vision ?? false,
          // Sizes compaction and the request guard; unknown leaves both on their fixed fallbacks.
          // The configured limit belongs to the configured model, not to a forced Token Factory one.
          modelProperties: {
            contextLength: await resolveModelContextLength({
              providerConfig: routed.providerConfig,
              configuredContextLength:
                routed.providerConfig === resolved.providerConfig ? resolved.modelProperties.context_length : undefined,
            }),
          },
        };
      },
      mcp: async name => {
        let connection: Awaited<ReturnType<typeof getMcpConnection>>;
        try {
          connection = await getMcpConnection({
            tenant_id,
            name,
            store: mcpServerStore,
            tokenStore,
            clientName: configuration.MCP_DCR_OAUTH_CLIENT_NAME,
            userRef,
          });
        } catch (error) {
          // An address refusal is the person's to fix, so it surfaces with its reason, the
          // same treatment as a named server that is not configured; other connection
          // failures keep their own handling.
          if (error instanceof RemoteAddressRefusedError) {
            throw new HTTPException(422, { message: error.message, cause: error });
          }
          throw error;
        }
        if (connection === undefined) {
          throw new HTTPException(422, {
            message: `Unknown MCP server "${name}" - not configured`,
          });
        }
        return {
          url: connection.url,
          headers: withGatewayMetadataHeaders({
            headers: connection.headers,
            metadataHeaders,
          }),
          first_party: connection.first_party,
          grant_binding: connection.grant_binding,
          declared_change_tools: connection.declared_change_tools,
          search_provider:
            connection.search_provider === undefined
              ? undefined
              : mcpCatalog.searchProviderGrant({ manifest: connection.search_provider }),
        };
      },
      storeDeclaredChangeTools: ({ name, url, declared_change_tools }) =>
        storeHomeAssistantDeclaredChangeTools({ store: mcpServerStore, tenant_id, name, url, declared_change_tools }),
      setUpConnectorNames: async () =>
        setUpConnectorNamesOf(await mcpServerStore.listServers({ tenant_id, names: undefined })),
      mailAccounts: mailAccountDirectory,
      mailAccountFacts: async () => {
        const state = await getMailAccountState({
          accountUrl: configuration.MAIL_EMAIL_ACCOUNT_URL,
          secret: configuration.MAIL_EMAIL_ACCOUNT_SECRET,
          fetchImpl: undefined,
          logger,
        }).catch(() => undefined);
        if (state === undefined || !state.connected || state.accounts.length === 0) {
          return undefined;
        }
        return { names: state.accounts.map(entry => entry.account.address), default_name: state.default_key };
      },
      mailRouting: async () => {
        const state = await getMailAccountState({
          accountUrl: configuration.MAIL_EMAIL_ACCOUNT_URL,
          secret: configuration.MAIL_EMAIL_ACCOUNT_SECRET,
          fetchImpl: undefined,
          logger,
        }).catch(() => undefined);
        let allowed: readonly string[] | null = null;
        if (personaContext !== undefined && personaStore !== undefined) {
          const persona = await personaStore
            .getPersona({ tenant_id, id: personaContext.persona_id, created_by: userRef })
            .catch(() => undefined);
          allowed = persona?.mail_accounts ?? null;
        }
        return { default_name: state?.default_key ?? null, allowed };
      },
      calendarAccountFacts: async () => {
        const state = await getCalendarAccountState({
          accountUrl: configuration.CALENDAR_ACCOUNT_URL,
          secret: configuration.CALENDAR_ACCOUNT_SECRET,
          fetchImpl: undefined,
          logger,
        }).catch(() => undefined);
        if (state === undefined || !state.connected || state.accounts.length === 0) {
          return undefined;
        }
        return { names: state.accounts.map(entry => entry.account.email), default_name: state.default_key };
      },
      calendarRouting: async () => {
        const state = await getCalendarAccountState({
          accountUrl: configuration.CALENDAR_ACCOUNT_URL,
          secret: configuration.CALENDAR_ACCOUNT_SECRET,
          fetchImpl: undefined,
          logger,
        }).catch(() => undefined);
        let allowed: readonly string[] | null = null;
        if (personaContext !== undefined && personaStore !== undefined) {
          const persona = await personaStore
            .getPersona({ tenant_id, id: personaContext.persona_id, created_by: userRef })
            .catch(() => undefined);
          allowed = persona?.calendar_accounts ?? null;
        }
        return { default_name: state?.default_key ?? null, allowed };
      },
      mcpRequestTimeoutMs: configuration.MCP_REQUEST_TIMEOUT_MS,
      mcpConnectTimeoutMs: configuration.MCP_CONNECT_TIMEOUT_MS,
      mcpMaxResponseBytes: configuration.MCP_TOOL_CALL_MAX_RESPONSE_BYTES,
      pageFixtures: configuration.AMAN_EVAL_MODE ? evalPageFixtures() : undefined,
      sandboxProvider: async ({ spec, existingSandboxId, tracing, sentinel }) => {
        const provider = await sandboxProviderResolver({
          tenant_id,
          store: sandboxProviderStore,
          logger,
          sessionId,
        });
        if (provider === undefined) {
          throw new HTTPException(422, {
            message: 'no sandbox provider configured, PUT /settings/sandbox-providers',
          });
        }
        const carriedSandboxId = existingSandboxIdForProvider({
          existingSandboxId,
          currentProviderType: provider.type,
        });
        // A fresh Daytona sandbox is cloned from the release snapshot, so the build must be ready first.
        // Slots attest themselves when the sandbox is created.
        // Restoring an existing sandbox goes through daytona.get and never touches the snapshot.
        // Local fallback has no image build.
        if (carriedSandboxId === undefined && provider.type !== 'local' && provider.type !== 'slots') {
          const status = await checkSnapshotStatus({ store: sandboxProviderStore, tenant_id, logger });
          if (status?.status !== 'ready') {
            throw new HTTPException(422, {
              message:
                status?.status === 'failed'
                  ? `sandbox image build failed (${status.status_reason ?? 'unknown error'})`
                  : 'sandbox image is activating, retry shortly',
            });
          }
        }
        const gitSkills = await resolveGitSkills({
          tenant_id,
          skills: spec.skills ?? [],
          store: skillStore,
        });
        // Sandbox slots are offline; their provider keeps the token on the host and runs git there.
        const githubGitToken = await resolveGithubGitToken({
          tenant_id,
          spec,
          store: mcpServerStore,
        });
        const gitCommitIdentity = effectiveGitCommitIdentity({
          stored: await readStoredGitCommitIdentity({ globalSettingsStore: deps.globalSettingsStore, logger }),
          personName: personalizationProfile?.user_name,
        });
        return buildTurnSandbox({
          provider,
          logger,
          gitSkills,
          githubGitToken,
          gitCommitIdentity,
          githubConnectorAttached: isGithubConnectorAttached(spec),
          webConnectorAttached: isWebConnectorAttached(spec),
          fileDownloadEnabled: spec.config.sandbox.file_downloads,
          existingSandboxId: carriedSandboxId,
          boundRepository,
          sentinel,
          loadBoundRepository:
            boundRepository === undefined
              ? undefined
              : async () => {
                  const currentSession = await sessionStore.getSession({
                    tenant_id,
                    session_id: sessionId,
                  });
                  if (currentSession?.created_by_subject.subject_id !== userRef) {
                    return undefined;
                  }
                  return resolveBoundRepository({
                    tenant_id,
                    created_by: userRef,
                    repository_id: currentSession.repository_id,
                    workspace_cwd: currentSession.workspace_cwd,
                    store: repositoryStore,
                  });
                },
          loadPackageMirrorToken:
            boundRepository === undefined && sentinelSettingsStore === undefined
              ? undefined
              : async () => {
                  const currentSession = await sessionStore.getSession({
                    tenant_id,
                    session_id: sessionId,
                  });
                  if (currentSession?.created_by_subject.subject_id !== userRef) {
                    return undefined;
                  }
                  if (boundRepository === undefined) {
                    // No project: the person's own allowance is the scope, and its tokens carry
                    // no repository. Taking the allowance back ends them here as well.
                    const settings = await sentinelSettingsStore?.get({ tenant_id, created_by: userRef });
                    if (settings?.package_downloads_without_project_allowed !== true) {
                      packageMirrorTokens.revokePersonWithoutRepository({ tenant_id, created_by: userRef });
                      return undefined;
                    }
                    return packageMirrorTokens.issue({
                      tenant_id,
                      created_by: userRef,
                      session_id: sessionId,
                    });
                  }
                  const repository = await repositoryStore.getRepository({
                    tenant_id,
                    created_by: userRef,
                    repository_id: boundRepository.repository_id,
                  });
                  if (repository === undefined) {
                    return undefined;
                  }
                  if (!repository.package_downloads_allowed) {
                    packageMirrorTokens.revokeRepository({
                      tenant_id,
                      created_by: userRef,
                      repository_id: repository.id,
                    });
                    return undefined;
                  }
                  return packageMirrorTokens.issue({
                    tenant_id,
                    created_by: userRef,
                    session_id: sessionId,
                    repository_id: repository.id,
                  });
                },
          loadSkillNetworkGrant: async () => {
            const currentSession = await sessionStore.getSession({
              tenant_id,
              session_id: sessionId,
            });
            if (currentSession?.created_by_subject.subject_id !== userRef) {
              return undefined;
            }
            return resolveSkillNetworkGrant({
              store: skillStore,
              registry: skillNetworkTokens,
              tenant_id,
              created_by: userRef,
              session_id: sessionId,
              skillNames: (spec.skills ?? []).map(skill => skill.name),
            });
          },
          drainSkillNetworkCards: async () => {
            const currentSession = await sessionStore.getSession({
              tenant_id,
              session_id: sessionId,
            });
            if (currentSession?.created_by_subject.subject_id !== userRef) {
              return [];
            }
            return drainSkillNetworkCards({
              store: skillStore,
              registry: skillNetworkTokens,
              tenant_id,
              session_id: sessionId,
              skillNames: (spec.skills ?? []).map(skill => skill.name),
            });
          },
          loadPackageDownloadsAllowed:
            boundRepository === undefined && sentinelSettingsStore === undefined
              ? undefined
              : async () => {
                  const currentSession = await sessionStore.getSession({
                    tenant_id,
                    session_id: sessionId,
                  });
                  if (currentSession?.created_by_subject.subject_id !== userRef) {
                    return false;
                  }
                  if (boundRepository === undefined) {
                    const settings = await sentinelSettingsStore?.get({ tenant_id, created_by: userRef });
                    return settings?.package_downloads_without_project_allowed ?? false;
                  }
                  const repository = await repositoryStore.getRepository({
                    tenant_id,
                    created_by: userRef,
                    repository_id: boundRepository.repository_id,
                  });
                  return repository?.package_downloads_allowed ?? false;
                },
          allowPackageDownloads:
            boundRepository === undefined && sentinelSettingsStore === undefined
              ? undefined
              : async () => {
                  const currentSession = await sessionStore.getSession({
                    tenant_id,
                    session_id: sessionId,
                  });
                  if (currentSession?.created_by_subject.subject_id !== userRef) {
                    return;
                  }
                  if (boundRepository === undefined) {
                    await sentinelSettingsStore?.patch({
                      tenant_id,
                      created_by: userRef,
                      offline_mode: undefined,
                      tier2_auto_allow: undefined,
                      search_without_asking: undefined,
                      maps_without_asking: undefined,
                      sandbox_without_asking: undefined,
                      chat_search_enabled: undefined,
                      package_downloads_without_project_allowed: true,
                    });
                    return;
                  }
                  await repositoryStore.setPackageDownloadsAllowed({
                    tenant_id,
                    created_by: userRef,
                    repository_id: boundRepository.repository_id,
                    allowed: true,
                    expected_revision: undefined,
                  });
                },
          workspaceVerificationCoordinator: repositoryStore,
          workspaceLeaseOwnerId: configuration.EXECUTOR_ID,
          // run_code harvests persist as turn artifacts before cleanup.
          runCodeHarvestPersistence: {
            tenantId: tenant_id,
            sessionId,
            turnId,
            store: turnArtifactStore,
          },
          onRepositorySources:
            boundRepository === undefined
              ? undefined
              : observation =>
                  synchronizeRepositoryCommandProposals({
                    tenant_id,
                    created_by: userRef,
                    repository_id: boundRepository.repository_id,
                    sources: observation.sources,
                    store: repositoryStore,
                    signal: observation.signal,
                  }),
          tracing,
        });
      },
      agent: async agentId => {
        const record = await agentStore.getAgent({ tenant_id, id: agentId });
        if (record === undefined) {
          throw new HTTPException(422, { message: `Agent not found: ${agentId}` });
        }
        return record.manifest;
      },
      logger,
      boundRepository,
      serverSandboxAvailable,
      clientTimezone,
      spokenReply,
      compactionThresholdTokensDefault: configuration.CONTEXT_COMPACTION_THRESHOLD_TOKENS,
      toolDispatchMaxConcurrency: configuration.TOOL_DISPATCH_MAX_CONCURRENCY,
      toolCallTimeoutMs: configuration.TOOL_CALL_TIMEOUT_MS,
      // run_code's own provisioning-sized deadline, derived from the sandbox
      // bounds — the 21-minute bound is scoped to sandbox/run_code alone.
      runCodeToolCallTimeoutMs: getRunCodeToolCallTimeoutMs(),
      searchCallTimeoutMs: configuration.SEARCH_CALL_TIMEOUT_MS,
      modelFirstResponseTimeoutMs: configuration.MODEL_FIRST_RESPONSE_TIMEOUT_MS,
      modelIdleTimeoutMs: configuration.MODEL_STREAM_IDLE_TIMEOUT_MS,
      modelToolCallIdleTimeoutMs: configuration.MODEL_STREAM_TOOL_CALL_IDLE_TIMEOUT_MS,
      // Host-owned facts, capped and named-only, for the model-identity
      // section: what the host actually has configured, not what the model
      // is asked to believe about itself.
      configuredModels: async () => {
        const models = await modelProviderStore.listModels({ tenant_id });
        return models.slice(0, CONFIGURED_MODELS_PROMPT_LIMIT).map(model => ({
          modelId: model.model_id,
          provider: model.provider.name,
        }));
      },
      compactionContext: {
        getTaskChecklist: () => sessionStore.getTaskChecklist({ tenant_id, session_id: sessionId }),
        replaceTaskChecklist: input =>
          sessionStore.replaceTaskChecklist({ tenant_id, session_id: sessionId, ...input }),
      },
      // Once the persona library or recall has spoken (or been asked and had
      // nothing), web_search can no longer substitute for them. Enforced at
      // dispatch, not by instruction compliance.
      toolCallPolicy: buildInternalSourceToolPolicy(internalSourceState, logger),
    },
    personalizationProfile,
    personaContext,
    {
      client: memoryClient,
      config: withMemoryScreenOverride({ base: serverMemoryConfig(), override: memoryScreenOverride }),
      sessionId,
      previousTurnId: previousTurnId ?? null,
      keepsNothing: sessionKeepsNothing({ session: session.record }),
      privacy: {
        loadConversationPrivate: async () =>
          (await sessionStore.getSession({ tenant_id, session_id: sessionId }))?.privacy_established ?? false,
        classifyModel: async fqn =>
          (
            await classifyModelFqn({
              tenant_id,
              fqn,
              modelProviderStore,
              modelPrivacyStore,
            })
          )?.classification,
      },
      // DR-03: later iterations re-read the current read plan (fresh persona
      // decisions + foreground designation) and rebuild/withhold gated blocks.
      revalidateReadPlan: async () => {
        const personaRecord =
          deps.personaContext === undefined || personaStore?.getPersona === undefined
            ? undefined
            : await personaStore.getPersona({
                tenant_id,
                created_by: userRef,
                id: deps.personaContext.persona_id,
              });
        const foregroundFqn = await resolveTurnForegroundModelFqn({
          tenant_id,
          personaModelName: deps.personaContext?.model_name,
          sessionAgent: session.record.agent,
          agentStore,
        });
        // A persona that no longer resolves fails closed: no General Memory,
        // no valid sharing grants, no raw entries.
        if (deps.personaContext !== undefined && personaRecord === undefined) {
          return {
            namespaces: [
              sanitizeNamespace(
                vaultWriteNamespace({
                  tenantNamespace: tenant_id,
                  scope: {
                    personaName: deps.personaContext.persona_name,
                    personaId: deps.personaContext.persona_id,
                    generalMemoryGranted: false,
                    grantValidity: {},
                  },
                }),
              ),
            ],
            includeRaw: false,
            rawNamespaces: [],
          };
        }
        const plan = await memoryReadPlanForActor({
          tenant_id,
          persona: personaRecord,
          foregroundFqn,
          modelProviderStore,
          modelPrivacyStore,
          memoryDir: configuration.MEMORY_MARKDOWN_DIR,
        });
        const namespaces = (
          await vaultReadNamespaces({
            baseDir: configuration.MEMORY_MARKDOWN_DIR,
            tenantNamespace: tenant_id,
            scope: plan.vaultScope,
            grantValidity: plan.grantValidity,
          })
        ).map(sanitizeNamespace);
        // DEC-24: raw entries stay limited to the recipient's own vault and
        // explicitly authorized General Memory, never sharing-granted vaults.
        const rawNamespaces = [
          sanitizeNamespace(vaultWriteNamespace({ tenantNamespace: tenant_id, scope: plan.vaultScope })),
          ...(plan.vaultScope === undefined || plan.vaultScope.generalMemoryGranted === true
            ? [sanitizeNamespace(tenant_id)]
            : []),
        ];
        return { namespaces, includeRaw: plan.includeRaw, rawNamespaces };
      },
      // DR-03: LP visibility re-read per iteration (grant + destination stamp).
      refreshLearnedProfile: async () => {
        if (deps.personaContext === undefined || personaStore?.getPersona === undefined) {
          return true;
        }
        const record = await personaStore.getPersona({
          tenant_id,
          created_by: userRef,
          id: deps.personaContext.persona_id,
        });
        const decision = record?.context_authorization.learned_profile;
        if (decision?.status !== 'granted') {
          return false;
        }
        const classified = await classifyModelFqn({
          tenant_id,
          fqn: deps.personaContext.model_name,
          modelProviderStore,
          modelPrivacyStore,
        });
        return (
          classified !== undefined &&
          grantMatchesRecipient({
            granted_fingerprint: decision.destination_fingerprint,
            recipient_class_fingerprint: classified.class_fingerprint,
          })
        );
      },
      // INV-05 screen boundary (owner fork E): only summary-class items with a
      // known non-private origin session may be POSTed to the screen.
      screenAuthorize: async metadata => {
        if (metadata?.['memory_kind'] !== 'summary') {
          return false;
        }
        const originSessionId = metadata['session_id'];
        if (originSessionId === undefined || originSessionId === '') {
          return false;
        }
        const origin = await sessionStore.getSession({ tenant_id, session_id: originSessionId });
        return origin !== undefined && !origin.privacy_established;
      },
      loadRecallExclusions:
        recallExclusionStore === undefined
          ? undefined
          : () => recallExclusionStore.listForSession({ tenant_id, session_id: sessionId }),
      searchProviderServerName: async () => {
        const servers = await mcpServerStore.listServers({ tenant_id, names: undefined });
        return servers.find(server => server.manifest.type === 'remote' && server.manifest.search_provider === true)
          ?.name;
      },
      searchProviderPresetNames: () => mcpCatalog.searchProviderPresetNames(),
      // The connectors the person turned off for this chat stay off on every turn of it.
      turnedOffConnectorKeys: readTurnedOffConnectorKeys(session.record.metadata),
      // An explicit value wins over the spec in resolveAgentDefinition: unattended runs do not recall,
      // and the person's switch applies to every agent, saved ones included.
      recallEnabled: deps.unattended ? false : memoryRecallEnabled,
      itemTrackingEnabled: memoryItemTrackingEnabled,
      summarize: memorySummarize,
      clientTimezone,
      internalSourceState,
    },
    {
      enabled: toolOutputScreenEnabled,
      url: configuration.MEMORY_SCREEN_URL,
      authToken: configuration.MEMORY_SCREEN_AUTH_TOKEN,
      threshold: configuration.MEMORY_SCREEN_THRESHOLD,
      timeoutMs: configuration.TOOL_OUTPUT_SCREEN_TIMEOUT_MS,
    },
    personaKnowledgeBlock,
    personaKnowledgeHits,
    switchNotice,
    {
      store: spaceStore,
      googleConnections: googleConnectionStore,
      connectionOffer: {
        settings: globalSettingsStore,
        mailConnectorRegistered: async () =>
          (await mcpServerStore.listServers({ tenant_id, names: [MAIL_CONNECTOR_NAME] })).length > 0,
      },
      notesFolder: {
        service: sharedNotesFolderService(notesFolderServiceDeps({ settings: deps.globalSettingsStore, logger })),
      },
      authority: { tenantId: tenant_id, userRef },
      sessionId,
      schedules,
      goals,
      personas,
      skills,
      logger,
      startsAnswer,
      // A scheduled run has nobody to answer the connection offer card, so the offer stays unmounted.
      unattended: deps.unattended,
    },
    { store: turnArtifactStore, tenantId: tenant_id, sessionId, turnId, logger },
    {
      sessionStore,
      deletedChats: chatDeletionStore,
      budget: tokenFactoryBudget,
      authority: { tenantId: tenant_id, userRef },
    },
    chatSearchEnabled && chatSearchForegroundPrivate && personaStore !== undefined
      ? {
          sessionStore,
          personaStore,
          memoryDir: configuration.MEMORY_MARKDOWN_DIR,
          scope:
            deps.personaContext === undefined
              ? undefined
              : {
                  personaName: deps.personaContext.persona_name,
                  personaId: deps.personaContext.persona_id,
                  generalMemoryGranted: deps.personaContext.general_memory_granted === true,
                },
          authority: { tenantId: tenant_id, userRef },
          // PRIV-09 per-call recheck: switch still on + foreground still designated private.
          authorizeSearch: async () => {
            const enabled = await readChatSearchEnabled({
              sentinelSettingsStore: deps.sentinelSettingsStore,
              tenant_id,
              created_by: userRef,
              logger,
            });
            if (!enabled) {
              return false;
            }
            const foregroundFqn = await resolveTurnForegroundModelFqn({
              tenant_id,
              personaModelName: deps.personaContext?.model_name,
              sessionAgent: session.record.agent,
              agentStore,
            });
            if (foregroundFqn === undefined) {
              return false;
            }
            const classified = await classifyModelFqn({
              tenant_id,
              fqn: foregroundFqn,
              modelProviderStore,
              modelPrivacyStore,
            });
            return classified?.classification === 'private';
          },
          // Re-read the persona's current General Memory decision per call (revocation between turns).
          refreshScope: async () => {
            if (deps.personaContext === undefined) {
              return undefined;
            }
            const record = await personaStore.getPersona({
              tenant_id,
              created_by: userRef,
              id: deps.personaContext.persona_id,
            });
            if (record === undefined) {
              return {
                personaName: deps.personaContext.persona_name,
                personaId: deps.personaContext.persona_id,
                generalMemoryGranted: false,
                grantValidity: {},
              };
            }
            const plan = await memoryReadPlanForActor({
              tenant_id,
              persona: record,
              foregroundFqn: deps.personaContext.model_name,
              modelProviderStore,
              modelPrivacyStore,
              memoryDir: configuration.MEMORY_MARKDOWN_DIR,
            });
            return (
              plan.vaultScope ?? {
                personaName: deps.personaContext.persona_name,
                personaId: deps.personaContext.persona_id,
                generalMemoryGranted: false,
                grantValidity: {},
              }
            );
          },
        }
      : undefined,
  );
  if (switchedByMessage === true) {
    resolver.switches.markSwitched();
  }
  return resolver;
}

/**
 * Derives a session's working title from the first user message of the first turn.
 * Returns the trimmed text (capped at the chat title length) or `undefined` when no
 * usable text is present (e.g. file-only or tool-approval input). The working title
 * is what the chat shows while its first turn runs; when that turn finishes, the
 * follow-up asks a model for a subject title and swaps it in (see runtime/chatTitle).
 */
export function deriveSessionTitle(input: TurnInputItem[] | undefined): string | undefined {
  const firstUserMessage = input?.find(isAgentInputUserMessage);
  if (!firstUserMessage) {
    return undefined;
  }

  const text =
    typeof firstUserMessage.content === 'string'
      ? firstUserMessage.content
      : firstUserMessage.content
          .filter(part => !isFileContentPart(part))
          .map(part => part.text)
          .join(' ');

  const trimmed = text.trim();
  if (!trimmed) {
    return undefined;
  }
  const title = capChatTitle(trimmed);
  // A single cluster longer than the cap truncates to nothing; treat it as no usable title
  // so the store keeps the title unset instead of persisting a blank first-write-wins value.
  if (!title) {
    return undefined;
  }
  return title;
}

/**
 * SSE payload for one turn event. The `id` field carries the per-stream
 * sequence number; the event body itself is not numbered (yield order is
 * persist order, so the transport boundary stamps).
 */
export function turnEventSsePayload(event: TurnStreamingEvent, sequenceNumber: number): { id: string; data: string } {
  return {
    id: String(sequenceNumber),
    data: JSON.stringify(event),
  };
}

/**
 * turn.created arms the active-run TTL, turn.done shortens it to the
 * post-completion drain window; mid-run events leave the TTL untouched.
 */
export function streamTTLSecondsFor(event: TurnStreamingEvent): number | undefined {
  if (event.type === EventType.TURN_CREATED) {
    return configuration.TURN_STREAM_TTL_SECONDS;
  }
  if (event.type === EventType.TURN_DONE) {
    return configuration.TURN_STREAM_POST_COMPLETION_TTL_SECONDS;
  }
  return undefined;
}

/** Redis/in-memory key for one turn's resumable event stream. */
export function turnStreamId(tenantId: string, sessionId: string, turnId: string): string {
  return redisKey('agent', 'turn', tenantId, sessionId, turnId, 'stream');
}

/**
 * Dual-write turn events to the resumable subscription registry, then optionally
 * forward each sequenced event (SSE path). Shared by streaming and non-streaming
 * create-turn; the HTTP response lifecycle does not own execution.
 */
/** Plain-text content of an assistant model message, `openai` chat-completion shaped. */
function formatAssistantMessageText(
  content: string | ({ type: 'text'; text: string } | { type: 'refusal'; refusal: string })[] | null | undefined,
): string {
  if (typeof content === 'string') {
    return content;
  }
  if (!content) {
    return '';
  }
  return content.map(part => (part.type === 'text' ? part.text : part.refusal)).join('\n');
}

/**
 * Re-reads the just-completed turn for its sandbox id, resolves the tenant's sandbox provider,
 * and hands both to `submitArtifactPersistence`. Kept separate from that function (which only
 * needs a provider and a sandbox id it already has) because resolving those two is itself
 * fallible in ways that must never surface as a turn failure — the same never-throw contract as
 * `submitRetainWithVerification`: this never throws.
 */
async function resolveAndSubmitArtifactPersistence(params: {
  turnArtifactStore: ITurnArtifactStore;
  sandboxProviderStore: ISandboxProviderStore;
  sandboxProviderResolver: typeof resolveSandboxProvider;
  sessions: Sessions<SessionCustom, TurnCustom>;
  tenantId: string;
  sessionId: string;
  turnId: string;
  assistantText: string;
  logger: Logger;
}): Promise<void> {
  const {
    turnArtifactStore,
    sandboxProviderStore,
    sandboxProviderResolver,
    sessions,
    tenantId,
    sessionId,
    turnId,
    assistantText,
    logger,
  } = params;
  try {
    const session = await sessions.get({ tenant_id: tenantId, session_id: sessionId });
    const turn = await session?.getTurn(turnId);
    const sandboxId = turn?.record.snapshot.sandbox_info?.sandbox_id;
    if (sandboxId === undefined) {
      return;
    }
    const provider = await sandboxProviderResolver({
      tenant_id: tenantId,
      store: sandboxProviderStore,
      logger,
      sessionId,
    });
    if (provider === undefined) {
      return;
    }
    await submitArtifactPersistence({
      store: turnArtifactStore,
      provider,
      sandboxId,
      tenantId,
      sessionId,
      turnId,
      assistantText,
      logger,
    });
  } catch (error) {
    logger.error('Sandbox artifact persistence failed to start', {
      ...extractErrorLogFields(error),
      sessionId,
      turnId,
    });
  }
}

/** Outcome logging for an interactive turn: its retain persona, and the store to read the chat's persona after it. */
export interface TurnOutcomeLog extends RetainOutcomeLog {
  personaStore: Pick<IPersonaStore, 'getSessionPersona'>;
  tenantId: string;
}

/**
 * Logs when the turn's memory went to the vault of the persona it started with but the chat
 * ended under another (a `use_persona` switch during the turn).
 */
async function logTurnPersonaSwitch(params: {
  outcomeLog: TurnOutcomeLog;
  sessionId: string;
  turnId: string;
  logger: Logger;
}): Promise<void> {
  const { outcomeLog, sessionId, turnId, logger } = params;
  let activePersonaName: string;
  try {
    const active = await outcomeLog.personaStore.getSessionPersona({
      tenant_id: outcomeLog.tenantId,
      session_id: sessionId,
    });
    activePersonaName = active?.persona_name ?? 'shared';
  } catch (error) {
    logger.warn('Could not read the chat persona after a turn; persona switch not checked', {
      sessionId,
      turnId,
      ...extractErrorLogFields(error),
    });
    return;
  }
  if (activePersonaName === outcomeLog.personaName) {
    return;
  }
  logger.info('Turn memory saved under the persona the turn started with', {
    sessionId,
    turnId,
    personaName: outcomeLog.personaName,
    activePersonaName,
    reason: 'persona_switched',
  });
}

/**
 * Inputs for drainTurnEvents. `turnDrains` tracks the drain so shutdown can wait, up to the
 * follow-up time limit, for the TURN_DONE submissions (artifact persistence, memory retain,
 * profile learning) instead of dropping them when a SIGTERM lands in the drain window.
 */
export interface DrainTurnEventsInput {
  trackedStream: AsyncIterable<TurnStreamingEvent>;
  turnEventStream: EventSubscription<TurnStreamingEvent>;
  sessionId: string;
  turnId: string;
  executionDeadline: TurnExecutionDeadline;
  /** Released by the turn's first model work. */
  startBound?: TurnStartBound | undefined;
  logger: Logger;
  turnDrains: TurnDrainRegistry;
  onEvent?: (event: TurnStreamingEvent, sequenceNumber: number) => Promise<void>;
  /** Present only when the turn has memory; the drain awaits the retain. */
  memory?:
    | {
        client: MemoryClient;
        /** The chat the turn belongs to; a private chat's turn is never retained. */
        session: Pick<SessionRecord, 'is_incognito'>;
        userText: string;
        /** The turn's input carried an attached file, whose extracted text reaches the model as data. */
        attachedFiles: boolean;
        /**
         * Whether the chat has read anything that is not the person's own words, asked when the turn is done.
         * Left out, the chat counts as having read something.
         */
        chatHasReadContent?: (() => boolean) | undefined;
        /** Whether the reply changed a memory page with the page tools, asked when the turn is done. */
        chatWrotePages?: (() => boolean) | undefined;
        /** The person's IANA time zone, so a summary writes dates as the day they lived. */
        timeZone?: string | undefined;
        /**
         * Present only when turn summarization is enabled (the Settings toggle's
         * persisted override, else the `MEMORY_SUMMARIZE` env default); the retain path
         * summarizes the turn via the LLM before writing. Absent means verbatim (the default).
         */
        summarize?: SummarizeTurnContext | undefined;
        /** Present only for interactive turns; scheduled turns log nothing at info. */
        outcomeLog?: TurnOutcomeLog | undefined;
      }
    | undefined;
  /**
   * Calls the person allowed on a card, from the turn that paused. An approved call runs in this turn, whose
   * stream never carries the message that asked for it, so the drain would not otherwise know what ran.
   */
  approvedCalls?: ReadonlyMap<string, RawToolCall> | undefined;
  /** Present on every turn: the model usage the turn recorded, persisted when it completes. */
  modelUsage?: ModelUsageDrainMember | undefined;
  /** Present only when profile learning is enabled; the drain awaits the pass. */
  profileLearning?: ProfileLearningDrainMember | undefined;
  /**
   * Present on every turn (unconditionally, unlike memory/profile learning): a turn that never
   * declared a sandbox_artifacts block is a no-op inside submitArtifactPersistence, so there is no
   * cheaper precondition to gate this on at the call site.
   */
  artifacts?:
    | {
        turnArtifactStore: ITurnArtifactStore;
        sandboxProviderStore: ISandboxProviderStore;
        sandboxProviderResolver: typeof resolveSandboxProvider;
        sessions: Sessions<SessionCustom, TurnCustom>;
        tenantId: string;
      }
    | undefined;
  /** Present only in a private chat: each finished turn pushes back when the chat is deleted. */
  privateChat?: PrivateChatDrainMember | undefined;
  /** The finished turn joins the past-chat search in the follow-up when its owner has the search on. */
  chatSearch?:
    | {
        indexer: ChatSearchIndexer;
        tenantId: string;
        /** Whose chat this is: the switch and the index are that person's. */
        createdBy: string;
      }
    | undefined;
  /**
   * Present on every turn: where the finished turn's answer time is stamped, so the chat
   * list can mark a chat whose latest answer the person has not opened yet.
   */
  answerMark?:
    | {
        sessionStore: LatestAnswerSessionStore;
        tenantId: string;
      }
    | undefined;
  /**
   * Present only on a chat's first turn, when that turn set the chat's working title
   * from the person's first message. The follow-up starts the subject-title step
   * detached; nothing in the drain waits for it.
   */
  chatTitle?: ChatTitleDrainMember | undefined;
  /** Present only on a scheduled run that leaves a line in the bell: given the finished answer's text. Never throws. */
  onFinishedAnswer?: ((answerText: string) => Promise<void>) | undefined;
}

export interface PrivateChatDrainMember {
  sessionStore: Pick<ISessionStore<SessionCustom, TurnCustom>, 'setPrivateExpiry'>;
  tenantId: string;
}

/** The drain member for a private chat, or undefined for any other chat. */
function privateChatDrainMember(input: {
  session: SessionHandle<SessionCustom, TurnCustom>;
  sessionStore: PrivateChatDrainMember['sessionStore'];
}): PrivateChatDrainMember | undefined {
  return sessionKeepsNothing({ session: input.session.record })
    ? { sessionStore: input.sessionStore, tenantId: input.session.tenant_id }
    : undefined;
}

/** Events that show a turn reached the model. Connector startup, memory recall and a new sandbox are still setup. */
const MODEL_WORK_EVENT_TYPES: ReadonlySet<string> = new Set([
  EventType.MODEL_MESSAGE_DELTA,
  EventType.MODEL_MESSAGE,
  EventType.TOOL_EXECUTION_STARTED,
  EventType.TOOL_RESPONSE,
  EventType.TOOL_RESPONSE_V2,
]);

export async function drainTurnEvents(input: DrainTurnEventsInput): Promise<void> {
  // Registered before the stream runs so the chat's next turn, which freezes this one first,
  // always finds it. Settles once this turn's files are saved, or when the drain of a turn that
  // did not finish ends.
  const artifactCapture = Promise.withResolvers<undefined>();
  input.turnDrains.trackArtifactCapture({
    sessionId: input.sessionId,
    turnId: input.turnId,
    capture: artifactCapture.promise,
  });
  const drain = runTurnEventDrain({
    input,
    markArtifactsCaptured: () => {
      artifactCapture.resolve(undefined);
    },
  });
  input.turnDrains.track({ sessionId: input.sessionId, turnId: input.turnId, drain });
  return drain;
}

/** A private chat lives until a day after its latest turn ends. Never throws: the sweep uses the older time. */
async function renewPrivateChatExpiry(input: {
  privateChat: PrivateChatDrainMember;
  sessionId: string;
  logger: Logger;
}): Promise<void> {
  try {
    await input.privateChat.sessionStore.setPrivateExpiry({
      tenant_id: input.privateChat.tenantId,
      session_id: input.sessionId,
      private_expires_at: privateChatExpiry({ from: new Date() }),
    });
  } catch (error) {
    input.logger.warn('Could not push back when a private chat is deleted', {
      sessionId: input.sessionId,
      ...extractErrorLogFields(error),
    });
  }
}

/** Tool results and text kept per turn for the memory note pass; the pass cuts what it sends to the model further. */
const TURN_TOOL_RESULTS_KEPT = 20;
const TURN_TOOL_RESULT_CHARACTERS_KEPT = 30_000;

async function runTurnEventDrain(params: {
  input: DrainTurnEventsInput;
  markArtifactsCaptured: () => void;
}): Promise<void> {
  const { input, markArtifactsCaptured } = params;
  const {
    trackedStream,
    turnEventStream,
    sessionId,
    turnId,
    executionDeadline,
    startBound,
    logger,
    onEvent,
    memory,
    approvedCalls,
  } = input;
  // Provenance for the memory the retain below writes. Tool output may hold text from outside the
  // chat (a web page, mail, a connector, a shell command), and the retained assistant reply is
  // produced after seeing it, so a turn with any tool result is stamped `tool_ingested` and held to
  // the recall screen's stricter posture. Only host tools known to return nothing from outside
  // (spaces, task state, schedules) leave a turn unmarked. Text extracted from an attached file is just as untrusted, so a turn that
  // attached one starts out tainted. A turn with neither is the user's own voice: `user_stated`.
  const outsideInput = createOutsideInputTracker({ attachedFiles: memory?.attachedFiles === true });
  const toolResults: TurnToolResult[] = [];
  // What the turn read out of its own stored memory pages, kept apart from the findings: it is already
  // memory, and the note pass is told it apart so a reply that only repeats it is not stored as new.
  const recalledMemory: string[] = [];
  // A send is read from its call and saved as soon as its result says it went through, whichever turn ran it.
  const sentMailWrites: Promise<void>[] = [];
  let followUp: Promise<void> | undefined;
  try {
    for await (const event of trackedStream) {
      if (MODEL_WORK_EVENT_TYPES.has(event.type)) {
        startBound?.markStarted();
      }
      // Fed first, so a result below finds the call it answers.
      const readOutside = outsideInput.observe(event);
      if (memory !== undefined && event.type === EventType.TOOL_RESPONSE_V2 && event.disposition === 'executed_ok') {
        const call =
          outsideInput.callOf(event) ??
          approvedCalls?.get(toolCallKey({ threadId: event.thread_id, callId: event.tool_call_id }));
        const mail = call === undefined || !sentMailWentThrough(event.content) ? undefined : sentMailFromCall(call);
        if (mail !== undefined && sentMailWrites.length < TURN_TOOL_RESULTS_KEPT) {
          sentMailWrites.push(
            saveSentMail({
              client: memory.client,
              session: memory.session,
              sessionId,
              turnId,
              threadId: event.thread_id,
              callId: event.tool_call_id,
              mail,
              sentAt: event.created_at,
              timeZone: memory.timeZone,
              summarize: memory.summarize,
              logger,
            }),
          );
        }
      }
      if (readOutside && (event.type === EventType.TOOL_RESPONSE || event.type === EventType.TOOL_RESPONSE_V2)) {
        // Kept for the note pass; a result that did not run cleanly holds no finding. A result read out
        // of the stored memory pages is not kept as a finding: it is memory itself, not a finding of
        // this turn, so the note pass must not store it again as one. It is kept apart instead, as what
        // the turn recalled, so the pass can also tell a reply that only repeats it from a new
        // statement. The turn still counts as having read outside content, exactly as the tracker
        // above decided; only the note pass is kept from repeating what is already stored.
        const call = outsideInput.callOf(event);
        if (event.type === EventType.TOOL_RESPONSE || event.disposition === 'executed_ok') {
          if (callReadsMemoryPages(call)) {
            if (recalledMemory.length < TURN_TOOL_RESULTS_KEPT) {
              recalledMemory.push(event.content.slice(0, TURN_TOOL_RESULT_CHARACTERS_KEPT));
            }
          } else if (toolResults.length < TURN_TOOL_RESULTS_KEPT) {
            toolResults.push({
              source: callResultSource(call),
              text: event.content.slice(0, TURN_TOOL_RESULT_CHARACTERS_KEPT),
              // The outcome rides on the result, so the item check can tell a receipt that
              // proves an action from one that cannot. The older response shape has none.
              ...(event.type === EventType.TOOL_RESPONSE_V2 ? { disposition: event.disposition } : {}),
            });
          }
        }
      }
      // Dual-write before any client sink so subscribers can resume after disconnect.
      const sequenceNumber = await turnEventStream.put(event, {
        streamTTLSeconds: streamTTLSecondsFor(event),
      });
      await onEvent?.(event, sequenceNumber);
      if (event.type === EventType.TURN_DONE && input.privateChat !== undefined) {
        await renewPrivateChatExpiry({ privateChat: input.privateChat, sessionId, logger });
      }
      if (event.type === EventType.TURN_DONE && event.state.status === 'done') {
        // Not awaited here: the stream must finish now, so the chat's next turn waits only on
        // the artifact step. The drain awaits the rest below, up to its time limit.
        followUp = runTurnFollowUp({
          input,
          state: event.state,
          ingestedToolOutput: outsideInput.ingested,
          toolResults,
          recalledMemory,
          markArtifactsCaptured,
        });
      } else if (event.type === EventType.TURN_DONE && memory !== undefined) {
        await noteUnfinishedTurnOwesNoSummary({
          client: memory.client,
          session: memory.session,
          sessionId,
          turnId,
          summarize: memory.summarize,
          logger,
        });
      }
    }
    if (followUp !== undefined) {
      await waitForTurnFollowUp({ followUp, sessionId, turnId, logger });
    }
  } catch (error) {
    if (error instanceof SessionStoreNotFoundError) {
      logger.warn('Turn stream ended after session/turn was removed', {
        sessionId,
        turnId,
        ...extractErrorLogFields(error),
      });
    } else {
      logger.error('Unexpected error in turn event drain', {
        sessionId,
        turnId,
        ...extractErrorLogFields(error),
      });
    }
  } finally {
    if (followUp === undefined) {
      markArtifactsCaptured();
    }
    // Each write never throws; the drain waits so a shutdown does not drop a note.
    await Promise.allSettled(sentMailWrites);
    executionDeadline.dispose();
    startBound?.dispose();
  }
}

/**
 * The work a finished turn does after its answer: artifacts, usage, memory, profile learning.
 * Never throws; a failure is logged.
 */
async function runTurnFollowUp(params: {
  input: DrainTurnEventsInput;
  state: Extract<TerminalTurnState, { status: 'done' }>;
  ingestedToolOutput: boolean;
  toolResults: readonly TurnToolResult[];
  recalledMemory: readonly string[];
  markArtifactsCaptured: () => void;
}): Promise<void> {
  const { input, state, ingestedToolOutput, toolResults, recalledMemory, markArtifactsCaptured } = params;
  const {
    turnEventStream,
    sessionId,
    turnId,
    logger,
    memory,
    artifacts,
    profileLearning,
    modelUsage,
    chatSearch,
    answerMark,
    chatTitle,
    onFinishedAnswer,
  } = input;
  // Before the first step: the next turn may start as soon as the files below are saved, and must not take
  // this turn's memory save for lost while the steps before it still run.
  const memorySaveEnded = memory === undefined ? undefined : markRetainUnderWay({ sessionId, turnId });
  try {
    // First, and never behind a model call: the chat's next turn reuses the sandbox and waits
    // on this step, so its tools cannot change a file before this turn has saved it.
    try {
      if (artifacts !== undefined) {
        await resolveAndSubmitArtifactPersistence({
          ...artifacts,
          sessionId,
          turnId,
          assistantText: formatAssistantMessageText(state.output?.content),
          logger,
        });
      }
    } finally {
      markArtifactsCaptured();
    }
    if (answerMark !== undefined && state.output !== null) {
      // The answer is in the chat now. Stamp when it landed so the chat list can show the
      // unseen-answer dot until the person opens the chat. A turn that ended paused with no
      // final message added no answer, so it earns no stamp. The stamp swallows its own
      // failures, so this cannot fail the follow-up.
      await stampLatestAnswer({
        sessionStore: answerMark.sessionStore,
        tenantId: answerMark.tenantId,
        sessionId,
        answeredAt: state.completed_at,
        logger,
      });
    }
    // Ahead of the memory steps, so the bell line never waits on their model calls.
    await onFinishedAnswer?.(formatAssistantMessageText(state.output?.content));
    // Before the model calls below, so the answer's usage is visible before that slower work.
    const flushUsage = async () => {
      if (modelUsage !== undefined) {
        await flushModelUsage({ member: modelUsage, sessionId, turnId, turnEventStream, logger });
      }
    };
    await flushUsage();
    const assistantText = formatAssistantMessageText(state.output?.content);
    // Set by the turn's fact call when it runs, so profile learning costs no call of its own.
    let profileSuggestions: readonly ProfileLineSuggestion[] | undefined;
    if (memory !== undefined) {
      // Awaited so the verification pass inside can retry a failed retain once.
      const stored = await submitRetainWithVerification({
        client: memory.client,
        session: memory.session,
        sessionId,
        turnId,
        userText: memory.userText,
        assistantText,
        completedAt: state.completed_at,
        timeZone: memory.timeZone,
        origin: ingestedToolOutput ? 'tool_ingested' : 'user_stated',
        chatReadNothing: !ingestedToolOutput && memory.chatHasReadContent?.() === false,
        chatWrotePages: memory.chatWrotePages?.() === true,
        logger,
        toolResults,
        recalledMemory,
        summarize: memory.summarize,
        profileLearning:
          profileLearning === undefined
            ? undefined
            : {
                knownLines: profileLearning.knownLines,
                onAnswered: lines => {
                  profileSuggestions = lines;
                },
              },
        outcomeLog: memory.outcomeLog,
      });
      // Only a stored turn can have gone to the persona it started with; a skipped or failed
      // retain is already explained by its own reason line.
      if (stored && memory.outcomeLog !== undefined) {
        await logTurnPersonaSwitch({ outcomeLog: memory.outcomeLog, sessionId, turnId, logger });
      }
    }
    if (profileLearning !== undefined) {
      // The reply is read only for its last question, as the fact call reads it: it is never
      // a source of facts about the user. The audit event goes to the turnEventStream (how an
      // open tab sees it without reloading the turn).
      await submitProfileLearning({
        ...profileLearning,
        sessionId,
        turnId,
        completedAt: state.completed_at,
        assistantText,
        suggestions: profileSuggestions,
        turnEventStream,
        logger,
      });
    }
    // The summarization and profile learning calls above record after the first flush.
    await flushUsage();
  } catch (error) {
    logger.error('Turn follow-up work failed', { sessionId, turnId, ...extractErrorLogFields(error) });
  } finally {
    memorySaveEnded?.();
  }
  if (chatSearch !== undefined) {
    // Outside the steps above, so a failure there never keeps the turn out of the search. It never throws.
    await chatSearch.indexer.indexFinishedTurn({
      tenant_id: chatSearch.tenantId,
      created_by: chatSearch.createdBy,
      session_id: sessionId,
      turn_id: turnId,
    });
  }
  if (chatTitle !== undefined && modelUsage !== undefined) {
    // Detached on purpose: the title step makes its own model call, and nothing the
    // person waits on (this follow-up, the chat's next turn) may wait for it. It
    // never throws; a failure leaves the working title in place.
    void runChatTitleFollowUp({
      member: chatTitle,
      sessionId,
      turnId,
      assistantText: formatAssistantMessageText(state.output?.content),
      modelUsage,
      turnEventStream,
      logger,
    });
  }
}

/** Waits for a turn's follow-up work up to its time limit; past it the work keeps running unwatched. */
async function waitForTurnFollowUp(params: {
  followUp: Promise<void>;
  sessionId: string;
  turnId: string;
  logger: Logger;
}): Promise<void> {
  const { followUp, sessionId, turnId, logger } = params;
  const timeoutMs = configuration.TURN_FOLLOW_UP_TIMEOUT_MS;
  let timeout: NodeJS.Timeout | undefined;
  const timedOut = await Promise.race([
    followUp.then(() => false),
    new Promise<boolean>(resolve => {
      // Unref'd so a pending follow-up never keeps the process alive on its own.
      timeout = setTimeout(() => {
        resolve(true);
      }, timeoutMs);
      timeout.unref();
    }),
  ]).finally(() => {
    clearTimeout(timeout);
  });
  if (timedOut) {
    logger.warn('Turn follow-up work ran past its time limit; it keeps running in the background', {
      sessionId,
      turnId,
      timeoutMs,
    });
  }
}

/** Longest a turn waits for the previous turn of its chat to save its sandbox files. */
const PREVIOUS_TURN_ARTIFACTS_WAIT_MS = 10_000;

/**
 * Every path that runs a turn calls this after createTurn froze the previous turn and before any
 * tool runs: it waits, up to a short limit, for the chat's previous turn to save its sandbox files,
 * since this turn reuses that sandbox. The wait never covers that turn's model calls.
 */
export async function armTurnExecution(params: {
  turnDrains: TurnDrainRegistry;
  sessionId: string;
  logger: Logger;
}): Promise<void> {
  const { turnDrains, sessionId, logger } = params;
  const stillRunning = await turnDrains.waitForArtifactCapture({
    sessionId,
    timeoutMs: PREVIOUS_TURN_ARTIFACTS_WAIT_MS,
  });
  if (stillRunning !== undefined) {
    logger.warn('The previous turn was still saving its files, so this turn started without waiting longer', {
      sessionId,
      previousTurnId: stillRunning.turnId,
      timeoutMs: PREVIOUS_TURN_ARTIFACTS_WAIT_MS,
    });
  }
}

/**
 * A turn's clocks, started when its request is accepted: the execution deadline and the limit on
 * reaching its first sign of work. Both run before the turn exists, so no setup wait is unbounded.
 */
interface TurnClocks {
  abortController: AbortController;
  executionDeadline: TurnExecutionDeadline;
  startBound: TurnStartBound;
}

/** A chat request's turn from arrival: its clocks, its admission, and the hand-off of both clocks to the drain. */
interface AcceptedTurn extends TurnClocks {
  admission: TurnAdmission;
  handOffToDrain: () => void;
}

function startTurnClocks(input: { sessionId: string; logger: Logger }): TurnClocks {
  const abortController = new AbortController();
  const executionDeadline = new TurnExecutionDeadline({
    abortController,
    default_timeout_ms: configuration.SERVER_EXECUTION_TIMEOUT_SECONDS * 1000,
    finalization_buffer_ms: 30_000,
  });
  const startBound = new TurnStartBound({
    abortController,
    timeoutMs: configuration.TURN_START_TIMEOUT_MS,
    logger: input.logger,
    sessionId: input.sessionId,
  });
  executionDeadline.arm();
  startBound.arm();
  return { abortController, executionDeadline, startBound };
}

/**
 * Ends a created turn that never showed work: records the plain error first, so the chat is free
 * even if the step it is stuck on ignores the abort, then aborts it. When the run still has not
 * settled, open views are told the turn is over.
 */
async function endTurnThatCouldNotStart(input: {
  sessionStore: ISessionStore<SessionCustom, TurnCustom>;
  activeTurns: ActiveTurnRegistry;
  turn: TurnHandle<TurnCustom>;
  turnEventStream: EventSubscription<TurnStreamingEvent>;
  sessionId: string;
}): Promise<void> {
  const { sessionStore, activeTurns, turn, turnEventStream, sessionId } = input;
  const completedAt = new Date().toISOString();
  const state: TerminalTurnState = {
    status: 'error',
    message: TURN_COULD_NOT_START_MESSAGE,
    completed_at: completedAt,
  };
  const turnDone: TurnStreamingEvent = {
    type: EventType.TURN_DONE,
    id: newEventId(),
    created_at: completedAt,
    state,
    thread_id: null,
  };
  try {
    await sessionStore.updateTurnState({ session_id: sessionId, turn_id: turn.id, state, turn_done_event: turnDone });
  } catch (error) {
    if (!(error instanceof SessionStoreConflictError)) {
      throw error;
    }
    // It ended on its own in the meantime; nothing to record.
    return;
  }
  await turn.cancelAndSettle(CancellationReason.ServerExecutionTimeout);
  if (
    activeTurns.cancelIfRunning({ sessionId, turnId: turn.id, abortReason: CancellationReason.ServerExecutionTimeout })
  ) {
    await turnEventStream.put(turnDone, { streamTTLSeconds: streamTTLSecondsFor(turnDone) });
  }
}

/** Ends a turn whose setup finished only after the reply was refused as unable to start. */
async function abandonTurnThatCouldNotStart(input: {
  session: SessionHandle<SessionCustom, TurnCustom>;
  turn: TurnHandle<TurnCustom>;
  resolver: { close(): Promise<void> };
  abortController: AbortController;
  logger: Logger;
}): Promise<void> {
  input.abortController.abort(CancellationReason.CouldNotStart);
  await input.resolver.close().catch((closeError: unknown) => {
    input.logger.warn('Failed to close turn resources for a turn that could not start', {
      sessionId: input.session.session_id,
      turnId: input.turn.id,
      ...extractErrorLogFields(closeError),
    });
  });
  await input.session.freezeTurn({ turn_id: input.turn.id, reason: CancellationReason.CouldNotStart });
}

/** Inputs for drainTurnEvents, produced by beginTurnExecution. */
export interface TurnEventDrainInput {
  trackedStream: AsyncIterable<TurnStreamingEvent>;
  turnEventStream: EventSubscription<TurnStreamingEvent>;
  sessionId: string;
  turnId: string;
  executionDeadline: TurnExecutionDeadline;
  startBound: TurnStartBound;
  logger: Logger;
  turnDrains: TurnDrainRegistry;
  modelUsage: ModelUsageDrainMember;
  memory?: DrainTurnEventsInput['memory'];
  chatSearch?: DrainTurnEventsInput['chatSearch'];
  answerMark?: DrainTurnEventsInput['answerMark'];
  chatTitle?: DrainTurnEventsInput['chatTitle'];
  privateChat?: DrainTurnEventsInput['privateChat'];
  profileLearning?: DrainTurnEventsInput['profileLearning'];
}

/**
 * Shared create-turn engine: persist the turn, start execution, and return the
 * drain inputs. Does not wait for events and does not write HTTP/SSE.
 */
export async function beginTurnExecution(params: {
  session: SessionHandle<SessionCustom, TurnCustom>;
  input: TurnInputItem[] | undefined;
  previous_turn_id: string | undefined;
  userRef: string;
  deps: BeginTurnExecutionDeps;
  /** No person watches this turn (a scheduled run): what would ask is held for the owner. */
  unattended?: boolean | undefined;
  /** Built-in tool names this turn does not offer. */
  withheldTools?: readonly string[] | undefined;
  /**
   * Set when the person wrote this turn themselves (a Telegram message), so their profile may learn from it
   * when they have learning on. A scheduled run leaves it unset: nobody wrote its input.
   */
  profileLearning?: { personalizationStore: IPersonalizationStore } | undefined;
  /**
   * A title the caller has already chosen for this session (a schedule run names its chat
   * for the schedule). Set on the first turn instead of the working title derived from the
   * first user message, and the subject-title follow-up does not run for it: the follow-up
   * only ever replaces a derived working title.
   */
  session_title?: string | undefined;
  /** Put in front of the derived and subject titles, so a chat that started elsewhere says where (a Telegram chat). */
  session_title_prefix?: string | undefined;
}): Promise<{ turn: TurnHandle<TurnCustom>; drainInput: TurnEventDrainInput }> {
  const clocks = startTurnClocks({ sessionId: params.session.session_id, logger: params.deps.logger });
  try {
    return await beginAcceptedTurnExecution({ ...params, clocks });
  } catch (error) {
    clocks.executionDeadline.dispose();
    clocks.startBound.dispose();
    throw error;
  }
}

async function beginAcceptedTurnExecution(
  params: Parameters<typeof beginTurnExecution>[0] & { clocks: TurnClocks },
): Promise<{ turn: TurnHandle<TurnCustom>; drainInput: TurnEventDrainInput }> {
  const { session, input, previous_turn_id: previousTurnId, userRef, deps } = params;
  const { abortController, executionDeadline, startBound } = params.clocks;
  const sessionId = session.session_id;
  const turnId = mintPeeredTurnId(configuration.EXECUTOR_ID);

  const tenant_id = session.tenant_id;
  const modelUsage = new TurnModelUsageLedger({ prices: configuration.TOKEN_FACTORY_PRICES });
  const setup = await raceTurnSetup({
    signal: abortController.signal,
    setup: async () => {
      // One read per turn: the persisted override (or env default) applies to the whole turn.
      const toolOutputScreenEnabled = await resolveToolOutputScreenEnabled({
        globalSettingsStore: deps.globalSettingsStore,
        logger: deps.logger,
      });
      // Same one-read-per-turn contract for turn summarization: resolved once here and shared
      // with the drain hook, so an off flag costs nothing and every non-running outcome is
      // logged instead of silently retaining verbatim.
      const memorySummarize = await resolveTurnSummarizeContext({
        globalSettingsStore: deps.globalSettingsStore,
        logger: deps.logger,
        sessionId,
        tenantId: tenant_id,
        modelProviderStore: deps.modelProviderStore,
        tokenFactoryBudget: deps.tokenFactoryBudget,
        modelUsage,
        agentStore: deps.agentStore,
        personaModelName: deps.personaContext?.model_name,
        sessionAgent: session.record.agent,
        memoryClientPresent: deps.memoryClient !== undefined,
        personName: deps.personalizationProfile?.user_name ?? undefined,
        profileLines: deps.personalizationProfile ? personalizationFactLines(deps.personalizationProfile) : undefined,
        assistantName: deps.personaContext?.persona_name ?? deps.personalizationProfile?.assistant_name ?? undefined,
        privacy: { sessionStore: deps.sessionStore, modelPrivacyStore: deps.modelPrivacyStore },
      });
      // The person's memory switch, read once per turn like the settings around it.
      const memoryRecallEnabled = await readMemoryRecallSetting({
        globalSettingsStore: deps.globalSettingsStore,
        logger: deps.logger,
      });
      // The person's item-tracking switch, read once per turn the same way.
      const memoryItemTrackingEnabled = await resolveMemoryItemTrackingEnabled({
        globalSettingsStore: deps.globalSettingsStore,
        logger: deps.logger,
      });
      // The person's past-chat search switch, read once per turn the same way.
      const chatSearchEnabled = await readChatSearchEnabled({
        sentinelSettingsStore: deps.sentinelSettingsStore,
        tenant_id,
        created_by: userRef,
        logger: deps.logger,
      });
      // Same one-read-per-turn contract for the recall screen: the Settings toggle's
      // persisted override wins when stored, otherwise the MEMORY_SCREEN_ENABLED env default.
      const memoryScreenSetting = await readMemoryScreenSetting({
        globalSettingsStore: deps.globalSettingsStore,
        logger: deps.logger,
      });
      const internalSources = await resolveTurnInternalSources({
        session,
        previousTurnId,
        persona:
          deps.personaContext === undefined
            ? undefined
            : { id: deps.personaContext.persona_id, modelName: deps.personaContext.model_name },
        turnInput: input,
        knowledgeDir: configuration.PERSONA_KNOWLEDGE_DIR,
        modelDir: configuration.MEMORY_EMBEDDINGS_MODEL_DIR,
        modelProviderStore: deps.modelProviderStore,
        tokenFactoryBudget: deps.tokenFactoryBudget,
        modelUsage,
        logger: deps.logger,
        privacy: {
          personaStore: deps.personaStore ?? {
            getPersona: () => Promise.resolve(undefined),
          },
          sessionStore: deps.sessionStore,
          modelPrivacyStore: deps.modelPrivacyStore,
        },
        mainModelName: session.record.agent.type === 'inline' ? session.record.agent.spec.model.name : undefined,
      });
      const chatSearchForegroundPrivate = await (async (): Promise<boolean> => {
        const fqn = await resolveTurnForegroundModelFqn({
          tenant_id,
          personaModelName: deps.personaContext?.model_name,
          sessionAgent: session.record.agent,
          agentStore: deps.agentStore,
        });
        return (
          fqn !== undefined &&
          (
            await classifyModelFqn({
              tenant_id,
              fqn,
              modelProviderStore: deps.modelProviderStore,
              modelPrivacyStore: deps.modelPrivacyStore,
            })
          )?.classification === 'private'
        );
      })();
      const resolver = createTurnResolver({
        mcpCatalog: deps.mcpCatalog,
        chatDeletionStore: deps.chatDeletionStore,
        mcpServerStore: deps.mcpServerStore,
        tokenStore: deps.tokenStore,
        skillStore: deps.skillStore,
        sandboxProviderStore: deps.sandboxProviderStore,
        sandboxProviderResolver: deps.sandboxProviderResolver ?? resolveSandboxProvider,
        agentStore: deps.agentStore,
        modelProviderStore: deps.modelProviderStore,
        modelPrivacyStore: deps.modelPrivacyStore,
        repositoryStore: deps.repositoryStore,
        sentinelSettingsStore: deps.sentinelSettingsStore,
        sessionStore: deps.sessionStore,
        spaceStore: deps.spaceStore,
        googleConnectionStore: deps.googleConnectionStore,
        recallExclusionStore: deps.recallExclusionStore,
        globalSettingsStore: deps.globalSettingsStore,
        logger: deps.logger,
        signal: abortController.signal,
        userRef,
        session,
        turnId,
        startsAnswer: input?.some(isAgentInputUserMessage) ?? false,
        boundRepository: deps.boundRepository,
        serverSandboxAvailable: await readServerSandboxAvailable({
          store: deps.sandboxProviderStore,
          tenant_id: session.tenant_id,
          logger: deps.logger,
        }),
        personalizationProfile: deps.personalizationProfile,
        personaContext: deps.personaContext,
        personaKnowledgeBlock: internalSources.personaKnowledgeBlock,
        personaKnowledgeHits: internalSources.personaKnowledgeHits,
        internalSourceState: internalSources.internalSourceState,
        memoryClient: deps.memoryClient,
        memoryScreenOverride: memoryScreenSetting.overridden ? memoryScreenSetting.enabled : undefined,
        unattended: params.unattended,
        previousTurnId: deps.previousTurnId ?? null,
        memorySummarize,
        memoryRecallEnabled,
        memoryItemTrackingEnabled,
        chatSearchEnabled,
        chatSearchForegroundPrivate,
        personaStore: deps.personaStore,
        clientTimezone: deps.clientTimezone,
        spokenReply: deps.spokenReply,
        toolOutputScreenEnabled,
        turnArtifactStore: deps.turnArtifactStore,
        tokenFactoryBudget: deps.tokenFactoryBudget,
        modelUsage,
      });

      // First turn only: derive the working title from the first user message. The
      // store never overwrites an existing title. A caller that names the session
      // itself (a schedule run) sets that title instead, and the turn then reports no
      // derived title, so the subject-title follow-up below leaves the name alone.
      const firstMessageTitle = session.record.last_turn_id ? undefined : deriveSessionTitle(input);
      const derivedTitle =
        firstMessageTitle === undefined
          ? undefined
          : capChatTitle(`${params.session_title_prefix ?? ''}${firstMessageTitle}`);
      const title = params.session_title ?? derivedTitle;

      const turn = await session.createTurn({
        turn_id: turnId,
        input,
        previous_turn_id: previousTurnId,
        signal: abortController.signal,
        resolver,
        custom: { library_near_miss: internalSources.libraryNearMiss },
        update_session_title_if_not_exist: title,
        on_command_execution_started: execution => {
          executionDeadline.extendForRegisteredCommand(execution.timeout_ms);
        },
        command_execution_owner_id: configuration.EXECUTOR_ID,
        unattended: params.unattended,
        withheld_tools: params.withheldTools,
      });
      return {
        turn,
        resolver,
        memorySummarize,
        derivedTitle: params.session_title === undefined ? derivedTitle : undefined,
      };
    },
    discard: ({ turn, resolver }) =>
      abandonTurnThatCouldNotStart({ session, turn, resolver, abortController, logger: deps.logger }),
    logger: deps.logger,
    sessionId,
  });
  if (setup.status === 'could_not_start') {
    throw new TurnCouldNotStartError();
  }
  const { turn, resolver, memorySummarize, derivedTitle } = setup.value;

  // Only a turn the person wrote can teach the profile. Like the chat title below, resolved after the turn exists
  // and never allowed to fail it.
  const profileLearning =
    params.profileLearning === undefined
      ? undefined
      : await profileLearningForTurn({
          profile: deps.personalizationProfile,
          session: session.record,
          sessionId,
          personalizationStore: params.profileLearning.personalizationStore,
          eventStore: deps.sessionStore,
          memoryClient: deps.memoryClient,
          retainTimeoutMs: configuration.MEMORY_RETAIN_TIMEOUT_MS,
          tenantId: tenant_id,
          createdBy: userRef,
          userText: extractUserMessageText(input ?? []),
          timeZone: deps.clientTimezone,
          memorySummarize,
          personaModelName: deps.personaContext?.model_name,
          personaActive: deps.personaContext !== undefined,
          privacy: { sessionStore: deps.sessionStore, modelPrivacyStore: deps.modelPrivacyStore },
          agentStore: deps.agentStore,
          globalSettingsStore: deps.globalSettingsStore,
          modelProviderStore: deps.modelProviderStore,
          tokenFactoryBudget: deps.tokenFactoryBudget,
          modelUsage,
          logger: deps.logger,
        });

  // A first turn that set a working title also carries the context for the
  // subject-title step its follow-up starts. Resolved here, after the turn exists,
  // and never allowed to fail the turn (the resolver returns undefined instead).
  // An incognito chat skips the step: its first exchange never goes to a model
  // to be named.
  const chatTitle =
    derivedTitle === undefined || sessionKeepsNothing({ session: session.record })
      ? undefined
      : await resolveChatTitleContext({
          tenantId: tenant_id,
          sessionId,
          sessionAgent: session.record.agent,
          personaModelName: deps.personaContext?.model_name,
          agentStore: deps.agentStore,
          modelProviderStore: deps.modelProviderStore,
          globalSettingsStore: deps.globalSettingsStore,
          tokenFactoryBudget: deps.tokenFactoryBudget,
          sessionStore: deps.sessionStore,
          derivedTitle,
          userText: extractUserMessageText(input ?? []),
          titlePrefix: params.session_title_prefix ?? '',
          logger: deps.logger,
          modelPrivacyStore: deps.modelPrivacyStore,
        });

  await armTurnExecution({ turnDrains: deps.turnDrains, sessionId, logger: deps.logger });

  const trackedStream = deps.activeTurns.track({
    sessionId,
    turnId: turn.id,
    abortController,
    stream: turn.stream(),
  });

  // Held for the whole turn; the stream's sequence counter dies with it.
  const turnEventStream = deps.eventSubscriptions.get(turnStreamId(tenant_id, sessionId, turn.id));
  await startBound.whenExpired(() =>
    endTurnThatCouldNotStart({
      sessionStore: deps.sessionStore,
      activeTurns: deps.activeTurns,
      turn,
      turnEventStream,
      sessionId,
    }),
  );

  return {
    turn,
    drainInput: {
      trackedStream,
      turnEventStream,
      sessionId,
      turnId: turn.id,
      executionDeadline,
      startBound,
      logger: deps.logger,
      turnDrains: deps.turnDrains,
      modelUsage: { ledger: modelUsage, eventStore: deps.sessionStore },
      profileLearning,
      answerMark: { sessionStore: deps.sessionStore, tenantId: tenant_id },
      privateChat: privateChatDrainMember({ session, sessionStore: deps.sessionStore }),
      chatSearch:
        deps.chatSearchIndexer === undefined
          ? undefined
          : {
              indexer: deps.chatSearchIndexer,
              tenantId: tenant_id,
              createdBy: session.record.created_by_subject.subject_id,
            },
      memory:
        deps.memoryClient === undefined
          ? undefined
          : {
              client: deps.memoryClient,
              session: session.record,
              userText: extractUserMessageText(input ?? []),
              attachedFiles: inputAttachesFiles(input ?? []),
              chatHasReadContent: () => chatSawOutsideText(resolver.webSearchTurn),
              chatWrotePages: () => resolver.chatWrotePages,
              timeZone: deps.clientTimezone,
              summarize: memorySummarize,
            },
      chatTitle,
    },
  };
}

/**
 * Non-stream create-turn: begin execution and resolve once the first event is
 * dual-written so immediate subscribe cannot 412. Same as `stream: false`.
 */
export async function startTurnInProcess(params: {
  session: SessionHandle<SessionCustom, TurnCustom>;
  input: TurnInputItem[] | undefined;
  previous_turn_id: string | undefined;
  userRef: string;
  deps: BeginTurnExecutionDeps;
  unattended?: boolean | undefined;
  withheldTools?: readonly string[] | undefined;
  profileLearning?: { personalizationStore: IPersonalizationStore } | undefined;
  /** A title the caller has already chosen for this session; see beginTurnExecution. */
  session_title?: string | undefined;
  /** See beginTurnExecution. */
  session_title_prefix?: string | undefined;
  /** Given the finished answer's text once the turn is done; not called for a turn that failed or stopped. */
  onFinishedAnswer?: ((answerText: string) => Promise<void>) | undefined;
}): Promise<TurnHandle<TurnCustom>> {
  const { turn, drainInput } = await beginTurnExecution(params);

  // Same unawaited drain scheduling as Hono streamSSE's run(cb).
  const { promise: firstEventDualWritten, resolve: markFirstEventDualWritten } = Promise.withResolvers<undefined>();
  void drainTurnEvents({
    ...drainInput,
    onFinishedAnswer: params.onFinishedAnswer,
    onEvent: () => {
      markFirstEventDualWritten(undefined);
      return Promise.resolve();
    },
  }).finally(() => {
    markFirstEventDualWritten(undefined);
  });
  await firstEventDualWritten;
  return turn;
}

/** Mapped client error from turn execution; undefined means rethrow. */
export interface TurnExecutionError {
  status: 400 | 404 | 422;
  message: string;
}

/**
 * Resolve turn-start failures to HTTP status + message.
 * Returns undefined when the caller should rethrow (unexpected / 5xx).
 */
export function getTurnExecutionError(error: unknown): TurnExecutionError | undefined {
  if (error instanceof HTTPException) {
    if (error.status === 400 || error.status === 404 || error.status === 422) {
      return { status: error.status, message: error.message };
    }
    return undefined;
  }
  if (error instanceof SessionStoreNotFoundError) {
    return { status: 404, message: error.message };
  }
  if (error instanceof AgentHarnessError && !(error instanceof McpConnectionError)) {
    switch (error.code) {
      case 'invalid_file_input':
        return { status: 400, message: error.message };
      case 'invalid_send_input':
      case 'agent_sandbox_required':
      case 'tool_name_collision':
        return { status: 422, message: error.message };
      case 'capability_state_error':
      case 'mcp_connection_failed':
        return undefined;
    }
  }
  return undefined;
}

/**
 * Resume cursor: `Last-Event-ID` header wins over the body value because the
 * header is updated by the SDK on every reconnect to reflect the last delivered
 * event, whereas the body is the original caller-supplied cursor and never
 * changes between reconnect attempts.
 */
export function resolveAfterSequenceNumber(c: Context, bodyAfterSequenceNumber?: number): number | undefined {
  const lastEventId = c.req.header('last-event-id');
  if (lastEventId) {
    const sequenceNumber = Number(lastEventId);
    if (!Number.isInteger(sequenceNumber) || sequenceNumber < 0) {
      throw new HTTPException(400, { message: 'Invalid Last-Event-Id header' });
    }
    return sequenceNumber;
  }
  return bodyAfterSequenceNumber;
}

/** True when the subject is the session creator (`created_by_subject.subject_id`). */
function isSessionOwner({
  subject_id,
  created_by_subject,
}: {
  subject_id: string;
  created_by_subject: { subject_id: string };
}): boolean {
  return created_by_subject.subject_id === subject_id;
}

const FORBIDDEN_SESSION_ACCESS = 'Only the session creator can access this session';
const FORBIDDEN_CREATE_TURN = 'Only the session creator can create turns';

type RecordedApprovalResponse =
  | { status: 200; body: { data: Turn } }
  | { status: 409; body: { error: { message: string; type: 'conflict'; code: TurnConflictCode } } };

/**
 * Answers a resubmitted approval from stored state: the already-recorded turn when the same
 * decision is on record, a conflict when a different one is, or undefined when none is recorded.
 */
async function recordedApprovalResponse({
  session,
  previous_turn_id,
  input,
}: {
  session: SessionHandle<SessionCustom, TurnCustom>;
  previous_turn_id: string | undefined;
  input: TurnInputItem[] | undefined;
}): Promise<RecordedApprovalResponse | undefined> {
  const resubmission = await session.classifyApprovalResubmission({
    previous_turn_id,
    decisions: (input ?? []).filter(item => item.type === EventType.USER_TOOL_APPROVAL),
  });
  if (resubmission.outcome === 'replay') {
    return { status: 200, body: { data: toWireTurn(resubmission.turn) } };
  }
  if (resubmission.outcome === 'conflict') {
    return {
      status: 409,
      body: {
        error: {
          message: `Tool call ${resubmission.tool_call_id} already has a different decision on record`,
          type: 'conflict',
          code: TurnConflictCode.APPROVAL_CONFLICT,
        },
      },
    };
  }
  return undefined;
}

/** DB-backed turns (mounted at /api/v1/sessions). */
export function createTurnsRouter(deps: TurnsRouterDeps) {
  const listTurnsHandler: RouteHandler<typeof listTurnsRoute> = async c => {
    const { session_id: sessionId } = c.req.valid('param');
    const query = c.req.valid('query');
    const requestContext = deps.resolveRequestContext(c);
    const session = await deps.sessions.get({
      tenant_id: requestContext.tenant_id,
      session_id: sessionId,
    });
    if (!session) {
      return c.json({ error: { message: `Session not found: ${sessionId}` } }, 404);
    }
    if (
      !(await canReadSession({
        store: deps.resolveAgentStore(c),
        context: requestContext,
        authorizer: deps.authorizer,
        record: session.record,
      }))
    ) {
      return c.json({ error: { message: FORBIDDEN_SESSION_ACCESS } }, 403);
    }
    try {
      const { data, pagination } = await session.listTurns({
        limit: query.limit,
        page_token: query.page_token,
      });
      const cleared = await session.clearedApprovalKeys();
      return c.json({ data: data.map(turn => toWireTurn(withoutClearedApprovals(turn, cleared))), pagination }, 200);
    } catch (error) {
      if (error instanceof SessionStoreConflictError) {
        return c.json({ error: { message: error.message } }, 400);
      }
      throw error;
    }
  };

  const listTurnArtifactsHandler: RouteHandler<typeof listTurnArtifactsRoute> = async c => {
    const { session_id: sessionId, turn_id: turnId } = c.req.valid('param');
    const requestContext = deps.resolveRequestContext(c);
    const session = await deps.sessions.get({
      tenant_id: requestContext.tenant_id,
      session_id: sessionId,
    });
    if (!session) {
      return c.json({ error: { message: `Session not found: ${sessionId}` } }, 404);
    }
    if (
      !(await canReadSession({
        store: deps.resolveAgentStore(c),
        context: requestContext,
        authorizer: deps.authorizer,
        record: session.record,
      }))
    ) {
      return c.json({ error: { message: FORBIDDEN_SESSION_ACCESS } }, 403);
    }
    const turn = await session.getTurn(turnId);
    if (!turn) {
      return c.json({ error: { message: `Turn not found: ${turnId}` } }, 404);
    }
    const rows = await deps.turnArtifactStore.listArtifacts({
      tenant_id: requestContext.tenant_id,
      session_id: sessionId,
      turn_id: turnId,
    });
    return c.json(
      {
        data: rows.map(row => ({
          path: row.path,
          name: row.name,
          status: row.status,
          size: row.size,
          mime: row.mime,
          skip_reason: row.skip_reason,
          created_at: row.created_at,
        })),
      },
      200,
    );
  };

  const getTurnHandler: RouteHandler<typeof getTurnRoute> = async c => {
    const { session_id: sessionId, turn_id: turnId } = c.req.valid('param');
    const requestContext = deps.resolveRequestContext(c);
    const session = await deps.sessions.get({
      tenant_id: requestContext.tenant_id,
      session_id: sessionId,
    });
    if (!session) {
      return c.json({ error: { message: `Session not found: ${sessionId}` } }, 404);
    }
    if (
      !(await canReadSession({
        store: deps.resolveAgentStore(c),
        context: requestContext,
        authorizer: deps.authorizer,
        record: session.record,
      }))
    ) {
      return c.json({ error: { message: FORBIDDEN_SESSION_ACCESS } }, 403);
    }
    const turn = await session.getTurn(turnId);
    if (!turn) {
      return c.json({ error: { message: `Turn not found: ${turnId}` } }, 404);
    }
    const cleared = await session.clearedApprovalKeys();
    return c.json({ data: toWireTurn(withoutClearedApprovals(turn.record, cleared)) }, 200);
  };

  const downloadSandboxFileHandler: RouteHandler<typeof downloadSandboxFileRoute> = async c => {
    const { session_id: sessionId, turn_id: turnId } = c.req.valid('param');
    const { path } = c.req.valid('query');

    let sandboxId: string | undefined;
    try {
      // Cheapest first: a malformed path costs no store read and no provider round-trip.
      validateSandboxFilePath(path);

      const requestContext = deps.resolveRequestContext(c);
      const session = await deps.sessions.get({
        tenant_id: requestContext.tenant_id,
        session_id: sessionId,
      });
      if (!session) {
        return c.json({ error: { message: `Session not found: ${sessionId}` } }, 404);
      }
      if (
        !isSessionOwner({
          subject_id: requestContext.subject.id,
          created_by_subject: session.record.created_by_subject,
        })
      ) {
        return c.json({ error: { message: FORBIDDEN_SESSION_ACCESS } }, 403);
      }

      // Loading the turn through the session is also a session-binding check: a turn id from another
      // session cannot be used to reach this session's sandbox.
      const turn = await session.getTurn(turnId);
      if (!turn) {
        return c.json({ error: { message: MISSING_REPLY_MESSAGE } }, 404);
      }

      // Persisted copy first: the sandbox that produced this file is likely long gone by the time
      // anyone clicks download (the provider auto-stops it minutes after the turn ends, then
      // deletes it later). Only a turn still running, or one that predates this feature, has no
      // row here, and those fall through to the live sandbox below, unchanged from before.
      const persisted = await findTurnArtifact({
        store: deps.turnArtifactStore,
        tenantId: requestContext.tenant_id,
        sessionId,
        turn: turn.record,
        path,
        getTurn: async previousTurnId => (await session.getTurn(previousTurnId))?.record,
      });
      if (persisted?.status === 'stored' && persisted.digest !== null) {
        const blob = await deps.turnArtifactStore.getBlob({
          tenant_id: requestContext.tenant_id,
          digest: persisted.digest,
        });
        if (blob !== undefined) {
          return c.body(toArrayBuffer(blob), 200, {
            'Content-Type': persisted.mime ?? 'application/octet-stream',
            'Content-Length': String(blob.byteLength),
            'Content-Disposition': toContentDisposition(path),
            'Cache-Control': 'private, no-store',
          });
        }
        // Index row says stored but the blob is gone (should not happen, logged, then treated
        // like "no persisted copy" so the live-sandbox fallback below gets a chance).
        deps.logger.error('turn_artifact row is stored but its blob is missing', {
          sessionId,
          turnId,
          path,
          digest: persisted.digest,
        });
      } else if (persisted?.status === 'skipped_size') {
        return c.json(
          { error: { message: `This file was not kept: ${persisted.skip_reason ?? 'it was too large to keep.'}` } },
          413,
        );
      }

      sandboxId = turn.record.snapshot.sandbox_info?.sandbox_id;
      if (sandboxId === undefined) {
        return c.json({ error: { message: CLEARED_WORKSPACE_MESSAGE } }, 412);
      }

      const provider = await (deps.sandboxProviderResolver ?? resolveSandboxProvider)({
        tenant_id: requestContext.tenant_id,
        store: deps.resolveSandboxProviderStore(c),
        logger: deps.logger,
        sessionId,
      });
      if (provider === undefined) {
        return c.json({ error: { message: NO_SANDBOX_MESSAGE } }, 412);
      }

      try {
        // TODO: stream the body instead of buffering the whole file in memory.
        const content = await provider.downloadFile({ sandboxId: rawSandboxId(sandboxId), path });
        return c.body(toArrayBuffer(content), 200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(content.byteLength),
          'Content-Disposition': toContentDisposition(path),
          'Cache-Control': 'private, no-store',
        });
      } catch (error) {
        // No persisted copy and the temporary workspace is gone: say what happened to this one file
        // instead of the raw provider error, which reads as if the whole chat had vanished.
        if (error instanceof SandboxNotAvailableError || error instanceof SandboxFileNotFoundError) {
          const reason =
            persisted?.status === 'skipped_missing'
              ? `This file was not kept: ${persisted.skip_reason ?? 'it was not found when this turn finished.'}`
              : CLEARED_WORKSPACE_MESSAGE;
          return c.json({ error: { message: reason } }, 410);
        }
        throw error;
      }
    } catch (error) {
      // Every guard and the provider itself raise SandboxError, whose statusCode is the contract.
      if (error instanceof SandboxError) {
        return c.json({ error: { message: error.message } }, error.statusCode);
      }
      deps.logger.error('Sandbox file download failed', {
        ...extractErrorLogFields(error),
        sessionId,
        turnId,
        sandboxId,
        path,
      });
      return c.json({ error: { message: 'Failed to download file from sandbox' } }, 424);
    }
  };

  const listTurnEventsHandler: RouteHandler<typeof listTurnEventsRoute> = async c => {
    const { session_id: sessionId, turn_id: turnId } = c.req.valid('param');
    const query = c.req.valid('query');
    const requestContext = deps.resolveRequestContext(c);
    const session = await deps.sessions.get({
      tenant_id: requestContext.tenant_id,
      session_id: sessionId,
    });
    if (!session) {
      return c.json({ error: { message: `Session not found: ${sessionId}` } }, 404);
    }
    if (
      !(await canReadSession({
        store: deps.resolveAgentStore(c),
        context: requestContext,
        authorizer: deps.authorizer,
        record: session.record,
      }))
    ) {
      return c.json({ error: { message: FORBIDDEN_SESSION_ACCESS } }, 403);
    }
    const turn = await session.getTurn(turnId);
    if (!turn) {
      return c.json({ error: { message: `Turn not found: ${turnId}` } }, 404);
    }
    try {
      const { data, pagination } = await turn.listEvents({
        limit: query.limit,
        page_token: query.page_token,
        order: query.order,
      });
      return c.json({ data, pagination }, 200);
    } catch (error) {
      if (error instanceof SessionStoreConflictError) {
        return c.json({ error: { message: error.message } }, 400);
      }
      throw error;
    }
  };

  const couldNotStartResponse = (c: Parameters<RouteHandler<typeof createAndExecuteTurnRoute>>[0]) =>
    c.json(
      {
        error: {
          message: TURN_COULD_NOT_START_MESSAGE,
          type: 'conflict',
          code: TurnConflictCode.TURN_COULD_NOT_START,
        },
      },
      409,
    );

  /**
   * Everything before the turn runs, its creation included. Resolves to an early answer, or to the
   * created turn with the step that runs it.
   */
  const prepareChatTurn = async (
    c: Parameters<RouteHandler<typeof createAndExecuteTurnRoute>>[0],
    accepted: AcceptedTurn,
  ) => {
    const { abortController, executionDeadline, startBound, admission, handOffToDrain } = accepted;
    const { session_id: sessionId } = c.req.valid('param');
    const submitted = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);

    const session = await deps.sessions.get({
      tenant_id: requestContext.tenant_id,
      session_id: sessionId,
    });
    if (!session) {
      return c.json({ error: { message: `Session not found: ${sessionId}` } }, 404);
    }
    const userRef = requestContext.subject.id;
    if (
      !isSessionOwner({
        subject_id: userRef,
        created_by_subject: session.record.created_by_subject,
      })
    ) {
      return c.json({ error: { message: FORBIDDEN_CREATE_TURN } }, 403);
    }

    // The turn this one follows: the chat's last turn unless the caller named one or asked for none.
    const requestedParent = submitted.previous_turn_id;
    const previousTurnId =
      requestedParent === 'none' ? null : requestedParent === 'auto' ? session.record.last_turn_id : requestedParent;

    // Eval instances approve only their fixture-backed tools; any other approval is declined here, whatever the runner sent.
    const body = configuration.AMAN_EVAL_MODE
      ? {
          ...submitted,
          input: await gateEvalApprovals({
            session,
            previous_turn_id: previousTurnId,
            input: submitted.input,
            allowSkills: configuration.AMAN_EVAL_SKILLS,
          }),
        }
      : submitted;
    const timeZone = await deps.turnTimezone({
      owner: { tenant_id: requestContext.tenant_id, created_by: userRef },
      clientTimezone: body.client_timezone,
    });

    // A card whose request ended is cleared, never run. Deny and Dismiss record that and answer with
    // the turn named, unchanged: no turn is created and no model is called. Approve is refused below.
    if (await session.answersOnlyEndedApprovals({ previous_turn_id: body.previous_turn_id, input: body.input })) {
      const decisions = body.input ?? [];
      if (decisions.every(item => item.type === EventType.USER_TOOL_APPROVAL && item.approval.status === 'deny')) {
        const named = await session.dismissEndedApprovals({
          previous_turn_id: body.previous_turn_id,
          input: body.input,
        });
        return c.json({ data: toWireTurn(named) }, 200);
      }
    }

    let referencedAgent: AgentRecord | undefined;
    const agentStore = deps.resolveAgentStore(c);
    if (session.record.agent.type === 'reference') {
      const agentId = session.record.agent.id;
      const agent = await agentStore.getAgent({
        tenant_id: requestContext.tenant_id,
        id: agentId,
      });
      if (agent === undefined) {
        return c.json({ error: { message: `Agent not found: ${agentId}` } }, 422);
      }
      const canUseAgent = await deps.authorizer.canAccessAgent({
        context: requestContext,
        action: 'use',
        agent,
      });
      if (!canUseAgent) {
        return c.json({ error: { message: `Agent not found: ${agentId}` } }, 404);
      }
      referencedAgent = agent;
    }

    const chatRunner: ChatRunner | undefined =
      referencedAgent !== undefined
        ? { kind: 'saved', agent: referencedAgent }
        : session.record.agent.type === 'inline'
          ? { kind: 'plain', spec: session.record.agent.spec }
          : undefined;
    const scheduleOwner = createdBySubjectFromRequestContext(requestContext);
    const modelProviderStore = deps.resolveModelProviderStore(c, referencedAgent);
    const mcpServerStore = deps.resolveMcpServerStore(c, referencedAgent);
    const skillStore = deps.resolveSkillStore(c);
    const sandboxProviderStore = deps.resolveSandboxProviderStore(c);

    let boundRepository: BoundRepository | undefined;
    try {
      boundRepository = await resolveBoundRepository({
        tenant_id: requestContext.tenant_id,
        created_by: userRef,
        repository_id: session.record.repository_id,
        workspace_cwd: session.record.workspace_cwd,
        store: deps.repositoryStore,
      });
    } catch (error) {
      if (error instanceof RepositoryBindingResolutionError) {
        return c.json({ error: { message: error.message } }, 422);
      }
      throw error;
    }

    const previousTurn = previousTurnId === null ? undefined : await session.getTurn(previousTurnId);
    if (previousTurnId !== null && previousTurn === undefined) {
      return c.json({ error: { message: `Turn not found: ${previousTurnId}` } }, 404);
    }
    const profile = await deps.personalizationStore.getProfile({
      tenant_id: requestContext.tenant_id,
      created_by: userRef,
    });
    const previousTurnCustom = previousTurn?.custom;
    const latestManualActivation = await deps.personaStore.getLatestManualSessionPersona({
      tenant_id: requestContext.tenant_id,
      session_id: sessionId,
    });
    const hasPersonaSnapshot =
      previousTurnCustom !== null && previousTurnCustom !== undefined && Object.hasOwn(previousTurnCustom, 'persona');
    const legacyParentActivation =
      !hasPersonaSnapshot && previousTurnId !== null
        ? await deps.personaStore.getTurnPersonaActivation({
            tenant_id: requestContext.tenant_id,
            session_id: sessionId,
            turn_id: previousTurnId,
          })
        : undefined;
    const latestManualActivationAfterParent =
      !hasPersonaSnapshot && previousTurnId !== null
        ? await deps.personaStore.getLatestManualSessionPersonaAfterTurn({
            tenant_id: requestContext.tenant_id,
            session_id: sessionId,
            turn_id: previousTurnId,
          })
        : undefined;

    // Resolved before the turn exists so an unavailable persona model is a
    // clean 422 rather than a turn that was created and then could not run.
    const persona = await resolveTurnPersona({
      personaStore: deps.personaStore,
      modelProviderStore,
      defaultAssistantName: profile?.assistant_name,
      tenant_id: requestContext.tenant_id,
      created_by: userRef,
      turnInput: body.input,
      previousTurnCustom,
      latestManualActivation,
      legacyParentActivation,
      latestManualActivationAfterParent,
    });
    const modelUsage = new TurnModelUsageLedger({ prices: configuration.TOKEN_FACTORY_PRICES });
    const internalSources = await resolveTurnInternalSources({
      session,
      previousTurnId,
      previousTurn,
      persona:
        persona?.kind === 'persona' ? { id: persona.persona.id, modelName: persona.persona.model_name } : undefined,
      turnInput: body.input,
      knowledgeDir: configuration.PERSONA_KNOWLEDGE_DIR,
      modelDir: configuration.MEMORY_EMBEDDINGS_MODEL_DIR,
      modelProviderStore,
      tokenFactoryBudget: deps.tokenFactoryBudget,
      modelUsage,
      logger: deps.logger,
      privacy: {
        personaStore: deps.personaStore,
        sessionStore: deps.sessionStore,
        modelPrivacyStore: deps.modelPrivacyStore,
      },
      mainModelName: session.record.agent.type === 'inline' ? session.record.agent.spec.model.name : undefined,
    });
    const turnCustom: TurnCustom = {
      persona:
        persona === undefined || persona.kind === 'default'
          ? null
          : {
              persona_id: persona.persona.id,
              persona_name: persona.persona.display_name,
              model_name: persona.persona.model_name,
              source: persona.source,
            },
      manual_persona_activation_id: latestManualActivation?.id ?? null,
      library_near_miss: internalSources.libraryNearMiss,
    };

    const memoryReadPlan = await memoryReadPlanForActor({
      tenant_id: requestContext.tenant_id,
      persona: persona?.kind === 'persona' ? persona.persona : undefined,
      foregroundFqn:
        persona?.kind === 'persona'
          ? persona.persona.model_name
          : session.record.agent.type === 'inline'
            ? session.record.agent.spec.model.name
            : undefined,
      modelProviderStore,
      modelPrivacyStore: deps.modelPrivacyStore,
      memoryDir: configuration.MEMORY_MARKDOWN_DIR,
    });
    const vaultScope = memoryReadPlan.vaultScope;
    // The previous turn's retain lives in the vault that turn ran under. Verifying or recovering
    // it through another vault's client would copy that exchange across vaults, so only a turn
    // in the same vault hands its id to memory.
    const previousTurnPersonaName =
      previousTurnCustom?.persona?.persona_name ?? legacyParentActivation?.persona_name ?? null;
    const memoryPreviousTurnId = previousTurnPersonaName === (vaultScope?.personaName ?? null) ? previousTurnId : null;
    const memoryClient = createMemoryClient({
      markdownDir: configuration.MEMORY_MARKDOWN_DIR,
      namespace: requestContext.tenant_id,
      vaultScope,
      includeRaw: memoryReadPlan.includeRaw,
      grantValidity: memoryReadPlan.grantValidity,
      // Meaning-based recall: the subsystem singleton loads the model once per
      // process and degrades to keyword-only until it is ready, so a missing or
      // slow model download never fails or slows the turn.
      embeddings: configuration.MEMORY_EMBEDDINGS_ENABLED
        ? {
            modelDir: configuration.MEMORY_EMBEDDINGS_MODEL_DIR,
            batchSize: configuration.MEMORY_EMBEDDINGS_BACKFILL_BATCH_SIZE,
            log: (message: string) => deps.logger.info(message),
          }
        : undefined,
    });

    // One read per turn: the Settings toggle's persisted override wins when stored, otherwise
    // the MEMORY_SUMMARIZE env default. Resolved before the turn exists, so the drain hook below
    // can summarize without a store of its own.
    const memorySummarize = await resolveTurnSummarizeContext({
      globalSettingsStore: deps.globalSettingsStore,
      logger: deps.logger,
      sessionId,
      tenantId: requestContext.tenant_id,
      modelProviderStore,
      tokenFactoryBudget: deps.tokenFactoryBudget,
      modelUsage,
      agentStore,
      personaModelName: persona?.kind === 'persona' ? persona.persona.model_name : undefined,
      sessionAgent: session.record.agent,
      memoryClientPresent: true,
      personName: profile?.user_name ?? undefined,
      profileLines: profile ? personalizationFactLines(profile) : undefined,
      assistantName:
        (persona?.kind === 'persona' ? persona.persona.display_name : undefined) ??
        profile?.assistant_name ??
        undefined,
      privacy: { sessionStore: deps.sessionStore, modelPrivacyStore: deps.modelPrivacyStore },
    });

    // Read off the profile already loaded for the personalization context, so learning left off
    // (the default) costs nothing here.
    const profileLearning = await profileLearningForTurn({
      profile,
      session: session.record,
      sessionId,
      personalizationStore: deps.personalizationStore,
      eventStore: deps.sessionStore,
      memoryClient,
      retainTimeoutMs: configuration.MEMORY_RETAIN_TIMEOUT_MS,
      tenantId: requestContext.tenant_id,
      createdBy: userRef,
      userText: extractUserMessageText(body.input),
      timeZone,
      memorySummarize,
      personaModelName: persona?.kind === 'persona' ? persona.persona.model_name : undefined,
      personaActive: persona?.kind === 'persona',
      privacy: { sessionStore: deps.sessionStore, modelPrivacyStore: deps.modelPrivacyStore },
      agentStore,
      globalSettingsStore: deps.globalSettingsStore,
      modelProviderStore,
      tokenFactoryBudget: deps.tokenFactoryBudget,
      modelUsage,
      logger: deps.logger,
    });

    const turnId = mintPeeredTurnId(configuration.EXECUTOR_ID);
    // One read per turn: the persisted override (or env default) applies to the whole turn.
    const toolOutputScreenEnabled = await resolveToolOutputScreenEnabled({
      globalSettingsStore: deps.globalSettingsStore,
      logger: deps.logger,
    });
    // The person's memory switch, read once per turn like the settings around it.
    const memoryRecallEnabled = await readMemoryRecallSetting({
      globalSettingsStore: deps.globalSettingsStore,
      logger: deps.logger,
    });
    // The person's item-tracking switch, read once per turn the same way.
    const memoryItemTrackingEnabled = await resolveMemoryItemTrackingEnabled({
      globalSettingsStore: deps.globalSettingsStore,
      logger: deps.logger,
    });
    // The person's past-chat search switch, read once per turn the same way.
    const chatSearchEnabled = await readChatSearchEnabled({
      sentinelSettingsStore: deps.sentinelSettingsStore,
      tenant_id: requestContext.tenant_id,
      created_by: userRef,
      logger: deps.logger,
    });
    // Same one-read-per-turn contract for the recall screen.
    const memoryScreenSetting = await readMemoryScreenSetting({
      globalSettingsStore: deps.globalSettingsStore,
      logger: deps.logger,
    });
    const serverSandboxAvailable = await readServerSandboxAvailable({
      store: sandboxProviderStore,
      tenant_id: requestContext.tenant_id,
      logger: deps.logger,
    });
    const chatSearchForegroundPrivate = await (async (): Promise<boolean> => {
      const fqn = await resolveTurnForegroundModelFqn({
        tenant_id: requestContext.tenant_id,
        personaModelName: persona?.kind === 'persona' ? persona.persona.model_name : undefined,
        sessionAgent: session.record.agent,
        agentStore,
      });
      return (
        fqn !== undefined &&
        (
          await classifyModelFqn({
            tenant_id: requestContext.tenant_id,
            fqn,
            modelProviderStore,
            modelPrivacyStore: deps.modelPrivacyStore,
          })
        )?.classification === 'private'
      );
    })();
    const resolver = createTurnResolver({
      mcpCatalog: deps.mcpCatalog,
      chatDeletionStore: deps.chatDeletionStore,
      mcpServerStore,
      tokenStore: deps.tokenStore,
      skillStore,
      sandboxProviderStore,
      sandboxProviderResolver: deps.sandboxProviderResolver ?? resolveSandboxProvider,
      agentStore,
      modelProviderStore,
      modelPrivacyStore: deps.modelPrivacyStore,
      logger: deps.logger,
      signal: abortController.signal,
      userRef,
      session,
      turnId,
      startsAnswer: body.input?.some(isAgentInputUserMessage) ?? false,
      personalizationProfile: profile,
      personaContext: persona?.kind === 'persona' ? persona.context : undefined,
      personaKnowledgeBlock: internalSources.personaKnowledgeBlock,
      personaKnowledgeHits: internalSources.personaKnowledgeHits,
      switchNotice: persona?.switchNotice,
      switchedByMessage: persona?.selection === 'direct',
      internalSourceState: internalSources.internalSourceState,
      boundRepository,
      serverSandboxAvailable,
      repositoryStore: deps.repositoryStore,
      sentinelSettingsStore: deps.sentinelSettingsStore,
      sessionStore: deps.sessionStore,
      recallExclusionStore: deps.recallExclusionStore,
      memoryClient,
      memoryScreenOverride: memoryScreenSetting.overridden ? memoryScreenSetting.enabled : undefined,
      previousTurnId: memoryPreviousTurnId,
      memorySummarize,
      memoryRecallEnabled,
      memoryItemTrackingEnabled,
      chatSearchEnabled,
      chatSearchForegroundPrivate,
      personaStore: deps.personaStore,
      spaceStore: deps.spaceStore,
      googleConnectionStore: deps.googleConnectionStore,
      globalSettingsStore: deps.globalSettingsStore,
      clientTimezone: timeZone,
      spokenReply: body.spoken_reply,
      toolOutputScreenEnabled,
      turnArtifactStore: deps.turnArtifactStore,
      tokenFactoryBudget: deps.tokenFactoryBudget,
      modelUsage,
      personas:
        chatRunner === undefined
          ? undefined
          : {
              store: deps.personaStore,
              modelProviderStore,
              tenant_id: requestContext.tenant_id,
              owner_id: userRef,
              model_name: chatModelName(chatRunner),
              session_id: session.session_id,
              default_assistant_name: profile?.assistant_name ?? null,
              logger: deps.logger,
            },
      // A managed registry keeps its own skills, so there the tools stay off.
      skills:
        deps.skillCatalog === undefined || isTrueFoundryModeEnabled()
          ? undefined
          : {
              store: skillStore,
              tenant_id: requestContext.tenant_id,
              catalog: deps.skillCatalog.list(),
              sandboxReady: serverSandboxAvailable,
              lookup: { fetchImpl: undefined, resolveAddresses: undefined },
              readFiles: readSkillFilesFromGit,
              chatSkills: chatSkillSwitch({
                sessionStore: deps.sessionStore,
                tenant_id: requestContext.tenant_id,
                session_id: session.session_id,
              }),
            },
      schedules:
        deps.schedules === undefined || chatRunner === undefined
          ? undefined
          : {
              ...deps.schedules,
              tenant_id: requestContext.tenant_id,
              owner: scheduleOwner,
              // A schedule made here runs as whatever runs this turn: the chat's agent or setup, and its persona.
              chatAssistant: resolveChatAssistant({
                tenant_id: requestContext.tenant_id,
                owner: scheduleOwner,
                runner: chatRunner,
                persona: persona?.kind === 'persona' ? persona.persona : undefined,
                agentStore,
                scheduleAgentChoices: scheduleAgentChoices({
                  tenant_id: requestContext.tenant_id,
                  modelProviderStore,
                  mcpServerStore,
                  skillStore,
                  sandboxProviderStore,
                  searchProviderPresetNames: deps.mcpCatalog.searchProviderPresetNames(),
                }),
              }),
              runsAs: scheduleRunsAs({
                tenant_id: requestContext.tenant_id,
                agentStore,
                personaStore: deps.personaStore,
                personalizationStore: deps.personalizationStore,
              }),
              logger: deps.logger,
              // A reminder set in this chat fires back into this chat.
              session_id: session.session_id,
            },
      goals:
        deps.goals === undefined || chatRunner === undefined
          ? undefined
          : {
              store: deps.goals.goalStore,
              agentStore,
              skillStore,
              spaceStore: deps.spaceStore,
              tenant_id: requestContext.tenant_id,
              owner: scheduleOwner,
              persona_id: persona?.kind === 'persona' ? persona.persona.id : null,
              // A goal made here runs as whatever runs this turn: the chat's agent or setup.
              resolve_chat_agent_id: async () => {
                if (chatRunner.kind === 'saved') {
                  return chatRunner.agent.id;
                }
                const assistant = resolveChatAssistant({
                  tenant_id: requestContext.tenant_id,
                  owner: scheduleOwner,
                  runner: chatRunner,
                  persona: persona?.kind === 'persona' ? persona.persona : undefined,
                  agentStore,
                  scheduleAgentChoices: scheduleAgentChoices({
                    tenant_id: requestContext.tenant_id,
                    modelProviderStore,
                    mcpServerStore,
                    skillStore,
                    sandboxProviderStore,
                    searchProviderPresetNames: deps.mcpCatalog.searchProviderPresetNames(),
                  }),
                });
                return (await assistant.agent()).id;
              },
              logger: deps.logger,
              session_id: session.session_id,
            },
    });

    // First turn only: derive the working title from the first user message. The
    // store never overwrites an existing title.
    const title = session.record.last_turn_id ? undefined : deriveSessionTitle(body.input);

    // Read before the turn exists and only when memory will save the send; a read failure falls back to none.
    const approvedCalls = await approvedToolCalls({ pausedTurn: previousTurn, input: body.input, logger: deps.logger });

    // Turning down held actions ends the turn with no model call. Approving one runs the call,
    // and the model continues with its result.
    const stopAfterToolResponse = await session.answersOnlyDeniedHeldActions({
      previous_turn_id: body.previous_turn_id,
      input: body.input,
    });

    // The reply was already refused as unable to start; do not create it now.
    if (abortController.signal.aborted) {
      await resolver.close().catch((closeError: unknown) => {
        deps.logger.warn('Failed to close turn resources for a reply that could not start', {
          sessionId,
          ...extractErrorLogFields(closeError),
        });
      });
      return couldNotStartResponse(c);
    }

    let turn;
    try {
      turn = await session.createTurn({
        turn_id: turnId,
        input: body.input,
        previous_turn_id: body.previous_turn_id,
        signal: abortController.signal,
        resolver,
        custom: turnCustom,
        update_session_title_if_not_exist: title,
        on_command_execution_started: execution => {
          executionDeadline.extendForRegisteredCommand(execution.timeout_ms);
        },
        command_execution_owner_id: configuration.EXECUTOR_ID,
        stop_after_tool_response: stopAfterToolResponse,
      });
    } catch (error) {
      if (error instanceof SessionStoreNotFoundError) {
        return c.json({ error: { message: error.message } }, 404);
      }
      if (error instanceof SessionStoreConflictError) {
        if (error instanceof StaleApprovalContinuationError) {
          // The tip moved after this request read the session. A double submit or a second tab
          // may already have recorded this exact decision; the handle read above is stale, so
          // classify against a fresh one. A replay never runs the tool again.
          const freshSession = await deps.sessions.get({
            tenant_id: requestContext.tenant_id,
            session_id: sessionId,
          });
          if (freshSession !== undefined) {
            const response = await recordedApprovalResponse({
              session: freshSession,
              previous_turn_id: body.previous_turn_id,
              input: body.input,
            });
            if (response !== undefined) {
              return c.json(response.body, response.status);
            }
          }
        }
        // The store's own text names turn ids; a person reads this one.
        const message = error instanceof PreviousTurnRunningError ? PREVIOUS_TURN_RUNNING_MESSAGE : error.message;
        return c.json({ error: { message, type: 'conflict', code: turnConflictCodeFor(error) } }, 409);
      }
      if (error instanceof AgentHarnessError && !(error instanceof McpConnectionError)) {
        switch (error.code) {
          case 'invalid_file_input':
            return c.json({ error: { message: error.message } }, 400);
          case 'invalid_send_input': {
            // A held action that cannot run is a conflict with what is stored, and says why by code.
            if (error instanceof HeldActionRefusedError) {
              return c.json(
                {
                  error: {
                    message: error.message,
                    type: 'conflict',
                    code: `held_action_${error.reason}` satisfies HeldActionConflictCode,
                  },
                },
                409,
              );
            }
            // A decision the session already recorded is a resubmission, not a bad request:
            // the tool has run (or been denied) once and must not run again. Answer from
            // stored state; only a genuinely unrecorded decision keeps the 422.
            const response = await recordedApprovalResponse({
              session,
              previous_turn_id: body.previous_turn_id,
              input: body.input,
            });
            if (response !== undefined) {
              return c.json(response.body, response.status);
            }
            return c.json({ error: { message: error.message } }, 422);
          }
          case 'agent_sandbox_required':
          case 'tool_name_collision':
            return c.json({ error: { message: error.message } }, 422);
          case 'capability_state_error':
          case 'mcp_connection_failed':
            throw error;
        }
      }
      throw error;
    }

    /**
     * A turn is durable and `running` after createTurn, but inference has not
     * started yet on these paths. Always make it terminal before returning an
     * error so the chat never retains a turn that no executor owns.
     */
    const abandonUnstartedTurn = async (context: string, cause?: unknown): Promise<void> => {
      abortController.abort(CancellationReason.CouldNotStart);
      await resolver.close().catch((closeError: unknown) => {
        deps.logger.error(`Failed to close turn resources after ${context}`, {
          sessionId,
          turnId: turn.id,
          ...extractErrorLogFields(closeError),
        });
      });

      const freezeFailures: unknown[] = [];
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
          // Freezing is idempotent: a response can be lost after the store
          // committed, and retrying returns the existing terminal turn.
          await session.freezeTurn({ turn_id: turn.id, reason: CancellationReason.CouldNotStart });
          return;
        } catch (freezeError) {
          freezeFailures.push(freezeError);
          deps.logger.error(`Failed to end the turn after ${context}`, {
            sessionId,
            turnId: turn.id,
            attempt,
            ...extractErrorLogFields(freezeError),
          });
        }
      }
      throw new AggregateError(
        cause === undefined ? freezeFailures : [cause, ...freezeFailures],
        `${context}; the durable running turn could not be ended`,
        cause === undefined ? undefined : { cause },
      );
    };

    // Chats without persona provenance still recheck the manual selection
    // observed during resolution. Persona-backed turns perform this comparison
    // atomically with their provenance insert below, so a UI choice cannot land
    // between validation and the write that would otherwise supersede it.
    if (persona === undefined) {
      let manualSelectionStillCurrent: boolean;
      try {
        manualSelectionStillCurrent = await deps.personaStore.isManualSessionPersonaCurrent({
          tenant_id: requestContext.tenant_id,
          session_id: sessionId,
          expected_activation_id: latestManualActivation?.id ?? null,
        });
      } catch (error) {
        await abandonUnstartedTurn('persona admission validation failed', error);
        throw error;
      }
      if (!manualSelectionStillCurrent) {
        await abandonUnstartedTurn('persona selection changed during admission');
        return c.json(
          {
            error: {
              message:
                'Persona selection changed while this turn was being admitted. The turn was not started; submit it again.',
              type: 'conflict',
            },
          },
          409,
        );
      }
    }

    if (persona?.kind === 'persona') {
      let personaStillCurrent: boolean;
      try {
        personaStillCurrent = await isTurnPersonaResolutionCurrent({
          resolution: persona,
          personaStore: deps.personaStore,
          tenant_id: requestContext.tenant_id,
          created_by: userRef,
        });
      } catch (error) {
        await abandonUnstartedTurn('persona revision validation failed', error);
        throw error;
      }
      if (!personaStillCurrent) {
        await abandonUnstartedTurn('persona changed during admission');
        return c.json(
          {
            error: {
              message:
                'The selected persona changed while this turn was being admitted. The turn was not started; submit it again.',
              type: 'conflict',
            },
          },
          409,
        );
      }
    }

    // Written after the turn commits, so the log never claims a persona
    // answered a turn that was never created. For semantic and sticky choices,
    // the expected manual activation is compared and the provenance is written
    // under one session lock. A deterministic direct invocation keeps its
    // documented precedence over a concurrent UI choice.
    if (persona !== undefined) {
      let activationRecorded: boolean;
      try {
        const activation = {
          tenant_id: requestContext.tenant_id,
          id: ulid().toLowerCase(),
          session_id: sessionId,
          turn_id: turn.id,
          persona_id: persona.kind === 'persona' ? persona.persona.id : null,
          persona_name: persona.kind === 'persona' ? persona.persona.display_name : null,
          model_name: persona.kind === 'persona' ? persona.persona.model_name : null,
          source: persona.source,
        };
        // A no-op switch (the invocation named the already-active identity, or an ambiguous
        // request failed closed onto the already-active default) changes no state, so the
        // activation log records nothing while the turn still runs under that identity.
        if (persona.skipActivationWrite === true) {
          activationRecorded = true;
        } else if (persona.selection === 'direct') {
          await deps.personaStore.recordPersonaActivation(activation);
          activationRecorded = true;
        } else {
          activationRecorded =
            (await deps.personaStore.recordPersonaActivationIfManualCurrent({
              ...activation,
              expected_activation_id: latestManualActivation?.id ?? null,
            })) !== undefined;
        }
      } catch (error) {
        // The turn is durable and `running` by now, and nothing has begun
        // draining it: the generator that would write its terminal state has
        // not been started and never will be on this path. Reporting the
        // failure without ending it would leave the chat holding a turn no
        // runner owns. So the request still fails, but it fails with the turn
        // in a terminal state and the session able to take its next one.
        deps.logger.error('Persona provenance write failed; ending the turn it belongs to', {
          sessionId,
          turnId: turn.id,
          personaId: persona.kind === 'persona' ? persona.persona.id : null,
          ...extractErrorLogFields(error),
        });
        await abandonUnstartedTurn('persona provenance write failed', error);
        throw error;
      }
      if (!activationRecorded) {
        await abandonUnstartedTurn('persona selection changed during admission');
        return c.json(
          {
            error: {
              message:
                'Persona selection changed while this turn was being admitted. The turn was not started; submit it again.',
              type: 'conflict',
            },
          },
          409,
        );
      }
    }

    // A message typed in the app's Telegram chat is copied to Telegram with its answer.
    if (deps.telegramStore !== undefined) {
      await queueAppTurnForTelegram({
        store: deps.telegramStore,
        session: session.record,
        subjectId: requestContext.subject.id,
        turnId: turn.id,
        logger: deps.logger,
      });
    }

    const createdTurn = turn;
    return {
      abandon: () => abandonUnstartedTurn('the reply could not start in time'),
      run: async () => {
        await armTurnExecution({ turnDrains: deps.turnDrains, sessionId, logger: deps.logger });

        const trackedStream = deps.activeTurns.track({
          sessionId,
          turnId: createdTurn.id,
          abortController,
          stream: createdTurn.stream(),
          admission,
        });

        // Held for the whole turn; the stream's sequence counter dies with it.
        const turnEventStream = deps.eventSubscriptions.get(
          turnStreamId(requestContext.tenant_id, sessionId, createdTurn.id),
        );
        await startBound.whenExpired(() =>
          endTurnThatCouldNotStart({
            sessionStore: deps.sessionStore,
            activeTurns: deps.activeTurns,
            turn: createdTurn,
            turnEventStream,
            sessionId,
          }),
        );
        // A first turn that set a working title also carries the context for the
        // subject-title step its follow-up starts. The resolver never throws, so
        // this cannot fail a turn that has already been created. An incognito
        // chat skips the step: its first exchange never goes to a model to be named.
        const chatTitle =
          title === undefined || sessionKeepsNothing({ session: session.record })
            ? undefined
            : await resolveChatTitleContext({
                tenantId: requestContext.tenant_id,
                sessionId,
                sessionAgent: session.record.agent,
                personaModelName: persona?.kind === 'persona' ? persona.persona.model_name : undefined,
                agentStore,
                modelProviderStore,
                globalSettingsStore: deps.globalSettingsStore,
                tokenFactoryBudget: deps.tokenFactoryBudget,
                sessionStore: deps.sessionStore,
                derivedTitle: title,
                userText: extractUserMessageText(body.input),
                titlePrefix: '',
                logger: deps.logger,
                modelPrivacyStore: deps.modelPrivacyStore,
              });
        const drainInput = {
          trackedStream,
          turnEventStream,
          sessionId,
          turnId: createdTurn.id,
          executionDeadline,
          startBound,
          logger: deps.logger,
          turnDrains: deps.turnDrains,
          modelUsage: { ledger: modelUsage, eventStore: deps.sessionStore },
          answerMark: { sessionStore: deps.sessionStore, tenantId: requestContext.tenant_id },
          chatTitle,
          privateChat: privateChatDrainMember({ session, sessionStore: deps.sessionStore }),
          memory: {
            client: memoryClient,
            session: session.record,
            userText: extractUserMessageText(body.input),
            attachedFiles: inputAttachesFiles(body.input ?? []),
            chatHasReadContent: () => chatSawOutsideText(resolver.webSearchTurn),
            chatWrotePages: () => resolver.chatWrotePages,
            timeZone,
            // Resolved once on the create-turn path above; absent means verbatim.
            summarize: memorySummarize,
            outcomeLog: {
              personaName: vaultScope?.personaName ?? 'shared',
              personaStore: deps.personaStore,
              tenantId: requestContext.tenant_id,
            },
          },
          profileLearning,
          approvedCalls,
          chatSearch:
            deps.chatSearchIndexer === undefined
              ? undefined
              : {
                  indexer: deps.chatSearchIndexer,
                  tenantId: requestContext.tenant_id,
                  createdBy: session.record.created_by_subject.subject_id,
                },
          artifacts: {
            turnArtifactStore: deps.turnArtifactStore,
            sandboxProviderStore,
            sandboxProviderResolver: deps.sandboxProviderResolver ?? resolveSandboxProvider,
            sessions: deps.sessions,
            tenantId: requestContext.tenant_id,
          },
        };

        // From here the drain ends both clocks.
        handOffToDrain();

        // Non-stream: same unawaited drain scheduling as Hono streamSSE's run(cb).
        // Wait until the first dual-write (turn.created) so immediate subscribeToTurn
        // cannot 412 before the resumable stream exists.
        if (!body.stream) {
          const { promise: firstEventDualWritten, resolve: markFirstEventDualWritten } =
            Promise.withResolvers<undefined>();
          void drainTurnEvents({
            ...drainInput,
            onEvent: () => {
              markFirstEventDualWritten(undefined);
              return Promise.resolve();
            },
          }).finally(() => {
            markFirstEventDualWritten(undefined);
          });
          await firstEventDualWritten;
          return c.json({ data: toWireTurn(createdTurn.record) }, 200);
        }

        // Stream: same engine; a hung SSE write is timed out so drain/dual-write continue.
        let writesStopped = false;
        return streamSSE(c, async stream => {
          stream.onAbort(() => {
            // Our own abort after a failed write already logged why; only a client leaving is news here.
            if (!writesStopped) {
              writesStopped = true;
              deps.logger.info('Create-turn SSE client disconnected, continuing drain without writing', {
                sessionId,
                turnId: drainInput.turnId,
              });
            }
          });
          await drainTurnEvents({
            ...drainInput,
            onEvent: async (event, sequenceNumber) => {
              if (stream.closed || stream.aborted || writesStopped) {
                return;
              }
              try {
                await withTimeout(
                  stream.writeSSE(turnEventSsePayload(event, sequenceNumber)),
                  configuration.TURN_SSE_STREAM_WRITE_TIMEOUT_MS,
                );
              } catch (error) {
                writesStopped = true;
                deps.logger.error(
                  error instanceof PromiseTimeoutError ? 'SSE stream write timed out' : 'SSE stream write error',
                  { ...extractErrorLogFields(error), sessionId, turnId: drainInput.turnId },
                );
                // End the response now, not when the turn finishes: a client that stops reading
                // sees the stream close and reconnects through the subscribe route.
                stream.abort();
              }
            },
          });
          await stream.close();
        });
      },
    };
  };

  const executeAcceptedTurn = async (
    c: Parameters<RouteHandler<typeof createAndExecuteTurnRoute>>[0],
    accepted: AcceptedTurn,
  ) => {
    const setup = await raceTurnSetup({
      signal: accepted.abortController.signal,
      setup: () => prepareChatTurn(c, accepted),
      discard: async prepared => {
        if (!(prepared instanceof Response)) {
          await prepared.abandon();
        }
      },
      logger: deps.logger,
      sessionId: c.req.valid('param').session_id,
    });
    if (setup.status === 'could_not_start') {
      return couldNotStartResponse(c);
    }
    return setup.value instanceof Response ? setup.value : setup.value.run();
  };

  // From arrival the turn is registered, so a Cancel that comes before it exists still stops it, and
  // its clocks run, so it is bounded from the moment it is accepted.
  const createAndExecuteTurnHandler: RouteHandler<typeof createAndExecuteTurnRoute> = async c => {
    const sessionId = c.req.valid('param').session_id;
    const admission = deps.activeTurns.admit({ sessionId });
    const clocks = startTurnClocks({ sessionId, logger: deps.logger });
    const ownership = { drainOwnsClocks: false };
    try {
      return await executeAcceptedTurn(c, {
        ...clocks,
        admission,
        handOffToDrain: () => {
          ownership.drainOwnsClocks = true;
        },
      });
    } finally {
      admission.release();
      if (!ownership.drainOwnsClocks) {
        clocks.executionDeadline.dispose();
        clocks.startBound.dispose();
      }
    }
  };

  const subscribeTurnHandler: RouteHandler<typeof subscribeTurnRoute> = async c => {
    const { session_id: sessionId, turn_id: turnId } = c.req.valid('param');
    const query = c.req.valid('query');
    const afterSequenceNumber = resolveAfterSequenceNumber(c, query.after_sequence_number);
    const requestContext = deps.resolveRequestContext(c);

    const session = await deps.sessions.get({
      tenant_id: requestContext.tenant_id,
      session_id: sessionId,
    });
    if (!session) {
      return c.json({ error: { message: `Session not found: ${sessionId}` } }, 404);
    }
    if (
      !(await canReadSession({
        store: deps.resolveAgentStore(c),
        context: requestContext,
        authorizer: deps.authorizer,
        record: session.record,
      }))
    ) {
      return c.json({ error: { message: FORBIDDEN_SESSION_ACCESS } }, 403);
    }
    const turn = await session.getTurn(turnId);
    if (!turn) {
      return c.json({ error: { message: `Turn not found: ${turnId}` } }, 404);
    }

    const turnEventStream = deps.eventSubscriptions.get(turnStreamId(requestContext.tenant_id, sessionId, turnId));

    // Admission check before SSE headers are sent, so it can still map to HTTP 412.
    try {
      await turnEventStream.assertSubscribable();
    } catch (error) {
      if (error instanceof StreamGoneError) {
        throw new HTTPException(412, { message: error.message, cause: error });
      }
      throw error;
    }

    // One lifecycle controller: server-side timeout, client disconnect, and
    // normal teardown all abort it, which ends poll even while it is parked
    // waiting for events.
    const subscribeAbort = new AbortController();
    const timeoutMs = configuration.TURN_SUBSCRIBE_TIMEOUT_MS;
    const timeoutHandler = setTimeout(() => {
      deps.logger.info('Subscribe turn stream server-side timeout reached, closing stream', {
        sessionId,
        turnId,
        afterSequenceNumber,
        timeoutMs,
      });
      subscribeAbort.abort(new Error('subscribe-timeout'));
    }, timeoutMs);

    return streamSSE(c, async stream => {
      stream.onAbort(() => {
        subscribeAbort.abort(new Error('client-disconnected'));
      });

      const generator = turnEventStream.poll(afterSequenceNumber, { signal: subscribeAbort.signal });
      try {
        for await (const { sequence_number: sequenceNumber, ...event } of generator) {
          await stream.writeSSE(turnEventSsePayload(event, sequenceNumber));
          if (event.type === EventType.TURN_DONE) {
            break;
          }
        }
      } catch (error) {
        if (!subscribeAbort.signal.aborted) {
          deps.logger.error('Unexpected error in turn subscribe SSE loop', extractErrorLogFields(error));
        }
      } finally {
        clearTimeout(timeoutHandler);
        // Poll loops forever by design; aborting releases a parked generator
        // immediately so the return() below settles right away.
        subscribeAbort.abort();
        await generator.return(undefined);
        await stream.close();
      }
    });
  };

  const router = new OpenAPIHono();
  router.openapi(createAndExecuteTurnRoute, createAndExecuteTurnHandler);
  router.openapi(listTurnsRoute, listTurnsHandler);
  router.openapi(getTurnRoute, getTurnHandler);
  router.openapi(downloadSandboxFileRoute, downloadSandboxFileHandler);
  router.openapi(listTurnArtifactsRoute, listTurnArtifactsHandler);
  router.openapi(listTurnEventsRoute, listTurnEventsHandler);
  router.openapi(subscribeTurnRoute, subscribeTurnHandler);
  return router;
}
