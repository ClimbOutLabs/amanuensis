import type { ChatCompletionContentPart, ChatCompletionMessageParam, ChatCompletionTool } from 'openai/resources/chat';
import type { Logger } from 'winston';
import { createDocumentExtractionBudget, type DocumentFileProgress } from '../../documents/documentExtraction';
import { CALDAV_SERVER_NAME } from '../calendar/caldav/toolContract';
import type { AgentCapability, CapabilityState, UntrustedTextScreen } from '../capabilities/AgentCapability';
import type {
  AgentContextProcessorOutput,
  AgentContextProcessorOverwriteContext,
  AgentThreadExecutionContext,
  PostToolCallAgentContextProcessor,
  PreLLMAgentContextProcessor,
  PreLLMEphemeralAgentContextProcessor,
  PreSendContextProcessor,
} from '../capabilities/AgentContextProcessor';
import { ASK_USER_QUESTION_TOOL_NAME } from '../capabilities/builtins/AskUserQuestion';
import { extractDocumentsFromSandbox } from '../capabilities/builtins/DocumentTools';
import { SUB_AGENT_IDENTITY } from '../capabilities/builtins/DynamicSubAgents';
import { TOKEN_BUDGET_SAFETY_MARGIN } from '../capabilities/builtins/tokenBudgetConstants';
import type { ToolResponseProcessor } from '../capabilities/ToolResponseProcessor';
import { mailRecipientsNotListed } from '../email/mailConnector/recipientList';
import {
  NEW_RECIPIENT_ACCOUNT_SWITCHED,
  NEW_RECIPIENT_REFUSED,
  SEND_LIST_STILL_UPDATING,
} from '../email/mailConnector/sendListApproval';
import { MAIL_ACCOUNT_ARGUMENT, MAIL_CONNECTOR_NAME } from '../email/mailConnector/toolContract';
import {
  AgentHarnessError,
  InvalidAgentSendInputError,
  McpConnectionError,
  McpRedirectRefusedError,
  ToolPolicyBlockedError,
  ToolPreDispatchError,
} from '../errors';
import type { RegisteredPassthroughEvent } from '../events/PassthroughEvents';
import {
  createToolResponseV2,
  EventType,
  newEventId,
  type AgentApprovalDecisionMessage,
  type AgentInfo,
  type AgentOutputEvent,
  type AgentParent,
  type ApprovalDecision,
  type ContextCompactionEvent,
  type ContextCompactionStartedEvent,
  type DocumentIngestionEvent,
  type MCPInitializeEvent,
  type MCPServerInitInfo,
  type ModelMessageDeltaEvent,
  type ModelMessageEvent,
  type ModelMessageUsage,
  type SandboxCreatedEvent,
  type ThreadOverwriteContextEvent,
  type ToolApprovalRequiredEvent,
  type ToolExecutionStartedEvent,
  type ToolResponseEventV2,
  type ToolResponseRequiredEvent,
  type ToolResultDisposition,
  type UserToolApprovalMessage,
  type UserToolResponseMessage,
} from '../events/schema';
import { InstructionBuilder, rootAgentIdentity } from '../InstructionBuilder';
import type { LLMCreateParamsStreaming } from '../llm/ILLM';
import {
  UNKNOWN_TOOL_NAME,
  type CompletionUsage,
  type ExtendedChatCompletionChunk,
  type FinishReason,
  type InternalEnrichedAssistantMessage,
  type InternalEnrichedToolCall,
  type InternalToolCallInfo,
  type LLMToolMessage,
  type LLMUserMessage,
  type RawAssistantMessage,
  type RawAssistantMessageWithUsage,
  type RawToolCall,
  type RegisteredCommandExecution,
  type ThinkingBlock,
} from '../llm/LLMTypes';
import { resolveMaxOutputTokens } from '../llm/maxOutputTokens';
import { ModelUnreachableError } from '../llm/modelUnreachable';
import { buildModelWaitingEvent } from '../llm/modelWaitingEvent';
import { describeTurnFailure } from '../llm/plainFailureMessages';
import { noticeAfter, REPEAT_STOP_NOTE, TOOL_MARKUP_NOTICE, UNBACKED_CLAIM_NOTES } from '../llm/replyNotices';
import { toOpenAIResponseFormat } from '../llm/responseFormat';
import {
  DEFAULT_MODEL_TOOL_CALL_IDLE_TIMEOUT_MS,
  streamDeadlineDetailsOf,
  type StreamDeadlineDetails,
} from '../llm/streamDeadline';
import { toOpenAIChatMessage } from '../llm/toOpenAIChatMessage';
import { estimateTokensForString, PICTURE_TOKEN_ESTIMATE } from '../llm/usage';
import {
  isContextLengthError,
  isRetryableProviderError,
  ModelOutputRepetitionError,
  ModelStreamFault,
} from '../llm/VercelAILLM';
import {
  allowsChatApproval,
  allowsToolGrant,
  approvalGrantKey,
  awaitsApproval,
  chatGrantScope,
  chatRefusalKey,
  effectiveApprovalDecisions,
  effectiveToolAdmissions,
  mapsCardTakesLastingAnswer,
} from '../mcp/approvalGrant';
import { convertMCPServersToTools, type ConvertToolsResult, type MappedMCPTool } from '../mcp/convertMCPServers';
import {
  cloneToolCallMemoState,
  createToolCallMemoState,
  EMPTY_INSPECTION_NUDGE_AT,
  EMPTY_INSPECTION_STOP_AT,
  executeToolCalls,
  FAILED_BATCH_NUDGE_AT,
  FAILED_BATCH_STOP_AT,
  IDENTICAL_CALL_NUDGE_AT,
  IDENTICAL_CALL_STOP_AT,
  IDENTICAL_MOVE_STOP_AT,
  isReadOnlyCall,
  MAX_GRANTED_READ_CALLS_PER_TURN,
  MAX_TOOL_MARKUP_RETRIES_PER_TURN,
  MAX_WRITE_CALLS_PER_TURN,
  NO_PROGRESS_NUDGE_AT,
  NO_PROGRESS_STOP_AT,
  POLICY_BLOCKED_NUDGE_AT,
  POLICY_BLOCKED_STOP_AT,
  prepareSideEffectToolCalls,
  REPEAT_LIMIT_OTHER_TOOLS,
  REPEAT_LIMIT_READ_TOOLS,
  selectRepeatedActionStopMessage,
  shouldStopAfterMemoizedReplay,
  toolCallSignature,
  toToolCallMemoSnapshot,
  type PendingHostNote,
  type PendingHostNoteKind,
  type ToolCallMemoState,
  type ToolCallResult,
  type TurnToolCallLedger,
} from '../mcp/executeToolCalls';
import { isGithubFileRead } from '../mcp/githubFileContents';
import type { IToolSet, MCPAuthRequired } from '../mcp/IMCPServer';
import { transportFailureDetail } from '../mcp/remoteMcpClient';
import { stampSentinelDecision } from '../mcp/ToolSet';
import type { SentinelHostContext } from '../permissions';
import {
  approvalCardForGatedCall,
  classifyHostToolCall,
  requiresNetwork,
  toDispatchSentinelContext,
} from '../permissions';
import { isExpiredApproval } from '../permissions/approvalExpiry';
import type { ConnectorBinding } from '../permissions/approvalTokens';
import { approvalTokenExpiry } from '../permissions/approvalTokens';
import { recordHeldActionAudit, recordNotPreparedRefusals } from '../permissions/audit';
import { isAmanBrowserCall } from '../permissions/browserToolNames';
import { isChangeRequestReason } from '../permissions/changeRequest';
import { isHostVouchedReadReason } from '../permissions/connectorTrust';
import {
  checkHeldReplay,
  HELD_ACTION_CAP,
  HELD_DENIED_NOTE,
  HELD_REASON_CODE,
  HELD_RESULT_TEXT,
  HeldActionRefusedError,
  heldActionsNote,
  holdApprovalCalls,
  isBrowserEdit,
  type NotSavedReason,
} from '../permissions/heldActions';
import { buildSkillNetworkCard, skillNetworkAnswerFor } from '../permissions/skillNetworkCards';
import type { Tier, Tier3Card, Tier3SkillNetwork } from '../permissions/tier';
import type { ToolGrantKey } from '../permissions/toolGrants';
import { assistantDisplayName } from '../personas/assistantName';
import {
  SANDBOX_EXEC_TOOL_NAME,
  SANDBOX_MCP_SERVER_ID,
  SANDBOX_RUN_CODE_TOOL_NAME,
  type Sandbox,
  type SandboxInfo,
} from '../sandbox/Sandbox';
import { spaceClosingLine, spaceWriteSavedNothing, spaceWritesThisTurn } from '../spaces/turnSpaceWrites';
import type { AgentTracing } from '../tracing/AgentTracing';
import { awaitWithAbort, onSignalAbort, throwIfSignalAborted } from '../util/abort';
import { weekdayNameOf } from '../util/calendarDay';
import { resolveLocalTime } from '../util/clientTimezone';
import { describeUnknownError, extractErrorLogFields } from '../util/errorLogFields';
import type { AbnormalHandoff, AbnormalHandoffCause, AbnormalHandoffEvidence } from './AbnormalHandoff';
import type { AgentDefinition } from './AgentDefinition';
import type {
  AgentThreadConstructorInput,
  AgentThreadRuntimeSendBatch,
  AgentThreadRuntimeSendInput,
  AgentThreadSnapshot,
} from './AgentThread.types';
import {
  InternalEventType,
  type AgentThreadAppendContext,
  type AgentThreadEvent,
  type ContextMessage,
  type InternalCapabilityStateEvent,
  type InternalMCPAuthRequiredEvent,
  type InternalThreadDoneEvent,
  type SubAgentCompletionMarker,
} from './AgentThread.types';
import {
  currentContextUsageFromCompletion,
  getEmptyCurrentContextUsage,
  mergeCurrentContextUsage,
  type CurrentContextUsage,
} from './contextUsage';
import {
  ABILITY_BOUNDARIES_PROMPT,
  approvalDecisionBinding,
  assistantMessageContentToStringForSubAgent,
  CALENDAR_PASSWORD_PROMPT,
  CHECK_BEFORE_ASKING_PROMPT,
  createSourceDiscoveryContract,
  createSourceOffPrompt,
  DEMO_EMAIL_PROMPT,
  EMAIL_PASSWORD_PROMPT,
  EMPTY_ANSWER_NUDGE_MESSAGE,
  emptyInspectionNudgeMessage,
  estimateTokensForChatMessageContent,
  estimateTokensForContextMessages,
  failedBatchNudgeMessage,
  findHeldToolCalls,
  findUndecidedHeldToolCalls,
  GROUNDING_NUDGE_MESSAGE,
  hasCalledRetrievalTool,
  hasRetrievalTool,
  hasSentEmptyAnswerNudgeThisTurn,
  hasSentHostNoteThisTurn,
  identicalCallNudgeMessage,
  INTERNAL_SYSTEM_PROMPT,
  internalSystemMessage,
  internalSystemTag,
  isApprovalDecisionMessage,
  isClientSideToolResponseMessage,
  isFreshnessQuestion,
  isInputUserMessage,
  isInternalSystemMessage,
  isLLMContextMessage,
  isLLMToolMessage,
  lastUserMessageText,
  makeUnknownToolInfo,
  NO_SANDBOX_PROMPT,
  NO_TASK_NO_TOOLS_PROMPT,
  noProgressNudgeMessage,
  personMessageIndex,
  pictureCount,
  PLAIN_SPEECH_PROMPT,
  policyBlockedNudgeMessage,
  remapToolCallIdSet,
  removedToolKey,
  SANDBOX_OFF_PROMPT,
  scanApprovalDecisions,
  toEnrichedToolCall,
  toToolCallInfo,
  UNTRUSTED_TOOL_OUTPUT_PROMPT,
  WEB_IMAGES_PROMPT,
  withHostUniqueToolCallIds,
  withoutEarlierThinking,
} from './contextUtils';
import { CALL_TOOL_NAME, DeferredTool, tryParseCallToolWrapper, tryUnwrapCallToolInput } from './DeferredTool';
import {
  exactPresentationSucceeded,
  ExactSourceValues,
  type ExactContextPresentation,
  type ExactContextResult,
} from './ExactSourceValues';
import { applyHostToolCallPolicy, type HostToolCallPolicy, type HostToolCallPolicyLogger } from './HostToolCallPolicy';
import {
  createEmptyAgentThreadMetrics,
  recordToolCallResult,
  updateMetricsFromUsage,
  type AgentThreadMetrics,
} from './metrics';
import {
  collectKnownEventIds,
  guardModelReply,
  LENGTH_CUT_OFF_MESSAGE,
  MAX_TOOL_CALLS_PER_REPLY,
  REPLY_CALL_NOT_RUN_OWNER_MESSAGE,
  TOO_MANY_TOOL_CALLS_MESSAGE,
  type ReplyGuardSandboxToolNames,
} from './modelReplyGuard';
import {
  getClosableOpenToolCallOutcomes,
  getClosableOpenToolCalls,
  OpenToolCallCloser,
  unknownOutcomeCloseout,
  type ClosableToolOutcome,
} from './OpenToolCallCloser';
import {
  BLOCKED_CALLS_PARENT_MESSAGE,
  blockedCallsStopMessage,
  browserPageSeen,
  changesSeenBy,
  changesState,
  countsTowardGrantedReadBudget,
  countsTowardWriteCap,
  findUnbackedClaim,
  GRANTED_READ_CAP_BLOCKED_RESULT,
  GRANTED_READ_CAP_OWNER_MESSAGE,
  GRANTED_READ_CAP_STOP_MESSAGE,
  isSandboxFileEditTool,
  OUTSIDE_ACTION_RETRY_RESULT,
  REPEATED_ACTION_OWNER_MESSAGE,
  REPEATED_ACTION_RESULT,
  repetitionStopMessage,
  stepKindsOf,
  TOOL_MARKUP_RETRY_MESSAGE,
  WRITE_CAP_BLOCKED_RESULT,
  WRITE_CAP_OWNER_MESSAGE,
  WRITE_CAP_STOP_MESSAGE,
  type UnbackedClaimKind,
} from './replyActionChecks';
import {
  clearUnfinished,
  connectorUnreachableText,
  EMPTY_AFTER_TOOLS_MESSAGE,
  progressRefundFor,
  recordUnfinished,
  REMOVED_TOOL_RESULT,
  REMOVED_TOOL_STREAK_MESSAGE,
  REMOVED_TOOL_STREAK_STOP_AT,
  removedToolMessage,
  replyStepBudgetFor,
  retryIsDue,
  settleRetry,
  STEP_BUDGET_SPENT_AFTER_SPACE_WRITE_MESSAGE,
  STEP_BUDGET_SPENT_MESSAGE,
  stepBudgetFor,
  toolResultKind,
  unfinishedKindFor,
  unfinishedNotice,
  withoutUnfinishedNotices,
  type ForcedAnswer,
  type ToolResultKind,
  type UnfinishedKind,
} from './replyBudget';
import { messageAsksForJson, repairToolResultDump, turnToolResultShapes } from './replyToolDumpRepair';
import { silentTurnEndLine, turnToolRuns } from './silentTurnEnd';
import {
  admitToolCallsForBudget,
  cloneTaskState,
  createTaskState,
  matchesBudgetedTool,
  noteExecutedToolCalls,
  recordTaskFinding,
  renderTaskStateBlock,
  syncTaskPhase,
  taskStateFromSnapshot,
  toTaskStateSnapshot,
  type TaskState,
} from './taskState';
import { TaskStateToolSet } from './TaskStateToolSet';
import { TOOL_BUNDLE_NAMES, type ToolBundleName } from './toolBundleCatalog';
import { ToolBundles } from './ToolBundles';
import {
  buildIngestedDocumentTextPart,
  buildIngestionCancelledNote,
  buildIngestionUnavailableNote,
  isEmptyMessageContent,
  processAgentUserInput,
  type AgentInputUserMessage,
  type DocumentIngestionProgress,
  type StagedDocumentFile,
  type TextContentPart,
} from './UserInputMessage';

const DEFAULT_ITERATION_LIMIT = 25;
const INSPECTION_WARNING_LIMIT = 8;
// Hard stop, not a nudge: once discovery reaches this many pre-edit inspection calls in one
// turn with no structured edit yet observed, the turn ends instead of leaning on the model to
// notice INSPECTION_WARNING_LIMIT's nudge (see nextToolCallMemo.inspectionCallsBeforeEdit
// below). Kept well above the nudge so the model has room to act on the warning first; a run
// that ignores it and keeps searching is a loop, not a slow investigation.
const INSPECTION_STOP_LIMIT = 30;
const ASYNC_ITERATOR_ABORTED = Symbol('async-iterator-aborted');

/**
 * Default bound on waiting for a model call's first output, on every step including the one after a
 * tool result. Ninety seconds: past it a person has long stopped waiting, and the steps already done
 * are kept, so trying again costs little.
 */
export const DEFAULT_MODEL_FIRST_RESPONSE_TIMEOUT_MS = 90_000;

/** Default bound on silence between a model's chunks once it has started answering. */
export const DEFAULT_MODEL_IDLE_TIMEOUT_MS = 60_000;

/** Shown when a model call goes silent; the steps done so far are kept. */
export const MODEL_STOPPED_ANSWERING_MESSAGE =
  'The model stopped answering, so this reply stopped. Send your message again to retry.';

/**
 * Waits before each retry of the forced answer when the model service says to try again later.
 * The forced answer is the reply's last step, so a lost call there loses everything the turn
 * gathered; two short waits cover a brief provider hiccup without holding the turn open long.
 */
export const FORCED_ANSWER_RETRY_BACKOFF_MS: readonly number[] = [2_000, 5_000];

/** Shown when the model service kept refusing the forced answer; the steps already done are kept. */
export const MODEL_SERVICE_UNAVAILABLE_MESSAGE =
  'The model service did not answer after three tries, so this reply stopped. Wait a minute, then send your message again or run the task again.';

/** Shown when a turn stops at its step limit; the steps already done stay done. */
export const ITERATION_LIMIT_MESSAGE =
  'This reply stopped because it took too many steps. Nothing further was done. Ask again, or split your request into smaller parts.';

/**
 * Default bound on the pre-LLM context processor phase producing progress before
 * failing the turn visibly. Five minutes: generous for compaction on large contexts,
 * tight enough that a processor that accepted the hook and went silent never leaves
 * a turn hanging for hours.
 */
export const DEFAULT_PRE_LLM_PROCESSORS_TIMEOUT_MS = 300_000;

/**
 * Default bound on the sandbox repository refresh before a model call. Thirty
 * seconds: the refresh is an optimization for prompt accuracy, not critical path;
 * a hung refresh must not hang the turn.
 */
export const DEFAULT_SANDBOX_REFRESH_TIMEOUT_MS = 30_000;

/**
 * Last-resort ceiling on the assembled model request's text. Input-time guards bound each user
 * message; this is the backstop for the whole assembly. 4M characters (~1M tokens) sits well
 * above any legitimate request and far below a provider-hanging one.
 */
const MAX_MODEL_REQUEST_CHARS = 4_000_000;
const MODEL_STREAM_SILENT = Symbol('model-stream-silent');

/** Human duration for a watchdog timeout in a user-facing error, e.g. "5 minutes", "90 seconds". */
/**
 * An approval that names no account sends from the account its card showed, so an answer from a
 * place that cannot pick (Telegram, a plain Approve) never goes from a different account than the
 * one the person saw, even if the default changed or the persona cannot use the default.
 */
function withShownMailAccount(input: {
  decision: ApprovalDecision;
  card: Tier3Card | null | undefined;
}): ApprovalDecision {
  const { decision, card } = input;
  const shown = card?.mail_from;
  if (decision.status !== 'allow' || decision.from_account !== undefined || typeof shown !== 'string' || shown === '') {
    return decision;
  }
  return { ...decision, from_account: shown };
}

function describeTimeout(timeoutMs: number): string {
  if (timeoutMs < 60_000) {
    const seconds = Math.max(1, Math.round(timeoutMs / 1000));
    return `${String(seconds)} second${seconds === 1 ? '' : 's'}`;
  }
  const minutes = Math.max(1, Math.round(timeoutMs / 60_000));
  return `${String(minutes)} minute${minutes === 1 ? '' : 's'}`;
}

const OPERATION_TIMEOUT = Symbol('operation-timeout');

/**
 * Awaits an operation with a bounded timeout. If the operation settles first, its
 * outcome (value or rejection) is used. If the timeout fires first, returns
 * OPERATION_TIMEOUT; the operation's late settlement is ignored. Late rejections
 * are swallowed to avoid unhandled-rejection noise — the caller has already chosen
 * to proceed without the result.
 */
function awaitWithTimeout<T>(operation: Promise<T>, timeoutMs: number): Promise<T | typeof OPERATION_TIMEOUT> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      resolve(OPERATION_TIMEOUT);
    }, timeoutMs);
    operation.then(
      value => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/** Thrown when a request is still over the model's size limits after compaction. */
class RequestOverLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RequestOverLimitError';
  }
}

// What the person sees when the chat stays too long for the model even after shortening.
const CHAT_TOO_LONG_MESSAGE = 'The chat is too long for this model. Start a new chat or use a different model.';

/**
 * Thrown when an async producer stalls without yielding for longer than its
 * no-progress bound. Carries no producer internals; the message is user-facing.
 */
export class NoProgressTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NoProgressTimeoutError';
  }
}

/**
 * Drains an async iterable with a no-progress watchdog. Each yielded item resets the
 * timer; if no item arrives within timeoutMs, the iterator is asked to close
 * (best-effort, never awaited — a hung producer must not strand the consumer a
 * second time) and the drain rejects with NoProgressTimeoutError.
 */
async function* drainWithNoProgressTimeout<T>(
  iterable: AsyncIterable<T>,
  timeoutMs: number,
  timeoutMessage: string,
): AsyncGenerator<T, void, unknown> {
  const iterator = iterable[Symbol.asyncIterator]();
  try {
    for (;;) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let result: IteratorResult<T, unknown>;
      try {
        result = await Promise.race([
          iterator.next(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              reject(new NoProgressTimeoutError(timeoutMessage));
            }, timeoutMs);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
      if (result.done) {
        return;
      }
      yield result.value;
    }
  } finally {
    // Best-effort close; never await a hung iterator during cleanup.
    void Promise.resolve(iterator.return?.()).catch(() => undefined);
  }
}

/**
 * Waits for the next model chunk under a silence bound: the first-token bound before any chunk, the
 * idle bound after. The race does not depend on the provider honouring an abort, so a request that
 * was accepted and then went quiet (on any provider, on any step) cannot hold the turn open. On
 * expiry the stream is asked to close, never awaited, and the caller ends the step.
 */
function nextModelChunkWithin<T, TReturn>(input: {
  iterator: AsyncIterator<T, TReturn, unknown>;
  signal: AbortSignal | undefined;
  requestClose: () => void;
  timeoutMs: number;
}): Promise<IteratorResult<T, TReturn> | typeof ASYNC_ITERATOR_ABORTED | typeof MODEL_STREAM_SILENT> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      input.requestClose();
      resolve(MODEL_STREAM_SILENT);
    }, input.timeoutMs);
    nextAbortableIteratorResult(input).then(
      result => {
        clearTimeout(timer);
        resolve(result);
      },
      (error: unknown) => {
        clearTimeout(timer);
        // nextAbortableIteratorResult already normalises non-Error rejections; forward as-is.
        reject(error instanceof Error ? error : new Error(describeUnknownError(error), { cause: error }));
      },
    );
  });
}

/**
 * The model client's own stream deadline (see VercelAILLM) fired: the same silence, seen from the
 * transport. Matched by name, on the error or the error it wraps, because a DOMException from
 * another realm is not an `instanceof Error`.
 */
function isModelStreamDeadline(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 3 && typeof current === 'object' && current !== null; depth += 1) {
    if (Reflect.get(current, 'name') === 'TimeoutError') {
      return true;
    }
    current = Reflect.get(current, 'cause');
  }
  return false;
}

function mechanicalHandoffEvidence(): AbnormalHandoffEvidence {
  return {
    repository: null,
    verification_receipt: {
      status: 'not_available',
      command: null,
      branch: null,
      head_sha: null,
      state_sha256: null,
    },
  };
}

/** Longest error text kept on a tool call log line: enough to hold a refusal, short enough to scan. */
export const TOOL_CALL_LOG_ERROR_MAX_LENGTH = 300;

/**
 * The error text for a failed tool call's log line: what the tool answered, or the guidance
 * recorded with the result when the answer carries no error text of its own. Argument and
 * result bodies are never logged; only this error text, cut to
 * {@link TOOL_CALL_LOG_ERROR_MAX_LENGTH}. When a screen or an output transform replaced what
 * the model saw, the model-facing text is used, never the original provider bytes.
 */
export function toolCallOutcomeErrorText(result: ToolCallResult): string | undefined {
  if (result.disposition === 'executed_ok') {
    return undefined;
  }
  const content =
    result.screen === undefined && result.outputTransform === undefined ? result.rawContent : result.message.content;
  const text = errorTextFromToolContent(content) ?? result.remediation?.message;
  return text === undefined ? undefined : text.slice(0, TOOL_CALL_LOG_ERROR_MAX_LENGTH);
}

function errorTextFromToolContent(content: string): string | undefined {
  const trimmed = content.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return trimmed;
  }
  if (typeof parsed === 'string') {
    return parsed;
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return undefined;
  }
  const error: unknown = Reflect.get(parsed, 'error');
  if (typeof error === 'string' && error.length > 0) {
    return error;
  }
  const message: unknown = Reflect.get(parsed, 'message');
  if (typeof message === 'string' && message.length > 0) {
    return message;
  }
  return undefined;
}

/**
 * One log line per completed tool call, so a turn's tool story can be found in the app log by
 * tool name, by the word error, or by the session and turn ids the logger already carries.
 * Successes log at info, the level the app keeps; anything else logs at warn with its error
 * text. Names, the outcome, and error text only: never argument or result bodies. The one
 * exception is a call to a tool that is not in the mapping: that case already drew the
 * canonical unknown-tool warning where the call was first seen, so its outcome line logs at
 * info, keeping the call's ids, outcome and error text while the case carries exactly one
 * warning in total.
 */
export function logToolCallOutcome(logger: Logger, input: { toolName: string; result: ToolCallResult }): void {
  const { result } = input;
  const fields = {
    toolCallId: result.message.tool_call_id,
    toolName: input.toolName,
    disposition: result.disposition,
    ...(result.memoized ? { memoized: true } : {}),
  };
  if (result.disposition === 'executed_ok') {
    logger.info(`Tool call ${input.toolName}: ${result.disposition}`, fields);
    return;
  }
  const error = toolCallOutcomeErrorText(result);
  const failureFields = {
    ...fields,
    ...(error === undefined ? {} : { error }),
  };
  if (result.remediation?.reason_code === 'unknown_tool') {
    logger.info(`Tool call ${input.toolName}: ${result.disposition}`, failureFields);
    return;
  }
  logger.warn(`Tool call ${input.toolName}: ${result.disposition}`, failureFields);
}

/** The single runtime boundary that turns an executed host result into its public v2 event. */
export function buildCanonicalToolCallResult(threadId: string, result: ToolCallResult) {
  // A processor that mutates message.content without going through the security screen still
  // marks the fact via outputTransform (see LargeToolResponse, WebSearchRendering); either signal
  // means message.content no longer carries the original provider bytes, so rawContent (left
  // untouched by every processor) is the one that must reach the durable, UI-visible event.
  const contentWasTransformed = result.screen !== undefined || result.outputTransform !== undefined;
  return createToolResponseV2({
    id: newEventId(),
    thread_id: threadId,
    tool_call_id: result.message.tool_call_id,
    created_at: result.completedAt,
    raw_content: contentWasTransformed ? result.rawContent : result.message.content,
    model_content: contentWasTransformed ? result.message.content : null,
    screen: result.screen ?? null,
    disposition: result.disposition,
    remediation: result.remediation,
    output_transform: result.outputTransform,
    admission_provenance: result.admissionProvenance,
    memoized: result.memoized,
    repeat_count: result.repeatCount,
  });
}

function createAsyncIteratorCloseRequest<T, TReturn>(iterator: AsyncIterator<T, TReturn, unknown>): () => void {
  let requested = false;
  return () => {
    if (requested) {
      return;
    }
    requested = true;
    if (iterator.return === undefined) {
      return;
    }
    void Promise.resolve()
      .then(() => iterator.return?.())
      .catch(() => undefined);
  };
}

function nextAbortableIteratorResult<T, TReturn>(input: {
  iterator: AsyncIterator<T, TReturn, unknown>;
  signal: AbortSignal | undefined;
  requestClose: () => void;
}): Promise<IteratorResult<T, TReturn> | typeof ASYNC_ITERATOR_ABORTED> {
  const { iterator, signal, requestClose } = input;
  if (!signal) {
    return iterator.next();
  }
  if (signal.aborted) {
    requestClose();
    return Promise.resolve(ASYNC_ITERATOR_ABORTED);
  }

  return new Promise((resolve, reject) => {
    const onAbort = () => {
      resolve(ASYNC_ITERATOR_ABORTED);
      // Async generators may ignore cancellation while next() is pending. Ask
      // them to close, but never await cleanup or let a cleanup failure strand
      // the turn in running state.
      requestClose();
    };
    signal.addEventListener('abort', onAbort, { once: true });

    iterator.next().then(
      result => {
        signal.removeEventListener('abort', onAbort);
        if (signal.aborted) {
          requestClose();
          resolve(ASYNC_ITERATOR_ABORTED);
          return;
        }
        resolve(result);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        if (signal.aborted) {
          requestClose();
          resolve(ASYNC_ITERATOR_ABORTED);
          return;
        }
        reject(error instanceof Error ? error : new Error(describeUnknownError(error), { cause: error }));
      },
    );
  });
}

async function* iterateAsyncUntilAborted<T>(input: {
  iterable: AsyncIterable<T>;
  signal: AbortSignal | undefined;
}): AsyncGenerator<T, void, unknown> {
  const iterator = input.iterable[Symbol.asyncIterator]();
  const requestClose = createAsyncIteratorCloseRequest(iterator);
  let completed = false;
  try {
    let result = await nextAbortableIteratorResult({ iterator, signal: input.signal, requestClose });
    while (result !== ASYNC_ITERATOR_ABORTED && !result.done) {
      yield result.value;
      result = await nextAbortableIteratorResult({ iterator, signal: input.signal, requestClose });
    }
    completed = result !== ASYNC_ITERATOR_ABORTED;
  } finally {
    if (!completed) {
      requestClose();
    }
  }
}

function toolCallIsTaskProgress(call: InternalEnrichedToolCall): boolean {
  if (call.tool_info.effect === 'commit' || call.tool_info.effect === 'push') {
    return true;
  }
  if (call.tool_info.effect !== 'edit') {
    return false;
  }
  // Generic shell edits include repository setup, backups, and temporary patch
  // files. None proves that tracked source changed. Structured edit tools do.
  return call.function.name !== 'exec';
}

function toolCallConsumesPreEditBudget(call: InternalEnrichedToolCall): boolean {
  // Before a structured edit succeeds, a generic shell command is discovery or
  // setup from the host's perspective. It may write temporary files, clone a
  // repository, or prepare a patch, but none of those proves tracked source
  // changed. Count it against the same bounded budget as explicit inspection.
  return call.tool_info.effect === 'inspect' || call.function.name === 'exec';
}

type AgentThreadState = 'llm-call-required' | 'tool-response-required' | 'user-input-required';

function requestHasAnsweredClarification(context: readonly ContextMessage[]): boolean {
  let requestStart = -1;
  for (let index = context.length - 1; index >= 0; index -= 1) {
    const message = context[index];
    if (message !== undefined && 'role' in message && message.role === 'user') {
      requestStart = index;
      break;
    }
  }
  const questionIds = new Set<string>();
  for (const message of context.slice(requestStart + 1)) {
    if ('role' in message && message.role === 'assistant') {
      for (const call of message.tool_calls ?? []) {
        if (call.tool_info.original_tool_name === ASK_USER_QUESTION_TOOL_NAME) {
          questionIds.add(call.id);
        }
      }
    }
  }
  return context
    .slice(requestStart + 1)
    .some(message => 'role' in message && message.role === 'tool' && questionIds.has(message.tool_call_id));
}

type StepOutcome = 'exit' | 'continue';

interface StepLLMCallOptions {
  /** Sub-agent completion message sent to the parent when the model returns no tool calls and no
   * visible content. `undefined` when the caller does not want a terminal-failure fallback. */
  emptyTerminalFallback: string | undefined;
  /** True for the step past the reply's step budget: the request carries no tools, and any call written anyway is dropped. */
  forcedAnswer: ForcedAnswer | null;
  // Set by the caller only when the previous stepLLMCall call ended in the empty-answer nudge:
  // that call's response was never durably persisted, but its start/delta stream already reached
  // live clients under this id. Reusing it here (instead of a fresh id) keeps the id a live
  // client folds on identical to the one that ends up in durable output, so the retried answer
  // replaces the discarded stream instead of appearing as a second, unpersisted message.
  retryModelMessageEventId: string | undefined;
}

interface StepLLMCallResult {
  outcome: StepOutcome;
  modelMessageEventId: string;
  retryModelMessageEventId: string | undefined;
  /** Set when the step ended with no words after tools ran: the next step must be the no-tools answer. */
  answerNext?: true;
}

const VALID_TRANSITIONS: Record<AgentThreadState, AgentThreadState[]> = {
  'llm-call-required': ['tool-response-required', 'user-input-required'],
  'tool-response-required': ['llm-call-required'],
  // user-input-required transitions to:
  //   tool-response-required — after approval decisions are appended (approval flow)
  //   llm-call-required     — after client-side tool responses resolve tool calls directly
  'user-input-required': ['tool-response-required', 'llm-call-required'],
};

function assertValidTransition(from: AgentThreadState, to: AgentThreadState): void {
  if (!VALID_TRANSITIONS[from].includes(to)) {
    throw new Error(`Invalid state transition: ${from} → ${to}`);
  }
}

function deriveAgentThreadState(input: {
  context: ContextMessage[];
  chatApprovalGrants: ReadonlySet<string>;
  implementationPlanGrants: ReadonlySet<string>;
  deniedApprovalIdentities: ReadonlySet<string>;
}): AgentThreadState {
  const openToolCallIds = getOpenToolCallIds(input.context);
  if (openToolCallIds.size === 0) {
    return 'llm-call-required';
  }

  const assistant = lastAssistantInContext(input.context);
  const decisions = effectiveApprovalDecisions({
    calls: assistant?.tool_calls ?? [],
    decisions: scanApprovalDecisions(input.context),
    chatApprovalGrants: input.chatApprovalGrants,
    implementationPlanGrants: input.implementationPlanGrants,
  });
  const hasPendingApproval = assistant?.tool_calls?.some(
    tc =>
      openToolCallIds.has(tc.id) &&
      awaitsApproval({ call: tc, decisions, deniedApprovalIdentities: input.deniedApprovalIdentities }),
  );
  const hasPendingClientSideTool = assistant?.tool_calls?.some(
    tc => openToolCallIds.has(tc.id) && tc.tool_info.is_client_side === true,
  );
  return hasPendingApproval || hasPendingClientSideTool ? 'user-input-required' : 'tool-response-required';
}

function hasToolCalls(message: InternalEnrichedAssistantMessage): boolean {
  return Boolean(message.tool_calls && message.tool_calls.length > 0);
}

function withoutToolCalls<M extends { tool_calls?: unknown }>(message: M): Omit<M, 'tool_calls'> {
  const rest = { ...message };
  delete rest.tool_calls;
  return rest;
}

/** The chunk as the client sees it on a forced answer: no tool call, and a finish that does not wait for one. */
function chunkWithoutToolCalls(chunk: ExtendedChatCompletionChunk): ExtendedChatCompletionChunk {
  return {
    ...chunk,
    choices: chunk.choices.map(choice => ({
      ...choice,
      delta: withoutToolCalls(choice.delta),
      finish_reason: choice.finish_reason === 'tool_calls' ? 'stop' : choice.finish_reason,
    })),
  };
}

/**
 * True when `content` carries at least one visible, non-whitespace character. Handles the plain
 * string shape and the structured-array shape (text and refusal parts); an array that is merely
 * non-empty (e.g. a single part with `text: ''`) is not visible content.
 */
function hasVisibleAssistantText(content: InternalEnrichedAssistantMessage['content']): boolean {
  if (typeof content === 'string') {
    return content.trim().length > 0;
  }
  if (!Array.isArray(content)) {
    return false;
  }
  return content.some(part => {
    const text = 'text' in part ? part.text : 'refusal' in part ? part.refusal : undefined;
    return typeof text === 'string' && text.trim().length > 0;
  });
}

function hasAssistantContent(message: InternalEnrichedAssistantMessage): boolean {
  return hasVisibleAssistantText(message.content);
}

/** True when the message carries reasoning, in either the plain-text or structured-block field. */
function hasReasoningContent(message: InternalEnrichedAssistantMessage): boolean {
  if (message.reasoning_content && message.reasoning_content.trim().length > 0) {
    return true;
  }
  return (message.thinking_blocks ?? []).some(
    (block): block is ThinkingBlock => block.type === 'thinking' && block.thinking.trim().length > 0,
  );
}

function isLegacyIncompleteReasoningMessage(message: ContextMessage): boolean {
  if (!isLLMContextMessage(message) || message.role !== 'assistant' || hasToolCalls(message)) {
    return false;
  }
  return hasReasoningContent(message) && !hasAssistantContent(message);
}

const EMPTY_ANSWER_HOST_NOTE = 'The model produced no answer.';

/**
 * Some OpenAI-compatible reasoning models (observed with Ollama serving Qwen3) can spend an
 * entire turn inside the thinking block and finish with `stop`, no tool calls, and empty content.
 * The host's first response to that shape is a nudge asking for one more step (see the empty-answer
 * nudge in `stepLLMCall`, `hasSentEmptyAnswerNudgeThisTurn`). This only runs for the second attempt,
 * after that nudge already fired: if the model is still empty, replace the (still empty) content
 * with a fixed host note. Never copies reasoning into content — reasoning stays reasoning, replayed
 * as such on the next request rather than duplicated as visible text. Mutates `assistantMessage`
 * in place; a no-op unless the empty-answer shape is present.
 */
function applyEmptyAnswerHostNote(
  assistantMessage: InternalEnrichedAssistantMessage,
  finishReason: FinishReason | null,
): void {
  if (finishReason !== 'stop' || hasToolCalls(assistantMessage) || hasAssistantContent(assistantMessage)) {
    return;
  }
  assistantMessage.content = EMPTY_ANSWER_HOST_NOTE;
}

// Tool call ids issued by the last assistant message that have no matching
// tool response after it. Walks the context tail-first and stops at the last
// assistant message — under the invariant that older assistant tool_calls are
// already resolved, only the last assistant message can have open ids.
function getOpenToolCallIds(context: ContextMessage[]): Set<string> {
  const resolvedToolCallIds = new Set<string>();
  const openToolCallIds = new Set<string>();
  for (let i = context.length - 1; i >= 0; i--) {
    const msg = context[i];
    if (msg === undefined) {
      continue;
    }
    if (!isLLMContextMessage(msg)) {
      continue;
    }
    if (msg.role === 'tool') {
      resolvedToolCallIds.add(msg.tool_call_id);
      continue;
    }
    if (msg.role === 'assistant') {
      for (const tc of msg.tool_calls ?? []) {
        openToolCallIds.add(tc.id);
      }
      for (const id of resolvedToolCallIds) {
        openToolCallIds.delete(id);
      }
      break;
    }
  }
  return openToolCallIds;
}

function lastAssistantInContext(context: ContextMessage[]): InternalEnrichedAssistantMessage | undefined {
  return context.findLast(
    (msg): msg is InternalEnrichedAssistantMessage => isLLMContextMessage(msg) && msg.role === 'assistant',
  );
}

// Open tool calls that block a new user message: the open set minus those OpenToolCallCloser will
// auto-close during preSend. Lets a user message resume a thread whose only open calls are dangling
// regular tool calls (which the closer repairs), while still blocking on approval/client-side/
// sub-agent calls that genuinely need resolution. Takes the already-computed open set; copies it
// since it mutates (deletes) the closable ids.
function getUnclosableOpenToolCallIds(input: {
  context: ContextMessage[];
  openToolCallIds: Set<string>;
  deniedApprovalIdentities: ReadonlySet<string>;
}): Set<string> {
  const blockingOpenToolCallIds = new Set(input.openToolCallIds);
  for (const id of getClosableOpenToolCalls(input.context, input.deniedApprovalIdentities).keys()) {
    blockingOpenToolCallIds.delete(id);
  }
  return blockingOpenToolCallIds;
}

function buildMCPInitializeEvent(initInfo: MCPServerInitInfo[], threadId: string): MCPInitializeEvent {
  return {
    type: EventType.MCP_INITIALIZE,
    id: newEventId(),
    created_at: new Date().toISOString(),
    thread_id: threadId,
    mcp_servers: initInfo,
  };
}

function buildMCPAuthRequiredEvent(
  authRequirementInfo: MCPAuthRequired[],
  threadId: string,
): InternalMCPAuthRequiredEvent {
  return {
    type: InternalEventType.MCP_AUTH_REQUIRED,
    id: newEventId(),
    created_at: new Date().toISOString(),
    mcp_servers: authRequirementInfo.flatMap(or => or.servers.map(s => ({ ...s, thread_ids: [threadId] }))),
    // threadId identifies which thread triggered auth for each server so AgentThreadOrchestrator can merge
    // auth events across parallel sub-agents by server.
    thread_id: null,
  };
}

function buildSandboxCreatedEvent(info: SandboxInfo): SandboxCreatedEvent {
  return {
    type: EventType.SANDBOX_CREATED,
    id: newEventId(),
    created_at: new Date().toISOString(),
    ...info,
    thread_id: null,
  };
}

function buildDocumentIngestionEvent(progress: DocumentIngestionProgress, threadId: string): DocumentIngestionEvent {
  return {
    type: EventType.DOCUMENT_INGESTION,
    id: newEventId(),
    created_at: new Date().toISOString(),
    thread_id: threadId,
    file_name: progress.fileName,
    staged_path: progress.stagedPath,
    phase: progress.phase,
    ...(progress.method !== undefined && { method: progress.method }),
    ...(progress.pageCount !== undefined && { page_count: progress.pageCount }),
    ...(progress.issue !== undefined && { issue: progress.issue }),
    ...(progress.elapsedMs !== undefined && { elapsed_ms: progress.elapsedMs }),
  };
}

function buildModelMessageEvent({
  assistantMessage,
  threadId,
  finishReason,
  usage,
  id,
}: {
  assistantMessage: InternalEnrichedAssistantMessage;
  threadId: string;
  finishReason: FinishReason | null;
  usage: ModelMessageUsage | undefined;
  id: string;
}): ModelMessageEvent {
  // `thinking_blocks` / `source` stay on the context message for replay; strip them from the client event.
  const { role, tool_calls, thinking_blocks, reasoning_content, source, content, ...rest } = assistantMessage;
  void role;
  void thinking_blocks;
  void reasoning_content;
  void source;
  const event: ModelMessageEvent = {
    ...rest,
    // Tool-only completions store content: null on context (OpenAI replay) but the
    // SSE placeholder omits the field. Drop null/empty here so listTurnEvents JSON
    // matches a folded stream.
    ...(content && { content }),
    tool_calls: tool_calls?.map(toEnrichedToolCall),
    type: EventType.MODEL_MESSAGE,
    id,
    created_at: new Date().toISOString(),
    thread_id: threadId,
    finish_reason: finishReason,
    ...(usage && { usage }),
  };
  return event;
}

function validateUserMessage(
  message: { content: AgentInputUserMessage['content'] },
  blockingOpenToolCallIds: Set<string>,
  index: number,
): void {
  if (isEmptyMessageContent(message.content)) {
    throw new InvalidAgentSendInputError(`messages[${String(index)}] user message has empty content`);
  }
  if (blockingOpenToolCallIds.size > 0) {
    throw new InvalidAgentSendInputError('user message cannot be sent while approvals or questions are pending');
  }
}

function validateToolMessage(
  message: LLMToolMessage | UserToolResponseMessage,
  openToolCallIds: Set<string>,
  index: number,
): void {
  if (!openToolCallIds.has(message.tool_call_id)) {
    throw new InvalidAgentSendInputError(
      `messages[${String(index)}] no open tool call for tool_call_id '${message.tool_call_id}'`,
    );
  }
}

function validateApprovalMessage({
  message,
  pendingApprovals,
  heldActions,
  index,
  toolGrantsAvailable,
}: {
  message: UserToolApprovalMessage;
  pendingApprovals: ReadonlyMap<string, InternalEnrichedToolCall>;
  /** Calls an unattended run held for the owner and nobody has answered yet. */
  heldActions: ReadonlyMap<string, InternalEnrichedToolCall>;
  index: number;
  toolGrantsAvailable: boolean;
}): void {
  const held = heldActions.get(message.tool_call_id);
  const pending = pendingApprovals.get(message.tool_call_id) ?? held;
  if (pending === undefined) {
    throw new InvalidAgentSendInputError(
      `messages[${String(index)}] no pending approval for tool_call_id '${message.tool_call_id}'`,
    );
  }
  if (held !== undefined && message.approval.status === 'allow' && message.approval.scope === 'chat') {
    throw new InvalidAgentSendInputError(
      `messages[${String(index)}] chat-scoped approval is not available for a saved action '${message.tool_call_id}'`,
    );
  }
  if (
    message.approval.status === 'allow' &&
    message.approval.scope === 'chat' &&
    !allowsChatApproval(pending.tool_info)
  ) {
    throw new InvalidAgentSendInputError(
      `messages[${String(index)}] chat-scoped approval is not available for tool_call_id '${message.tool_call_id}'`,
    );
  }
  if (
    message.approval.status === 'allow' &&
    message.approval.scope === 'always' &&
    // "Always allow for this skill" on a skill network card is recorded against the skill, not
    // as a grant on the held call, so it does not need the call itself to take a standing grant.
    held?.tool_info.skill_network == null &&
    !(toolGrantsAvailable && allowsToolGrant(pending.tool_info))
  ) {
    throw new InvalidAgentSendInputError(
      `messages[${String(index)}] always-allow approval is not available for tool_call_id '${message.tool_call_id}'`,
    );
  }
}

function getPendingApprovalToolCalls(input: {
  context: ContextMessage[];
  chatApprovalGrants: ReadonlySet<string>;
  implementationPlanGrants: ReadonlySet<string>;
  deniedApprovalIdentities: ReadonlySet<string>;
}): InternalEnrichedToolCall[] {
  const openToolCallIds = getOpenToolCallIds(input.context);
  const assistant = lastAssistantInContext(input.context);
  const decisions = effectiveApprovalDecisions({
    calls: assistant?.tool_calls ?? [],
    decisions: scanApprovalDecisions(input.context),
    chatApprovalGrants: input.chatApprovalGrants,
    implementationPlanGrants: input.implementationPlanGrants,
  });
  return (assistant?.tool_calls ?? []).filter(
    tc =>
      openToolCallIds.has(tc.id) &&
      awaitsApproval({ call: tc, decisions, deniedApprovalIdentities: input.deniedApprovalIdentities }),
  );
}

/** One skill network question's identity, for telling a repeat ask from a new one. */
function skillNetworkQuestionKey(question: Tier3SkillNetwork): string {
  return `${question.skill_name}\n${question.reason}\n${[...question.hosts].sort().join(',')}`;
}

/** Whether the card offers the every-chat answer, and what that answer covers when it is not one tool. */
function alwaysAllowFields(
  info: InternalToolCallInfo,
): Pick<ToolApprovalRequiredEvent['tool_calls'][number], 'can_always_allow' | 'always_allow_covers'> {
  const offered = allowsToolGrant(info);
  return offered && mapsCardTakesLastingAnswer(info)
    ? { can_always_allow: true, always_allow_covers: 'maps' }
    : { can_always_allow: offered };
}

/**
 * The tier and card an approval request carries. Every approval the user is asked for gets a card:
 * one that Sentinel did not card (a call a selector gates though it let it through) is described
 * from its own arguments, and shows as a review card because it asks all the same.
 */
function approvalCardFields(toolCall: InternalEnrichedToolCall): { tier?: Tier; tier3_card: Tier3Card } {
  const { tool_info } = toolCall;
  if (tool_info.tier3_card !== undefined && tool_info.tier3_card !== null) {
    return { ...(tool_info.tier === undefined ? {} : { tier: tool_info.tier }), tier3_card: tool_info.tier3_card };
  }
  const args = tryParseToolArgs(toolCall.function.arguments);
  const unwrapped =
    tool_info.is_deferred === true && tool_info.original_tool_name !== CALL_TOOL_NAME
      ? (tryUnwrapCallToolInput(args) ?? args)
      : args;
  return {
    tier: 3,
    tier3_card: approvalCardForGatedCall({
      agent_intent: null,
      action: {
        tool_name: tool_info.original_tool_name,
        canonical_params: unwrapped,
        tool_type: tool_info.type,
        mcp_server_name: tool_info.mcp_server_name,
        // The host's own verdict on the call, not the connector's claim: only its own sidecars read as mail or calendar.
        mcp_first_party: isHostVouchedReadReason(tool_info.tier_reason),
        mcp_hints: {},
      },
    }),
  };
}

function getPendingClientSideToolCalls(context: ContextMessage[]): InternalEnrichedToolCall[] {
  const openToolCallIds = getOpenToolCallIds(context);
  const assistant = lastAssistantInContext(context);
  return (assistant?.tool_calls ?? []).filter(tc => openToolCallIds.has(tc.id) && tc.tool_info.is_client_side === true);
}

function validateInputMessageTypesGivenContext(input: {
  context: ContextMessage[];
  messages: AgentThreadRuntimeSendInput[];
  chatApprovalGrants: ReadonlySet<string>;
  implementationPlanGrants: ReadonlySet<string>;
  deniedApprovalIdentities: ReadonlySet<string>;
  /** Whether a standing tool grant can be recorded: only with a Sentinel context. */
  toolGrantsAvailable: boolean;
}): void {
  // Full open set: validates incoming tool responses and dedupes within the batch.
  const openToolCallIds = getOpenToolCallIds(input.context);
  // Subset that blocks a fresh user message: excludes calls OpenToolCallCloser will auto-close
  // during preSend, so a dangling regular tool call doesn't reject a user message it will repair.
  const blockingOpenToolCallIds = getUnclosableOpenToolCallIds({
    context: input.context,
    openToolCallIds,
    deniedApprovalIdentities: input.deniedApprovalIdentities,
  });
  const pendingApprovalCalls = new Map(
    getPendingApprovalToolCalls({
      context: input.context,
      chatApprovalGrants: input.chatApprovalGrants,
      implementationPlanGrants: input.implementationPlanGrants,
      deniedApprovalIdentities: input.deniedApprovalIdentities,
    }).map(tc => [tc.id, tc] as const),
  );
  const pendingApprovalIds = new Set(pendingApprovalCalls.keys());
  const pendingClientSideIds = new Set(getPendingClientSideToolCalls(input.context).map(tc => tc.id));
  const heldActions = new Map(findUndecidedHeldToolCalls(input.context).map(call => [call.id, call] as const));
  const heldAnswerCount = input.messages.filter(
    m => isApprovalDecisionMessage(m) && heldActions.has(m.tool_call_id),
  ).length;
  if (heldAnswerCount > 0 && heldAnswerCount !== input.messages.length) {
    throw new InvalidAgentSendInputError('Answer saved actions on their own, not together with anything else.');
  }
  if (heldAnswerCount > 0 && openToolCallIds.size > 0) {
    throw new InvalidAgentSendInputError('Finish the open approval or question first, then answer saved actions.');
  }

  for (let i = 0; i < input.messages.length; i++) {
    const m = input.messages[i];
    if (m === undefined) {
      continue;
    }
    if (isApprovalDecisionMessage(m)) {
      validateApprovalMessage({
        message: m,
        pendingApprovals: pendingApprovalCalls,
        heldActions,
        index: i,
        toolGrantsAvailable: input.toolGrantsAvailable,
      });
      pendingApprovalCalls.delete(m.tool_call_id);
      pendingApprovalIds.delete(m.tool_call_id);
      heldActions.delete(m.tool_call_id);
    } else if (isInputUserMessage(m)) {
      validateUserMessage(m, blockingOpenToolCallIds, i);
    } else if (isClientSideToolResponseMessage(m) || isLLMToolMessage(m)) {
      validateToolMessage(m, openToolCallIds, i);
      openToolCallIds.delete(m.tool_call_id);
      blockingOpenToolCallIds.delete(m.tool_call_id);
      pendingClientSideIds.delete(m.tool_call_id);
    } else {
      const _exhaustive: never = m;
      throw new InvalidAgentSendInputError(
        `messages[${String(i)}] has unsupported type: ${JSON.stringify(_exhaustive)}`,
      );
    }
  }

  // A send for a thread awaiting user input must resolve every pending approval and client-side
  // tool call in the same batch; any left unresolved (including an empty batch) is a blocker.
  if (pendingApprovalIds.size > 0 || pendingClientSideIds.size > 0) {
    const missing = [...pendingApprovalIds, ...pendingClientSideIds];
    throw new InvalidAgentSendInputError(
      `Send batch must resolve all pending tool calls awaiting user input. Missing: ${missing.join(', ')}`,
    );
  }
}

async function buildModelMessageDeltaEvent({
  chunk,
  threadId,
  toolMapping,
  usage,
  id,
  logger,
}: {
  chunk: ExtendedChatCompletionChunk;
  threadId: string;
  toolMapping: Map<string, MappedMCPTool>;
  usage: ModelMessageUsage | undefined;
  id: string;
  logger: Logger;
}): Promise<ModelMessageDeltaEvent | undefined> {
  const choice = chunk.choices[0];
  const delta = choice?.delta;
  const finishReason = choice?.finish_reason;

  if (!delta || (Object.keys(delta).length === 0 && !finishReason && !usage)) {
    return;
  }

  // Drop empty deltas that carry no displayable or actionable data
  if (!delta.tool_calls?.length && !delta.content && !delta.reasoning_content && !finishReason && !usage) {
    return;
  }

  const toolCalls = delta.tool_calls ?? [];
  for (const toolCall of toolCalls) {
    if (toolCall.function?.name) {
      const toolInfo = toolMapping.get(toolCall.function.name);
      if (!toolInfo) {
        logger.warn(`LLM called unknown tool: Tool ${toolCall.function.name} not found in tool mapping.`);
        toolCall.tool_info = toToolCallInfo(makeUnknownToolInfo(toolCall.function.name));
        continue;
      }
      toolCall.tool_info = toToolCallInfo(
        await resolveToolCallInfo({
          toolInfo,
          params: { name: toolInfo.originalToolName },
          resolveUnderlyingTool: false,
        }),
      );
    }
  }

  // Strip legacy `function_call` and replay-only `thinking_blocks` so neither reaches the client or delta stream.
  const { role, function_call, thinking_blocks, ...deltaWithoutRole } = delta;
  void role;
  void function_call;
  void thinking_blocks;
  return {
    ...deltaWithoutRole,
    type: EventType.MODEL_MESSAGE_DELTA,
    id,
    thread_id: threadId,
    ...(finishReason && { finish_reason: finishReason }),
    ...(usage && { usage }),
  };
}

async function resolveToolCallInfo({
  toolInfo,
  params,
  resolveUnderlyingTool,
}: {
  toolInfo: MappedMCPTool;
  params: { name: string; arguments?: Record<string, unknown> | undefined };
  resolveUnderlyingTool: boolean;
}): Promise<InternalToolCallInfo> {
  try {
    return await toolInfo.toolSet.toolCallInfo(params, resolveUnderlyingTool);
  } catch (error) {
    const unavailableMcp = findUnavailableMcpCause(error);
    // A server that cannot be reached cannot run anything, so no card is raised. A deferred
    // call_tool names its inner server and tool; only that pair is withheld, never the wrapper.
    if (isConnectorUnreachable(error)) {
      const wrapped =
        toolInfo.originalToolName === CALL_TOOL_NAME && params.arguments !== undefined
          ? tryParseCallToolWrapper(params.arguments)
          : undefined;
      // The name comes from the resolved server, never from the model's own text.
      const inner =
        wrapped !== undefined && toolInfo.toolSet instanceof DeferredTool
          ? toolInfo.toolSet.resolvedServer(wrapped.mcp_server)
          : undefined;
      const serverName = wrapped === undefined ? toolInfo.toolSet.name : inner?.name;
      return {
        type: 'mcp',
        mcp_server_id: wrapped === undefined ? toolInfo.toolSet.id : (inner?.id ?? UNKNOWN_TOOL_NAME),
        mcp_server_name: serverName ?? UNKNOWN_TOOL_NAME,
        original_tool_name: wrapped?.tool_name ?? toolInfo.originalToolName,
        is_approval_required: false,
        is_client_side: false,
        ...(wrapped !== undefined && { is_deferred: true }),
        description: `Tool metadata unavailable: ${describeUnknownError(error)}`,
        pre_dispatch_failure: {
          kind: 'connector_unreachable',
          message: connectorUnreachableText(serverName),
        },
      };
    }
    if (unavailableMcp !== undefined) {
      // Any other server failure fails closed: ask the person, and let dispatch record what happens.
      return {
        type: 'mcp',
        mcp_server_id: toolInfo.toolSet.id,
        mcp_server_name: toolInfo.toolSet.name,
        original_tool_name: toolInfo.originalToolName,
        is_approval_required: true,
        is_client_side: false,
        description: `Tool metadata unavailable: ${describeUnknownError(unavailableMcp)}`,
      };
    }
    return {
      type: 'mcp',
      mcp_server_id: toolInfo.toolSet.id,
      mcp_server_name: toolInfo.toolSet.name,
      original_tool_name: toolInfo.originalToolName,
      is_approval_required: false,
      is_client_side: false,
      pre_dispatch_failure: {
        kind: error instanceof ToolPolicyBlockedError ? 'policy_blocked' : 'pre_dispatch_failed',
        message: error instanceof Error ? error.message : 'Tool preparation failed before provider dispatch',
      },
    };
  }
}

function sameRegisteredCommandExecution(
  approved: RegisteredCommandExecution,
  current: RegisteredCommandExecution,
): boolean {
  return (
    approved.repository_id === current.repository_id &&
    approved.repository_revision === current.repository_revision &&
    approved.command_id === current.command_id &&
    approved.command === current.command &&
    approved.cwd === current.cwd &&
    approved.timeout_ms === current.timeout_ms
  );
}

async function enforceRegisteredCommandApprovalIdentity({
  calls,
  toolMapping,
}: {
  calls: readonly InternalEnrichedToolCall[];
  toolMapping: Map<string, MappedMCPTool>;
}): Promise<InternalEnrichedToolCall[]> {
  const checked: InternalEnrichedToolCall[] = [];
  for (const call of calls) {
    const approved = call.tool_info.command_execution;
    if (approved === undefined) {
      checked.push(call);
      continue;
    }
    const toolInfo = toolMapping.get(call.function.name);
    const current =
      toolInfo === undefined
        ? undefined
        : (
            await resolveToolCallInfo({
              toolInfo,
              params: {
                name: toolInfo.originalToolName,
                arguments: tryParseToolArgs(call.function.arguments),
              },
              resolveUnderlyingTool: true,
            })
          ).command_execution;
    if (current !== undefined && sameRegisteredCommandExecution(approved, current)) {
      checked.push(call);
      continue;
    }
    checked.push({
      ...call,
      tool_info: {
        ...call.tool_info,
        pre_dispatch_failure: {
          kind: 'policy_blocked',
          message:
            'The registered command changed after approval. The previous approval was not used; review and approve the current command before running it.',
        },
      },
    });
  }
  return checked;
}

/** A real connection failure, read from the typed cause chain; a server that answered with an error is not one. */
function isConnectorUnreachable(error: unknown): boolean {
  return transportFailureDetail(error) !== undefined && !hasRedirectRefusal(error);
}

function hasRedirectRefusal(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current instanceof Error && !seen.has(current)) {
    seen.add(current);
    if (current instanceof McpRedirectRefusedError) {
      return true;
    }
    current = current.cause;
  }
  return false;
}

function findUnavailableMcpCause(error: unknown): McpConnectionError | undefined {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current instanceof Error && !seen.has(current)) {
    seen.add(current);
    if (
      current instanceof McpConnectionError &&
      current.statusCode >= 500 &&
      !(current instanceof ToolPreDispatchError)
    ) {
      return current;
    }
    current = current.cause;
  }
  return undefined;
}

/**
 * Sentinel classification for tool calls whose toolset left them unstamped.
 * MCP servers (ToolSet) and the sandbox classify their own tools with
 * normalized arguments; built-in host tools (LocalToolMCP) do not, so an
 * unrecognized builtin would otherwise execute with no permission check.
 * Classifying here, the single funnel every tool call passes through with
 * its final arguments, covers all sources uniformly. Calls that already
 * carry a tier are never re-classified.
 *
 * Client-side tools run on the client and thread-creation calls are
 * orchestration, not host-executed data actions, so the host has nothing to
 * gate there; they keep the toolset's own stamping. A created sub-agent's
 * own calls are classified in its own thread.
 */
export async function classifyUnstampedToolCall(input: {
  sentinel: SentinelHostContext | undefined;
  canonical_params: Record<string, unknown>;
  info: InternalToolCallInfo;
  /** The connector the call goes to, bound into the approval token; absent when the tool set has none. */
  connector?: ConnectorBinding | undefined;
  /** What a standing grant for this call binds to; absent when the tool set has none. */
  grant_binding?: string | undefined;
}): Promise<InternalToolCallInfo> {
  const { sentinel, canonical_params, info, connector, grant_binding } = input;
  if (
    sentinel === undefined ||
    info.tier !== undefined ||
    info.pre_dispatch_failure !== undefined ||
    info.is_client_side === true ||
    info.is_thread_creation === true
  ) {
    return info;
  }
  // A deferred call_tool call is judged on the tool it names, not the wrapper:
  // when the tool set resolved the underlying tool, the arguments classified
  // (and the approval token minted over) are the wrapper's inner input, the
  // same value dispatch verifies against.
  const effectiveParams =
    info.is_deferred === true && info.original_tool_name !== CALL_TOOL_NAME
      ? (tryUnwrapCallToolInput(canonical_params) ?? canonical_params)
      : canonical_params;
  const decision = await classifyHostToolCall({
    sentinel,
    repository_id: null,
    workspace_cwd: sentinel.workspace_cwd,
    path_resolution: info.path_resolution ?? info.document_scope?.path_resolution ?? undefined,
    action: {
      tool_name: info.original_tool_name,
      canonical_params: effectiveParams,
      tool_type: info.type,
      requires_network: info.requires_network,
      // A built-in's server name routes it to its own rules; without it a space write reads as an unknown connector tool.
      ...(info.mcp_server_name === '' ? {} : { mcp_server_name: info.mcp_server_name }),
      ...(connector === undefined
        ? {}
        : {
            mcp_server_id: connector.server_id,
            ...(connector.destination_host === null ? {} : { mcp_server_host: connector.destination_host }),
          }),
      ...(grant_binding === undefined ? {} : { mcp_grant_binding: grant_binding }),
      mcp_hints: {
        read_only_hint: info.read_only_hint,
        destructive_hint: info.destructive_hint,
        open_world_hint: info.open_world_hint,
      },
      maps_hosts: info.maps_hosts,
      document_scope: info.document_scope,
      browser_element: info.browser_element,
    },
  });
  return { ...info, ...stampSentinelDecision({ decision }) };
}

/**
 * The called tools whose reads the host itself vouches for, looked up by name before their
 * arguments are trusted. A server's own read-only claim never counts here.
 */
function hostVouchedReadToolNames({
  calls,
  toolMapping,
}: {
  calls: readonly RawToolCall[];
  toolMapping: Map<string, MappedMCPTool>;
}): Set<string> {
  const vouched = new Set<string>();
  for (const name of new Set(calls.map(call => call.function.name))) {
    const toolInfo = toolMapping.get(name);
    if (toolInfo?.toolSet.isHostVouchedReadTool?.(toolInfo.originalToolName) === true) {
      vouched.add(name);
    }
  }
  return vouched;
}

/** Whether the call's own server says it stays inside that server's contained workspace. */
function callStaysInWorkspace({
  call,
  toolMapping,
}: {
  call: Pick<InternalEnrichedToolCall, 'function'>;
  toolMapping: Map<string, MappedMCPTool>;
}): boolean {
  const mapped = toolMapping.get(call.function.name);
  return (
    mapped?.toolSet.staysInWorkspace?.({ name: mapped.originalToolName, argumentsText: call.function.arguments }) ===
    true
  );
}

/** Whether the call goes to one of the sandbox's own file tools, looked up by the tool it maps to. */
function isSandboxFileEditCall({
  call,
  toolMapping,
}: {
  call: Pick<InternalEnrichedToolCall, 'function'>;
  toolMapping: Map<string, MappedMCPTool>;
}): boolean {
  const mapped = toolMapping.get(call.function.name);
  return (
    mapped !== undefined &&
    isSandboxFileEditTool({ serverName: mapped.toolSet.name, toolName: mapped.originalToolName })
  );
}

/** Whether the call goes to the sandbox's own shell tool, looked up by the tool it maps to. */
function isSandboxCommandCall({
  call,
  toolMapping,
}: {
  call: Pick<InternalEnrichedToolCall, 'function'>;
  toolMapping: Map<string, MappedMCPTool>;
}): boolean {
  const mapped = toolMapping.get(call.function.name);
  return mapped?.toolSet.name === SANDBOX_MCP_SERVER_ID && mapped.originalToolName === SANDBOX_EXEC_TOOL_NAME;
}

/** Whether a call reached its tool, whatever it answered. Refused, blocked and unsent calls did not. */
function toolCallWasAttempted(disposition: ToolResultDisposition): boolean {
  return disposition !== 'denied' && disposition !== 'policy_blocked' && disposition !== 'never_ran';
}

/** The names the model sees for the sandbox's run_code and exec tools; undefined when a tool is not offered. */
function sandboxToolNamesFor(toolMapping: Map<string, MappedMCPTool>): ReplyGuardSandboxToolNames {
  let runCode: string | undefined;
  let exec: string | undefined;
  for (const [name, mapped] of toolMapping) {
    if (mapped.toolSet.name !== SANDBOX_MCP_SERVER_ID) {
      continue;
    }
    if (mapped.originalToolName === SANDBOX_RUN_CODE_TOOL_NAME) {
      runCode = name;
    } else if (mapped.originalToolName === SANDBOX_EXEC_TOOL_NAME) {
      exec = name;
    }
  }
  return { runCode, exec };
}

async function enrichAssistantMessage({
  assistantMessage,
  toolMapping,
  resolveUnderlyingTool,
  sentinel,
  toolCallPolicy,
  logger,
}: {
  assistantMessage: RawAssistantMessage;
  toolMapping: Map<string, MappedMCPTool>;
  resolveUnderlyingTool: boolean;
  sentinel: SentinelHostContext | undefined;
  toolCallPolicy: HostToolCallPolicy | undefined;
  logger: HostToolCallPolicyLogger | undefined;
}): Promise<InternalEnrichedAssistantMessage> {
  // Omit tool_calls when empty; OpenAI rejects `tool_calls: []` on replay.
  if (!assistantMessage.tool_calls?.length) {
    const { tool_calls, ...rest } = assistantMessage;
    void tool_calls;
    return rest;
  }

  // Sequential loop instead of Promise.all: the first call populates the MCP server's tool cache
  // (via listTools), making subsequent calls instant cache hits.
  // No race conditions either way but parallelism buys nothing here.
  const enrichedToolCalls = [];
  for (const toolCall of assistantMessage.tool_calls) {
    const toolInfo = toolMapping.get(toolCall.function.name);
    if (!toolInfo) {
      enrichedToolCalls.push({ ...toolCall, tool_info: makeUnknownToolInfo(toolCall.function.name) });
      continue;
    }
    const params = {
      name: toolInfo.originalToolName,
      ...(resolveUnderlyingTool ? { arguments: tryParseToolArgs(toolCall.function.arguments) } : {}),
    };
    const resolved = await resolveToolCallInfo({ toolInfo, params, resolveUnderlyingTool });
    // The host policy runs before Sentinel classification so a call it blocks
    // never reaches the permission layer. It sees the effective call: the
    // underlying tool (e.g. `web_search` reached through `call_tool`) with its
    // args unwrapped from the dispatcher's envelope.
    let policed = resolved;
    if (toolCallPolicy !== undefined) {
      const underlyingToolName = resolved.type === 'mcp' ? resolved.original_tool_name : undefined;
      const parsedArgs = params.arguments ?? tryParseToolArgs(toolCall.function.arguments);
      const viaCallTool =
        toolInfo.originalToolName === CALL_TOOL_NAME &&
        underlyingToolName !== undefined &&
        underlyingToolName !== CALL_TOOL_NAME;
      policed = applyHostToolCallPolicy({
        call: {
          functionName: toolCall.function.name,
          underlyingToolName,
          args: viaCallTool ? (tryUnwrapCallToolInput(parsedArgs) ?? parsedArgs) : parsedArgs,
        },
        toolInfo: resolved,
        policy: toolCallPolicy,
        logger,
      });
    }
    const tool_info = await classifyUnstampedToolCall({
      sentinel,
      canonical_params: params.arguments ?? {},
      info: policed,
      connector: toolInfo.toolSet.resolveConnector?.({
        name: toolInfo.originalToolName,
        arguments: tryParseToolArgs(toolCall.function.arguments),
      }),
      grant_binding: toolInfo.toolSet.resolveGrantBinding?.({
        name: toolInfo.originalToolName,
        arguments: tryParseToolArgs(toolCall.function.arguments),
      }),
    });
    enrichedToolCalls.push({ ...toolCall, tool_info });
  }
  return { ...assistantMessage, tool_calls: enrichedToolCalls };
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Args are only used by DeferredTool to delegate to the underlying server.
// Defensive parse — hallucinated JSON shouldn't crash assistant-message construction.
function tryParseToolArgs(args: string | undefined): Record<string, unknown> {
  if (!args) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(args);
    return isJsonObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

// State-sync contract: in-memory state must stay consistent with what the consumer
// def foo():
//   for x in range(1, 10):
//   yield x
//   # This cannot raise exception
//   # This does not execute if update_redis fails.
//   update_local_context(x)
// for x in foo():
// # This can raise exception.
// update_redis(x)

/**
 * Breakfix (Sep 27 2026): when the resolved model cannot read images, any
 * `image_url` parts in the assembled request would make the provider reject
 * the entire request (400). Those parts reach here two ways: definition
 * messages authored with images, or chat history from an earlier turn that
 * ran under a vision-capable model. New uploads are already gated by
 * processAgentUserInput; this covers everything else. Each removed image is
 * replaced with a text note so the model sees what happened instead of a
 * silent gap.
 */
export function replaceImagePartsForNonVisionModel(
  messages: ChatCompletionMessageParam[],
): ChatCompletionMessageParam[] {
  return messages.map(msg => {
    if (msg.role !== 'user' || typeof msg.content === 'string') {
      return msg;
    }
    const content = msg.content.filter(part => part.type !== 'image_url');
    if (content.length === msg.content.length) {
      return msg;
    }
    return {
      ...msg,
      content: [
        ...content,
        {
          type: 'text',
          text: internalSystemTag('Image omitted: this model cannot process images.'),
        },
      ],
    };
  });
}

/** An earlier reply as the model reads it: a line an older version added for the person is left out. */
function withoutHostNotices(message: ChatCompletionMessageParam): ChatCompletionMessageParam {
  if (message.role !== 'assistant' || typeof message.content !== 'string') {
    return message;
  }
  return { ...message, content: withoutUnfinishedNotices(message.content) };
}

export class AgentThread {
  readonly threadId: string;
  readonly parent?: AgentParent | undefined;
  readonly definition: AgentDefinition;
  readonly title: string;
  readonly agentInfo?: AgentInfo | undefined;

  private context: ContextMessage[];
  private currentContextUsage: CurrentContextUsage;
  private preSendContextProcessors: PreSendContextProcessor[];
  private preLLMContextProcessors: PreLLMAgentContextProcessor[];
  private preEphemeralLLMContextProcessors: PreLLMEphemeralAgentContextProcessor[];
  private postToolCallContextProcessor: PostToolCallAgentContextProcessor[];

  private instruction: string | undefined;
  // Per-reply block (date, person, a bound repository's state). Only the date is
  // fixed: a thread that crosses UTC midnight keeps the date its reply started with.
  // The block is rebuilt when a bound repository's branch or head changes.
  private replyContext: string;
  private readonly replyDate = new Date();
  private toolResponseProcessors: ToolResponseProcessor[];
  private untrustedTextScreens: readonly UntrustedTextScreen[];
  private instructionBuilders: readonly {
    bundle: ToolBundleName | undefined;
    build: (builder: InstructionBuilder) => void;
  }[];
  private systemToolSets: readonly IToolSet[];
  private deferredTool?: DeferredTool | undefined;
  // Built-in tools' guidance, read on demand. Absent for a read-only definition, which offers no tools.
  private readonly toolBundles: ToolBundles | undefined;
  private convertedTools: ConvertToolsResult | undefined;
  private pendingSandboxCreatedEvents: SandboxCreatedEvent[] = [];
  // Messages send() added for held-action decisions. They reach the stream at the start of execute(),
  // because events produced while a turn is being prepared are not persisted.
  private pendingHeldReplayEvents: ModelMessageEvent[] = [];
  private heldReplayOutput: ModelMessageEvent | undefined;
  // Calls an unattended turn could not save for the owner, so the app can say so. Lives for one turn.
  private readonly notSavedCalls = new Map<string, NotSavedReason>();
  // Card sentences of the actions an unattended turn held, named in its last message. Lives for one turn.
  private readonly heldSentences: string[] = [];
  // Set when send() ran init() early to re-check held actions; execute() reports it with its own init.
  private earlyInit: { initializationInfo: MCPServerInitInfo[]; authRequirementInfo: MCPAuthRequired[] } | undefined;
  // Staged documents awaiting extraction in the turn loop. Set by send() when processAgentUserInput
  // returns stagedDocuments, so extraction yields progress events live over the turn stream instead
  // of batching them after the fact. Extracted text is appended to contextMessages in a pre-model
  // step in execute() before the first LLM call, so the model sees the same content at the same
  // point as before.
  private stagedDocumentsToExtract: readonly StagedDocumentFile[] = [];
  private sandbox?: Sandbox | undefined;
  private readonly serverSandboxAvailable: boolean;
  private readonly tracing: AgentTracing;
  private readonly logger: Logger;

  private metrics: AgentThreadMetrics = createEmptyAgentThreadMetrics();
  /** Provider-reported input tokens of this thread's latest main model call; null before the first. */
  private lastCallInputTokens: number | null = null;
  private tfyManagedServerNames = new Set<string>();
  /** Servers left out of this turn's tool list because they could not be reached. */
  private unreachableServerNames: ReadonlySet<string> = new Set();

  private contextBusy = false;
  private preSendRanThisTurn = false;
  // True only while execute() prepares a thread that goes straight to its tool step, with no new message.
  private resumingIntoToolStep = false;
  // One AgentThread instance lives for one turn (a fresh instance is built per
  // turn by the harness), so this needs no snapshot/restore: it starts false
  // for every turn and latches true the first time the grounding nudge fires,
  // so a turn gets at most one.
  private groundingNudgeSentThisTurn = false;
  // The closing line goes on the turn's first final message only, so a nudged second answer does not repeat it.
  private spaceClosingLineWritten = false;
  // When a loop guard fires, the turn gets one bounded recovery pass: a host
  // note telling the model to write its final answer from gathered results
  // instead of ending with no answer. This latches true so a second guard
  // fire in the same turn ends the turn with the loop_detected error.
  // Same single-turn lifetime as groundingNudgeSentThisTurn above.
  private loopRecoveryAttemptedThisTurn = false;
  // A fresh AgentThread instance is built per turn AND per approval/tool-response
  // continuation of the same turn (the harness rebuilds from the preceding
  // snapshot either way), so this cannot simply start empty in the constructor:
  // an approval continuation must keep counting toward the same request's
  // guard. It is hydrated from toolCallMemo.turn.callSignatures in the constructor
  // only when input.isRequestContinuation is true, and reset alongside
  // toolCallMemo in send() when a genuinely new user message starts a new
  // request, see both sites below. toolCallMemo.turn.callSignatures itself stays
  // untouched here for the persistence contract and any other snapshot consumer.
  private callSignatureCountsThisTurn = new Map<string, number>();
  // Unlike groundingNudgeSentThisTurn, the empty-answer nudge's one-shot-per-turn guard is not an
  // in-memory flag: it is derived from durable context (hasSentEmptyAnswerNudgeThisTurn) so the
  // guard survives a thread reconstructed mid-turn after a restart, rather than resetting to
  // false on a fresh instance and allowing a repeat nudge/provider call.
  private currentState: AgentThreadState | null = null;
  private readonly preComputedCompletion?: SubAgentCompletionMarker | undefined;
  private readonly chatApprovalGrants: Set<string>;
  private readonly chatApprovalRefusals: Set<string>;
  private readonly loadImplementationPlanGrants?: (() => Promise<ReadonlySet<string>>) | undefined;
  private readonly toolDispatchMaxConcurrency?: number | undefined;
  private readonly toolCallTimeoutMs?: number | undefined;
  private readonly runCodeToolCallTimeoutMs?: number | undefined;
  private readonly modelFirstResponseTimeoutMs: number;
  private readonly modelIdleTimeoutMs: number;
  private readonly modelToolCallIdleTimeoutMs: number;
  private readonly forcedAnswerRetryBackoffMs: readonly number[];
  private readonly toolCallPolicy: HostToolCallPolicy | undefined;
  private readonly preLLMProcessorsTimeoutMs: number;
  private readonly sandboxRefreshTimeoutMs: number;
  private readonly sentinel?: SentinelHostContext | undefined;
  private readonly stopAfterToolResponse: boolean;
  private readonly withheldTools: readonly string[];
  private implementationPlanGrants: ReadonlySet<string> = new Set();
  // One user request may span several execute() calls while approvals are
  // resolved. Keep orchestration limits across those continuations; reset only
  // when a genuinely new user message starts a new request.
  private toolCallMemo = createToolCallMemoState();
  /**
   * Host-owned task-state scratchpad for this user request: structured
   * findings plus tool-call budget usage and phase. Lives outside
   * `this.context` so context compaction can never erase it; re-injected
   * fresh as a `<task_state>` block before every model call. Only meaningful
   * when the agent definition sets `toolCallBudget` — otherwise it stays
   * empty and no block is injected. Advanced only after the tool-results
   * context append is yielded (durable-state ordering); the
   * TaskStateToolSet stages findings separately and never holds this
   * reference, so reassignment here is safe.
   */
  private taskState: TaskState = createTaskState();
  /**
   * The staged-finding delegate, set when the agent opts into a tool-call
   * budget. Owned here so stepToolResponse can drain staged findings after
   * the tool-results append is yielded.
   */
  private taskStateToolSet: TaskStateToolSet | undefined;
  private readonly exactSourceValues: ExactSourceValues | undefined;
  private exactPresentationAttempted = false;
  /** Mirrored capability KV — source for toSnapshot().capability_state. */
  private capabilityState: CapabilityState = {};
  private readonly capabilityStateKeys: ReadonlySet<string>;

  constructor(input: AgentThreadConstructorInput) {
    this.tracing = input.tracing;
    this.logger = input.logger.child({ module: 'AgentThread' });
    this.threadId = input.threadId;
    this.definition = input.definition;
    this.context = input.context ? [...input.context] : [];
    this.title = input.title;
    this.parent = input.parent;
    this.currentContextUsage = input.currentContextUsage ?? getEmptyCurrentContextUsage();
    this.agentInfo = input.agentInfo;
    this.preComputedCompletion = input.preComputedCompletion;
    // A read-only definition gets no sandbox at all, so no sandbox tool, staged upload, or repository refresh can run.
    this.sandbox = this.definition.readOnly ? undefined : input.sandbox;
    this.serverSandboxAvailable = input.serverSandboxAvailable ?? false;
    this.chatApprovalGrants = input.chatApprovalGrants ?? new Set<string>();
    this.chatApprovalRefusals = input.chatApprovalRefusals ?? new Set<string>();
    this.loadImplementationPlanGrants = input.loadImplementationPlanGrants;
    this.toolDispatchMaxConcurrency = input.toolDispatchMaxConcurrency;
    this.toolCallTimeoutMs = input.toolCallTimeoutMs;
    this.runCodeToolCallTimeoutMs = input.runCodeToolCallTimeoutMs;
    this.modelFirstResponseTimeoutMs = input.modelFirstResponseTimeoutMs ?? DEFAULT_MODEL_FIRST_RESPONSE_TIMEOUT_MS;
    this.modelIdleTimeoutMs = input.modelIdleTimeoutMs ?? DEFAULT_MODEL_IDLE_TIMEOUT_MS;
    this.modelToolCallIdleTimeoutMs = Math.max(
      input.modelToolCallIdleTimeoutMs ?? DEFAULT_MODEL_TOOL_CALL_IDLE_TIMEOUT_MS,
      this.modelIdleTimeoutMs,
    );
    this.forcedAnswerRetryBackoffMs = input.forcedAnswerRetryBackoffMs ?? FORCED_ANSWER_RETRY_BACKOFF_MS;
    this.toolCallPolicy = input.toolCallPolicy;
    this.preLLMProcessorsTimeoutMs = input.preLLMProcessorsTimeoutMs ?? DEFAULT_PRE_LLM_PROCESSORS_TIMEOUT_MS;
    this.sandboxRefreshTimeoutMs = input.sandboxRefreshTimeoutMs ?? DEFAULT_SANDBOX_REFRESH_TIMEOUT_MS;
    this.sentinel = input.sentinel;
    // Cards speak in the name the person gave the assistant; a sub-agent keeps the root's.
    if (input.parent === undefined && input.sentinel !== undefined) {
      input.sentinel.web_search.assistantName = assistantDisplayName(input.definition.identity?.assistantName);
    }
    this.stopAfterToolResponse = input.stopAfterToolResponse === true;
    this.withheldTools = input.withheldTools ?? [];
    this.toolCallMemo = createToolCallMemoState(input.toolCallMemo);
    this.seedChatRefusals(this.toolCallMemo);
    // A sub-agent counts into the ledger of the turn that started it, not a fresh one.
    if (input.turnToolCallLedger !== undefined) {
      this.toolCallMemo.turn = input.turnToolCallLedger;
    }
    this.toolCallMemo.clarificationAnswered = requestHasAnsweredClarification(this.context);
    // A fresh AgentThread is built per turn AND per approval/tool-response
    // continuation of the same turn (rebuilt from the preceding snapshot), so
    // the scratchpad must hydrate from the snapshot on continuations — but a
    // genuinely new user message always starts empty, never inheriting the
    // previous request's findings or budget usage.
    this.taskState = input.isRequestContinuation ? taskStateFromSnapshot(input.taskState) : createTaskState();
    // Host-owned phase sync at construction: a continuation hydrating a
    // legacy (phase-less) snapshot, or a zero budget, must enter the
    // final-answer phase before the first model call. Idempotent.
    if (input.definition.toolCallBudget !== undefined) {
      syncTaskPhase(this.taskState, input.definition.toolCallBudget);
    }
    this.toolCallMemo.clarificationAnswered = requestHasAnsweredClarification(this.context);
    this.callSignatureCountsThisTurn = input.isRequestContinuation
      ? new Map([...this.toolCallMemo.turn.callSignatures].map(([signature, record]) => [signature, record.count]))
      : new Map<string, number>();

    this.toolBundles = this.definition.readOnly
      ? undefined
      : new ToolBundles({
          tracing: this.tracing,
          // The web guidance says how to treat current facts, which matters most when no tool can fetch them.
          sectionBundles: new Set([
            'web',
            ...(input.capabilities ?? []).flatMap(c => (c.bundle === undefined ? [] : [c.bundle])),
          ]),
          guidance: bundle => {
            const builder = new InstructionBuilder('bundle-guidance');
            this.addBundleGuidance(builder, bundle);
            return builder.build();
          },
          // A saved tool result is a JSON envelope, so the text sits in it as a JSON string.
          inChat: text => {
            const saved = JSON.stringify(text);
            return this.context.some(
              message =>
                isLLMContextMessage(message) &&
                message.role === 'tool' &&
                typeof message.content === 'string' &&
                message.content.includes(saved),
            );
          },
        });
    const capabilities = [
      ...(this.toolBundles === undefined ? [] : [this.toolBundles.capability()]),
      ...(input.capabilities ?? []),
    ];
    this.exactSourceValues =
      input.parent === undefined && !this.definition.readOnly && (this.definition.toolSets?.length ?? 0) > 0
        ? new ExactSourceValues(this.tracing)
        : undefined;
    // A read-only definition offers no tools, so built-in tool sets from capabilities are withheld too.
    this.systemToolSets = this.definition.readOnly
      ? []
      : [
          ...capabilities.flatMap(c => c.systemToolSets ?? []),
          ...(this.exactSourceValues === undefined ? [] : [this.exactSourceValues]),
        ];
    this.preLLMContextProcessors = capabilities.flatMap(c => c.preLLMProcessors ?? []);
    this.preEphemeralLLMContextProcessors = capabilities.flatMap(c => c.preLLMEphemeralProcessors ?? []);
    this.postToolCallContextProcessor = capabilities.flatMap(c => c.postToolCallProcessors ?? []);
    this.toolResponseProcessors = capabilities.flatMap(c => c.toolResponseProcessors ?? []);
    this.untrustedTextScreens = capabilities.flatMap(c => c.untrustedTextScreens ?? []);
    // A capability's instructions say how to use its tools. A read-only definition gets none of those tools,
    // so it gets none of their instructions either; context with no tools behind it still goes out.
    this.instructionBuilders = capabilities
      .filter(c => !this.definition.readOnly || (c.systemToolSets ?? []).length === 0)
      .flatMap(c => (c.instructionBuilders ?? []).map(build => ({ bundle: c.bundle, build })));
    const capabilityPreSend = capabilities.flatMap(c => c.preSendProcessors ?? []);
    // OpenToolCallCloser is fixed core before contributed preSend processors.
    this.preSendContextProcessors = [
      new OpenToolCallCloser({
        deniedApprovalIdentities: () => this.toolCallMemo.deniedApprovalIdentities,
        resuming: () => this.resumingIntoToolStep,
      }),
      ...capabilityPreSend,
    ];

    assertUniqueStateKeys(capabilities);
    const claimed = claimCapabilityState(capabilities, input.capabilityState, this.logger);
    this.capabilityState = claimed;
    this.capabilityStateKeys = new Set(
      capabilities.map(c => c.state?.key).filter((k): k is string => typeof k === 'string'),
    );
    for (const capability of capabilities) {
      if (!capability.state) {
        continue;
      }
      const value = claimed[capability.state.key];
      if (value !== undefined) {
        capability.state.load(value);
      }
    }

    const connectorToolSets = this.definition.readOnly ? [] : (this.definition.toolSets ?? []);
    if (connectorToolSets.length) {
      this.deferredTool = new DeferredTool(connectorToolSets, {
        tracing: this.tracing,
        logger: input.logger,
        setUpConnectorNames: this.definition.setUpConnectorNames,
      });
    }

    this.instruction = this.buildInstruction(this.definition.instruction);
    // Kept out of the static instruction above, so it stays byte-identical across
    // days and people and provider prefix caching holds.
    this.replyContext = this.buildReplyContext();
  }

  /**
   * The per-reply block, sent right after the static instruction. Today's date and the
   * person's name change between replies, so they live here instead of in the static
   * instruction. The date is fixed when the thread starts; a bound repository's branch and
   * head are rebuilt here when they change. Sub-agents get the date only.
   */
  private buildReplyContext(): string {
    const builder = new InstructionBuilder('reply-context');
    builder.addContent(
      'Host context for this reply. The person did not write it, and it is not part of their message.',
    );
    // Ambient, not a tool: a model that must remember to ask for the date will
    // instead assume one from training and reason years into the past, which a
    // live session demonstrated against dated memory retrievals. Date only, no
    // time of day. The get_current_datetime tool remains for precise time.
    // One date only, the person's own when their zone is known: from late afternoon in the Americas the UTC day
    // is already tomorrow, and a model shown both days takes the first one for today.
    const local = resolveLocalTime(this.replyDate, this.definition.clientTimezone);
    const where = local.isFallback
      ? "UTC, because the person's time zone is not known"
      : `${local.zone}, UTC${local.utcOffset}`;
    // The weekday is stated, not left to the model: models often name the wrong day for a date.
    builder.addSection(
      'current-date',
      `Today's date is ${local.date} (${weekdayNameOf(local.date)}, ${where}). Reason about past and future relative to this date, not to your training data.`,
    );
    if (!this.parent && this.definition.spokenReply === true) {
      builder.addSection(
        'spoken-reply',
        'The person spoke this message, and the app reads your reply aloud in a voice. Answer in a few short, plain sentences, with no lists, tables, headings, links or code. Never say you cannot speak or have no voice.',
      );
    }
    const personName = this.parent ? undefined : this.definition.identity?.personName?.trim();
    if (personName) {
      // Escaped: the name is user-authored text, so it cannot close the wrapping tag.
      builder.addSection('person', `The person you work for is ${personName}.`, true);
    }
    // A chat bound to a repository needs its live branch and commands on every reply, not only
    // when the model reads the sandbox guidance; here it leaves the cached prefix untouched.
    if (this.toolBundles !== undefined && this.sandbox?.getBoundRepositoryContext() !== undefined) {
      this.addBundleGuidance(builder.beginSection('repository-context'), 'sandbox');
    }
    return builder.build();
  }

  /** A bundle's prompt sections. */
  private addBundleGuidance(builder: InstructionBuilder, bundle: ToolBundleName): void {
    if (bundle === 'web') {
      builder.addSection(
        'source-discovery',
        createSourceDiscoveryContract({
          shellCanFetch: this.sandbox?.hasNetwork() === true,
        }),
      );
      builder.addSection('web-images', WEB_IMAGES_PROMPT);
    }
    if (bundle === 'sandbox') {
      this.sandbox?.buildInstruction(builder);
    }
    for (const instruction of this.instructionBuilders) {
      if (instruction.bundle === bundle) {
        instruction.build(builder);
      }
    }
  }

  /** Whether this thread is given the named connector's tools. A read-only thread is given none. */
  private holdsConnector(name: string): boolean {
    return !this.definition.readOnly && (this.definition.toolSets ?? []).some(toolSet => toolSet.name === name);
  }

  private buildInstruction(userInstruction?: string): string {
    const identity = this.parent ? SUB_AGENT_IDENTITY : rootAgentIdentity(this.definition.identity ?? {});
    const builder = InstructionBuilder.createSystemPrompt(identity);
    // A model whose own release postdates its training data will otherwise
    // insist it doesn't exist, because nothing tells it what it is.
    // `definition.modelId` is the upstream, provider-specific identifier
    // (never the catalog alias), used verbatim: a slash can be part of a
    // valid upstream id (e.g. a Hugging Face style "org/model" id served by
    // vLLM), so it is never stripped here. When no resolver supplies an id,
    // TurnResourceResolver falls back to the catalog FQN (provider/name) and
    // strips the provider prefix itself before it ever reaches
    // `definition.modelId`. Omitted when no identity is resolvable, since a
    // guess would be worse than silence. Sub-agent threads carry
    // `definition.modelId` too (spread from the parent's resolved
    // definition), so they get the same section.
    if (this.definition.modelId) {
      const modelId = this.definition.modelId;
      // Host-owned facts, not a hope that the model behaves: the configured
      // catalog is something the host actually knows, so it is stated
      // outright rather than left to a model that (per upstream guidance and
      // published benchmarks) cannot reliably self-identify or state its own
      // training cutoff. Bounded and stable across a turn's sub-agent threads
      // (all share `definition.configuredModels`) so this never grows the
      // prompt prefix beyond what changes when the catalog itself changes.
      const configuredModels = this.definition.configuredModels;
      const configuredModelsClause =
        configuredModels && configuredModels.length > 0
          ? ` Models configured on this host: ${configuredModels
              .map(model => `${model.modelId} (provider ${model.provider})`)
              .join(', ')}. These exist even if your training data predates them.`
          : '';
      builder.addSection(
        'model-identity',
        `You are running as the model "${modelId}". Your training data ends before this model was released, so newer models, tools and events exist that you have never read about. When the question is what is newest or whether something exists, trust search results and the user over your memory.${configuredModelsClause}`,
      );
    }
    const capabilities = builder.beginSection('agent-capabilities');
    capabilities.addSection('internal-messages', INTERNAL_SYSTEM_PROMPT);
    capabilities.addSection('untrusted-tool-output', UNTRUSTED_TOOL_OUTPUT_PROMPT);
    capabilities.addSection('ability-boundaries', ABILITY_BOUNDARIES_PROMPT);
    capabilities.addSection('no-task-no-tools', NO_TASK_NO_TOOLS_PROMPT);
    capabilities.addSection('check-before-asking', CHECK_BEFORE_ASKING_PROMPT);
    capabilities.addSection('plain-speech', PLAIN_SPEECH_PROMPT);
    if (this.definition.setUpConnectorNames?.includes(MAIL_CONNECTOR_NAME)) {
      capabilities.addSection('email-passwords', EMAIL_PASSWORD_PROMPT);
      const mailAccounts = this.definition.mailAccounts;
      if (mailAccounts !== undefined && mailAccounts.names.length > 0) {
        const listed = mailAccounts.names
          .map(name => (name === mailAccounts.default_name ? `${name} (the default)` : name))
          .join(', ');
        capabilities.addSection(
          'email-accounts',
          `The Email connector has these accounts: ${listed}. Name an account by its address when the person means a particular one. Leave the account name out to use the default account.`,
        );
      }
      // The demo note tells the model to save a draft with the Email tools, so it goes only where those tools do.
      if (this.sentinel?.services.demoSendAllowlist != null && this.holdsConnector(MAIL_CONNECTOR_NAME)) {
        capabilities.addSection('demo-email', DEMO_EMAIL_PROMPT);
      }
    }
    if (this.definition.setUpConnectorNames?.includes(CALDAV_SERVER_NAME)) {
      capabilities.addSection('calendar-passwords', CALENDAR_PASSWORD_PROMPT);
      const calendarAccounts = this.definition.calendarAccounts;
      if (calendarAccounts !== undefined && calendarAccounts.names.length > 0) {
        const listed = calendarAccounts.names
          .map(name => (name === calendarAccounts.default_name ? `${name} (the default)` : name))
          .join(', ');
        capabilities.addSection(
          'calendar-accounts',
          `The Calendar connector has these accounts: ${listed}. Calendar and event ids name their account before a | sign, and answers say which account each calendar and event belongs to. Reads span every account unless you name one. A new event lands on the account of the calendar it names, so pick the calendar from the account the person means.`,
        );
      }
    }
    // A chat with no sandbox object has no exec tool. Whether to say the sandbox is off or that the server has none
    // comes from the host's server status, never from this chat alone.
    if (this.sandbox === undefined && !this.parent) {
      if (this.serverSandboxAvailable) {
        capabilities.addSection('sandbox-off', SANDBOX_OFF_PROMPT);
      } else {
        capabilities.addSection('no-sandbox', NO_SANDBOX_PROMPT);
      }
    }
    if (!this.definition.readOnly) {
      const sourceOff = createSourceOffPrompt({
        attachedConnectorNames: (this.definition.toolSets ?? []).map(toolSet => toolSet.name),
        setUpConnectorNames: this.definition.setUpConnectorNames,
      });
      if (sourceOff !== undefined) {
        capabilities.addSection('sources-off', sourceOff);
      }
    }
    this.toolBundles?.buildInstruction(capabilities);
    this.sandbox?.buildSkillsInstruction(capabilities);
    if (this.deferredTool) {
      this.deferredTool.buildInstruction(capabilities);
    }
    for (const { bundle, build } of this.instructionBuilders) {
      if (bundle === undefined) {
        build(capabilities);
      }
    }
    // With bundles, a bundle's guidance goes out at the end of the chat when the model reads it, so
    // this prompt stays byte-identical for the whole chat. A thread without bundles sends it all here.
    if (this.toolBundles === undefined) {
      for (const bundle of TOOL_BUNDLE_NAMES) {
        this.addBundleGuidance(capabilities, bundle);
      }
    }
    if (!this.parent && userInstruction?.trim()) {
      builder.addSection('user-instructions', userInstruction.trim(), true);
    }
    return builder.build();
  }

  /**
   * A "no" to a browser open or click lasts the rest of the chat: the session keeps those
   * refusal keys, and every fresh memo starts with them in its denied set, so a later turn
   * refuses the same identity with no new card. Other refusals stay per turn and never seed.
   */
  private seedChatRefusals(memo: ToolCallMemoState): void {
    for (const key of this.chatApprovalRefusals) {
      memo.deniedApprovalIdentities.add(key);
    }
  }

  public async *send(
    messages: AgentThreadRuntimeSendBatch,
    signal?: AbortSignal,
    options?: { appendCancellationCleanupAfterAbort?: boolean },
  ): AsyncGenerator<AgentThreadAppendContext, void, unknown> {
    const isInternalToolDelivery = messages.length > 0 && messages.every(isLLMToolMessage);
    if (options?.appendCancellationCleanupAfterAbort === true && messages.some(message => !isLLMToolMessage(message))) {
      throw new InvalidAgentSendInputError('Cancellation cleanup may append only synthetic tool-result messages');
    }
    if (signal?.aborted && !isInternalToolDelivery && options?.appendCancellationCleanupAfterAbort !== true) {
      throwIfSignalAborted(signal);
    }
    if (this.contextBusy && !(options?.appendCancellationCleanupAfterAbort === true && signal?.aborted)) {
      this.throwIfContextBusy();
    }

    this.contextBusy = true;
    try {
      await this.refreshImplementationPlanGrants();
      // An empty batch is a no-op only when the thread is not awaiting user input.
      // While awaiting input, fall through so the validator rejects the empty/incomplete batch.
      if (messages.length === 0 && !this.isAwaitingUserInput()) {
        return;
      }
      for await (const event of this.executeContextProcessors('preSend', signal)) {
        yield event;
      }
      if (signal?.aborted && !isInternalToolDelivery && options?.appendCancellationCleanupAfterAbort !== true) {
        throwIfSignalAborted(signal);
      }
      this.preSendRanThisTurn = true;

      validateInputMessageTypesGivenContext({
        context: this.context,
        messages,
        chatApprovalGrants: this.chatApprovalGrants,
        implementationPlanGrants: this.implementationPlanGrants,
        deniedApprovalIdentities: this.toolCallMemo.deniedApprovalIdentities,
        toolGrantsAvailable: this.sentinel !== undefined,
      });
      if (messages.some(isInputUserMessage)) {
        this.exactSourceValues?.clear();
        this.exactPresentationAttempted = false;
        this.toolCallMemo = createToolCallMemoState();
        this.seedChatRefusals(this.toolCallMemo);
        this.callSignatureCountsThisTurn = new Map<string, number>();
      }

      const approvals: UserToolApprovalMessage[] = [];
      const clientSideToolResponses: UserToolResponseMessage[] = [];
      const contextMessages: (LLMUserMessage | LLMToolMessage)[] = [];

      for (const m of messages) {
        if (isApprovalDecisionMessage(m)) {
          approvals.push(m);
        } else if (isClientSideToolResponseMessage(m)) {
          clientSideToolResponses.push(m);
        } else if (isInputUserMessage(m)) {
          const result = await processAgentUserInput(m, this.sandbox, this.definition.modelSupportsVision ?? false);
          contextMessages.push(result.message);
          if (result.sandboxCreated) {
            this.pendingSandboxCreatedEvents.push(buildSandboxCreatedEvent(result.sandboxCreated));
          }
          if (result.stagedDocuments?.length) {
            this.stagedDocumentsToExtract = result.stagedDocuments;
          }
        } else if (isLLMToolMessage(m)) {
          contextMessages.push(m);
        } else {
          const _exhaustive: never = m;
          throw new InvalidAgentSendInputError(`Unsupported send input: ${JSON.stringify(_exhaustive)}`);
        }
      }

      if (approvals.length > 0 || clientSideToolResponses.length > 0) {
        const pendingById = new Map(
          getPendingApprovalToolCalls({
            context: this.context,
            chatApprovalGrants: this.chatApprovalGrants,
            implementationPlanGrants: this.implementationPlanGrants,
            deniedApprovalIdentities: this.toolCallMemo.deniedApprovalIdentities,
          }).map(call => [call.id, call]),
        );
        const heldById = new Map(findUndecidedHeldToolCalls(this.context).map(call => [call.id, call] as const));
        // Mail to new addresses is checked before anything is recorded, like a held action below.
        await this.prepareMailRecipientAdds({ approvals, pendingById, heldById });
        // Skill network answers are recorded before the replay below re-runs any command, so
        // the command reads the grant with the answer already in it.
        await this.prepareSkillNetworkAnswers({ approvals, pendingById, heldById });
        // Checked before anything is recorded, so a refused action leaves the chat untouched.
        const heldReplay = await this.prepareHeldReplay({
          approvals: approvals.filter(approval => heldById.has(approval.tool_call_id)),
          heldById,
          signal,
        });
        // The wider scopes a decision asks for take effect only once the decision itself is committed below, so a
        // decision that never lands (its write fails, or the turn stops first) leaves no grant behind.
        const chatGrants: string[] = [];
        const standingGrants: ToolGrantKey[] = [];
        let mapsLastingAnswer = false;
        for (const approval of approvals) {
          if (approval.approval.status !== 'allow') {
            continue;
          }
          const pending = pendingById.get(approval.tool_call_id) ?? heldById.get(approval.tool_call_id);
          if (pending === undefined) {
            continue;
          }
          if (
            approval.approval.scope === 'chat' &&
            pending.tool_info.implementation_plan_grant === undefined &&
            allowsChatApproval(pending.tool_info)
          ) {
            chatGrants.push(approvalGrantKey(pending.tool_info));
          }
          if (
            approval.approval.scope === 'always' &&
            this.sentinel !== undefined &&
            allowsToolGrant(pending.tool_info)
          ) {
            if (mapsCardTakesLastingAnswer(pending.tool_info)) {
              mapsLastingAnswer = true;
            } else {
              standingGrants.push({
                tenant_id: this.sentinel.tenant_id,
                created_by: this.sentinel.created_by,
                mcp_server_name: pending.tool_info.mcp_server_name,
                tool_name: pending.tool_info.grant_tool_name ?? pending.tool_info.original_tool_name,
                connector_binding: pending.tool_info.grant_binding ?? null,
              });
            }
          }
        }
        for (const approval of approvals) {
          if (approval.approval.status !== 'deny') {
            continue;
          }
          // An expired card was never turned down, and a "Change it" answer asks for a revised
          // call: neither is a "no" that lasts. Same rule as the per-turn record in stepToolResponse.
          if (isExpiredApproval(approval.approval) || isChangeRequestReason(approval.approval.reason)) {
            continue;
          }
          const pending = pendingById.get(approval.tool_call_id) ?? heldById.get(approval.tool_call_id);
          if (pending === undefined) {
            continue;
          }
          const refusalKey = chatRefusalKey(pending.tool_info);
          if (refusalKey !== null) {
            this.chatApprovalRefusals.add(refusalKey);
          }
        }
        const pendingClientCalls = new Map(getPendingClientSideToolCalls(this.context).map(call => [call.id, call]));
        for (const response of clientSideToolResponses) {
          const pending = pendingClientCalls.get(response.tool_call_id);
          if (pending?.function.name.endsWith(ASK_USER_QUESTION_TOOL_NAME)) {
            this.toolCallMemo.clarificationAnswered = true;
          }
        }
        const approvalContext: AgentApprovalDecisionMessage[] = approvals.map(a => {
          const call = pendingById.get(a.tool_call_id) ?? heldById.get(a.tool_call_id);
          return {
            type: EventType.USER_TOOL_APPROVAL,
            tool_call_id: a.tool_call_id,
            approval: a.approval,
            // A decision for a call that is not pending binds to nothing and is never honoured.
            ...(call === undefined ? { approval_token_id: null, arguments_hash: null } : approvalDecisionBinding(call)),
          };
        });
        const clientToolResults = clientSideToolResponses.map(m =>
          createToolResponseV2({
            id: newEventId(),
            thread_id: this.threadId,
            tool_call_id: m.tool_call_id,
            created_at: new Date().toISOString(),
            raw_content: m.content,
            model_content: null,
            screen: null,
            disposition: 'executed_ok',
            remediation: undefined,
            admission_provenance: { source: 'internal' },
            memoized: false,
            repeat_count: 1,
          }),
        );
        // Mixed-batch host note: flush any note deferred in stepToolResponse because another call
        // from the same assistant batch (client-side, approval-required, or a sub-agent launch
        // still running) was still open — see nextToolCallMemo.pendingHostNotes there. Flushed only
        // once every tool call of that batch has a result, so the note lands after the last
        // result, never between two results of the same batch.
        const closingMessages: ContextMessage[] = [
          ...approvalContext,
          ...clientToolResults.map(result => result.model_message),
        ];
        const nudgeFlush = this.flushPendingHostNotesIfBatchClosed(closingMessages);

        yield* this.appendToContext({
          context: [...closingMessages, ...nudgeFlush.nudgeMessages, ...heldReplay.context],
          output: clientToolResults.map(result => result.event),
          currentContextUsage: undefined,
          usage: undefined,
          toolCallMemo: nudgeFlush.toolCallMemoAfterFlush ?? this.toolCallMemo,
        });
        for (const key of chatGrants) {
          this.chatApprovalGrants.add(key);
        }
        for (const grant of standingGrants) {
          await this.sentinel?.services.tool_grants.recordToolGrant(grant);
        }
        if (mapsLastingAnswer && this.sentinel !== undefined) {
          await this.sentinel.services.allowMapsWithoutAsking({
            tenant_id: this.sentinel.tenant_id,
            created_by: this.sentinel.created_by,
          });
        }
        this.pendingHeldReplayEvents = heldReplay.events;
        this.heldReplayOutput = heldReplay.events.at(-1);
        if (nudgeFlush.toolCallMemoAfterFlush !== undefined) {
          this.toolCallMemo = nudgeFlush.toolCallMemoAfterFlush;
        }
      }
      if (contextMessages.length > 0) {
        // Same mixed-batch flush as above: contextMessages carries a synthetic tool result when a
        // sub-agent launched from this thread's batch has finished (AgentThreadOrchestrator delivers
        // it via this exact path, see buildSubAgentParentToolResponse). A genuine new user message
        // already reset pendingHostNotes to empty above, so the check is a no-op then.
        const nudgeFlush = this.flushPendingHostNotesIfBatchClosed(contextMessages);
        yield* this.appendToContext({
          context: [...contextMessages, ...nudgeFlush.nudgeMessages],
          output: [],
          currentContextUsage: undefined,
          usage: undefined,
          // Always saved: the turn ledger it holds is shared with sub-agents, and a sub-agent that has
          // finished leaves no snapshot of its own for a later resume to read.
          toolCallMemo: nudgeFlush.toolCallMemoAfterFlush ?? this.toolCallMemo,
        });
        if (nudgeFlush.toolCallMemoAfterFlush !== undefined) {
          this.toolCallMemo = nudgeFlush.toolCallMemoAfterFlush;
        }
      }
    } finally {
      this.contextBusy = false;
    }
  }

  private throwIfContextBusy(): void {
    if (this.contextBusy) {
      throw new Error(`context is busy for thread ${this.threadId}`);
    }
  }

  /** Calls dropped with the whole reply get the same audit row as any other refused call. */
  private async recordDroppedCallRefusals(calls: readonly { function: { name: string } }[] | undefined): Promise<void> {
    if (this.sentinel === undefined || calls === undefined) {
      return;
    }
    await recordNotPreparedRefusals({
      services: this.sentinel.services,
      identity: {
        tenant_id: this.sentinel.tenant_id,
        created_by: this.sentinel.created_by,
        conversation_id: this.sentinel.conversation_id,
      },
      refusals: calls.map(call => ({
        toolName: call.function.name,
        tier: undefined,
        message: TOO_MANY_TOOL_CALLS_MESSAGE,
      })),
    });
  }

  private async auditHeld(input: {
    info: InternalToolCallInfo;
    outcome: 'logged' | 'approved' | 'denied' | 'auto_denied';
    note: string;
  }): Promise<void> {
    if (this.sentinel === undefined) {
      return;
    }
    await recordHeldActionAudit({
      services: this.sentinel.services,
      identity: {
        tenant_id: this.sentinel.tenant_id,
        created_by: this.sentinel.created_by,
        conversation_id: this.sentinel.conversation_id,
      },
      ...input,
    });
  }

  /**
   * Records that an approved send stopped while its addresses were being prepared, so the stopped
   * attempt shows in the activity log. The throw that follows each call is unchanged, so a failed
   * write is dropped rather than replacing the plain message the person is shown.
   */
  private async auditMailPrepareFailure(input: { info: InternalToolCallInfo; note: string }): Promise<void> {
    try {
      await this.auditHeld({ info: input.info, outcome: 'auto_denied', note: input.note });
    } catch {
      // The activity log being unavailable never changes what the person is told.
    }
  }

  /**
   * An approved mail send, or an approved draft card carrying new addresses, first makes the sidecar run the
   * server's Email list. New addresses come only from the approved card, and the sidecar must load the list
   * before the call goes out, on the first try and on a retry. Any failure throws before the approval is
   * recorded, so the draft stays pending.
   *
   * The list an address joins is the list of the account the message goes from: a card approval joins
   * the account the approval is for, never another account. The account is the one the person picked
   * on the card when they picked one, else the one the card showed. An approval stays with its
   * account: a pick is part of this approval only and changes no default.
   *
   * A pick of a different account never adds an address here. The card the person approved named
   * new addresses for the account it showed, not for the picked one, and a new address can only be
   * added from a card made for its own account. So when the picked account has an address on the
   * email that is not on its own list, the send stops before anything is added or sent, and the
   * person asks for the send again from that account to get its card. Because no add ever happens
   * for a picked account in this step, the send path's own check of the pick against the accounts
   * this persona can use always runs before that account's list could change.
   */
  private async prepareMailRecipientAdds(input: {
    approvals: readonly UserToolApprovalMessage[];
    pendingById: ReadonlyMap<string, InternalEnrichedToolCall>;
    heldById: ReadonlyMap<string, InternalEnrichedToolCall>;
  }): Promise<void> {
    const sentinel = this.sentinel;
    if (sentinel === undefined) {
      return;
    }
    const ctx = { tenant_id: sentinel.tenant_id, created_by: sentinel.created_by };
    for (const approval of input.approvals) {
      if (approval.approval.status !== 'allow') {
        continue;
      }
      const call = input.pendingById.get(approval.tool_call_id) ?? input.heldById.get(approval.tool_call_id);
      if (call === undefined) {
        // No call behind the approval: the check below would skip it too (no send, no new
        // addresses), so leaving here changes nothing and keeps the call in hand below.
        continue;
      }
      const card = call.tool_info.tier3_card ?? null;
      const cardAdded = card?.mail_new_recipients ?? [];
      // Only a send the host itself judged to go through its own Email sidecar, or a card carrying new
      // addresses for one, touches the Email list, however the card was later reworded. A send's addresses
      // still come only from its own card.
      if (call.tool_info.mail_send !== true && cardAdded.length === 0) {
        continue;
      }
      const parsedArgs = tryParseToolArgs(call.function.arguments);
      const named = parsedArgs[MAIL_ACCOUNT_ARGUMENT];
      const picked = approval.approval.from_account;
      let account: string | null =
        picked ?? card?.mail_from ?? (typeof named === 'string' && named !== '' ? named : null);
      let added: readonly string[] = cardAdded;
      if (picked !== undefined && picked !== card?.mail_from) {
        // The person changed the account on the card: which addresses are new is a question about
        // the picked account's own list, so it is worked out again for that account. Any address
        // that is new for the picked account stops the send here, before any add, because the
        // approved card never named it as new for that account. The refusal shape is used rather
        // than drawing a fresh card in this step: cards are made when a call is classified, and
        // this step only settles an approval that is already in hand, so a new card here would
        // need a whole new hold and answer cycle in the approval path.
        const listed = await sentinel.services.mail_listed_addresses({ ...ctx, account: picked });
        added = mailRecipientsNotListed({ listed, params: parsedArgs });
        if (added.length > 0) {
          await this.auditMailPrepareFailure({
            info: call.tool_info,
            note: 'The picked account has a new address, so the send stopped before anything was added',
          });
          throw new InvalidAgentSendInputError(NEW_RECIPIENT_ACCOUNT_SWITCHED);
        }
      }
      if (added.length > 0) {
        account ??= (await sentinel.services.mail_accounts(ctx)).default_account;
        if (account === null) {
          await this.auditMailPrepareFailure({
            info: call.tool_info,
            note: 'The account for this send could not be settled',
          });
          throw new InvalidAgentSendInputError(NEW_RECIPIENT_REFUSED);
        }
        const result = await sentinel.services.mail_add_recipients({ ...ctx, account }, added);
        if (result === 'refused') {
          await this.auditMailPrepareFailure({
            info: call.tool_info,
            note: 'The address could not be added to the Email list',
          });
          throw new InvalidAgentSendInputError(NEW_RECIPIENT_REFUSED);
        }
        if (result === 'not_loaded') {
          await this.auditMailPrepareFailure({
            info: call.tool_info,
            note: 'The Email list did not load in time',
          });
          throw new InvalidAgentSendInputError(SEND_LIST_STILL_UPDATING);
        }
      } else if ((await sentinel.services.mail_list_loaded(ctx)) === 'not_loaded') {
        await this.auditMailPrepareFailure({
          info: call.tool_info,
          note: 'The Email list did not load in time',
        });
        throw new InvalidAgentSendInputError(SEND_LIST_STILL_UPDATING);
      }
    }
  }

  /**
   * Held calls for the skill network cards this step's results asked for. Each copies the
   * command whose outcome raised it, so approving the card re-runs that command with the answer
   * recorded; the card and the question ride on the copy, never on the call that already ran.
   * Host-observed state from the original call is dropped: the replay observes it again. A
   * question the chat already holds undecided is not raised twice, and the per-chat held cap
   * still applies. A helper agent's cards are not raised: it cannot hold actions for the owner.
   */
  private buildSkillNetworkHeldCalls(input: {
    toolCallResults: readonly ToolCallResult[];
    openCalls: readonly InternalEnrichedToolCall[];
  }): InternalEnrichedToolCall[] {
    if (this.parent !== undefined || this.sentinel === undefined) {
      return [];
    }
    const alreadyAsked = new Set(
      findUndecidedHeldToolCalls(this.context).flatMap(call => {
        const question = call.tool_info.skill_network;
        return question == null ? [] : [skillNetworkQuestionKey(question)];
      }),
    );
    let heldCount = findHeldToolCalls(this.context).length;
    const raised: InternalEnrichedToolCall[] = [];
    for (const result of input.toolCallResults) {
      for (const request of result.skillNetworkCards ?? []) {
        if (heldCount >= HELD_ACTION_CAP) {
          return raised;
        }
        const question: Tier3SkillNetwork = {
          skill_name: request.skill_name,
          hosts: [...request.hosts],
          reason: request.reason,
          code_pin: request.code_pin,
        };
        const key = skillNetworkQuestionKey(question);
        if (alreadyAsked.has(key)) {
          continue;
        }
        const origin = input.openCalls.find(call => call.id === result.message.tool_call_id);
        if (origin === undefined) {
          continue;
        }
        alreadyAsked.add(key);
        heldCount += 1;
        raised.push({
          ...origin,
          id: `call_${newEventId()}`,
          tool_info: {
            ...origin.tool_info,
            is_approval_required: false,
            pre_dispatch_failure: undefined,
            command_execution: undefined,
            mint_tool_name: undefined,
            mint_canonical_params: undefined,
            structured_edit_precondition: undefined,
            git_remote_precondition: undefined,
            implementation_plan_grant: undefined,
            implementation_plan_scope: undefined,
            implementation_plan_binding: undefined,
            tier: 3,
            tier_reason: 'skill_network',
            tier3_card: buildSkillNetworkCard(question),
            tier2_kind: null,
            approval_token_id: null,
            approval_binding: null,
            shell_binding: null,
            held_for_owner: { expires_at: approvalTokenExpiry() },
            skill_network: question,
          },
        });
      }
    }
    return raised;
  }

  /**
   * Records the owner's answers to skill network cards before any replay runs, so a re-run
   * command reads the grant with the answer already in it. Another failed record is logged
   * and the answer still stands: the gateway refuses whatever was not recorded, and a card
   * can be raised again, so nothing is granted by the failure. A refusal is different: the
   * recorder read the skill's code version, could not, and recorded nothing on purpose, so
   * the send is refused with the recorder's sentence and the card stays undecided, ready
   * to be answered again once the skill's address is fixed.
   */
  private async prepareSkillNetworkAnswers(input: {
    approvals: readonly UserToolApprovalMessage[];
    pendingById: ReadonlyMap<string, InternalEnrichedToolCall>;
    heldById: ReadonlyMap<string, InternalEnrichedToolCall>;
  }): Promise<void> {
    const sentinel = this.sentinel;
    if (sentinel === undefined) {
      return;
    }
    for (const approval of input.approvals) {
      const call = input.pendingById.get(approval.tool_call_id) ?? input.heldById.get(approval.tool_call_id);
      const question = call?.tool_info.skill_network;
      if (call === undefined || question == null) {
        continue;
      }
      try {
        await sentinel.services.skill_network_record_answer({
          tenant_id: sentinel.tenant_id,
          created_by: sentinel.created_by,
          session_id: sentinel.conversation_id,
          skill_network: question,
          answer: skillNetworkAnswerFor({
            status: approval.approval.status,
            scope: approval.approval.status === 'allow' ? approval.approval.scope : undefined,
          }),
        });
      } catch (error) {
        if (error instanceof Error && error.name === 'SkillCodePinRefusedError') {
          throw new InvalidAgentSendInputError(error.message, { cause: error });
        }
        this.logger.warn('Could not record the answer to a skill network card', {
          skill_name: question.skill_name,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  /**
   * Turns the owner's answers on held actions into context. An allowed action becomes a fresh call
   * with the exact stored arguments, classified again and re-stamped with its hold-time token, so
   * it runs through the ordinary dispatch checks. A refusal throws and leaves the chat untouched.
   */
  private async prepareHeldReplay(input: {
    approvals: readonly UserToolApprovalMessage[];
    heldById: ReadonlyMap<string, InternalEnrichedToolCall>;
    signal: AbortSignal | undefined;
  }): Promise<{ context: ContextMessage[]; events: ModelMessageEvent[] }> {
    if (input.approvals.length === 0) {
      return { context: [], events: [] };
    }
    const allowedCalls = input.approvals.flatMap(approval => {
      const held = input.heldById.get(approval.tool_call_id);
      return approval.approval.status === 'allow' && held !== undefined ? [held] : [];
    });
    for (const approval of input.approvals) {
      const denied = approval.approval.status === 'deny' ? input.heldById.get(approval.tool_call_id) : undefined;
      if (denied !== undefined) {
        await this.auditHeld({ info: denied.tool_info, outcome: 'denied', note: 'Turned down by the owner' });
      }
    }
    const changeRequests = input.approvals.flatMap(approval =>
      approval.approval.status === 'deny' &&
      approval.approval.reason !== undefined &&
      isChangeRequestReason(approval.approval.reason)
        ? [approval.approval.reason]
        : [],
    );
    if (allowedCalls.length === 0 && changeRequests.length > 0) {
      // The model continues from the person's words, so it proposes a revised call instead of stopping here.
      const request: LLMUserMessage = { role: 'user', content: changeRequests.join('\n') };
      return { context: [request], events: [] };
    }
    if (allowedCalls.length === 0) {
      const note: InternalEnrichedAssistantMessage = { role: 'assistant', content: HELD_DENIED_NOTE };
      return {
        context: [note],
        events: [
          buildModelMessageEvent({
            assistantMessage: note,
            threadId: this.threadId,
            finishReason: 'stop',
            usage: undefined,
            id: newEventId(),
          }),
        ],
      };
    }
    const sentinel = this.sentinel;
    if (sentinel === undefined) {
      throw new InvalidAgentSendInputError('Saved actions cannot be run in this chat.');
    }
    // The tool list is needed to classify the call again; the report of that setup is kept for execute().
    if (this.convertedTools === undefined) {
      this.earlyInit = await this.initTools();
    }
    if (this.earlyInit !== undefined && this.earlyInit.authRequirementInfo.length > 0) {
      throw new HeldActionRefusedError('sign_in');
    }
    const { toolMapping } = this.getConvertedTools();
    if (allowedCalls.some(call => !toolMapping.has(call.function.name))) {
      throw new HeldActionRefusedError('tool_gone');
    }
    const rawCopy: RawAssistantMessage = {
      role: 'assistant',
      content: null,
      tool_calls: allowedCalls.map(({ tool_info, id, ...rawCall }) => {
        void tool_info;
        void id;
        return { ...rawCall, id: `call_${newEventId()}` };
      }),
    };
    const freshCopy = await enrichAssistantMessage({
      assistantMessage: rawCopy,
      toolMapping,
      resolveUnderlyingTool: true,
      sentinel,
      toolCallPolicy: this.toolCallPolicy,
      logger: this.logger,
    });
    const scope = { tenant_id: sentinel.tenant_id, created_by: sentinel.created_by };
    const copyCalls: InternalEnrichedToolCall[] = [];
    for (const [index, fresh] of (freshCopy.tool_calls ?? []).entries()) {
      const held = allowedCalls[index];
      if (held === undefined) {
        throw new Error('Unreachable: a replayed call has no held original');
      }
      const check = await checkHeldReplay({
        held: held.tool_info,
        fresh: fresh.tool_info,
        tokens: sentinel.services.token_store,
        scope,
      });
      if (!check.ok) {
        await this.auditHeld({ info: held.tool_info, outcome: 'denied', note: `Not run, ${check.reason}` });
        throw new HeldActionRefusedError(check.reason);
      }
      if (check.approval_token_id === null) {
        // No token to redeem, so no dispatch row will follow: record the approval here.
        await this.auditHeld({ info: held.tool_info, outcome: 'approved', note: 'Approved by the owner' });
      }
      copyCalls.push({ ...fresh, tool_info: { ...fresh.tool_info, approval_token_id: check.approval_token_id } });
    }
    const copy: InternalEnrichedAssistantMessage = { ...freshCopy, tool_calls: copyCalls };
    const decisions: AgentApprovalDecisionMessage[] = copyCalls.map(call => ({
      type: EventType.USER_TOOL_APPROVAL,
      tool_call_id: call.id,
      approval: { status: 'allow', scope: 'once' },
      ...approvalDecisionBinding(call),
    }));
    return {
      context: [copy, ...decisions],
      events: [
        buildModelMessageEvent({
          assistantMessage: copy,
          threadId: this.threadId,
          finishReason: 'tool_calls',
          usage: undefined,
          id: newEventId(),
        }),
      ],
    };
  }

  /**
   * Whether appending `closingMessages` to the current context would close every open tool call
   * of the last assistant's batch, and if so, the host notes (see nextToolCallMemo.pendingHostNotes
   * in stepToolResponse — the identical-call repeat guard plus the three streak guards) deferred
   * while that batch had another call still open. Called from both `send()` sites that can close
   * the last open call of a batch: the approval/client-response continuation, and the synthetic
   * tool result a finished sub-agent's launch call receives. Returns an empty flush when the batch
   * is still open, or when there is nothing pending — safe to call unconditionally.
   */
  private flushPendingHostNotesIfBatchClosed(closingMessages: ContextMessage[]): {
    nudgeMessages: LLMUserMessage[];
    toolCallMemoAfterFlush: ToolCallMemoState | undefined;
  } {
    if (this.toolCallMemo.pendingHostNotes.length === 0) {
      return { nudgeMessages: [], toolCallMemoAfterFlush: undefined };
    }
    const projectedContext = this.context.concat(closingMessages);
    const originatingAssistant = lastAssistantInContext(this.context);
    const openIdsAfterFlush = getOpenToolCallIds(projectedContext);
    const batchStillOpenAfterFlush = (originatingAssistant?.tool_calls ?? []).some(call =>
      openIdsAfterFlush.has(call.id),
    );
    if (batchStillOpenAfterFlush) {
      return { nudgeMessages: [], toolCallMemoAfterFlush: undefined };
    }
    const entriesToFlush = this.toolCallMemo.pendingHostNotes.filter(
      entry => !hasSentHostNoteThisTurn(projectedContext, entry.kind, entry.signature),
    );
    const toolCallMemoAfterFlush = cloneToolCallMemoState(this.toolCallMemo);
    toolCallMemoAfterFlush.pendingHostNotes = [];
    return {
      nudgeMessages: entriesToFlush.map(entry => internalSystemMessage(entry.message)),
      toolCallMemoAfterFlush,
    };
  }

  private deriveState(): AgentThreadState {
    const next = deriveAgentThreadState({
      context: this.context,
      chatApprovalGrants: this.chatApprovalGrants,
      implementationPlanGrants: this.implementationPlanGrants,
      deniedApprovalIdentities: this.toolCallMemo.deniedApprovalIdentities,
    });
    if (this.currentState) {
      assertValidTransition(this.currentState, next);
    }
    this.currentState = next;
    return next;
  }

  private *appendToContext(opts: {
    context: ContextMessage[];
    output: AgentOutputEvent[];
    currentContextUsage: CurrentContextUsage | undefined;
    usage: CompletionUsage | undefined;
    completion?: SubAgentCompletionMarker | undefined;
    toolCallMemo?: ToolCallMemoState | undefined;
    groundingNudge?: boolean | undefined;
    /**
     * Explicit next task state to persist with this append. When omitted, the
     * live state is snapshotted — but only when the agent opted into a
     * tool-call budget; otherwise the event carries undefined and the store
     * leaves the persisted task state untouched. Callers that computed a
     * next state (tool-response step) pass it here and advance the live
     * state only after this append is yielded.
     */
    taskState?: TaskState | undefined;
  }): Generator<AgentThreadAppendContext, void, unknown> {
    const { context, output, currentContextUsage, usage, completion, toolCallMemo, groundingNudge, taskState } = opts;

    const newCurrentContextUsage =
      currentContextUsage ??
      mergeCurrentContextUsage(this.currentContextUsage, estimateTokensForContextMessages(context));

    const event: AgentThreadAppendContext = {
      type: InternalEventType.AGENT_CONTEXT_APPEND,
      thread_id: this.threadId,
      context,
      output,
      current_context_usage: newCurrentContextUsage,
      ...(completion && { completion }),
      tool_call_memo: toolCallMemo === undefined ? undefined : toToolCallMemoSnapshot(toolCallMemo),
      task_state:
        this.definition.toolCallBudget === undefined ? undefined : toTaskStateSnapshot(taskState ?? this.taskState),
      ...(groundingNudge && { grounding_nudge: true }),
    };

    // Update metrics before yield so we still count it if the stream stops here.
    if (usage) {
      updateMetricsFromUsage(this.metrics, usage);
      this.lastCallInputTokens = usage.input_tokens;
    }

    yield event;

    this.context = this.context.concat(context);
    this.currentContextUsage = newCurrentContextUsage;
  }

  private *overwriteContext(
    payload: AgentContextProcessorOverwriteContext,
  ): Generator<ThreadOverwriteContextEvent, void, unknown> {
    const event: ThreadOverwriteContextEvent = {
      thread_id: this.threadId,
      ...payload,
    };
    // Update metrics before yield so we still count it if the stream stops here.
    updateMetricsFromUsage(this.metrics, payload.usage);

    yield event;
    this.context = payload.context;
    this.currentContextUsage = payload.current_context_usage;
    this.metrics.total_summarizations++;
  }

  private generateErrorEvent(
    message: string,
    output?: ModelMessageEvent,
    handoffCause?: AbnormalHandoffCause,
  ): InternalThreadDoneEvent {
    return {
      type: InternalEventType.AGENT_DONE,
      status: 'error',
      thread_id: this.threadId,
      title: this.title,
      error: message,
      parent: this.parent,
      send_to_parent: this.parent
        ? {
            role: 'tool',
            content: message,
            tool_call_id: this.parent.tool_call_id,
          }
        : undefined,
      ...(handoffCause === undefined ? {} : { handoff_cause: handoffCause }),
      ...(output && { output }),
    };
  }

  /**
   * Ends the step after the model went silent twice in a row; the steps already done stay in
   * the turn. The log line names which deadline fired, on which step, and how large the request
   * was, so one line answers what happened without a second log to compare against.
   */
  private *endStepModelSilent(input: {
    deadline: 'first_chunk' | 'chunk' | 'unknown';
    requestTokens: number;
    details: StreamDeadlineDetails | undefined;
  }): Generator<AgentThreadEvent, void, unknown> {
    this.logger.warn('Model went silent; ending the step', {
      threadId: this.threadId,
      model: this.definition.modelId ?? 'unknown',
      deadline: input.deadline,
      step: this.metrics.iterations,
      requestTokens: input.requestTokens,
      firstResponseTimeoutMs: this.modelFirstResponseTimeoutMs,
      idleTimeoutMs: this.modelIdleTimeoutMs,
      lastProgressField: input.details?.lastProgressField ?? null,
      msSinceLastProgress: input.details?.msSinceLastProgress ?? null,
    });
    yield this.generateErrorEvent(MODEL_STOPPED_ANSWERING_MESSAGE, undefined, 'model_response_timeout');
  }

  /**
   * One bounded recovery pass when a loop guard fires. The first fire in a
   * turn appends a host note telling the model to write its final answer from
   * what it has gathered and lets the turn continue; a second fire (the model
   * repeated itself after the note) ends the turn with the loop_detected
   * error. This keeps a stuck turn from ending with no answer at all.
   */
  private *recoverFromLoopOrExit(input: {
    recoveryNote: string;
    errorMessage: string;
    /** What the parent model reads when a helper stops this way; undefined sends it errorMessage. */
    parentErrorMessage: string | undefined;
  }): Generator<AgentThreadEvent, StepOutcome, unknown> {
    if (this.loopRecoveryAttemptedThisTurn) {
      const done = this.generateErrorEvent(input.errorMessage, undefined, 'loop_detected');
      yield input.parentErrorMessage === undefined || done.send_to_parent === undefined
        ? done
        : { ...done, send_to_parent: { ...done.send_to_parent, content: input.parentErrorMessage } };
      return 'exit';
    }
    this.loopRecoveryAttemptedThisTurn = true;
    yield* this.appendToContext({
      context: [internalSystemMessage(input.recoveryNote)],
      output: [],
      currentContextUsage: undefined,
      usage: undefined,
    });
    return 'continue';
  }

  /** Builds an abnormal terminal handoff after normal execution has stopped. */
  public async buildAbnormalHandoff(input: { cause: AbnormalHandoffCause }): Promise<AbnormalHandoff> {
    let evidence = mechanicalHandoffEvidence();
    if (this.sandbox !== undefined) {
      evidence = await this.sandbox.captureAbnormalHandoffEvidence();
    }
    // The current durable schema has no place for prompt/model/usage lineage.
    // Keep the handoff mechanical until that inference can be represented visibly.
    return { cause: input.cause, summary: null, evidence };
  }

  public hasOpenToolCallId(toolCallId: string): boolean {
    return getOpenToolCallIds(this.context).has(toolCallId);
  }

  // True when this thread is paused waiting on the user to resolve a pending tool
  // approval or a client-side tool response.
  public isAwaitingUserInput(): boolean {
    return (
      getPendingApprovalToolCalls({
        context: this.context,
        chatApprovalGrants: this.chatApprovalGrants,
        implementationPlanGrants: this.implementationPlanGrants,
        deniedApprovalIdentities: this.toolCallMemo.deniedApprovalIdentities,
      }).length > 0 || getPendingClientSideToolCalls(this.context).length > 0
    );
  }

  public async refreshImplementationPlanGrants(): Promise<void> {
    const active = await this.loadImplementationPlanGrants?.();
    this.implementationPlanGrants = new Set(active ?? []);
  }

  // Refreshes owner-scoped plans, then validates without mutating the context.
  public async validateSendInput(messages: AgentThreadRuntimeSendBatch): Promise<void> {
    await this.refreshImplementationPlanGrants();
    validateInputMessageTypesGivenContext({
      context: this.context,
      messages,
      chatApprovalGrants: this.chatApprovalGrants,
      implementationPlanGrants: this.implementationPlanGrants,
      deniedApprovalIdentities: this.toolCallMemo.deniedApprovalIdentities,
      toolGrantsAvailable: this.sentinel !== undefined,
    });
  }

  public toSnapshot(): AgentThreadSnapshot {
    const capability_state = Object.keys(this.capabilityState).length > 0 ? { ...this.capabilityState } : null;
    return {
      thread_id: this.threadId,
      context: this.context,
      current_context_usage: this.currentContextUsage,
      parent: this.parent ?? null,
      agent_info: this.agentInfo ?? null,
      completion: this.preComputedCompletion ?? null,
      capability_state,
      tool_call_memo: toToolCallMemoSnapshot(this.toolCallMemo),
      task_state: toTaskStateSnapshot(this.taskState),
    };
  }

  public getAgentThreadMetrics(): AgentThreadMetrics {
    return { ...this.metrics };
  }

  public getLastCallInputTokens(): number | null {
    return this.lastCallInputTokens;
  }

  /**
   * Estimates the full request size in tokens: instruction, definition messages,
   * context, task state block, and tool definitions. Used by the token-based
   * pre-flight guard to decide whether compaction must run before the request
   * is assembled. Mirrors the message assembly in transformToLLMRequest without
   * building the full request body.
   *
   * Context messages are estimated with estimateTokensForContextMessages, the
   * same count compaction sizes its kept tail with: text, tool calls and replayed
   * thinking. The base64 bytes of a picture are never counted as text (a 1MB image
   * would read as ~340k tokens); each picture counts as a fixed amount instead,
   * because the model does take it into its context. What is added for this one
   * request (recalled memories, screenshots) is counted too.
   *
   * Bails out early once the running total already exceeds `limit`: this runs on
   * every turn, and precision past the guard threshold buys nothing. Pass
   * Number.POSITIVE_INFINITY when the full estimate is needed (for example for
   * the fail-fast error message).
   */
  private estimateFullRequestTokens(tools: ChatCompletionTool[], limit: number): number {
    let total = 0;
    if (this.instruction) {
      total += estimateTokensForString(this.instruction);
      if (total > limit) {
        return total;
      }
    }
    total += estimateTokensForString(this.replyContext);
    if (total > limit) {
      return total;
    }
    if (this.definition.messages) {
      for (const msg of this.definition.messages) {
        if (isLLMContextMessage(msg)) {
          total += estimateTokensForString(JSON.stringify(msg));
          if (total > limit) {
            return total;
          }
        }
      }
    }
    // A model that cannot read pictures is sent a line of text in place of each one.
    const countPictures = this.definition.modelSupportsVision === true;
    for (const message of withoutEarlierThinking(this.context)) {
      total += estimateTokensForContextMessages([message]).prompt_tokens;
      if (countPictures && isLLMContextMessage(message)) {
        total += pictureCount(message.content) * PICTURE_TOKEN_ESTIMATE;
      }
      if (total > limit) {
        return total;
      }
    }
    total += this.estimateEphemeralTokens();
    if (total > limit) {
      return total;
    }
    const taskStateBlock = renderTaskStateBlock({
      state: this.taskState,
      budget: this.definition.toolCallBudget,
    });
    if (taskStateBlock !== null) {
      total += estimateTokensForString(taskStateBlock);
      if (total > limit) {
        return total;
      }
    }
    total += estimateTokensForString(JSON.stringify(tools));
    return total;
  }

  /** The saved chat as it is sent: no `tool_info`, no approval rows, no thinking from earlier replies. */
  private contextAsChatMessages(): ChatCompletionMessageParam[] {
    return withoutEarlierThinking(this.context)
      .filter(message => !isLegacyIncompleteReasoningMessage(message))
      .filter(isLLMContextMessage)
      .map(msg => withoutHostNotices(toOpenAIChatMessage(msg)));
  }

  /**
   * Tokens of what is added to this one request and never saved: recalled memories, the latest
   * screenshots. They are sent like any other message, so the size check has to count them.
   */
  private estimateEphemeralTokens(): number {
    if (this.preEphemeralLLMContextProcessors.length === 0) {
      return 0;
    }
    const saved = this.contextAsChatMessages();
    const modelSupportsVision = this.definition.modelSupportsVision === true;
    let messages = saved;
    for (const processor of this.preEphemeralLLMContextProcessors) {
      messages = processor.processPreLLMEphemeral(messages, { modelSupportsVision }) ?? messages;
    }
    // The difference in size, not the new objects: a processor may hand back a saved message as
    // a copy, and that copy must not count twice.
    const size = (list: readonly ChatCompletionMessageParam[]): number =>
      list.reduce(
        (total, message) =>
          total + estimateTokensForChatMessageContent({ content: message.content, countPictures: modelSupportsVision }),
        0,
      );
    return Math.max(0, size(messages) - size(saved));
  }

  private transformToLLMRequest(tools: ChatCompletionTool[]): LLMCreateParamsStreaming {
    let messages: ChatCompletionMessageParam[] = [];

    if (this.instruction) {
      messages.push({
        role: 'system',
        content: this.instruction,
      });
    }
    if (this.definition.messages) {
      for (const msg of this.definition.messages) {
        if (isLLMContextMessage(msg)) {
          messages.push(toOpenAIChatMessage(msg));
        }
      }
    }

    messages.push(...this.contextAsChatMessages());

    // Order is the cache order: static instruction, history, then this reply's fixed block
    // and the ephemeral recall block, both just before the current message. The history and
    // the static instruction therefore stay one reusable prefix across replies and steps.
    messages.splice(replyInsertIndex(messages), 0, {
      role: 'system',
      content: this.replyContext,
    });

    for (const processor of this.preEphemeralLLMContextProcessors) {
      messages =
        processor.processPreLLMEphemeral(messages, {
          modelSupportsVision: this.definition.modelSupportsVision === true,
        }) ?? messages;
    }

    // Host-owned task state: re-injected fresh on EVERY model call, after
    // transcript assembly and ephemeral processing. This message is never
    // persisted into `this.context`, so context compaction — which only ever
    // rewrites transcript messages — cannot erase the findings the model has
    // banked. Appended last so the provider-prefix cache over the instruction
    // and transcript is disturbed as little as possible.
    const taskStateBlock = renderTaskStateBlock({
      state: this.taskState,
      budget: this.definition.toolCallBudget,
    });
    if (taskStateBlock !== null) {
      messages.push({ role: 'system', content: taskStateBlock });
    }

    // Breakfix (Sep 27 2026): never send image_url parts to a model that cannot
    // read images; the provider rejects the whole request. Covers history from
    // vision-capable turns and image-bearing definition messages.
    if (!this.definition.modelSupportsVision) {
      messages = replaceImagePartsForNonVisionModel(messages);
    }

    // modelParams may include provider extensions (e.g. reasoning_effort) beyond the SDK's
    // ChatCompletionCreateParamsStreaming field set; assign after constructing the typed body.
    // Model identity is owned by modelClient — do not set `model` on the request.
    const requestBody: LLMCreateParamsStreaming = {
      messages,
      stream: true,
      ...(this.definition.responseFormat !== undefined
        ? { response_format: toOpenAIResponseFormat(this.definition.responseFormat) }
        : {}),
    };
    if (this.definition.modelParams) {
      Object.assign(requestBody, this.definition.modelParams);
    }

    if (tools.length > 0) {
      requestBody.tools = tools;
    }

    return requestBody;
  }

  private computeAssistantMessageUsage(params: {
    requestBody: LLMCreateParamsStreaming;
    usage: CompletionUsage;
    toolMapping: Map<string, MappedMCPTool>;
  }): ModelMessageUsage {
    const { requestBody, usage, toolMapping } = params;
    // Sub-agents have no <user-instructions> section — their agent.instruction is
    // SUB_AGENT_IDENTITY which is harness content, not user-defined instructions.
    const trimmedInstruction = this.definition.instruction?.trim() ?? '';
    const instructionsEstimate = this.parent ? 0 : Math.round(estimateTokensForString(trimmedInstruction));

    const skillsEstimate = this.sandbox?.estimateSkillsTokens() ?? 0;

    let tfyManagedToolTokens = 0;
    let userToolTokens = 0;
    if (requestBody.tools) {
      for (const tool of requestBody.tools) {
        const toolTokens = Math.round(estimateTokensForString(JSON.stringify(tool)));
        const info = 'function' in tool ? toolMapping.get(tool.function.name) : undefined;
        if (info && this.tfyManagedServerNames.has(info.toolSet.name)) {
          tfyManagedToolTokens += toolTokens;
        } else {
          userToolTokens += toolTokens;
        }
      }
    }

    const totalInstructionTokens = Math.round(
      estimateTokensForString(this.instruction ?? '') + estimateTokensForString(this.replyContext),
    );
    const harnessInstructionTokens = Math.max(0, totalInstructionTokens - instructionsEstimate - skillsEstimate);
    const harnessEstimate = harnessInstructionTokens + tfyManagedToolTokens;

    const estimatedComponentsTotal = harnessEstimate + skillsEstimate + instructionsEstimate + userToolTokens;
    const messagesEstimate = Math.max(0, usage.input_tokens - estimatedComponentsTotal);

    return {
      input_tokens: usage.input_tokens,
      output_tokens: usage.output_tokens,
      cache_read_tokens: usage.cache_read_tokens,
      cache_write_tokens: usage.cache_write_tokens,
      input_tokens_breakdown: {
        harness: harnessEstimate,
        skills: skillsEstimate,
        instructions: instructionsEstimate,
        tool_definitions: userToolTokens,
        messages: messagesEstimate,
      },
    };
  }

  private executeContextProcessors(
    hook: 'preSend',
    signal?: AbortSignal,
  ): AsyncGenerator<AgentThreadAppendContext, void, unknown>;
  private executeContextProcessors(
    hook: 'preLLM' | 'postToolCall',
    signal?: AbortSignal,
    options?: { forceCompaction?: boolean },
  ): AsyncGenerator<
    | ThreadOverwriteContextEvent
    | ContextCompactionEvent
    | ContextCompactionStartedEvent
    | AgentThreadAppendContext
    | { type: typeof InternalEventType.PASSTHROUGH; event: RegisteredPassthroughEvent }
    | InternalCapabilityStateEvent,
    void,
    unknown
  >;
  private async *executeContextProcessors(
    hook: 'preSend' | 'preLLM' | 'postToolCall',
    signal?: AbortSignal,
    options?: { forceCompaction?: boolean },
  ): AsyncGenerator<
    | ThreadOverwriteContextEvent
    | ContextCompactionEvent
    | ContextCompactionStartedEvent
    | AgentThreadAppendContext
    | { type: typeof InternalEventType.PASSTHROUGH; event: RegisteredPassthroughEvent }
    | InternalCapabilityStateEvent,
    void,
    unknown
  > {
    let processors: ((
      execution: Readonly<AgentThreadExecutionContext>,
    ) => AsyncIterable<AgentContextProcessorOutput>)[];
    switch (hook) {
      case 'preSend':
        processors = this.preSendContextProcessors.map(p => p.processPreSend.bind(p));
        break;
      case 'preLLM':
        processors = this.preLLMContextProcessors.map(p => p.processPreLLM.bind(p));
        break;
      case 'postToolCall':
        processors = this.postToolCallContextProcessor.map(p => p.processPostToolCall.bind(p));
        break;
      default:
        throw new Error(`Unknown hook: ${String(hook)}`);
    }

    const execution: Readonly<AgentThreadExecutionContext> = {
      threadId: this.threadId,
      signal,
      sandbox: this.sandbox,
      ...(signal === undefined ? {} : { signal }),
      currentContextUsage: this.currentContextUsage,
      context: this.context,
      ...(options?.forceCompaction === true ? { forceCompaction: true } : {}),
    };

    for (const processor of processors) {
      if (signal?.aborted) {
        return;
      }
      for await (const response of iterateAsyncUntilAborted({ iterable: processor(execution), signal })) {
        if (signal?.aborted) {
          return;
        }
        switch (response.type) {
          case InternalEventType.AGENT_CONTEXT_APPEND:
            yield* this.appendToContext({
              context: response.context,
              output: response.output,
              currentContextUsage: response.current_context_usage ?? this.currentContextUsage,
              usage: undefined,
            });
            break;
          case EventType.AGENT_CONTEXT_OVERWRITE:
            yield* this.overwriteContext(response);
            break;
          case EventType.AGENT_CONTEXT_COMPACTION:
            // Counts-only record that a compaction attempt ran (see ContextCompaction.ts);
            // carries no context mutation of its own, so just stamp thread_id and forward it.
            yield { ...response, thread_id: this.threadId };
            break;
          case EventType.AGENT_CONTEXT_COMPACTION_STARTED:
            // Yielded before the summarizer runs and before any overwrite, so a client can say
            // the conversation is being tidied while the slow call is in flight.
            yield { ...response, thread_id: this.threadId };
            break;
          case InternalEventType.PASSTHROUGH:
            yield response;
            break;
          case InternalEventType.CAPABILITY_STATE:
            if (!this.capabilityStateKeys.has(response.key)) {
              throw new AgentHarnessError(
                'capability_state_error',
                `CAPABILITY_STATE key '${response.key}' is not declared by any capability on thread '${this.threadId}'`,
              );
            }
            yield {
              type: InternalEventType.CAPABILITY_STATE,
              thread_id: this.threadId,
              key: response.key,
              state: response.state,
            };
            this.capabilityState[response.key] = response.state;
            break;
          case InternalEventType.MODEL_USAGE:
            // A model request completed and consumed billable tokens but produced
            // no context change worth persisting (e.g. a discarded malformed
            // compaction summary). Fold the usage into thread metrics without a
            // context mutation, a wire event, or any success counter.
            updateMetricsFromUsage(this.metrics, response.usage);
            break;
          default: {
            const _exhaustive: never = response;
            return _exhaustive;
          }
        }
        if (signal?.aborted) {
          return;
        }
      }
      if (signal?.aborted) {
        return;
      }
    }
  }

  private async init(): Promise<{
    initializationInfo: MCPServerInitInfo[];
    authRequirementInfo: MCPAuthRequired[];
  }> {
    if (this.earlyInit !== undefined) {
      const reported = this.earlyInit;
      this.earlyInit = undefined;
      return reported;
    }
    if (this.convertedTools) {
      return { initializationInfo: [], authRequirementInfo: [] };
    }
    return this.initTools();
  }

  private async initTools(): Promise<{
    initializationInfo: MCPServerInitInfo[];
    authRequirementInfo: MCPAuthRequired[];
  }> {
    const tfyManagedServers: IToolSet[] = [...this.systemToolSets];
    // Host-owned task-state scratchpad: only for agents that opt into a
    // tool-call budget. The tool stages findings; AgentThread folds them into
    // the next task state only after the tool-results append is yielded
    // (durable-state ordering). The banked-count closure always reads the
    // current live state, so later state advances never stale it.
    if (this.definition.toolCallBudget !== undefined) {
      // Built once per thread: initTools() is memoized on this.convertedTools,
      // and a fresh instance per initialization would diverge the restored
      // tool mapping from this.taskStateToolSet on conversion failure,
      // silently dropping staged findings at the drain below.
      this.taskStateToolSet ??= new TaskStateToolSet({
        tracing: this.tracing,
        bankedCount: () => this.taskState.findings.length,
      });
      tfyManagedServers.push(this.taskStateToolSet);
    }
    // The guide's one live tool: a host-owned exception to readOnly, set only by the
    // host for the guide persona. It joins the managed servers so the model is
    // offered exactly this tool set and no other.
    if (this.definition.guideSearchToolSet !== undefined) {
      tfyManagedServers.push(this.definition.guideSearchToolSet);
    }
    if (this.sandbox) {
      tfyManagedServers.push(this.sandbox);
    }
    if (this.deferredTool) {
      tfyManagedServers.push(this.deferredTool);
    }
    const userServers = this.definition.readOnly ? [] : [...(this.definition.toolSets ?? [])];

    const { convertedTools, initializationInfo, authRequirementInfo, unavailableInfo } = await convertMCPServersToTools(
      {
        tfyManagedServers,
        userServers,
      },
    );
    this.convertedTools = convertedTools;
    this.unreachableServerNames = new Set(unavailableInfo.map(info => info.name));
    this.tfyManagedServerNames = new Set(tfyManagedServers.map(s => s.name));
    if (this.toolBundles !== undefined) {
      this.toolBundles.load({
        converted: convertedTools,
        metaToolSet: this.deferredTool,
        deferredServers: userServers.some(server => !server.preload),
      });
      // The bundle index lists bundles the thread only knows once its tools are listed, so the prompt is built again with it.
      this.instruction = this.buildInstruction(this.definition.instruction);
    }
    return { initializationInfo, authRequirementInfo };
  }

  /** Built-in tools the run was told not to offer are left out of the request; user servers keep their own tools. */
  private withoutWithheldTools(
    tools: ConvertToolsResult['tools'],
    toolMapping: Map<string, MappedMCPTool>,
  ): ConvertToolsResult['tools'] {
    this.syncExactSourceValuesFromContext(toolMapping);
    return tools.filter(tool => {
      const info = tool.type === 'function' ? toolMapping.get(tool.function.name) : undefined;
      if (info === undefined) {
        return true;
      }
      if (info.toolSet === this.exactSourceValues && !this.exactSourceValues.hasRows) {
        return false;
      }
      return !this.tfyManagedServerNames.has(info.toolSet.name) || !this.withheldTools.includes(info.originalToolName);
    });
  }

  /**
   * Bring the exact-values state up to date with this request's persisted context, and
   * return the request's presentation calls in order. A request that pauses for an approval
   * resumes in a fresh thread, whose exact-values instance starts empty: the rows and
   * presentations from before the pause are rebuilt from the context the earlier thread
   * persisted. Only the messages after the person's latest message belong to this request.
   */
  private syncExactSourceValuesFromContext(toolMapping: Map<string, MappedMCPTool>): ExactContextPresentation[] {
    const exactSourceValues = this.exactSourceValues;
    if (exactSourceValues === undefined) {
      return [];
    }
    let start = 0;
    for (let index = this.context.length - 1; index >= 0; index--) {
      const message = this.context[index];
      if (
        message !== undefined &&
        isLLMContextMessage(message) &&
        message.role === 'user' &&
        !isInternalSystemMessage(message)
      ) {
        start = index + 1;
        break;
      }
    }
    const sources = new Map<string, { connector: string; tool: string }>();
    const contents = new Map<string, string>();
    const presentationCalls: { callId: string; args: string }[] = [];
    for (const message of this.context.slice(start)) {
      if (!isLLMContextMessage(message)) {
        continue;
      }
      if (message.role === 'assistant') {
        for (const call of message.tool_calls ?? []) {
          if (call.tool_info.type === 'mcp') {
            sources.set(call.id, {
              connector: call.tool_info.mcp_server_name,
              tool: call.tool_info.original_tool_name,
            });
          }
          if (toolMapping.get(call.function.name)?.toolSet === exactSourceValues) {
            presentationCalls.push({ callId: call.id, args: call.function.arguments });
          }
        }
      } else if (message.role === 'tool') {
        contents.set(message.tool_call_id, message.content);
      }
    }
    const results: ExactContextResult[] = [];
    for (const [callId, content] of contents) {
      const source = sources.get(callId);
      if (source !== undefined) {
        results.push({ call_id: callId, connector: source.connector, tool: source.tool, content });
      }
    }
    exactSourceValues.adoptContextResults(results);
    const presentations = presentationCalls.map(call => {
      const content = contents.get(call.callId);
      return { arguments: call.args, succeeded: content !== undefined && exactPresentationSucceeded(content) };
    });
    exactSourceValues.rememberPresentations(presentations);
    return presentations;
  }

  /**
   * While the user is offline, tools that need the network are withheld from the model request so it
   * does not offer them. Dispatch still auto-denies a stale call that slips through.
   */
  private async withoutOfflineBlockedTools(
    tools: ConvertToolsResult['tools'],
    toolMapping: Map<string, MappedMCPTool>,
  ): Promise<ConvertToolsResult['tools']> {
    const sentinel = this.sentinel;
    if (
      sentinel === undefined ||
      !(await sentinel.services.isOffline({ tenant_id: sentinel.tenant_id, created_by: sentinel.created_by }))
    ) {
      return tools;
    }
    return tools.filter(tool => {
      const info = tool.type === 'function' ? toolMapping.get(tool.function.name) : undefined;
      if (info === undefined) {
        return true;
      }
      return !requiresNetwork({ declared: info.requires_network });
    });
  }

  private getConvertedTools(): ConvertToolsResult {
    if (!this.convertedTools) {
      throw new Error('unreachable');
    }
    return this.convertedTools;
  }

  /** Text read out of an uploaded file goes through the same screen as other untrusted text before the model sees it. */
  private async screenIngestedText(input: {
    part: TextContentPart;
    file: { filename: string; path: string };
    signal: AbortSignal | undefined;
  }): Promise<TextContentPart> {
    for (const screen of this.untrustedTextScreens) {
      const decision = await screen.screenText({
        text: input.part.text,
        signal: input.signal,
        payloadKind: 'staged-file',
      });
      if (decision.action === 'withheld') {
        return buildIngestionUnavailableNote(
          input.file,
          'its text was withheld by the safety screen, so it was not read',
        );
      }
    }
    return input.part;
  }

  /**
   * Pre-model extraction of staged documents. Runs once per turn before the first LLM call when
   * documents were uploaded. Yields progress events (started, finished/failed/cancelled per file)
   * live in the turn stream and appends extracted text to context so the model receives it the same
   * way as before, only produced one step later in the turn loop instead of batched at send().
   */
  private async *extractStagedDocuments(
    signal: AbortSignal | undefined,
  ): AsyncGenerator<AgentThreadEvent, void, unknown> {
    if (!this.sandbox) {
      return;
    }

    const files = this.stagedDocumentsToExtract;
    if (files.length === 0) {
      return;
    }

    // Threaded across the per-file calls below so the aggregate byte/page/character/file-count
    // caps from #138 hold across the whole batch even though each file is extracted (and its
    // progress yielded) one at a time. See `DocumentExtractionBudget`.
    const budget = createDocumentExtractionBudget();
    const extractedTextParts: ChatCompletionContentPart[] = [];

    const cancelFrom = function* (remaining: readonly StagedDocumentFile[]) {
      for (const file of remaining) {
        yield { fileName: file.filename, stagedPath: file.path, phase: 'cancelled' as const };
      }
    };

    for (let index = 0; index < files.length; index += 1) {
      const file = files[index];
      if (file === undefined) {
        continue;
      }

      if (signal?.aborted) {
        // Never reached extraction: no `started` event for these, per the cancellation contract.
        for (const progress of cancelFrom(files.slice(index))) {
          yield buildDocumentIngestionEvent(progress, this.threadId);
          extractedTextParts.push(
            buildIngestionCancelledNote({ filename: progress.fileName, path: progress.stagedPath }),
          );
        }
        break;
      }

      yield buildDocumentIngestionEvent(
        { fileName: file.filename, stagedPath: file.path, phase: 'started' },
        this.threadId,
      );

      let terminalDocumentProgress: DocumentFileProgress | undefined;
      try {
        const extraction = await extractDocumentsFromSandbox(
          this.sandbox,
          [file.path],
          signal,
          progress => {
            if (progress.phase !== 'started') {
              terminalDocumentProgress = progress;
            }
          },
          budget,
        );
        const document = extraction.documents[0];
        if (terminalDocumentProgress === undefined && document !== undefined) {
          // Defensive: onFileProgress above should always have fired for the one file requested.
          terminalDocumentProgress = {
            phase: document.pages.length > 0 ? 'finished' : 'failed',
            filename: file.filename,
            path: file.path,
            elapsedMs: 0,
            document,
          };
        }
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          // The file currently in flight still gets a terminal event; it never leaves `started`
          // dangling. Remaining, unreached files are cancelled without ever having started.
          yield buildDocumentIngestionEvent(
            { fileName: file.filename, stagedPath: file.path, phase: 'cancelled' },
            this.threadId,
          );
          extractedTextParts.push(buildIngestionCancelledNote({ filename: file.filename, path: file.path }));
          for (const progress of cancelFrom(files.slice(index + 1))) {
            yield buildDocumentIngestionEvent(progress, this.threadId);
            extractedTextParts.push(
              buildIngestionCancelledNote({ filename: progress.fileName, path: progress.stagedPath }),
            );
          }
          return;
        }
        const issue = `Could not read ${file.filename}: ${error instanceof Error ? error.message : String(error)}`;
        yield buildDocumentIngestionEvent(
          { fileName: file.filename, stagedPath: file.path, phase: 'failed', issue, elapsedMs: 0 },
          this.threadId,
        );
        extractedTextParts.push(buildIngestionUnavailableNote({ filename: file.filename, path: file.path }, issue));
        continue;
      }

      if (terminalDocumentProgress === undefined || terminalDocumentProgress.phase === 'started') {
        // Should be unreachable (extraction resolved without ever reporting a terminal phase);
        // still emit a terminal event so `started` is never left dangling.
        const issue = 'Extraction produced no text';
        yield buildDocumentIngestionEvent(
          { fileName: file.filename, stagedPath: file.path, phase: 'failed', issue, elapsedMs: 0 },
          this.threadId,
        );
        extractedTextParts.push(buildIngestionUnavailableNote({ filename: file.filename, path: file.path }, issue));
        continue;
      }

      const document = terminalDocumentProgress.document;
      if (terminalDocumentProgress.phase === 'finished') {
        yield buildDocumentIngestionEvent(
          {
            fileName: file.filename,
            stagedPath: file.path,
            phase: 'finished',
            method:
              document.extraction_mode === 'text'
                ? 'native text'
                : document.extraction_mode === 'ocr'
                  ? 'OCR'
                  : 'mixed',
            pageCount: document.pages.length,
            elapsedMs: terminalDocumentProgress.elapsedMs,
          },
          this.threadId,
        );
        const ingested = await this.screenIngestedText({
          part: buildIngestedDocumentTextPart({ filename: file.filename, path: file.path }, document),
          file: { filename: file.filename, path: file.path },
          signal,
        });
        extractedTextParts.push(ingested);
      } else {
        const issue = document.issue ?? 'Extraction produced no text';
        yield buildDocumentIngestionEvent(
          {
            fileName: file.filename,
            stagedPath: file.path,
            phase: 'failed',
            issue,
            elapsedMs: terminalDocumentProgress.elapsedMs,
          },
          this.threadId,
        );
        extractedTextParts.push(buildIngestionUnavailableNote({ filename: file.filename, path: file.path }, issue));
      }
    }

    // Append extracted text parts to context as a synthetic user message so the model sees them
    // before the LLM call. This message contains the extracted text from the staged documents.
    if (extractedTextParts.length > 0) {
      const contextMessage: ContextMessage = {
        role: 'user',
        content: extractedTextParts,
      };
      yield* this.appendToContext({
        context: [contextMessage],
        output: [],
        currentContextUsage: undefined,
        usage: undefined,
      });
    }
  }

  /**
   * Runs the pre-LLM context processors behind a no-progress watchdog. Each yielded
   * processor event resets the timer; a processor that stalls without yielding (and
   * without erroring) rejects with NoProgressTimeoutError instead of hanging the turn.
   * Callers convert that into a visible turn failure.
   */
  private async *executePreLLMProcessorsWithTimeout(
    signal: AbortSignal | undefined,
    options?: { forceCompaction?: boolean },
  ): AsyncGenerator<
    | ThreadOverwriteContextEvent
    | ContextCompactionEvent
    | ContextCompactionStartedEvent
    | AgentThreadAppendContext
    | { type: typeof InternalEventType.PASSTHROUGH; event: RegisteredPassthroughEvent }
    | InternalCapabilityStateEvent,
    void,
    unknown
  > {
    const timeoutMessage =
      `Pre-LLM context processors produced no output within ` + describeTimeout(this.preLLMProcessorsTimeoutMs);
    yield* drainWithNoProgressTimeout(
      this.executeContextProcessors('preLLM', signal, options),
      this.preLLMProcessorsTimeoutMs,
      timeoutMessage,
    );
  }

  /**
   * Checks the request against the character ceiling and the model's token context length. When
   * it is over and no compaction ran this turn, forces one compaction pass; when it is still over,
   * throws RequestOverLimitError. Run before every request built from a changed history.
   */
  private async *ensureRequestFits({
    tools,
    signal,
    compactedThisTurn,
  }: {
    tools: ChatCompletionTool[];
    signal: AbortSignal | undefined;
    compactedThisTurn: boolean;
  }): AsyncGenerator<
    | ThreadOverwriteContextEvent
    | ContextCompactionEvent
    | ContextCompactionStartedEvent
    | AgentThreadAppendContext
    | { type: typeof InternalEventType.PASSTHROUGH; event: RegisteredPassthroughEvent }
    | InternalCapabilityStateEvent,
    'fits' | 'aborted',
    unknown
  > {
    // Pre-flight guard: transformToLLMRequest is synchronous and assembles the whole
    // request before its safety ceiling is checked. If the raw context is already past
    // the ceiling, force one compaction pass; if it is still past the ceiling after
    // that, fail fast instead of blocking the event loop on a doomed assembly.
    if (estimateRawContextTextLength(this.context) > MAX_MODEL_REQUEST_CHARS) {
      // No double compaction in one turn: when a pass already compacted this turn,
      // a second forced pass would re-summarize a fresh summary.
      if (!compactedThisTurn) {
        for await (const event of this.executeContextProcessors('preLLM', signal, { forceCompaction: true })) {
          yield event;
        }
        if (signal?.aborted) {
          return 'aborted';
        }
      }
      const postCompactionLength = estimateRawContextTextLength(this.context);
      if (postCompactionLength > MAX_MODEL_REQUEST_CHARS) {
        throw new RequestOverLimitError(
          `Context is ${postCompactionLength.toLocaleString('en-US')} characters, above the ` +
            `${MAX_MODEL_REQUEST_CHARS.toLocaleString('en-US')}-character safety ceiling even after ` +
            `compaction; refusing to assemble a request that would hang or fail in provider prefill. ` +
            `Start a new chat or reduce the context and try again.`,
        );
      }
    }

    // Token-based pre-flight guard: the character ceiling above does not account for
    // the model's token context limit. Estimate the full request in tokens
    // (instruction + definition messages + context + task state + tool definitions)
    // and force compaction if input tokens plus reserved output tokens would reach
    // the context length. The safety margin covers additive overhead on top of the
    // estimate (provider-added BOS token, template overhead, post-compaction
    // instruction/task-state messages); see TOKEN_BUDGET_SAFETY_MARGIN for its scope
    // and known limitations.
    const modelContextLength = this.definition.modelProperties?.contextLength;
    if (typeof modelContextLength === 'number' && Number.isFinite(modelContextLength) && modelContextLength > 0) {
      const maxOutputTokens = resolveMaxOutputTokens(this.definition.modelParams) ?? 0;
      const inputTokenBudget = modelContextLength - maxOutputTokens - TOKEN_BUDGET_SAFETY_MARGIN;
      const isOverLimit = (estimatedInputTokens: number): boolean =>
        estimatedInputTokens + maxOutputTokens + TOKEN_BUDGET_SAFETY_MARGIN >= modelContextLength;
      // The estimate bails out at the budget: precision past it cannot change the guard.
      const estimatedInputTokens = this.estimateFullRequestTokens(tools, inputTokenBudget);
      if (isOverLimit(estimatedInputTokens)) {
        // No double compaction in one turn: when a pass already compacted this
        // turn, skip the forced pass and fail clearly if the estimate is still
        // over, instead of re-summarizing a fresh summary.
        if (!compactedThisTurn) {
          for await (const event of this.executeContextProcessors('preLLM', signal, { forceCompaction: true })) {
            yield event;
          }
          if (signal?.aborted) {
            return 'aborted';
          }
        }
        // Full-precision estimate for the error message: the early exit above
        // reports only a lower bound once past the budget.
        const postCompactionTokens = this.estimateFullRequestTokens(tools, Number.POSITIVE_INFINITY);
        if (isOverLimit(postCompactionTokens)) {
          throw new RequestOverLimitError(
            `Estimated request is ${Math.ceil(postCompactionTokens).toLocaleString('en-US')} input tokens, above the ` +
              `${modelContextLength.toLocaleString('en-US')}-token context limit even after compaction; ` +
              `refusing to send a request the provider would reject. ` +
              `Start a new chat or reduce the context and try again.`,
          );
        }
      }
    }
    return 'fits';
  }

  private async *stepLLMCall(
    tools: ChatCompletionTool[],
    toolMapping: Map<string, MappedMCPTool>,
    signal: AbortSignal | undefined,
    options: StepLLMCallOptions,
  ): AsyncGenerator<AgentThreadEvent, StepLLMCallResult, unknown> {
    const { emptyTerminalFallback, retryModelMessageEventId, forcedAnswer } = options;
    const modelMessageEventId = retryModelMessageEventId ?? newEventId();
    if (signal?.aborted) {
      return { outcome: 'exit', modelMessageEventId, retryModelMessageEventId: undefined };
    }
    // The write cap is a hard stop for the whole turn: once any thread hit it, no thread asks the model again.
    if (this.toolCallMemo.turn.stoppedForWriteCap) {
      yield this.generateErrorEvent(WRITE_CAP_STOP_MESSAGE, undefined, 'model_stream_fault');
      return { outcome: 'exit', modelMessageEventId, retryModelMessageEventId: undefined };
    }
    // The granted-read budget is the same kind of hard stop, with its own message.
    if (this.toolCallMemo.turn.stoppedForGrantedReadCap) {
      yield this.generateErrorEvent(GRANTED_READ_CAP_STOP_MESSAGE, undefined, 'model_stream_fault');
      return { outcome: 'exit', modelMessageEventId, retryModelMessageEventId: undefined };
    }

    // Captured before any preLLM context processor runs (see executeContextProcessors('preLLM')
    // below): ContextCompaction can rewrite `this.context` and drop the exact durable nudge
    // message this checks for, which would otherwise make an already-nudged turn look fresh again
    // after compaction and re-trigger the nudge (or, worse, drop straight into the host-note path
    // without ever having nudged). See hasSentEmptyAnswerNudgeThisTurn.
    const emptyAnswerNudgeAlreadySentThisTurn = hasSentEmptyAnswerNudgeThisTurn(this.context);

    const repositoryBeforeRefresh = this.sandbox?.getBoundRepositoryContext();
    // The pre-LLM processors run behind a no-progress watchdog: a processor that
    // stalls without yielding (and without erroring) must fail the turn visibly,
    // not hang it.
    // Whether a compaction pass already ran in this turn's normal pre-LLM
    // processing. Forcing a second full LLM compaction pass in the same turn
    // would re-summarize a fresh summary (diminishing returns, real information
    // loss, extra latency), so the pre-flight guards below skip their forced
    // pass when one already ran and fail clearly instead.
    let compactedThisTurn = false;
    try {
      for await (const event of this.executePreLLMProcessorsWithTimeout(signal)) {
        if (
          event.type === EventType.AGENT_CONTEXT_COMPACTION &&
          (event.outcome === 'applied' || event.outcome === 'truncated_fallback')
        ) {
          compactedThisTurn = true;
        }
        yield event;
      }
    } catch (error) {
      if (!(error instanceof NoProgressTimeoutError)) {
        throw error;
      }
      yield this.generateErrorEvent(
        `${error.message}, so the turn was stopped instead of hanging. ` +
          `A context processor stalled without producing output; try again, and if the ` +
          `problem persists, start a new chat.`,
        undefined,
        'fatal_error',
      );
      return { outcome: 'exit', modelMessageEventId, retryModelMessageEventId: undefined };
    }
    if (signal?.aborted) {
      return { outcome: 'exit', modelMessageEventId, retryModelMessageEventId: undefined };
    }
    const repositoryRefresh = this.sandbox?.refreshBoundRepositoryState({ signal });
    let refreshTimedOut = false;
    if (repositoryRefresh !== undefined) {
      // The sandbox refresh is an optimization for prompt accuracy, not critical
      // path: bound it, and on timeout continue with the pre-refresh state instead
      // of hanging the turn.
      const refreshOutcome = await awaitWithTimeout(
        awaitWithAbort({ operation: repositoryRefresh, signal }),
        this.sandboxRefreshTimeoutMs,
      );
      if (refreshOutcome === OPERATION_TIMEOUT) {
        refreshTimedOut = true;
        this.logger.warn('Sandbox repository refresh timed out; continuing with cached repository state', {
          timeoutMs: this.sandboxRefreshTimeoutMs,
        });
      }
    }
    if (signal?.aborted) {
      return { outcome: 'exit', modelMessageEventId, retryModelMessageEventId: undefined };
    }

    const repositoryAfterRefresh = refreshTimedOut
      ? repositoryBeforeRefresh
      : this.sandbox?.getBoundRepositoryContext();
    if (
      repositoryBeforeRefresh?.branch !== repositoryAfterRefresh?.branch ||
      repositoryBeforeRefresh?.head_sha !== repositoryAfterRefresh?.head_sha
    ) {
      // Every model request atomically refreshes Sandbox Git state. Rebuild only
      // when that state changed, keeping ordinary prompt construction deterministic.
      // With bundles the state rides in the per-reply block, so the system prompt stays put.
      if (this.toolBundles === undefined) {
        this.instruction = this.buildInstruction(this.definition.instruction);
      } else {
        this.replyContext = this.buildReplyContext();
      }
    }
    const firstFit = yield* this.ensureRequestFits({ tools, signal, compactedThisTurn });
    if (firstFit === 'aborted') {
      return { outcome: 'exit', modelMessageEventId, retryModelMessageEventId: undefined };
    }

    let requestBody = this.transformToLLMRequest(tools);
    // A model may stream guesses before its presentation call arrives. Wait for the complete
    // message before showing prose when the host offers exact rows.
    const bufferSourceAnswer = this.exactSourceValues?.hasRows === true || this.exactPresentationAttempted;
    if (signal?.aborted) {
      return { outcome: 'exit', modelMessageEventId, retryModelMessageEventId: undefined };
    }

    // A cut or malformed model stream (ModelStreamFault, thrown by the ILLM client; see
    // VercelAILLM) is a model fault, not a host fault: it is retried once, not treated as fatal.
    // Most faults (a timeout, a dropped connection) have nothing to do with history size, so the
    // retry sends the same history. Only a fault the provider says is about context length forces
    // compaction first, and the shortened request goes through ensureRequestFits again before it
    // is sent, so it can be checked or stopped but never shortened twice. A second fault in a
    // row ends the turn with a specific, actionable error instead of the generic fatal_error the
    // outer catch in execute() would otherwise produce for it.
    const MAX_MODEL_STREAM_FAULT_ATTEMPTS = 2;
    let modelMessageUsage: ModelMessageUsage | undefined;
    let result: IteratorResult<ExtendedChatCompletionChunk, RawAssistantMessageWithUsage>;
    // The request's size in tokens, estimated from the context it is built from; the silence
    // report names it, so an oversized request is visible in the one line that reports the ending.
    const requestTokenEstimate = Math.round(
      estimateTokensForContextMessages(withoutEarlierThinking(this.context)).prompt_tokens,
    );
    // A step that goes silent is retried once before the turn ends: the finished tool results
    // behind it stay in the history the retry sends, and a partial tool call never runs because
    // calls only execute from a completed step. Only a second silence ends the step.
    let silenceRetried = false;
    // A connection that never started is retried once with the same history, since a short network blip can cause
    // one. A second one ends the step with words that say no reply was started, never that a reply broke off.
    let unreachableRetried = false;
    // Retries of the forced answer after the provider said to try again later (see
    // FORCED_ANSWER_RETRY_BACKOFF_MS); never counts toward the stream-fault attempts.
    let providerRetries = 0;
    // Per-model request limit: take this model's place before the request is created, so the
    // silence deadlines in the loop only ever measure a request that was actually sent. While
    // the step waits, the chat shows the waiting line once.
    const gateSpec = this.definition.modelRequestGate;
    const modelSlot = gateSpec?.gate.begin(gateSpec);
    try {
      if (modelSlot?.queued) {
        yield { type: InternalEventType.PASSTHROUGH, event: buildModelWaitingEvent() };
        const granted = await new Promise<boolean>(resolve => {
          if (signal === undefined) {
            void modelSlot.granted.then(() => {
              resolve(true);
            });
            return;
          }
          if (signal.aborted) {
            resolve(false);
            return;
          }
          const onAbort = () => {
            resolve(false);
          };
          signal.addEventListener('abort', onAbort, { once: true });
          void modelSlot.granted.then(() => {
            signal.removeEventListener('abort', onAbort);
            resolve(!signal.aborted);
          });
        });
        if (!granted) {
          return { outcome: 'exit', modelMessageEventId, retryModelMessageEventId: undefined };
        }
      }
      for (let attempt = 1; ; attempt++) {
        const llmStream = this.definition.modelClient.create(requestBody);
        const requestLLMStreamClose = createAsyncIteratorCloseRequest(llmStream);

        // We start the delta stream with a model message event.
        yield {
          type: EventType.MODEL_MESSAGE,
          thread_id: this.threadId,
          created_at: new Date().toISOString(),
          id: modelMessageEventId,
        } satisfies ModelMessageEvent;

        let firstDeltaTimestamped = false;
        let firstTokenMs: number | null = null;
        const modelRequestStartedAt = Date.now();
        modelMessageUsage = undefined;
        try {
          // Every chunk waits behind a silence bound, so a provider that accepts the request and then
          // goes quiet ends the step with a plain message instead of holding the turn open.
          // Which bound the pending wait is on, so a silence can name the deadline that fired.
          let awaitedDeadline: 'first_chunk' | 'chunk' = 'first_chunk';
          // A tool call is open from its first piece until the step finishes. A server may hold a
          // call's arguments back and send them in a few large pieces, so this wait is longer.
          let toolCallOpen = false;
          let attemptResult = await nextModelChunkWithin({
            iterator: llmStream,
            signal,
            requestClose: requestLLMStreamClose,
            timeoutMs: this.modelFirstResponseTimeoutMs,
          });
          while (
            attemptResult !== ASYNC_ITERATOR_ABORTED &&
            attemptResult !== MODEL_STREAM_SILENT &&
            !attemptResult.done
          ) {
            const chunk = forcedAnswer !== null ? chunkWithoutToolCalls(attemptResult.value) : attemptResult.value;
            const choice = chunk.choices[0];
            if (choice?.delta.tool_calls?.length) {
              toolCallOpen = true;
            }
            if (choice?.finish_reason) {
              toolCallOpen = false;
            }
            if (chunk.usage) {
              modelMessageUsage = this.computeAssistantMessageUsage({
                requestBody,
                usage: chunk.usage,
                toolMapping,
              });
            }
            // On the forced answer no tool call is shown, since none of its calls will run.
            const event = await buildModelMessageDeltaEvent({
              chunk,
              threadId: this.threadId,
              toolMapping,
              usage: modelMessageUsage,
              id: modelMessageEventId,
              logger: this.logger,
            });
            if (bufferSourceAnswer && event !== undefined) {
              delete event.content;
            }
            if (event) {
              if (!firstDeltaTimestamped) {
                firstDeltaTimestamped = true;
                firstTokenMs = Date.now() - modelRequestStartedAt;
                this.metrics.time_to_first_token_ms ??= firstTokenMs;
                yield { ...event, created_at: new Date().toISOString() };
              } else {
                yield event;
              }
            }
            awaitedDeadline = 'chunk';
            attemptResult = await nextModelChunkWithin({
              iterator: llmStream,
              signal,
              requestClose: requestLLMStreamClose,
              timeoutMs: toolCallOpen ? this.modelToolCallIdleTimeoutMs : this.modelIdleTimeoutMs,
            });
          }
          if (attemptResult === ASYNC_ITERATOR_ABORTED) {
            return { outcome: 'exit', modelMessageEventId, retryModelMessageEventId: undefined };
          }
          if (attemptResult === MODEL_STREAM_SILENT) {
            if (!silenceRetried) {
              silenceRetried = true;
              this.logger.warn('Model went silent; retrying the step once', {
                threadId: this.threadId,
                model: this.definition.modelId ?? 'unknown',
                deadline: awaitedDeadline,
                step: this.metrics.iterations,
                requestTokens: requestTokenEstimate,
              });
              continue;
            }
            yield* this.endStepModelSilent({
              deadline: awaitedDeadline,
              requestTokens: requestTokenEstimate,
              details: undefined,
            });
            return { outcome: 'exit', modelMessageEventId, retryModelMessageEventId: undefined };
          }
          result = attemptResult;
          // One line per model step, so a slow step shows in the logs without a trace viewer.
          this.logger.info('Model step finished', {
            threadId: this.threadId,
            step: this.metrics.iterations,
            attempt,
            firstTokenMs,
            durationMs: Date.now() - modelRequestStartedAt,
            toolCount: tools.length,
          });
          break;
        } catch (error) {
          // Cancellation and every non-stream-fault error keep their existing handling
          // (ASYNC_ITERATOR_ABORTED above for cancellation; execute()'s outer catch, fatal_error,
          // for anything else) rather than being retried here.
          if (!signal?.aborted && isModelStreamDeadline(error)) {
            const details = streamDeadlineDetailsOf(error);
            if (!silenceRetried) {
              silenceRetried = true;
              this.logger.warn('Model went silent; retrying the step once', {
                threadId: this.threadId,
                model: this.definition.modelId ?? 'unknown',
                deadline: details?.deadline ?? 'unknown',
                step: this.metrics.iterations,
                requestTokens: requestTokenEstimate,
                lastProgressField: details?.lastProgressField ?? null,
                msSinceLastProgress: details?.msSinceLastProgress ?? null,
              });
              continue;
            }
            yield* this.endStepModelSilent({
              deadline: details?.deadline ?? 'unknown',
              requestTokens: requestTokenEstimate,
              details,
            });
            return { outcome: 'exit', modelMessageEventId, retryModelMessageEventId: undefined };
          }
          if (signal?.aborted) {
            throw error;
          }
          if (error instanceof ModelUnreachableError && !unreachableRetried) {
            unreachableRetried = true;
            this.logger.warn('Model connection never started; retrying the call once with the same history', {
              ...extractErrorLogFields(error),
              place: error.place,
              attempt,
            });
            continue;
          }
          if (!(error instanceof ModelStreamFault)) {
            // A definite "try again later" from the provider (5xx, 429) on the forced answer is
            // retried after a short wait, since this step is the only one left and failing it
            // throws away everything the turn gathered. Ordinary steps keep the outer
            // fatal_error path: the model can pick up from its tool results on the next turn.
            if (forcedAnswer === null || !isRetryableProviderError(error)) {
              throw error;
            }
            const backoffMs = this.forcedAnswerRetryBackoffMs[providerRetries];
            if (backoffMs === undefined) {
              this.logger.warn('Model service kept refusing the forced answer; ending the step', {
                ...extractErrorLogFields(error),
                attempt,
                step: this.metrics.iterations,
              });
              // A connection that never started keeps its own words: the service did not refuse anything.
              yield this.generateErrorEvent(
                error instanceof ModelUnreachableError ? error.message : MODEL_SERVICE_UNAVAILABLE_MESSAGE,
                undefined,
                'model_stream_fault',
              );
              return { outcome: 'exit', modelMessageEventId, retryModelMessageEventId: undefined };
            }
            providerRetries++;
            this.logger.warn('Model service refused the forced answer; retrying after a short wait', {
              ...extractErrorLogFields(error),
              attempt,
              backoffMs,
              step: this.metrics.iterations,
            });
            const waited = await awaitWithTimeout(
              new Promise<void>(resolve => {
                onSignalAbort(signal, resolve);
              }),
              backoffMs,
            );
            if (waited !== OPERATION_TIMEOUT || signal?.aborted) {
              return { outcome: 'exit', modelMessageEventId, retryModelMessageEventId: undefined };
            }
            continue;
          }
          if (attempt - providerRetries >= MAX_MODEL_STREAM_FAULT_ATTEMPTS) {
            // A repetition fault gets its own actionable guidance, and only a context-length
            // fault is blamed on the chat's length; anything else would mislead the user.
            const message =
              error instanceof ModelOutputRepetitionError
                ? repetitionStopMessage(assistantDisplayName(this.definition.identity?.assistantName))
                : isContextLengthError(error)
                  ? CHAT_TOO_LONG_MESSAGE
                  : "The model's reply broke off twice in a row. Try again, or use a different model if it keeps happening.";
            yield this.generateErrorEvent(message, undefined, 'model_stream_fault');
            return { outcome: 'exit', modelMessageEventId, retryModelMessageEventId: undefined };
          }
          if (!isContextLengthError(error)) {
            this.logger.warn('Model stream fault; retrying the call once with the same history', {
              ...extractErrorLogFields(error),
              ...(error instanceof ModelOutputRepetitionError
                ? { guard: error.stop.guard, channel: error.stop.channel, words: error.stop.words ?? null }
                : {}),
              attempt,
            });
            continue;
          }
          this.logger.warn('Model stream fault over context length; compacting context and retrying the call once', {
            ...extractErrorLogFields(error),
            attempt,
          });
          try {
            for await (const event of this.executePreLLMProcessorsWithTimeout(signal, { forceCompaction: true })) {
              yield event;
            }
          } catch (error) {
            if (!(error instanceof NoProgressTimeoutError)) {
              throw error;
            }
            yield this.generateErrorEvent(
              `${error.message}, so the turn was stopped instead of hanging. ` +
                `A context processor stalled without producing output; try again, and if the ` +
                `problem persists, start a new chat.`,
              undefined,
              'fatal_error',
            );
            return { outcome: 'exit', modelMessageEventId, retryModelMessageEventId: undefined };
          }
          if (signal?.aborted) {
            return { outcome: 'exit', modelMessageEventId, retryModelMessageEventId: undefined };
          }
          try {
            const retryFit = yield* this.ensureRequestFits({ tools, signal, compactedThisTurn: true });
            if (retryFit === 'aborted') {
              return { outcome: 'exit', modelMessageEventId, retryModelMessageEventId: undefined };
            }
          } catch (fitError) {
            if (!(fitError instanceof RequestOverLimitError)) {
              throw fitError;
            }
            this.logger.warn('Shortened history is still over the model limit; not retrying', {
              ...extractErrorLogFields(fitError),
            });
            yield this.generateErrorEvent(CHAT_TOO_LONG_MESSAGE, undefined, 'model_stream_fault');
            return { outcome: 'exit', modelMessageEventId, retryModelMessageEventId: undefined };
          }
          requestBody = this.transformToLLMRequest(tools);
        }
      }
    } finally {
      // Hand the model's place back on every way out of the loop. cancel() also withdraws a
      // wait that never got its place, so an abandoned wait cannot wedge the queue.
      modelSlot?.release();
      modelSlot?.cancel();
    }

    // If the stream was aborted mid-way, result.value.output is only a partial
    // accumulation of the deltas — not the true complete response. Skip the
    // final model.message event to avoid emitting an inconsistent assembled message.
    if (signal?.aborted) {
      return { outcome: 'exit', modelMessageEventId, retryModelMessageEventId: undefined };
    }

    // The forced answer is the reply's last step, so a tool call written on it is dropped, not run.
    if (forcedAnswer !== null) {
      if (forcedAnswer === 'budget' && result.value.output.tool_calls !== undefined) {
        this.noteUnfinished('budget');
      }
      result.value.output = withoutToolCalls(result.value.output);
      if (result.value.finish_reason === 'tool_calls') {
        result.value.finish_reason = 'stop';
      }
    }

    if (result.value.tool_markup === 'leaked') {
      // The call written as text never ran. The model is told so in the next step, up to a cap for the
      // turn; past it the reply ends as a final answer, with the no-change line if no write ran.
      const turn = this.toolCallMemo.turn;
      turn.toolMarkupLeaksThisTurn += 1;
      this.logger.info('Model wrote a tool call as text; it did not run', {
        threadId: this.threadId,
        model: this.definition.modelId ?? 'unknown',
        leaksThisTurn: turn.toolMarkupLeaksThisTurn,
      });
      if (
        result.value.output.tool_calls === undefined &&
        turn.toolMarkupRetriesThisTurn < MAX_TOOL_MARKUP_RETRIES_PER_TURN
      ) {
        turn.toolMarkupRetriesThisTurn += 1;
        yield* this.appendToContext({
          context: [internalSystemMessage(TOOL_MARKUP_RETRY_MESSAGE)],
          output: [],
          currentContextUsage: undefined,
          usage: result.value.usage,
        });
        this.currentState = null;
        return { outcome: 'continue', modelMessageEventId, retryModelMessageEventId: modelMessageEventId };
      }
    }

    if (result.value.repetition_stopped === true) {
      this.logger.info('Stopped a reply that was repeating itself', {
        threadId: this.threadId,
        guard: result.value.repetition_stop?.guard ?? 'unknown',
        channel: result.value.repetition_stop?.channel ?? 'unknown',
      });
    }

    if (
      this.exactSourceValues !== undefined &&
      result.value.output.tool_calls?.some(
        call => toolMapping.get(call.function.name)?.toolSet === this.exactSourceValues,
      )
    ) {
      this.exactPresentationAttempted = true;
      result.value.output.content = null;
    } else if ((result.value.output.tool_calls?.length ?? 0) === 0) {
      // The reply is whatever the host rendered from the sections presented this request. A
      // presentation may have happened in an earlier thread instance of this request (before
      // an approval pause), so the persisted calls count as an attempt alongside this
      // instance's own. A request whose presentations all failed has no sections and keeps
      // the note below.
      const presentations = this.syncExactSourceValuesFromContext(toolMapping);
      if (this.exactPresentationAttempted || presentations.length > 0) {
        result.value.output.content =
          this.exactSourceValues?.composedAnswer(presentations) ??
          'I couldn’t verify those values. Ask me to look them up again.';
      }
    }

    // The person is told about leaked markup only when no write succeeded in the turn; an earlier
    // success means the reply's claim is not what this line is for.
    const replyText = assistantMessageContentToStringForSubAgent(result.value.output.content);
    const successfulWrites = this.toolCallMemo.turn.successfulWritesThisTurn;
    // A step that carries tool calls is not the turn's last word, so its prose is kept for the
    // claim check at the final step: a claim made in an early step is checked against the whole
    // turn, the same way the final step's own prose is.
    if (result.value.output.tool_calls !== undefined && replyText.trim() !== '') {
      this.toolCallMemo.turn.stepTextsThisTurn.push(replyText);
    }
    if (result.value.output.tool_calls === undefined) {
      // The reply has already streamed, so it stays as written and the note corrects it. The note is
      // saved with the reply, so the model reads the correction on its next turn.
      const claimIn = (text: string): UnbackedClaimKind | undefined =>
        findUnbackedClaim({
          text,
          successfulWrites,
          stepKinds: this.toolCallMemo.turn.stepKindsThisTurn,
          sandboxOn: this.sandbox !== undefined,
        });
      let unbackedClaim = claimIn(replyText);
      for (const stepText of this.toolCallMemo.turn.stepTextsThisTurn) {
        if (unbackedClaim !== undefined) {
          break;
        }
        unbackedClaim = claimIn(stepText);
      }
      // The model is told why a reply did not finish and says so in its own words. The host adds a line
      // only when the reply has none, so the person is never left with nothing; a reply with words
      // still gets the checks below, so it cannot claim the step that did not run as done.
      const unfinishedKind = this.toolCallMemo.turn.unfinishedByThread.get(this.threadId);
      const notice =
        unfinishedKind !== undefined && replyText.trim() === ''
          ? unfinishedNotice(unfinishedKind)
          : this.toolCallMemo.turn.toolMarkupLeaksThisTurn > 0 && successfulWrites === 0
            ? TOOL_MARKUP_NOTICE
            : unbackedClaim === undefined
              ? undefined
              : UNBACKED_CLAIM_NOTES[unbackedClaim];
      if (notice !== undefined) {
        const withNotice = noticeAfter({ text: replyText, notice });
        result.value.output.content = replyText + withNotice;
        if (!bufferSourceAnswer) {
          yield {
            type: EventType.MODEL_MESSAGE_DELTA,
            id: modelMessageEventId,
            thread_id: this.threadId,
            content: withNotice,
          };
        }
      }
      // A reply can carry one of this turn's tool results pasted as raw data instead of words.
      // The reply has already streamed, so this repairs only what is saved: the dump is swapped
      // for the result's own written line when it has one, and taken out when it has none.
      const dumpRepair = repairToolResultDump({
        text: assistantMessageContentToStringForSubAgent(result.value.output.content),
        results: turnToolResultShapes(this.context),
        personAskedForJson: messageAsksForJson(lastUserMessageText(this.context) ?? ''),
      });
      if (dumpRepair !== undefined) {
        result.value.output.content = dumpRepair.text;
        this.logger.info('Repaired a saved reply that carried a tool result as raw data', {
          threadId: this.threadId,
          tool: dumpRepair.toolName,
        });
      }
    }

    // The reply guard: arguments checked against each tool's schema (with safe repairs),
    // exact duplicate calls merged, calls that must not run flagged, and a reply over the
    // per-reply call cap stops the turn before anything in it is classified or run. An
    // unattended run is recounted after classification instead (below): the guard counts
    // every call, but calls that will be held for the owner's approval do not count toward
    // the cap there, and which ones those are is only known once each call is classified.
    const unattended = this.sentinel?.services.unattended === true;
    const providerToolCalls = result.value.output.tool_calls;
    const uniqueToolCalls =
      providerToolCalls === undefined
        ? undefined
        : withHostUniqueToolCallIds({ calls: providerToolCalls, context: this.context });
    const replyGuard = guardModelReply({
      message: {
        ...result.value.output,
        ...(uniqueToolCalls === undefined ? {} : { tool_calls: uniqueToolCalls }),
      },
      // Every tool's schema, not only the ones this step sent.
      tools: this.getConvertedTools().tools,
      knownEventIds: collectKnownEventIds(this.context),
      readOnlyTools: hostVouchedReadToolNames({ calls: providerToolCalls ?? [], toolMapping }),
      sandboxToolNames: sandboxToolNamesFor(this.getConvertedTools().toolMapping),
      // The stream recorded the size-cut calls by their provider ids; carry the set across
      // the id remap above, or a remapped call loses its flag and the guard misses it.
      sizeCutCalls:
        providerToolCalls === undefined || uniqueToolCalls === undefined
          ? new Set(result.value.size_cut_tool_calls ?? [])
          : remapToolCallIdSet({
              before: providerToolCalls,
              after: uniqueToolCalls,
              ids: new Set(result.value.size_cut_tool_calls ?? []),
            }),
      callCountCut: result.value.tool_call_count_cut === true,
    });
    // Keys and reason only: argument values can hold the person's content.
    for (const flagged of replyGuard.flaggedCalls) {
      this.logger.warn('Reply guard stopped a tool call before it ran', {
        threadId: this.threadId,
        tool: flagged.toolName,
        toolCallId: flagged.callId,
        argumentKeys: flagged.argumentKeys,
        reason: flagged.reason,
      });
    }
    if (replyGuard.tooManyCalls) {
      // Names only, and only the first few: argument values can hold the person's content.
      const names = (replyGuard.message.tool_calls ?? []).map(call => call.function.name);
      this.logger.warn('Reply asked for too many tool calls at once', {
        threadId: this.threadId,
        toolCallCount: names.length,
        cap: MAX_TOOL_CALLS_PER_REPLY,
        firstToolNames: names.slice(0, 5),
        streamCut: result.value.tool_call_count_cut === true,
      });
    }
    // An unattended run recounts below, once held calls are known; a reply the stream stopped
    // reading is incomplete and stops either way.
    if (replyGuard.tooManyCalls && (!unattended || result.value.tool_call_count_cut === true)) {
      await this.recordDroppedCallRefusals(replyGuard.message.tool_calls);
      yield this.generateErrorEvent(TOO_MANY_TOOL_CALLS_MESSAGE, undefined, 'model_stream_fault');
      return { outcome: 'exit', modelMessageEventId, retryModelMessageEventId: undefined };
    }

    // should be computed by this point but in case provider never gives out any delta with usage, compute it now.
    modelMessageUsage ??= this.computeAssistantMessageUsage({
      requestBody,
      usage: result.value.usage,
      toolMapping,
    });
    const enrichedMessage: InternalEnrichedAssistantMessage = await enrichAssistantMessage({
      assistantMessage: replyGuard.message,
      toolMapping,
      // During context persistence, we have the complete message and hence the tool arguments are available.
      // Hence, we resolve the underlying tool to get the tool information.
      resolveUnderlyingTool: true,
      sentinel: this.sentinel,
      toolCallPolicy: this.toolCallPolicy,
      logger: this.logger,
    });
    // Calls the reply guard flagged (arguments that could not be repaired, a read of something
    // not yet created) never run and never ask for approval: they resolve as never ran, with the
    // plain reason as their result, so the model can fix the call and try once more.
    // A tool removed from this reply is refused here, before any approval card or hold is made for it.
    const removedTools = this.toolCallMemo.turn.removedTools;
    let assistantMessage = enrichedMessage;
    if (assistantMessage.tool_calls !== undefined) {
      assistantMessage = {
        ...assistantMessage,
        tool_calls: assistantMessage.tool_calls.map(call => {
          // A repeat of a "no" keeps its card identity, so the run refuses it as that same "no" and ends the turn.
          if (
            removedTools.includes(removedToolKey(call.tool_info)) &&
            !this.toolCallMemo.deniedApprovalIdentities.has(approvalGrantKey(call.tool_info))
          ) {
            return {
              ...call,
              tool_info: {
                ...call.tool_info,
                is_approval_required: false,
                pre_dispatch_failure: { kind: 'pre_dispatch_failed', message: REMOVED_TOOL_RESULT },
              },
            };
          }
          const problem = replyGuard.invalidCalls.get(call.id);
          // A call the policy already blocked keeps its policy failure: it feeds the
          // policy-block budget, and its message is the plainer one for the person.
          if (problem === undefined || call.tool_info.pre_dispatch_failure?.kind === 'policy_blocked') {
            return call;
          }
          return {
            ...call,
            tool_info: {
              ...call.tool_info,
              is_approval_required: false,
              pre_dispatch_failure: {
                kind: 'pre_dispatch_failed',
                message: problem,
                owner_message: REPLY_CALL_NOT_RUN_OWNER_MESSAGE,
              },
            },
          };
        }),
      };
    }
    // The unattended recount, now that classification has stamped every call: calls that
    // will be held for the owner's approval do not count toward the per-reply cap (the hold
    // machinery has its own per-chat limit), but calls that run at once still do. The turn
    // stops here, before anything is held or run, when those alone are over the cap.
    if (unattended && replyGuard.tooManyCalls) {
      const immediateCalls = (assistantMessage.tool_calls ?? []).filter(
        call => call.tool_info.is_approval_required !== true,
      ).length;
      if (immediateCalls > MAX_TOOL_CALLS_PER_REPLY) {
        await this.recordDroppedCallRefusals(assistantMessage.tool_calls);
        yield this.generateErrorEvent(TOO_MANY_TOOL_CALLS_MESSAGE, undefined, 'model_stream_fault');
        return { outcome: 'exit', modelMessageEventId, retryModelMessageEventId: undefined };
      }
    }
    // Nobody is there to approve in an unattended turn: calls that would ask are held for the owner.
    if (unattended) {
      const held = holdApprovalCalls({
        message: assistantMessage,
        alreadyHeld: findHeldToolCalls(this.context).length,
        browserEditWaiting: findUndecidedHeldToolCalls(this.context).some(call => isBrowserEdit(call.tool_info)),
        isSubAgent: this.parent !== undefined,
      });
      assistantMessage = held.message;
      for (const { id, reason } of held.refused) {
        this.notSavedCalls.set(id, reason);
      }
      for (const call of assistantMessage.tool_calls ?? []) {
        if (call.tool_info.held_for_owner !== undefined && call.tool_info.held_for_owner.duplicate !== true) {
          this.heldSentences.push(call.tool_info.tier3_card?.plain_what ?? 'an action');
          await this.auditHeld({ info: call.tool_info, outcome: 'logged', note: 'Held for the owner' });
        }
      }
    }
    const finishReason = result.value.finish_reason;
    // A reply cut off at the output limit can stop mid tool call, leaving arguments that are not
    // complete. Those calls are dropped rather than saved; the text the reply produced is kept.
    if (finishReason === 'length') {
      assistantMessage = withoutToolCalls(assistantMessage);
    }
    // The empty-answer nudge (below) gets first say over a genuinely empty stop: only apply the
    // fixed host note on the second attempt, once that nudge already fired this turn and the
    // model is still silent.
    if (emptyAnswerNudgeAlreadySentThisTurn) {
      applyEmptyAnswerHostNote(assistantMessage, finishReason);
    }
    const shouldNudgeForEmptyReasoning =
      finishReason === 'stop' &&
      !emptyAnswerNudgeAlreadySentThisTurn &&
      !hasToolCalls(assistantMessage) &&
      !hasAssistantContent(assistantMessage) &&
      hasReasoningContent(assistantMessage);
    const emptyTerminalFailure =
      !shouldNudgeForEmptyReasoning &&
      finishReason === 'stop' &&
      emptyTerminalFallback !== undefined &&
      !hasToolCalls(assistantMessage) &&
      assistantMessageContentToStringForSubAgent(assistantMessage.content).trim().length === 0;
    // A step that ended with no words after tools ran. The first time, one no-tools answer step is
    // asked for; if that step is also empty, the host writes the line from how the tools ended.
    const toolRunsThisTurn = turnToolRuns(this.context);
    const silentAfterTools =
      finishReason === 'stop' &&
      !shouldNudgeForEmptyReasoning &&
      !emptyTerminalFailure &&
      !hasToolCalls(assistantMessage) &&
      assistantMessageContentToStringForSubAgent(assistantMessage.content).trim().length === 0 &&
      this.heldSentences.length === 0 &&
      toolRunsThisTurn.length > 0;
    if (silentAfterTools && forcedAnswer !== null) {
      assistantMessage.content = silentTurnEndLine(toolRunsThisTurn);
    }
    // A run that ends with actions waiting for its owner says so in its own last message.
    if (
      finishReason === 'stop' &&
      !hasToolCalls(assistantMessage) &&
      !emptyTerminalFailure &&
      !shouldNudgeForEmptyReasoning &&
      this.heldSentences.length > 0
    ) {
      const prior = typeof assistantMessage.content === 'string' ? assistantMessage.content.trim() : '';
      assistantMessage.content = [prior, heldActionsNote(this.heldSentences)].filter(part => part !== '').join('\n\n');
    }
    // A reply that wrote spaces without naming them gets the host's own closing line, saved with the
    // reply like the held-actions note above, so the person always learns which page changed.
    if (
      finishReason === 'stop' &&
      !hasToolCalls(assistantMessage) &&
      !emptyTerminalFailure &&
      !shouldNudgeForEmptyReasoning &&
      this.parent === undefined &&
      !this.spaceClosingLineWritten &&
      (typeof assistantMessage.content === 'string' || assistantMessage.content === null)
    ) {
      const writes = spaceWritesThisTurn(this.context);
      const prior = assistantMessage.content?.trim() ?? '';
      const lowerPrior = prior.toLowerCase();
      if (writes.length > 0 && !writes.some(write => lowerPrior.includes(write.name.toLowerCase()))) {
        const unfinished = this.toolCallMemo.turn.unfinishedByThread.get(this.threadId);
        const closing = spaceClosingLine({
          writes,
          unfinished,
          noticeShown: (['budget', 'failed'] as const).some(kind => prior.includes(unfinishedNotice(kind))),
        });
        this.spaceClosingLineWritten = true;
        assistantMessage.content = [prior, closing].filter(part => part !== '').join('\n\n');
      }
    }
    const agentAssistantMessage = buildModelMessageEvent({
      // The terminal model event is authoritative. By this point the complete tool
      // arguments are available, so publish the same resolved, server-classified
      // tool metadata that admission uses. Streaming deltas may remain provisional.
      assistantMessage,
      threadId: this.threadId,
      finishReason,
      usage: modelMessageUsage,
      id: modelMessageEventId,
    });

    // A tool's admission class can depend on its complete arguments (for
    // example, `exec` distinguishes a read-only test command from commit or
    // push). The first streamed tool-call delta necessarily carries only
    // provisional metadata because its arguments are incomplete. Publish one
    // metadata-only delta after assembly so a live client reaches the same
    // authoritative state as a client that reloads the persisted event. Do not
    // repeat function arguments here: delta folders append those fragments.
    // Each entry goes to the place its call was streamed at and names the call, because merged
    // duplicates and replaced ids leave the kept calls at other positions than the stream's.
    const streamedAt = new Map((uniqueToolCalls ?? []).map((call, index) => [call.id, index]));
    const callMetadata = (agentAssistantMessage.tool_calls ?? []).flatMap(toolCall => {
      const index = streamedAt.get(toolCall.id);
      return index === undefined ? [] : [{ index, id: toolCall.id, tool_info: toolCall.tool_info }];
    });
    if (callMetadata.length > 0) {
      yield {
        type: EventType.MODEL_MESSAGE_DELTA,
        id: modelMessageEventId,
        thread_id: this.threadId,
        tool_calls: callMetadata,
      } satisfies ModelMessageDeltaEvent;
    }

    // Reasoning-only empty answer: some OpenAI-compatible reasoning models (observed with Ollama
    // serving Qwen3) can spend an entire turn inside the thinking block and finish `stop` with
    // empty visible content. Ask for one more step instead of durably persisting a silent empty
    // message (or, for a sub-agent, a "done" completion carrying that empty content — a restart
    // between that append and the retry would replay the empty completion to the parent). Nothing
    // above this point is appended to context or emitted; only the nudge is, so the durable
    // history and the client see the retried answer, not the empty turn. At most once per turn
    // (hasSentEmptyAnswerNudgeThisTurn, checked against durable context so a thread reconstructed
    // mid-turn after a restart still honors it); the second answer is accepted whatever it is (an
    // empty second answer gets the fixed host note applied above, on the next call into this
    // method). The discarded call's usage is still real provider spend, so it is folded into
    // metrics here (usage: result.value.usage) even though its content and context message are
    // not persisted — see appendToContext, which updates metrics from `usage` independent of
    // `context`/`output` (the pattern ContextCompaction uses for a discarded compaction call).
    if (shouldNudgeForEmptyReasoning) {
      yield* this.appendToContext({
        context: [internalSystemMessage(EMPTY_ANSWER_NUDGE_MESSAGE)],
        output: [],
        currentContextUsage: undefined,
        usage: result.value.usage,
      });
      // See the grounding-nudge reset below for why currentState must be cleared here: this also
      // starts a new local request/response cycle within the same turn.
      this.currentState = null;
      // Reuse this call's id for the retry (see the retryModelMessageEventId parameter doc):
      // the discarded response's start/deltas already streamed live under it, and the retry's
      // start/deltas landing under the same id is what keeps a live client's view consistent
      // with what a reload reconstructs from durable output.
      return { outcome: 'continue', modelMessageEventId, retryModelMessageEventId: modelMessageEventId };
    }

    // Like the nudge above, the empty step is not saved; only the request for the answer is.
    if (silentAfterTools && forcedAnswer === null) {
      yield* this.appendToContext({
        context: [internalSystemMessage(EMPTY_AFTER_TOOLS_MESSAGE)],
        output: [],
        currentContextUsage: undefined,
        usage: result.value.usage,
      });
      this.currentState = null;
      return {
        outcome: 'continue',
        modelMessageEventId,
        retryModelMessageEventId: modelMessageEventId,
        answerNext: true,
      };
    }

    let completion: SubAgentCompletionMarker | undefined;
    if (this.parent) {
      if (finishReason === 'length') {
        const errorMessage = assistantMessageContentToStringForSubAgent(
          assistantMessage.content,
          'max_tokens breached',
        );
        completion = {
          type: 'error',
          output: agentAssistantMessage,
          error_message: errorMessage,
          send_to_parent: { role: 'tool', tool_call_id: this.parent.tool_call_id, content: errorMessage },
        };
      } else if (emptyTerminalFailure) {
        completion = {
          type: 'error',
          output: agentAssistantMessage,
          error_message: emptyTerminalFallback,
          send_to_parent: { role: 'tool', tool_call_id: this.parent.tool_call_id, content: emptyTerminalFallback },
        };
      } else if (!hasToolCalls(assistantMessage)) {
        const content = assistantMessageContentToStringForSubAgent(assistantMessage.content);
        completion = {
          type: 'done',
          output: agentAssistantMessage,
          send_to_parent: { role: 'tool', tool_call_id: this.parent.tool_call_id, content },
        };
      }
    }

    const completedWithinTokenBudget = finishReason !== 'length';
    if (bufferSourceAnswer) {
      const content = assistantMessageContentToStringForSubAgent(assistantMessage.content);
      if (content !== '') {
        yield {
          type: EventType.MODEL_MESSAGE_DELTA,
          id: modelMessageEventId,
          thread_id: this.threadId,
          content,
        };
      }
    }
    yield* this.appendToContext({
      context: completedWithinTokenBudget ? [assistantMessage] : [],
      output: [agentAssistantMessage],
      currentContextUsage: completedWithinTokenBudget
        ? currentContextUsageFromCompletion(result.value.usage)
        : { prompt_tokens: result.value.usage.input_tokens, completion_tokens: 0 },
      usage: result.value.usage,
      completion,
    });

    if (finishReason === 'length') {
      const errorContent = completion?.error_message ?? LENGTH_CUT_OFF_MESSAGE;
      yield this.generateErrorEvent(errorContent, agentAssistantMessage);
      return { outcome: 'exit', modelMessageEventId, retryModelMessageEventId: undefined };
    }

    if (emptyTerminalFailure) {
      yield this.generateErrorEvent(emptyTerminalFallback, agentAssistantMessage);
      return { outcome: 'exit', modelMessageEventId, retryModelMessageEventId: undefined };
    }

    if (!hasToolCalls(assistantMessage)) {
      // Host-enforced grounding check: a model cannot reliably self-identify
      // or state its own training cutoff (see the model-identity section
      // above), so a freshness question answered from memory alone, with no
      // retrieval tool called this turn even though one is attached, gets one
      // corrective step instead of being accepted outright. Root threads
      // only: a sub-agent's "user" message is the delegated task, not
      // something to second-guess this way. At most once per turn
      // (`groundingNudgeSentThisTurn`); the second answer is accepted
      // whatever it does.
      if (
        !this.parent &&
        finishReason === 'stop' &&
        !this.groundingNudgeSentThisTurn &&
        hasRetrievalTool(toolMapping.keys()) &&
        !hasCalledRetrievalTool(this.context) &&
        isFreshnessQuestion(lastUserMessageText(this.context) ?? '')
      ) {
        this.groundingNudgeSentThisTurn = true;
        yield* this.appendToContext({
          context: [internalSystemMessage(GROUNDING_NUDGE_MESSAGE)],
          output: [],
          currentContextUsage: undefined,
          usage: undefined,
          groundingNudge: true,
        });
        // The state machine normally reaches `llm-call-required` only from
        // null (turn start) or `tool-response-required`/`user-input-required`
        // (VALID_TRANSITIONS); appending a plain message and asking for
        // another LLM call re-derives `llm-call-required` from a context that
        // already ended in that state, which VALID_TRANSITIONS never allows
        // for ordinary steps. Reset here, the same way execute() does at the
        // start of a fresh call, since this genuinely starts a new local
        // request/response cycle within the same turn.
        this.currentState = null;
        return { outcome: 'continue', modelMessageEventId, retryModelMessageEventId: undefined };
      }
      yield {
        type: InternalEventType.AGENT_DONE,
        status: 'done',
        thread_id: this.threadId,
        title: this.title,
        output: agentAssistantMessage,
        parent: this.parent,
        send_to_parent: completion?.send_to_parent,
      };
      return { outcome: 'exit', modelMessageEventId, retryModelMessageEventId: undefined };
    }

    return { outcome: 'continue', modelMessageEventId, retryModelMessageEventId: undefined };
  }

  /** The turn-wide counts this thread shares with the sub-agents it starts. */
  get turnToolCallLedger(): TurnToolCallLedger {
    return this.toolCallMemo.turn;
  }

  /** Records why this thread's reply did not finish on the turn ledger; see recordUnfinished. */
  private noteUnfinished(kind: UnfinishedKind): void {
    const byThread = this.toolCallMemo.turn.unfinishedByThread;
    byThread.set(this.threadId, recordUnfinished({ current: byThread.get(this.threadId), kind }));
  }

  /** Clears this thread's reason after a step finished; a decline or unavailable tool still stands. */
  private clearUnfinished(): void {
    const byThread = this.toolCallMemo.turn.unfinishedByThread;
    const cleared = clearUnfinished({ current: byThread.get(this.threadId) });
    if (cleared === undefined) {
      byThread.delete(this.threadId);
    }
  }

  /**
   * Host-owned per-turn loop guard, run before dispatch, on counts shared by the whole turn. A call
   * whose exact arguments already ran or were refused earlier in the turn is not run again, unless a
   * change has run since. An action outside the sandbox workspace past MAX_WRITE_CALLS_PER_TURN is not
   * run either (countsTowardWriteCap), and a read the owner's connector read grant covers past
   * MAX_GRANTED_READ_CALLS_PER_TURN is not run either (countsTowardGrantedReadBudget); the two budgets
   * are separate counts. Both end the turn after their batch resolves, and the repeat also
   * ends it when the same call comes straight after the one before.
   */
  private applyToolCallLoopGuard({
    calls,
    turn,
    toolMapping,
  }: {
    calls: InternalEnrichedToolCall[];
    turn: TurnToolCallLedger;
    toolMapping: Map<string, MappedMCPTool>;
  }): {
    calls: InternalEnrichedToolCall[];
    writeCapHit: boolean;
    grantedReadCapHit: boolean;
    repeatStop: boolean;
    repeatedCallIds: ReadonlySet<string>;
  } {
    const seenInBatch = new Set<string>();
    const repeatedCallIds = new Set<string>();
    let previous = turn.lastCallSignature;
    let writeCapBlocked = 0;
    let admittedCappedInBatch = 0;
    let grantedReadCapBlocked = 0;
    let admittedGrantedReadsInBatch = 0;
    let repeatedBlocked = 0;
    let repeatStop = false;
    const blocked = ({
      call,
      message,
      ownerMessage,
    }: {
      call: InternalEnrichedToolCall;
      message: string;
      ownerMessage: string;
    }): InternalEnrichedToolCall => ({
      ...call,
      tool_info: {
        ...call.tool_info,
        pre_dispatch_failure: { kind: 'pre_dispatch_failed' as const, message, owner_message: ownerMessage },
      },
    });
    const guarded = calls.map(call => {
      if (call.tool_info.pre_dispatch_failure !== undefined) {
        return call;
      }
      const signature = toolCallSignature(call);
      const consecutive = signature === previous;
      previous = signature;
      // An identical call may run again once something changed since it last ran, so tests can run
      // again after an edit. An outside action never does: a send is the same send whatever changed.
      // A retryable error gets its one retry, whatever has run since.
      const countsTowardCap = countsTowardWriteCap(call.tool_info, {
        staysInWorkspace: callStaysInWorkspace({ call, toolMapping }),
      });
      // An outside action gets no automatic retry either: one that reported an error may still
      // have gone out, so the model is told to check first.
      const lastRun = turn.callSignatures.get(signature);
      // Aman's browser shows a live page that changes by itself (it loads, a menu opens late, the
      // person uses the live view), and a press may not take the first time. So a browser step is
      // never refused as already done; one that keeps showing nothing new still ends the turn below.
      const liveBrowserStep = isAmanBrowserCall(call.tool_info);
      const alreadySeen =
        seenInBatch.has(signature) ||
        (!liveBrowserStep &&
          lastRun !== undefined &&
          (countsTowardCap ||
            (!retryIsDue({ lastKind: lastRun.lastKind, retried: lastRun.retried }) &&
              lastRun.writesAtLastRun >= changesSeenBy(call.tool_info, turn))));
      const duplicateInStep = seenInBatch.has(signature);
      seenInBatch.add(signature);
      if (alreadySeen) {
        repeatedBlocked += 1;
        repeatedCallIds.add(call.id);
        // A read gets a few identical calls in a row; a duplicate in one step is skipped and never counts.
        const readOnly = isReadOnlyCall(call.tool_info);
        const limit = readOnly ? REPEAT_LIMIT_READ_TOOLS : REPEAT_LIMIT_OTHER_TOOLS;
        const overLimit = duplicateInStep ? !readOnly : (lastRun?.count ?? 0) >= limit;
        repeatStop = repeatStop || (consecutive && overLimit);
        const mayHaveGoneOut = countsTowardCap && lastRun !== undefined && lastRun.lastKind !== 'ok';
        return blocked({
          call,
          message: mayHaveGoneOut ? OUTSIDE_ACTION_RETRY_RESULT : REPEATED_ACTION_RESULT,
          ownerMessage: REPEATED_ACTION_OWNER_MESSAGE,
        });
      }
      // Only actions that can reach past the sandbox count (see countsTowardWriteCap), once they ran;
      // the calls admitted in this batch are reserved so one batch cannot overshoot the cap.
      if (countsTowardCap) {
        if (turn.writeCallsThisTurn + admittedCappedInBatch >= MAX_WRITE_CALLS_PER_TURN) {
          writeCapBlocked += 1;
          return blocked({ call, message: WRITE_CAP_BLOCKED_RESULT, ownerMessage: WRITE_CAP_OWNER_MESSAGE });
        }
        admittedCappedInBatch += 1;
      }
      // Reads the owner's connector read grant covers draw on their own budget instead (see
      // countsTowardGrantedReadBudget), reserved in the batch the same way, so an aggregation can
      // run past the write cap without touching it and still stops at its own limit.
      if (countsTowardGrantedReadBudget(call.tool_info)) {
        if (turn.grantedReadCallsThisTurn + admittedGrantedReadsInBatch >= MAX_GRANTED_READ_CALLS_PER_TURN) {
          grantedReadCapBlocked += 1;
          return blocked({
            call,
            message: GRANTED_READ_CAP_BLOCKED_RESULT,
            ownerMessage: GRANTED_READ_CAP_OWNER_MESSAGE,
          });
        }
        admittedGrantedReadsInBatch += 1;
      }
      return call;
    });
    turn.lastCallSignature = previous;
    const writeCapHit = writeCapBlocked > 0;
    const grantedReadCapHit = grantedReadCapBlocked > 0;
    if (repeatedBlocked > 0 || writeCapHit || grantedReadCapHit) {
      this.logger.info('Blocked tool calls in this turn', {
        threadId: this.threadId,
        repeatedBlocked,
        writeCallsThisTurn: turn.writeCallsThisTurn,
        writeCapHit,
        grantedReadCallsThisTurn: turn.grantedReadCallsThisTurn,
        grantedReadCapHit,
        repeatStop,
      });
    }
    return { calls: guarded, writeCapHit, grantedReadCapHit, repeatStop, repeatedCallIds };
  }

  /**
   * Host-owned pre-dispatch admission for the tool-call budget. When the
   * model's batch emits more budgeted calls than remain, the excess is
   * marked `pre_dispatch_failure` so each resolves as a never_ran tool
   * result carrying a budget-exhausted message — deterministic, per-batch,
   * before any provider is reached. Only configured budgeted research tools
   * are subject to admission; control, approval, host, and unrelated tools
   * are always admitted. `record_finding` is always admitted (budget-exempt
   * bookkeeping). Returns the input array unchanged when the feature is off
   * or nothing is over budget.
   */
  private applyToolCallBudgetAdmission(calls: InternalEnrichedToolCall[]): InternalEnrichedToolCall[] {
    const budget = this.definition.toolCallBudget;
    if (budget === undefined) {
      return calls;
    }
    const admittedIds = admitToolCallsForBudget({
      state: this.taskState,
      budget,
      budgetedTools: this.definition.budgetedTools ?? [],
      calls: calls.map(call => ({ id: call.id, originalToolName: call.tool_info.original_tool_name })),
    });
    if (admittedIds.size === calls.length) {
      return calls;
    }
    return calls.map(call =>
      admittedIds.has(call.id)
        ? call
        : {
            ...call,
            tool_info: {
              ...call.tool_info,
              pre_dispatch_failure: {
                kind: 'pre_dispatch_failed' as const,
                message:
                  `Research tool-call budget exhausted (${String(this.taskState.tool_calls_used)} of ${String(budget)} used). ` +
                  'This call was not executed. Bank remaining findings with record_finding and write the final answer.',
                owner_message: `A search was stopped: all ${String(budget)} tool steps for this question were used. Ask again with a narrower question.`,
              },
            },
          },
    );
  }

  private async *stepToolResponse(
    toolMapping: Map<string, MappedMCPTool>,
    unavailableToolsSeen: Set<string>,
    toolCallMemo: ToolCallMemoState,
    signal: AbortSignal | undefined,
    modelMessageEventId: string,
  ): AsyncGenerator<AgentThreadEvent, StepOutcome, unknown> {
    const assistantMessage = lastAssistantInContext(this.context);
    if (!assistantMessage) {
      throw new Error('unreachable');
    }

    const openIds = getOpenToolCallIds(this.context);
    const openCalls = assistantMessage.tool_calls?.filter(tc => openIds.has(tc.id)) ?? [];
    const recordedDecisions = scanApprovalDecisions(this.context);
    const admissions = effectiveToolAdmissions({
      calls: openCalls,
      decisions: recordedDecisions,
      chatApprovalGrants: this.chatApprovalGrants,
      implementationPlanGrants: this.implementationPlanGrants,
    });
    const openById = new Map(openCalls.map(call => [call.id, call]));
    const decisions = new Map<string, ApprovalDecision>();
    for (const [id, admission] of admissions) {
      if (admission.decision !== undefined) {
        decisions.set(
          id,
          withShownMailAccount({ decision: admission.decision, card: openById.get(id)?.tool_info.tier3_card }),
        );
      }
    }
    const admissionProvenance = new Map([...admissions].map(([id, admission]) => [id, admission.admission_provenance]));
    const nextToolCallMemo = cloneToolCallMemoState(toolCallMemo);
    for (const call of openCalls) {
      const decision = decisions.get(call.id);
      // A card that expired unanswered was never turned down, and a "Change it" answer asks for a revised
      // call, so neither makes a later call a repeat of a "no".
      if (decision?.status === 'deny' && !isExpiredApproval(decision) && !isChangeRequestReason(decision.reason)) {
        nextToolCallMemo.deniedApprovalIdentities.add(approvalGrantKey(call.tool_info));
      }
    }

    const executionCalls = await enforceRegisteredCommandApprovalIdentity({ calls: openCalls, toolMapping });
    const assistantForExecution: InternalEnrichedAssistantMessage = {
      ...assistantMessage,
      tool_calls: executionCalls,
    };
    const preparedSideEffectCalls = prepareSideEffectToolCalls({
      assistantMessage: assistantForExecution,
      toolMapping,
      approvalDecisions: decisions,
      memoState: nextToolCallMemo,
    });

    const sideEffectingCalls = executionCalls.filter(toolCall => preparedSideEffectCalls.callIds.has(toolCall.id));
    if (sideEffectingCalls.length > 0) {
      const executionStartedEvents: ToolExecutionStartedEvent[] = sideEffectingCalls.map(toolCall => ({
        type: EventType.TOOL_EXECUTION_STARTED,
        id: newEventId(),
        thread_id: this.threadId,
        tool_call_id: toolCall.id,
        tool_name: toolCall.function.name,
        created_at: new Date().toISOString(),
        ...(toolCall.tool_info.command_execution === undefined
          ? {}
          : { command_execution: toolCall.tool_info.command_execution }),
      }));

      // Persist the replay marker and side-effect memo together before emitting the
      // client event or dispatching. Recovery therefore fails closed after any
      // interruption at or beyond this boundary. The event means "durably
      // admitted", not "dispatched": the two-phase scheduler may still be
      // running Phase-A reads when a side-effecting call is admitted, so
      // dispatch of an admitted call can lag its TOOL_EXECUTION_STARTED event.
      yield* this.appendToContext({
        context: [
          {
            type: 'internal.tool.execution_tracking',
            tool_call_ids: sideEffectingCalls.map(toolCall => toolCall.id),
          },
          ...executionStartedEvents,
        ],
        output: [],
        currentContextUsage: undefined,
        usage: undefined,
        toolCallMemo: nextToolCallMemo,
      });

      for (const executionStartedEvent of executionStartedEvents) {
        yield executionStartedEvent;
      }
    }

    // Each yielded start event has crossed the session store boundary before
    // the consumer requests another generator value. Cancellation can win at
    // that boundary (including the extended server deadline), so recheck here
    // and turn every durably started side effect into one never_ran result.
    // This is also the final admission seam for host grants that may be added
    // by integration tranches: any such grant must be refreshed here, before
    // executeToolCalls can reach a provider. The tool-call budget admission
    // runs first, so an over-budget batch is capped deterministically before
    // any provider is reached.
    const loopGuard = this.applyToolCallLoopGuard({ calls: executionCalls, turn: toolCallMemo.turn, toolMapping });
    const budgetAdmittedCalls = this.applyToolCallBudgetAdmission(loopGuard.calls);
    const callsForDispatch = signal?.aborted
      ? budgetAdmittedCalls.map(call =>
          preparedSideEffectCalls.callIds.has(call.id)
            ? {
                ...call,
                tool_info: {
                  ...call.tool_info,
                  pre_dispatch_failure: {
                    kind: 'pre_dispatch_failed' as const,
                    message: 'The turn was cancelled after durable start and before provider dispatch.',
                  },
                },
              }
            : call,
        )
      : budgetAdmittedCalls;
    const assistantForDispatch: InternalEnrichedAssistantMessage = {
      ...assistantForExecution,
      tool_calls: callsForDispatch,
    };

    // Host-owned budget reservation: admitted budgeted calls are charged
    // against the budget BEFORE any provider is reached, and the reservation
    // is persisted via a context append before dispatch. A crash between
    // admission and dispatch therefore fails closed (the slots stay spent)
    // instead of silently granting extra calls on recovery. Calls that end
    // up not reaching a provider (memoized, never_ran, denied,
    // policy_blocked) are refunded after results return. Non-budgeted tools
    // and `record_finding` are never reserved. The append carries no context
    // messages — the stores patch the task-state checkpoint on empty appends.
    // Live state advances only after the append is yielded (durable-state
    // ordering: yield event, then mutate).
    const taskBudget = this.definition.toolCallBudget;
    const budgetedTools = this.definition.budgetedTools ?? [];
    let reservedBudgetCalls = 0;
    if (taskBudget !== undefined) {
      reservedBudgetCalls = callsForDispatch.filter(
        call =>
          call.tool_info.pre_dispatch_failure === undefined &&
          matchesBudgetedTool(call.tool_info.original_tool_name, budgetedTools),
      ).length;
      if (reservedBudgetCalls > 0) {
        const reservedState = cloneTaskState(this.taskState);
        reservedState.tool_calls_used += reservedBudgetCalls;
        syncTaskPhase(reservedState, taskBudget);
        yield* this.appendToContext({
          context: [],
          output: [],
          currentContextUsage: undefined,
          usage: undefined,
          taskState: reservedState,
        });
        this.taskState = reservedState;
      }
    }

    const unavailableToolNames = openCalls.map(call => call.function.name).filter(name => !toolMapping.has(name));
    const repeatedUnavailableToolNames = [
      ...new Set(unavailableToolNames.filter(name => unavailableToolsSeen.has(name))),
    ];
    const onlyCall = assistantMessage.tool_calls?.length === 1 ? openCalls[0] : undefined;
    const exactCallId =
      onlyCall !== undefined &&
      this.exactSourceValues !== undefined &&
      toolMapping.get(onlyCall.function.name)?.toolSet === this.exactSourceValues
        ? onlyCall.id
        : undefined;
    this.syncExactSourceValuesFromContext(toolMapping);
    this.exactSourceValues?.beginBatch(exactCallId);
    const {
      toolCallResults: executedToolCallResults,
      initializationInfo,
      createThreadEvents,
      sandboxCreated,
      authRequirementInfo,
      approvalRequiredToolCalls,
      clientSideToolCalls,
      events: passthroughEvents,
    } = await executeToolCalls({
      assistantMessage: assistantForDispatch,
      toolMapping,
      threadId: this.threadId,
      approvalDecisions: decisions,
      admissionProvenance,
      memoState: nextToolCallMemo,
      preparedSideEffectCalls,
      signal,
      toolDispatchMaxConcurrency: this.toolDispatchMaxConcurrency,
      toolCallTimeoutMs: this.toolCallTimeoutMs,
      runCodeToolCallTimeoutMs: this.runCodeToolCallTimeoutMs,
      logger: this.logger,
      sentinel: toDispatchSentinelContext(this.sentinel),
      unreachableServerNames: this.unreachableServerNames,
    });
    const resultsById = new Map(executedToolCallResults.map(result => [result.message.tool_call_id, result]));
    const toolCallResults = openCalls.flatMap(call => {
      const result = resultsById.get(call.id);
      return result === undefined ? [] : [result];
    });
    // A tool step must never leave an open call without a result. The turn
    // state machine only allows tool-response-required → llm-call-required,
    // so an orphaned call (e.g. a response the executor dropped without
    // producing a tool message, like clientSideToolRequired reaching the
    // dispatch path) kills the whole turn with an "invalid state transition"
    // fatal instead of recovering. Synthesize a terminal error result for
    // every call the step did not resolve, using the same closeout outcomes
    // as OpenToolCallCloser: provably-unstarted reads may be retried, while
    // a call that may have run tells the model to establish its effect
    // before continuing. Sub-agent launches are excluded — their real result
    // arrives later via send(), and a synthetic one would duplicate it.
    const resolvedCallIds = new Set(toolCallResults.map(result => result.message.tool_call_id));
    const launchedCallIds = new Set(createThreadEvents.map(event => event.tool_call_id));
    const orphanedCalls = openCalls.filter(call => !resolvedCallIds.has(call.id) && !launchedCallIds.has(call.id));
    if (orphanedCalls.length > 0) {
      this.logger.warn('Tool step left tool calls without a result; synthesizing terminal error results', {
        threadId: this.threadId,
        toolCallIds: orphanedCalls.map(call => call.id),
        toolNames: orphanedCalls.map(call => call.function.name),
      });
      const closeouts = getClosableOpenToolCallOutcomes(this.context, this.toolCallMemo.deniedApprovalIdentities);
      const completedAt = new Date().toISOString();
      for (const call of orphanedCalls) {
        // The canonical closer refuses to classify a batch containing a
        // client-side call; fall back to the conservative unknown outcome so
        // the model inspects state instead of repeating a possible side effect.
        const closeout: ClosableToolOutcome = closeouts.get(call.id) ?? unknownOutcomeCloseout({ source: 'automatic' });
        toolCallResults.push({
          message: { role: 'tool', tool_call_id: call.id, content: closeout.rawContent },
          rawContent: closeout.rawContent,
          images: [],
          toolCallInfo: call.tool_info,
          screen: undefined,
          info: toolMapping.get(call.function.name),
          failure: true,
          isStructuredContent: false,
          completedAt,
          memoized: false,
          repeatCount: 1,
          blockedPrivateFallback: false,
          repeatedSideEffect: false,
          verificationReceiptCandidate: undefined,
          disposition: closeout.disposition,
          remediation: closeout.remediation,
          admissionProvenance: closeout.admissionProvenance,
        });
      }
    }
    for (const result of toolCallResults) {
      const toolCall = openCalls.find(call => call.id === result.message.tool_call_id);
      if (
        toolCall &&
        !toolMapping.has(toolCall.function.name) &&
        this.unreachableServerNames.has(toolCall.tool_info.mcp_server_name)
      ) {
        // The person may have approved a card for a tool whose connector has since dropped off.
        this.logger.warn(
          `Tool call ${toolCall.function.name} was not run because ${toolCall.tool_info.mcp_server_name} is not reachable`,
          { threadId: this.threadId, toolCallId: toolCall.id },
        );
        result.message.content = connectorUnreachableText(toolCall.tool_info.mcp_server_name);
      } else if (toolCall && !toolMapping.has(toolCall.function.name)) {
        result.message.content = `Tool ${toolCall.function.name} is unavailable in this conversation. Do not call it again. Use only the tools provided in the request, or continue without a tool.`;
      }
    }
    void clientSideToolCalls;
    if (approvalRequiredToolCalls.length > 0) {
      throw new Error('Unreachable');
    }
    // The calls whose run changed something, so a call that changed only itself can tell (see below).
    const changedByCallId = new Set<string>();
    for (const result of toolCallResults) {
      const toolCall = openCalls.find(call => call.id === result.message.tool_call_id);
      recordToolCallResult(this.metrics, {
        toolName: toolCall?.function.name ?? 'unknown_tool',
        disposition: result.disposition,
        reasonCode: result.remediation?.reason_code ?? null,
      });
      logToolCallOutcome(this.logger, { toolName: toolCall?.function.name ?? 'unknown_tool', result });
      // Calls with no metadata count as writes, as isReadOnlyCall treats them.
      const writes = result.toolCallInfo === undefined || !isReadOnlyCall(result.toolCallInfo);
      const countsTowardCap =
        toolCall !== undefined &&
        countsTowardWriteCap(toolCall.tool_info, {
          staysInWorkspace: callStaysInWorkspace({ call: toolCall, toolMapping }),
        });
      // An outside action counts once it was attempted, whatever it reported: a send can arrive and
      // still answer with an error. Only a call that never ran (refused, blocked, never sent) is free.
      if (countsTowardCap && toolCallWasAttempted(result.disposition)) {
        nextToolCallMemo.turn.writeCallsThisTurn += 1;
      }
      // A granted read counts the same way against its own budget: attempted is enough, because the
      // connector was reached whether or not the read came back clean.
      if (
        toolCall !== undefined &&
        countsTowardGrantedReadBudget(toolCall.tool_info) &&
        toolCallWasAttempted(result.disposition)
      ) {
        nextToolCallMemo.turn.grantedReadCallsThisTurn += 1;
      }
      if (result.disposition === 'executed_ok' && !result.failure) {
        if (writes) {
          nextToolCallMemo.turn.successfulWritesThisTurn += 1;
        }
        if (toolCall !== undefined && changesState(toolCall.tool_info, { countsTowardCap })) {
          nextToolCallMemo.turn.changesThisTurn += 1;
        }
        // The browser's page has a count of its own: a step counts only when it shows a page not
        // seen before in this turn, so a scroll at the bottom of a page, or back and forth between
        // two pages, showed nothing new. A read counts too: the page may have changed by itself.
        if (toolCall !== undefined) {
          const page = browserPageSeen({ info: toolCall.tool_info, text: result.message.content });
          if (page !== undefined && !nextToolCallMemo.turn.browserPagesSeen.includes(page.digest)) {
            nextToolCallMemo.turn.browserPagesSeen.push(page.digest);
            nextToolCallMemo.turn.browserPageChangesThisTurn += 1;
            changedByCallId.add(toolCall.id);
          }
        }
        if (result.toolCallInfo !== undefined) {
          for (const kind of stepKindsOf(result.toolCallInfo)) {
            nextToolCallMemo.turn.stepKindsThisTurn.add(kind);
          }
        }
      }
    }
    this.metrics.total_sub_agents += createThreadEvents.length;
    // Host-owned research-budget accounting. The next task state is built as a
    // clone — the pre-dispatch reservation refunded, staged findings folded
    // in, dispatched calls charged, phase re-synced — and persisted via the
    // tool-results append below; the live state advances only after that
    // append is yielded (durable-state ordering: yield event, then mutate).
    // Only calls that actually dispatched consume budget: memoized replays
    // cost nothing and teach nothing new, and never-ran/denied/policy-blocked
    // calls never reached a provider. Only configured budgeted tools are
    // charged — control, approval, host, and unrelated tools are free — and
    // `record_finding` itself is exempt (see noteExecutedToolCalls): it is
    // local bookkeeping, and charging it would punish the model for using
    // the scratchpad.
    let nextTaskState: TaskState | undefined;
    if (taskBudget !== undefined) {
      nextTaskState = cloneTaskState(this.taskState);
      // Refund the pre-dispatch reservation; the charge below counts only
      // what actually reached a provider.
      nextTaskState.tool_calls_used -= reservedBudgetCalls;
      const stagedFindings = this.taskStateToolSet?.drainPendingFindings() ?? [];
      for (const finding of stagedFindings) {
        recordTaskFinding(nextTaskState, finding);
      }
      const executedOriginalNames: string[] = [];
      for (const result of toolCallResults) {
        if (result.memoized) {
          continue;
        }
        if (
          result.disposition === 'never_ran' ||
          result.disposition === 'denied' ||
          result.disposition === 'policy_blocked'
        ) {
          continue;
        }
        const call = openCalls.find(candidate => candidate.id === result.message.tool_call_id);
        if (call !== undefined) {
          executedOriginalNames.push(call.tool_info.original_tool_name);
        }
      }
      noteExecutedToolCalls(nextTaskState, executedOriginalNames, budgetedTools);
      syncTaskPhase(nextTaskState, taskBudget);
    }

    if (initializationInfo.length > 0) {
      yield buildMCPInitializeEvent(initializationInfo, this.threadId);
    }

    if (sandboxCreated) {
      yield buildSandboxCreatedEvent(sandboxCreated);
    }

    for (const event of passthroughEvents) {
      yield { type: InternalEventType.PASSTHROUGH, event };
    }

    const toolIdsBeforeProcessing = toolCallResults.map(t => t.message.tool_call_id);
    const toolResponseExecution: Readonly<AgentThreadExecutionContext> = {
      threadId: this.threadId,
      signal,
      sandbox: this.sandbox,
      currentContextUsage: this.currentContextUsage,
      context: this.context,
    };
    for (const processor of this.toolResponseProcessors) {
      const processorResult = await processor.process(toolCallResults, toolResponseExecution);
      if (processorResult.sandboxCreated) {
        yield buildSandboxCreatedEvent(processorResult.sandboxCreated);
      }
      for (const event of processorResult.events ?? []) {
        yield { type: InternalEventType.PASSTHROUGH, event };
      }
    }
    if (toolIdsBeforeProcessing.length !== toolCallResults.length) {
      throw Error('Some tool call processor has removed tool call.');
    }
    const toolIdsAfterProcessing = new Set(toolCallResults.map(t => t.message.tool_call_id));

    if (!toolIdsBeforeProcessing.every(id => toolIdsAfterProcessing.has(id))) {
      throw Error('Tool call IDs do not match after processing.');
    }

    if (!nextToolCallMemo.editObserved) {
      const taskProgressObserved = toolCallResults.some(result => {
        if (result.failure) {
          return false;
        }
        const call = openCalls.find(candidate => candidate.id === result.message.tool_call_id);
        return call !== undefined && toolCallIsTaskProgress(call);
      });
      if (taskProgressObserved) {
        nextToolCallMemo.editObserved = true;
      } else {
        const preEditBudgetCalls = toolCallResults.filter(result => {
          const call = openCalls.find(candidate => candidate.id === result.message.tool_call_id);
          return call !== undefined && toolCallConsumesPreEditBudget(call);
        });
        nextToolCallMemo.inspectionCallsBeforeEdit += preEditBudgetCalls.length;
        if (
          nextToolCallMemo.inspectionCallsBeforeEdit >= INSPECTION_WARNING_LIMIT &&
          !nextToolCallMemo.inspectionBudgetWarned
        ) {
          const lastInspection = [...toolCallResults]
            .reverse()
            .find(result =>
              openCalls.some(call => call.id === result.message.tool_call_id && toolCallConsumesPreEditBudget(call)),
            );
          if (lastInspection !== undefined) {
            lastInspection.message.content +=
              '\n\nInspection budget warning: broad discovery is exhausted. Use only targeted inspection needed to identify the edit site, then make the smallest focused edit, run verification, or ask one concise question.';
            nextToolCallMemo.inspectionBudgetWarned = true;
          }
        }
      }
    }

    // Mixed-batch guard (see identicalCallNudgeMessage / hasSentHostNoteThisTurn below): if any
    // call from the same assistant message is still open after this step, a user-role note
    // appended now would land between this step's tool results and that other call's later result
    // once it arrives, producing an assistant -> tool -> user -> tool sequence some providers
    // reject. Every guard below defers through the same durable pending list instead, flushed once
    // every call in the batch has a result — see send()'s flushPendingHostNotesIfBatchClosed, used
    // both by the approval/client-response continuation and by the synthetic tool result a
    // finished sub-agent's launch call receives. Only toolCallResults actually gained a context
    // tool-response this step: a sub-agent launch in createThreadEvents is counted further below
    // (comment at the identical-call loop) but its own result is not appended until the sub-agent
    // later finishes, so it must still count as open.
    const resolvedCallIdsThisStep = new Set(toolCallResults.map(result => result.message.tool_call_id));
    const batchStillOpenAfterThisStep = openCalls.some(call => !resolvedCallIdsThisStep.has(call.id));

    // Only classify as empty-inspection if the batch is complete (no unresolved calls from the
    // same batch). Mixed batches with unresolved calls cannot be classified: an unanswered
    // client-side or approval-required call might provide data, or a still-running sub-agent
    // might return results that make the batch non-empty. Deferring the classification until
    // the batch closes ensures the streak reflects all results.
    const emptyInspectionBatch =
      !batchStillOpenAfterThisStep &&
      toolCallResults.length > 0 &&
      toolCallResults.every(result => {
        const call = openCalls.find(candidate => candidate.id === result.message.tool_call_id);
        if (call?.tool_info.effect !== 'inspect' || result.failure) {
          return false;
        }
        try {
          const value = JSON.parse(result.message.content) as {
            success?: unknown;
            response?: { exitCode?: unknown; result?: unknown };
          };
          return (
            value.success === true &&
            value.response?.exitCode === 0 &&
            typeof value.response.result === 'string' &&
            value.response.result.trim().length === 0
          );
        } catch {
          return result.message.content.trim().length === 0;
        }
      });
    if (emptyInspectionBatch) {
      nextToolCallMemo.consecutiveEmptyInspectionBatches += 1;
    } else {
      nextToolCallMemo.consecutiveEmptyInspectionBatches = 0;
      nextToolCallMemo.emptyInspectionNudgeGeneration += 1;
    }

    // A batch where every call was blocked before dispatch (never_ran /
    // policy_blocked) is the model retrying differently-shaped arguments
    // against the same root cause (e.g. an unbound workspace) rather than
    // making progress. Distinct from emptyInspectionBatch above, which
    // requires an actually-dispatched read that came back empty.
    const noProgressBatch =
      toolCallResults.length > 0 &&
      toolCallResults.every(result => result.disposition === 'never_ran' || result.disposition === 'policy_blocked');
    if (noProgressBatch) {
      nextToolCallMemo.consecutiveNoProgressBatches += 1;
    } else {
      nextToolCallMemo.consecutiveNoProgressBatches = 0;
      nextToolCallMemo.noProgressNudgeGeneration += 1;
    }

    // The failure budget is the superset: a batch counts as failed when nothing
    // in it produced a usable result, whichever way each call failed. The two
    // narrower counters above reset each other (a call that ran and failed is
    // not "blocked before dispatch"), which let a model alternate failure kinds
    // indefinitely while a sandbox was down.
    const failedBatch =
      toolCallResults.length > 0 &&
      toolCallResults.every(result => result.failure || result.disposition !== 'executed_ok');
    if (failedBatch) {
      nextToolCallMemo.consecutiveFailedBatches += 1;
    } else {
      nextToolCallMemo.consecutiveFailedBatches = 0;
      nextToolCallMemo.failedBatchNudgeGeneration += 1;
    }

    // Only true policy denials feed the budget. Structured-edit precondition failures
    // and implementation-plan admission blocks share the policy_blocked disposition but
    // carry their own remediation reason codes (structured_edit_stale,
    // implementation_plan_admission_blocked) with their own recovery paths — counting
    // them here would misdiagnose a stale edit, where retrying after a fresh read is
    // correct, as "the tool is not allowed here".
    const policyBlockedThisStep = toolCallResults.filter(
      result => result.disposition === 'policy_blocked' && result.remediation?.reason_code === 'tool_policy_blocked',
    ).length;
    // Staged in nextToolCallMemo and committed by the post-yield memo assignment below,
    // so a failed persist cannot leave the guard ahead of the durable turn state. Living
    // in the memo also lets an approval continuation hydrate the standing count instead
    // of restarting at 0 mid-turn.
    const policyBlockedCalls = this.toolCallMemo.policyBlockedCallsThisTurn + policyBlockedThisStep;
    nextToolCallMemo.policyBlockedCallsThisTurn = policyBlockedCalls;
    const allPolicyBlocked =
      toolCallResults.length > 0 && toolCallResults.every(result => result.disposition === 'policy_blocked');

    // Every guard below nudges once before it stops the turn, through the same deferred,
    // batch-closing mechanism as the identical-call nudge. "Due" is re-derived from context
    // each time rather than latched at the threshold crossing, so a nudge lost to compaction
    // can be re-sent instead of silently dropped.
    const guardNoteCandidates: PendingHostNote[] = [];
    // When every call in this batch was rejected by the tool policy and the policy-block
    // guard has already nudged (or is about to stop the turn), the generic no-progress /
    // failed-batch notes would only repeat its more specific diagnosis.
    const policyGuardOwnsBatch = allPolicyBlocked && policyBlockedCalls >= POLICY_BLOCKED_NUDGE_AT;
    const queueGuardNoteIfDue = (
      kind: PendingHostNoteKind,
      count: number,
      nudgeAt: number,
      stopAt: number,
      generation: number,
      buildMessage: (count: number, generation: number) => string,
      suppress: boolean,
    ): void => {
      if (suppress || count < nudgeAt || count >= stopAt) {
        return;
      }
      const signature = String(generation);
      if (hasSentHostNoteThisTurn(this.context, kind, signature)) {
        return;
      }
      guardNoteCandidates.push({ kind, signature, tool_name: '', message: buildMessage(count, generation) });
    };
    queueGuardNoteIfDue(
      'empty_inspection',
      nextToolCallMemo.consecutiveEmptyInspectionBatches,
      EMPTY_INSPECTION_NUDGE_AT,
      EMPTY_INSPECTION_STOP_AT,
      nextToolCallMemo.emptyInspectionNudgeGeneration,
      emptyInspectionNudgeMessage,
      false,
    );
    queueGuardNoteIfDue(
      'no_progress',
      nextToolCallMemo.consecutiveNoProgressBatches,
      NO_PROGRESS_NUDGE_AT,
      NO_PROGRESS_STOP_AT,
      nextToolCallMemo.noProgressNudgeGeneration,
      noProgressNudgeMessage,
      policyGuardOwnsBatch,
    );
    // Suppressed only when this is a no-progress batch AND its note has already been sent:
    // consecutiveNoProgressBatches is a subset of consecutiveFailedBatches (see the comment
    // above), and if the narrower guard's note is already in context, sending the failed-batch
    // note would be redundant. But if the no-progress note hasn't been sent yet, the failed-batch
    // note must not be suppressed just because the current batch is blocked.
    const suppressFailedBatchNote =
      noProgressBatch &&
      hasSentHostNoteThisTurn(this.context, 'no_progress', String(nextToolCallMemo.noProgressNudgeGeneration));
    queueGuardNoteIfDue(
      'failed_batch',
      nextToolCallMemo.consecutiveFailedBatches,
      FAILED_BATCH_NUDGE_AT,
      FAILED_BATCH_STOP_AT,
      nextToolCallMemo.failedBatchNudgeGeneration,
      failedBatchNudgeMessage,
      suppressFailedBatchNote || policyGuardOwnsBatch,
    );
    // The policy-block guard owns batches that are entirely policy denials: once it has
    // nudged (or is about to stop the turn), the generic notes would only repeat its more
    // specific diagnosis. The marker generation is constant 0: the counter never resets
    // within a turn (at most one nudge per turn), and hasSentHostNoteThisTurn's backward
    // scan stops at the new user message, so an earlier turn's marker never suppresses a
    // later turn's nudge. Kept in sync with the '0' marker inside policyBlockedNudgeMessage.
    queueGuardNoteIfDue(
      'policy_blocked',
      policyBlockedCalls,
      POLICY_BLOCKED_NUDGE_AT,
      POLICY_BLOCKED_STOP_AT,
      0,
      count => policyBlockedNudgeMessage(count),
      false,
    );

    // The repeat budget: the same call made four times in one turn is a loop,
    // whatever came back in between. Memoized replays and repeated side effects
    // already stop tighter loops; this catches the ones they cannot see, such as
    // a write with changing content alternating with an identical failing run.
    // A sub-agent launch leaves toolCallResults for createThreadEvents once it
    // has run, so it is counted from there; either list holds a call at most once.
    // The second occurrence of a signature does not stop the turn: it gets one
    // host-authored nudge instead (IDENTICAL_CALL_NUDGE_AT), pointing the model at the
    // result already in context. Whether the nudge is due is re-derived from context each
    // time (hasSentHostNoteThisTurn) rather than latched on thisTurnCount === 2:
    // context compaction excludes internal system messages, so a nudge sent at count 2 can
    // be gone from context by count 3, and this lets it be re-sent rather than silently lost
    // for the rest of the run up to the stop at IDENTICAL_CALL_STOP_AT.
    // Each finished call gets a kind (see replyBudget.ts). A declined or unavailable tool is removed
    // for the rest of the reply, and a retryable error gets its one retry. A repeat the loop guard
    // blocked did not run, so it leaves its call's record alone.
    const replyTurn = nextToolCallMemo.turn;
    const settledByCallId = new Map<string, { kind: ToolResultKind; retried: boolean }>();
    const removalNotices: { toolName: string; removalKey: string; reason: 'declined' | 'unavailable' }[] = [];
    let removedCallsThisBatch = 0;
    let lastKindThisBatch: ToolResultKind | undefined;
    for (const result of toolCallResults) {
      const call = openCalls.find(candidate => candidate.id === result.message.tool_call_id);
      // A call held for the owner is waiting on them, not a failed step; the held note says so.
      if (call === undefined || call.tool_info.held_for_owner !== undefined) {
        continue;
      }
      const toolName = call.tool_info.original_tool_name;
      const removalKey = removedToolKey(call.tool_info);
      const wasRemoved = replyTurn.removedTools.includes(removalKey);
      if (wasRemoved) {
        removedCallsThisBatch += 1;
      }
      const decision = decisions.get(call.id);
      const kind = toolResultKind({
        disposition: result.disposition,
        failure: result.failure,
        unavailable:
          !toolMapping.has(call.function.name) || call.tool_info.pre_dispatch_failure?.kind === 'connector_unreachable',
        removed: wasRemoved,
        expired: isExpiredApproval(decision),
      });
      // A "Change it" answer asks for a revised call, so it neither removes the tool nor ends the reply.
      const changeRequested = decision?.status === 'deny' && isChangeRequestReason(decision.reason);
      // A call to a removed tool was rejected unrun, so it says nothing about the reply's last action.
      if (!wasRemoved && !changeRequested) {
        lastKindThisBatch = kind;
      }
      if (!wasRemoved && !changeRequested && (kind === 'declined' || kind === 'unavailable')) {
        if (!removalNotices.some(notice => notice.removalKey === removalKey)) {
          removalNotices.push({ toolName, removalKey, reason: kind });
        }
      }
      const previous = replyTurn.callSignatures.get(toolCallSignature(call));
      if (!loopGuard.repeatedCallIds.has(call.id)) {
        settledByCallId.set(
          call.id,
          settleRetry({ previousKind: previous?.lastKind ?? null, previousRetried: previous?.retried ?? false, kind }),
        );
      }
    }
    if (lastKindThisBatch !== undefined) {
      const unfinished = unfinishedKindFor(lastKindThisBatch);
      if (unfinished === null) {
        this.clearUnfinished();
      } else {
        this.noteUnfinished(unfinished);
      }
    }
    // A step that landed a space write or a sandbox file edit, or ran a sandbox command, is progress, not
    // spent budget; a build in parts needs many such steps.
    const refundsSoFar = replyTurn.progressRefundsByThread.get(this.threadId) ?? 0;
    const refund = progressRefundFor({
      refundsSoFar,
      results: toolCallResults.flatMap(result => {
        const call = openCalls.find(candidate => candidate.id === result.message.tool_call_id);
        // A call held for the owner has not run, so it earns no refund.
        return call === undefined || call.tool_info.held_for_owner !== undefined
          ? []
          : [
              {
                toolName: call.tool_info.original_tool_name,
                disposition: result.disposition,
                failure: result.failure,
                savedNothing: spaceWriteSavedNothing(result.message.content),
                sandboxFileEdit: isSandboxFileEditCall({ call, toolMapping }),
                sandboxCommand: isSandboxCommandCall({ call, toolMapping }),
              },
            ];
      }),
    });
    if (refund > 0) {
      replyTurn.progressRefundsByThread.set(this.threadId, refundsSoFar + refund);
      replyTurn.stepsByThread.set(
        this.threadId,
        Math.max(0, (replyTurn.stepsByThread.get(this.threadId) ?? 0) - refund),
      );
    }
    for (const notice of removalNotices) {
      replyTurn.removedTools.push(notice.removalKey);
      this.noteUnfinished(notice.reason);
    }
    const removedStreakBefore = replyTurn.removedToolRejectionStreaks.get(this.threadId) ?? 0;
    replyTurn.removedToolRejectionStreaks.set(
      this.threadId,
      toolCallResults.length > 0 && removedCallsThisBatch === toolCallResults.length ? removedStreakBefore + 1 : 0,
    );

    const countedCallIds = [
      ...toolCallResults.map(result => result.message.tool_call_id),
      ...createThreadEvents.map(event => event.tool_call_id),
    ];
    let repeatedSignature: InternalEnrichedToolCall | undefined;
    // Keyed by the full call signature (tool plus canonical arguments), not just the tool name;
    // see PendingHostNote. Two argument variants of the same tool are tracked, and nudged,
    // independently.
    const callsToNudge: { call: InternalEnrichedToolCall; signature: string }[] = [];
    const nudgedSignaturesThisBatch = new Set<string>();
    const readsCountedThisBatch = new Set<string>();
    for (const callId of countedCallIds) {
      const call = openCalls.find(candidate => candidate.id === callId);
      // A call held for the owner has not run or been refused; its approved replay must not count as a repeat.
      if (call === undefined || call.tool_info.held_for_owner !== undefined) {
        continue;
      }
      const signature = toolCallSignature(call);
      // A read repeated inside one step is one call to the guard, however many times it is written.
      if (isReadOnlyCall(call.tool_info)) {
        if (readsCountedThisBatch.has(signature)) {
          continue;
        }
        readsCountedThisBatch.add(signature);
      }
      // Durable count: kept for the persistence contract and any other consumer of the
      // snapshot, but not used for the stop/nudge decisions below (see callSignatureCountsThisTurn).
      const previousRecord = nextToolCallMemo.turn.callSignatures.get(signature);
      const settled = settledByCallId.get(callId);
      // A browser step that showed a new page starts from there, so its own move does not count
      // against it: the same scroll or read may run again, and is no loop. One that showed nothing
      // new is. A step that keeps moving still has a higher stop of its own (IDENTICAL_MOVE_STOP_AT) and no nudge.
      const movedPage = changedByCallId.has(callId);
      nextToolCallMemo.turn.callSignatures.set(signature, {
        count: (previousRecord?.count ?? 0) + 1,
        writesAtLastRun: changesSeenBy(call.tool_info, nextToolCallMemo.turn) - (movedPage ? 1 : 0),
        lastKind: settled?.kind ?? previousRecord?.lastKind ?? null,
        retried: settled?.retried ?? previousRecord?.retried ?? false,
      });
      const thisTurnCount = (this.callSignatureCountsThisTurn.get(signature) ?? 0) + 1;
      this.callSignatureCountsThisTurn.set(signature, thisTurnCount);
      if (
        thisTurnCount >= (movedPage ? IDENTICAL_MOVE_STOP_AT : IDENTICAL_CALL_STOP_AT) &&
        repeatedSignature === undefined
      ) {
        repeatedSignature = call;
      } else if (
        !movedPage &&
        thisTurnCount >= IDENTICAL_CALL_NUDGE_AT &&
        !nudgedSignaturesThisBatch.has(signature) &&
        !hasSentHostNoteThisTurn(this.context, 'identical_call', signature)
      ) {
        callsToNudge.push({ call, signature });
        nudgedSignaturesThisBatch.add(signature);
      }
    }

    // Every note decided this step (the identical-call nudges above, plus the guard-streak notes
    // built earlier) is either sent now, if this step closed the last open call of the batch, or
    // folded into the durable pending list to flush later — see the mixed-batch comment above.
    const pendingNotesByKey = new Map<string, PendingHostNote>(
      nextToolCallMemo.pendingHostNotes.map(entry => [`${entry.kind}:${entry.signature}`, entry]),
    );
    const identicalCallNotesToSend = batchStillOpenAfterThisStep ? [] : callsToNudge;
    const guardNotesToSendNow = batchStillOpenAfterThisStep ? [] : guardNoteCandidates;
    if (batchStillOpenAfterThisStep) {
      for (const { call, signature } of callsToNudge) {
        pendingNotesByKey.set(`identical_call:${signature}`, {
          kind: 'identical_call',
          signature,
          tool_name: call.function.name,
          message: identicalCallNudgeMessage(call.function.name, signature),
        });
      }
      for (const candidate of guardNoteCandidates) {
        pendingNotesByKey.set(`${candidate.kind}:${candidate.signature}`, candidate);
      }
    }
    nextToolCallMemo.pendingHostNotes = [...pendingNotesByKey.values()];

    const sourceRows: ReturnType<ExactSourceValues['prepare']> = [];
    for (const result of toolCallResults) {
      sourceRows.push(...(this.exactSourceValues?.prepare(result, sourceRows.length) ?? []));
    }
    const canonicalToolResults = toolCallResults.map(result => buildCanonicalToolCallResult(this.threadId, result));
    const agentToolMessages: ToolResponseEventV2[] = canonicalToolResults.map(result => result.event);
    for (const msg of agentToolMessages) {
      yield msg;
    }
    // tool.response is persisted by the session/response layer when yielded; only mutate context here.
    // Host notes (identical-call nudges plus guard-streak notes, see above) ride along in the same
    // append: no client-visible output event of their own, and the durable tool results above are
    // unchanged by them. Only notes for a batch that is fully resolved after this step are
    // included; the rest were folded into nextToolCallMemo.pendingHostNotes above.
    yield* this.appendToContext({
      context: [
        ...canonicalToolResults.map(result => result.model_message),
        ...identicalCallNotesToSend.map(({ call, signature }) =>
          internalSystemMessage(identicalCallNudgeMessage(call.function.name, signature)),
        ),
        ...guardNotesToSendNow.map(candidate => internalSystemMessage(candidate.message)),
        // Sent once, in the same append as the results that removed the tool.
        ...removalNotices.map(notice =>
          internalSystemMessage(removedToolMessage({ toolName: notice.toolName, reason: notice.reason })),
        ),
      ],
      output: [],
      currentContextUsage: undefined,
      usage: undefined,
      toolCallMemo: nextToolCallMemo,
      taskState: nextTaskState,
    });
    this.exactSourceValues?.commit(sourceRows);
    // The app lists held actions from this event. It never pauses the turn: nobody is there to answer.
    const heldRefs = toolCallResults.flatMap((result): ToolApprovalRequiredEvent['tool_calls'] => {
      const call = openCalls.find(candidate => candidate.id === result.message.tool_call_id);
      if (call === undefined) {
        return [];
      }
      const notSaved = this.notSavedCalls.get(call.id);
      if (notSaved !== undefined) {
        return [
          { id: call.id, source_event_id: modelMessageEventId, ...approvalCardFields(call), not_saved: notSaved },
        ];
      }
      const held = call.tool_info.held_for_owner;
      return held !== undefined && held.duplicate !== true && result.remediation?.reason_code === HELD_REASON_CODE
        ? [
            {
              id: call.id,
              source_event_id: modelMessageEventId,
              ...approvalCardFields(call),
              held: true as const,
              can_always_allow: allowsToolGrant(call.tool_info),
              expires_at: held.expires_at,
            },
          ]
        : [];
    });
    if (heldRefs.length > 0) {
      yield {
        type: EventType.TOOL_APPROVAL_REQUIRED,
        id: newEventId(),
        created_at: new Date().toISOString(),
        thread_id: this.threadId,
        tool_calls: heldRefs,
      } satisfies ToolApprovalRequiredEvent;
    }
    // Skill network cards this step's commands asked for become held calls of their own, listed
    // the same way. The turn never waits on them: the commands already ran without the grant.
    const skillNetworkHeld = this.buildSkillNetworkHeldCalls({ toolCallResults, openCalls });
    if (skillNetworkHeld.length > 0) {
      const syntheticMessage: InternalEnrichedAssistantMessage = {
        role: 'assistant',
        content: null,
        tool_calls: skillNetworkHeld,
      };
      const syntheticEventId = newEventId();
      yield buildModelMessageEvent({
        assistantMessage: syntheticMessage,
        threadId: this.threadId,
        finishReason: 'tool_calls',
        usage: undefined,
        id: syntheticEventId,
      });
      yield* this.appendToContext({
        context: [
          syntheticMessage,
          ...skillNetworkHeld.map(call => ({
            role: 'tool' as const,
            tool_call_id: call.id,
            content: HELD_RESULT_TEXT,
          })),
        ],
        output: [],
        currentContextUsage: undefined,
        usage: undefined,
      });
      yield {
        type: EventType.TOOL_APPROVAL_REQUIRED,
        id: newEventId(),
        created_at: new Date().toISOString(),
        thread_id: this.threadId,
        tool_calls: skillNetworkHeld.map(call => ({
          id: call.id,
          source_event_id: syntheticEventId,
          ...approvalCardFields(call),
          held: true as const,
          can_always_allow: true,
          expires_at: call.tool_info.held_for_owner?.expires_at ?? '',
        })),
      } satisfies ToolApprovalRequiredEvent;
      for (const call of skillNetworkHeld) {
        this.heldSentences.push(call.tool_info.tier3_card?.plain_what ?? 'a skill network question');
        await this.auditHeld({ info: call.tool_info, outcome: 'logged', note: 'Held for the owner' });
      }
    }
    for (const [index, result] of toolCallResults.entries()) {
      const candidate = result.verificationReceiptCandidate;
      const durableResult = canonicalToolResults[index]?.event;
      if (!result.failure && candidate !== undefined && durableResult !== undefined) {
        await this.sandbox?.activateVerificationReceipt(candidate, {
          event_id: durableResult.id,
          thread_id: durableResult.thread_id,
          tool_call_id: durableResult.tool_call_id,
        });
      }
    }
    // The memo is durable only after the context-append event above has been
    // accepted by the consumer, just like the context itself. Committing it here
    // also commits the staged policy-block count — the staged budget becomes live
    // only after the tool responses it counts have been persisted.
    this.toolCallMemo = nextToolCallMemo;
    // Same for task state: the next state (staged findings folded in, budget
    // charged, phase re-synced) was persisted by the append above; only now
    // does the live state advance to it.
    if (nextTaskState !== undefined) {
      this.taskState = nextTaskState;
    }
    if (loopGuard.writeCapHit) {
      yield this.generateErrorEvent(WRITE_CAP_STOP_MESSAGE, undefined, 'model_stream_fault');
      // Set after the yield: the orchestrator reads it once this thread's terminal event arrives.
      nextToolCallMemo.turn.stoppedForWriteCap = true;
      return 'exit';
    }
    if (loopGuard.grantedReadCapHit) {
      yield this.generateErrorEvent(GRANTED_READ_CAP_STOP_MESSAGE, undefined, 'model_stream_fault');
      // Set after the yield: the orchestrator reads it once this thread's terminal event arrives.
      nextToolCallMemo.turn.stoppedForGrantedReadCap = true;
      return 'exit';
    }
    if (loopGuard.repeatStop) {
      yield this.generateErrorEvent(REPEAT_STOP_NOTE, undefined, 'model_stream_fault');
      return 'exit';
    }
    // Three policy denials in one turn means the model is pushing against a fixed
    // permission wall; stop and make it explain the limitation instead of burning more
    // calls. Checked before the generic streak stops so the specific diagnosis wins.
    if (this.toolCallMemo.policyBlockedCallsThisTurn >= POLICY_BLOCKED_STOP_AT) {
      return yield* this.recoverFromLoopOrExit({
        recoveryNote:
          "Your tool calls keep being blocked by this conversation's tool policy: the tools are not allowed here, and retrying them or trying variants cannot succeed. Write your final answer now: tell the user in plain language what you tried to do, what is not permitted in this conversation, what you were able to accomplish, and ask how they would like to proceed. Do not make any more tool calls — just answer.",
        errorMessage:
          'The model made three tool calls blocked by the conversation tool policy in this turn, ignoring the earlier host note about it, so the turn was stopped. Policy-blocked calls cannot succeed by retrying; the model must use allowed tools or explain the limitation to the user.',
        parentErrorMessage: undefined,
      });
    }
    if (nextToolCallMemo.consecutiveEmptyInspectionBatches >= EMPTY_INSPECTION_STOP_AT) {
      return yield* this.recoverFromLoopOrExit({
        recoveryNote:
          'Your inspections keep returning no matches. Write your final answer now based on what you have found so far, stating clearly what was not found. Do not make any more tool calls — just answer.',
        errorMessage:
          'The model made five consecutive inspections that returned no matches, ignoring the earlier host note about it, so the turn was stopped. Do not keep rephrasing the same search; use the evidence already collected or change strategy.',
        parentErrorMessage: undefined,
      });
    }
    if (nextToolCallMemo.consecutiveNoProgressBatches >= NO_PROGRESS_STOP_AT) {
      return yield* this.recoverFromLoopOrExit({
        recoveryNote:
          'Your tool calls keep getting blocked before they run. Write your final answer now: explain what you tried, what blocked it, and what you know so far. Do not make any more tool calls — just answer.',
        errorMessage: blockedCallsStopMessage(assistantDisplayName(this.definition.identity?.assistantName)),
        parentErrorMessage: BLOCKED_CALLS_PARENT_MESSAGE,
      });
    }
    if (nextToolCallMemo.consecutiveFailedBatches >= FAILED_BATCH_STOP_AT) {
      return yield* this.recoverFromLoopOrExit({
        recoveryNote:
          'Your tool calls keep failing. Write your final answer now: report what you tried, what failed, and what you have learned so far. Do not make any more tool calls — just answer.',
        errorMessage:
          'The model made five consecutive tool calls that all failed, ignoring the earlier host note about it, so the turn was stopped. Trying another variant will not help; the tool or environment is not working. Report what failed and what is already known.',
        parentErrorMessage: undefined,
      });
    }
    // Hard cap, one stage past the INSPECTION_WARNING_LIMIT nudge above: that nudge fires once
    // and does not itself stop a long run of interleaved successes and failures, so without this
    // the agent-loop iteration limit was the only ceiling. inspectionCallsBeforeEdit already
    // stops growing the moment editObserved flips true (see the `if (!nextToolCallMemo.editObserved)`
    // block above), so a structured edit resets this guard the same way it resets the nudge.
    if (!nextToolCallMemo.editObserved && nextToolCallMemo.inspectionCallsBeforeEdit >= INSPECTION_STOP_LIMIT) {
      return yield* this.recoverFromLoopOrExit({
        recoveryNote:
          'You have made many inspections without making progress. Write your final answer now summarizing what you found. Do not make any more tool calls — just answer.',
        errorMessage:
          'The model ran 30 inspection commands in this request without making an edit, so the request was stopped. Say which file or symbol to change, or ask it to summarise what it found so far.',
        parentErrorMessage: undefined,
      });
    }
    for (const name of unavailableToolNames) {
      unavailableToolsSeen.add(name);
    }

    // A repeated unavailable tool is the more specific diagnosis, so it is checked before the
    // generic identical-call budget below: both can trip on the same step (an unknown tool's
    // results count toward the budget too), and the person should hear that the tool does not
    // exist here, not just that a call repeated.
    if (repeatedUnavailableToolNames.length > 0) {
      return yield* this.recoverFromLoopOrExit({
        recoveryNote:
          'You keep calling tools that are not available. Write your final answer now without them, using what you already know. Do not make any more tool calls — just answer.',
        errorMessage: `The model repeated unavailable ${repeatedUnavailableToolNames.length === 1 ? 'tool' : 'tools'} ${repeatedUnavailableToolNames.join(', ')} after receiving a corrective result, so the turn was stopped.`,
        parentErrorMessage: undefined,
      });
    }

    if (repeatedSignature !== undefined) {
      return yield* this.recoverFromLoopOrExit({
        recoveryNote: `You keep making the same ${repeatedSignature.function.name} call. Write your final answer now using what it already returned. Do not make any more tool calls — just answer.`,
        errorMessage: `The model made the same ${repeatedSignature.function.name} call four times in this request, ignoring the earlier host note about it, so the turn was stopped. Repeating it will not change the result; use what it returned, change approach, or ask the user.`,
        parentErrorMessage: undefined,
      });
    }

    const repeatedReads = toolCallResults.filter(shouldStopAfterMemoizedReplay);
    const repeatedVerification = repeatedReads.some(result => result.replayKind === 'verification');
    const repeatedGithubFileRead = repeatedReads.some(
      result =>
        result.toolCallInfo !== undefined &&
        isGithubFileRead(result.toolCallInfo.mcp_server_name, result.toolCallInfo.original_tool_name),
    );
    // A repeated side effect whose outcome is genuinely unknown (an identical
    // retry blocked because the earlier attempt's result was never observed)
    // is an ordinary, model-actionable tool failure: the tool result already
    // tells the model to inspect state before continuing, so it is left to
    // flow through like any other failed call rather than ending the turn.
    // The other repeatedSideEffect causes (a dependent mutation that did not
    // complete as expected, or a missing durable execution marker) indicate a
    // broken precondition the model cannot reason its way past, so those
    // still stop the turn.
    const repeatedSideEffects = toolCallResults.filter(
      result => result.repeatedSideEffect && result.disposition !== 'outcome_unknown',
    );
    const blockedFallback = toolCallResults.some(result => result.blockedPrivateFallback);
    if (
      nextToolCallMemo.repeatedDeniedApproval ||
      repeatedReads.length > 0 ||
      repeatedSideEffects.length > 0 ||
      blockedFallback
    ) {
      return yield* this.recoverFromLoopOrExit({
        recoveryNote:
          'You are repeating actions without gaining new information. Write your final answer now based on everything you have gathered so far. Do not make any more tool calls — just answer.',
        errorMessage: selectRepeatedActionStopMessage({
          repeatedDeniedApproval: nextToolCallMemo.repeatedDeniedApproval,
          repeatedSideEffects: repeatedSideEffects.length > 0,
          blockedFallback,
          repeatedVerification,
          repeatedGithubFileRead,
        }),
        parentErrorMessage: undefined,
      });
    }
    if (authRequirementInfo.length > 0) {
      yield buildMCPAuthRequiredEvent(authRequirementInfo, this.threadId);
      return 'exit';
    }

    for await (const event of this.executeContextProcessors('postToolCall', signal)) {
      yield event;
    }
    if (signal?.aborted) {
      return 'exit';
    }
    for (const event of createThreadEvents) {
      yield event;
    }
    if (createThreadEvents.length > 0) {
      return 'exit';
    }
    return 'continue';
  }

  /** Ends a turn that only answered held actions: the tool result, or the denial note, is the answer. */
  private *finishWithoutModelCall(): Generator<AgentThreadEvent, void, unknown> {
    if (this.heldReplayOutput === undefined) {
      throw new Error('stop_after_tool_response needs a decision on a held action');
    }
    yield {
      type: InternalEventType.AGENT_DONE,
      status: 'done',
      thread_id: this.threadId,
      title: this.title,
      output: this.heldReplayOutput,
      parent: this.parent,
      send_to_parent: undefined,
    };
  }

  private *stepUserInputRequired(modelMessageEventId: string): Generator<AgentThreadEvent, StepOutcome, unknown> {
    const pendingClientSideToolCalls = getPendingClientSideToolCalls(this.context);
    if (pendingClientSideToolCalls.length > 0) {
      const responseRequiredEvent: ToolResponseRequiredEvent = {
        type: EventType.TOOL_RESPONSE_REQUIRED,
        id: newEventId(),
        created_at: new Date().toISOString(),
        thread_id: this.threadId,
        tool_calls: pendingClientSideToolCalls.map(tc => ({ id: tc.id, source_event_id: modelMessageEventId })),
      };
      yield responseRequiredEvent;
    }

    const pendingApprovalToolCalls = getPendingApprovalToolCalls({
      context: this.context,
      chatApprovalGrants: this.chatApprovalGrants,
      implementationPlanGrants: this.implementationPlanGrants,
      deniedApprovalIdentities: this.toolCallMemo.deniedApprovalIdentities,
    });
    if (pendingApprovalToolCalls.length > 0) {
      const event: ToolApprovalRequiredEvent = {
        type: EventType.TOOL_APPROVAL_REQUIRED,
        id: newEventId(),
        created_at: new Date().toISOString(),
        thread_id: this.threadId,
        tool_calls: pendingApprovalToolCalls.map(toolCall => ({
          id: toolCall.id,
          source_event_id: modelMessageEventId,
          // Tier and card ride on the approval event because the wire tool_info omits them.
          ...approvalCardFields(toolCall),
          can_chat_allow: allowsChatApproval(toolCall.tool_info),
          chat_grant_scope: chatGrantScope(toolCall.tool_info),
          ...alwaysAllowFields(toolCall.tool_info),
        })),
      };
      yield event;
    }
    return 'exit';
  }

  private buildReplayEvent(c: SubAgentCompletionMarker): InternalThreadDoneEvent {
    const base = {
      type: InternalEventType.AGENT_DONE,
      thread_id: this.threadId,
      title: this.title,
      parent: this.parent,
      send_to_parent: c.send_to_parent,
    };
    return c.type === 'done'
      ? { ...base, status: 'done', output: c.output }
      : { ...base, status: 'error', error: c.error_message ?? 'Sub-agent errored', output: c.output };
  }

  public async *execute(options?: {
    signal?: AbortSignal | undefined;
  }): AsyncGenerator<AgentThreadEvent, void, unknown> {
    const signal = options?.signal;

    this.throwIfContextBusy();
    this.contextBusy = true;
    this.currentState = null;

    // there should always be this top level try-catch block because agent execution cant raise an error. it should yield an error event.
    try {
      if (this.preComputedCompletion) {
        yield this.buildReplayEvent(this.preComputedCompletion);
        return;
      }

      if (!this.preSendRanThisTurn) {
        this.resumingIntoToolStep = true;
        try {
          for await (const event of this.executeContextProcessors('preSend', signal)) {
            if (signal?.aborted) {
              return;
            }
            yield event;
          }
        } finally {
          this.resumingIntoToolStep = false;
        }
        if (signal?.aborted) {
          return;
        }
      }
      if (signal?.aborted) {
        return;
      }
      this.preSendRanThisTurn = false;
      const { initializationInfo, authRequirementInfo } = await this.tracing.withInitSpan(() => this.init());

      if (initializationInfo.length > 0) {
        yield buildMCPInitializeEvent(initializationInfo, this.threadId);
      }

      if (authRequirementInfo.length > 0) {
        yield buildMCPAuthRequiredEvent(authRequirementInfo, this.threadId);
        return;
      }

      for (const event of this.pendingHeldReplayEvents) {
        yield event;
      }
      this.pendingHeldReplayEvents = [];

      const iterationLimit = this.definition.iterationLimit ?? DEFAULT_ITERATION_LIMIT;
      // Starts empty; set only after stepLLMCall in this execute(). That is intentional:
      // user-input-required is only reachable here right after an LLM step that produced
      // pending approval/client-side tools (which sets currentModelMessageEventId first).
      // A resumed turn that is still awaiting user input never reaches this loop — orchestrator
      // send() / validateSendInput rejects empty or incomplete batches before execute runs.
      let currentModelMessageEventId = '';
      // Set only when the previous stepLLMCall ended in the empty-answer nudge, so the next call
      // reuses that id instead of a fresh one (see stepLLMCall's retryModelMessageEventId param).
      let pendingRetryModelMessageEventId: string | undefined;
      // Set when the last step said nothing after tools ran: the next step is the no-tools answer.
      let answerNext = false;
      // Per execute() call: a new user turn gets one fresh correction, while an
      // unavailable tool repeated in this turn cannot consume the iteration budget.
      const unavailableToolsSeen = new Set<string>();
      for (;;) {
        // Re-read each iteration: the tool list is memoized and rebuilt only
        // after invalidation, so the next model call sees the current list.
        const { tools: allTools, toolMapping } = this.getConvertedTools();
        for (;;) {
          const sandboxCreatedEvent = this.pendingSandboxCreatedEvents.shift();
          if (sandboxCreatedEvent === undefined) {
            break;
          }
          yield sandboxCreatedEvent;
        }

        // Pre-model document extraction: if there are staged documents awaiting extraction,
        // extract them now before the first LLM call. This yields progress events live over
        // the turn stream, file by file, and appends each file's extracted text to context
        // before the model call. `extractStagedDocuments` owns the full abort contract itself
        // (cancelling remaining files and never leaving a `started` file without a terminal
        // event), so — unlike other steps in this loop — this does not also return early the
        // moment `signal` is aborted: doing so would cut the generator off mid-cancellation and
        // leave later files without their own `cancelled` event.
        if (this.stagedDocumentsToExtract.length > 0) {
          for await (const event of this.extractStagedDocuments(signal)) {
            yield event;
          }
          this.stagedDocumentsToExtract = [];
        }
        if (signal?.aborted) {
          return;
        }

        await this.refreshImplementationPlanGrants();
        const state = this.deriveState();
        let outcome: StepOutcome;
        switch (state) {
          case 'llm-call-required': {
            // Cancel only before network/side-effecting steps (LLM call, tool execution), never before 'user-input-required', so the required event is always emitted once the assistant message is committed.
            if (signal?.aborted) {
              return;
            }
            if (this.stopAfterToolResponse) {
              yield* this.finishWithoutModelCall();
              return;
            }
            if (this.metrics.iterations >= iterationLimit) {
              // The person reads the plain stop message. A sub-agent's parent model reads the
              // original instruction instead, so its next step is unchanged.
              const done = this.generateErrorEvent(ITERATION_LIMIT_MESSAGE, undefined, 'iteration_limit');
              yield done.send_to_parent === undefined
                ? done
                : {
                    ...done,
                    send_to_parent: {
                      ...done.send_to_parent,
                      content: `You have reached iteration limit of ${String(iterationLimit)}, please request again`,
                    },
                  };
              return;
            }
            this.metrics.iterations++;

            // Host-owned tool-call budget: once the turn's research budget is
            // spent, the host moves the task into the final-answer phase and
            // withholds the configured budgeted research tools from the model
            // request — the model cannot decide to keep researching.
            // `record_finding` stays available so the model can bank its last
            // facts before answering, and control, approval, host, and
            // unrelated tools stay available throughout. Phase transitions
            // happen only in the constructor (hydration), at pre-dispatch
            // reservation, and after tool-result charging, so reading the
            // phase here is exact. This is the structural answer to
            // non-convergent research loops: stopping is host-owned, not
            // model-owned.
            const available = await this.withoutOfflineBlockedTools(
              this.withoutWithheldTools(allTools, toolMapping),
              toolMapping,
            );
            const tools = this.toolBundles?.requestTools(available) ?? available;
            const taskBudget = this.definition.toolCallBudget;
            const finalAnswerPhase = taskBudget !== undefined && this.taskState.phase === 'final_answer';
            const budgetedTools = this.definition.budgetedTools ?? [];
            const requestTools = finalAnswerPhase
              ? tools.filter(
                  tool =>
                    tool.type !== 'function' ||
                    !matchesBudgetedTool(
                      toolMapping.get(tool.function.name)?.originalToolName ?? tool.function.name,
                      budgetedTools,
                    ),
                )
              : this.toolCallMemo.clarificationAnswered
                ? tools.filter(
                    tool =>
                      tool.type !== 'function' ||
                      toolMapping.get(tool.function.name)?.originalToolName !== ASK_USER_QUESTION_TOOL_NAME,
                  )
                : tools;
            // Each thread's own model calls count against its step budget on the shared turn ledger.
            // The call past the budget, or the one after two refused tools in a row, is answered with
            // no tools, and the model is told why first.
            const replyLedger = this.toolCallMemo.turn;
            const stepsSoFar = replyLedger.stepsByThread.get(this.threadId) ?? 0;
            const budgetSpent =
              stepsSoFar >=
              stepBudgetFor({
                isSubAgent: this.parent !== undefined,
                budget: replyStepBudgetFor({
                  definitionBudget: this.definition.stepBudget,
                  unattended: this.sentinel?.services.unattended === true,
                }),
              });
            const removedStreak = replyLedger.removedToolRejectionStreaks.get(this.threadId) ?? 0;
            const forcedAnswer: ForcedAnswer | null = answerNext
              ? 'empty_after_tools'
              : budgetSpent
                ? 'budget'
                : removedStreak >= REMOVED_TOOL_STREAK_STOP_AT
                  ? 'removed_streak'
                  : null;
            answerNext = false;
            replyLedger.stepsByThread.set(this.threadId, stepsSoFar + 1);
            // The request for this answer was saved by the step that came back empty.
            if (forcedAnswer !== null && forcedAnswer !== 'empty_after_tools') {
              yield* this.appendToContext({
                context: [
                  internalSystemMessage(
                    forcedAnswer === 'budget'
                      ? (replyLedger.progressRefundsByThread.get(this.threadId) ?? 0) > 0
                        ? STEP_BUDGET_SPENT_AFTER_SPACE_WRITE_MESSAGE
                        : STEP_BUDGET_SPENT_MESSAGE
                      : REMOVED_TOOL_STREAK_MESSAGE,
                  ),
                ],
                output: [],
                currentContextUsage: undefined,
                usage: undefined,
              });
            }
            const sentTools =
              forcedAnswer !== null
                ? []
                : requestTools.filter(
                    tool =>
                      tool.type !== 'function' ||
                      !replyLedger.removedTools.includes(
                        toolMapping.get(tool.function.name)?.originalToolName ?? tool.function.name,
                      ),
                  );
            const llmResult: StepLLMCallResult = yield* this.stepLLMCall(sentTools, toolMapping, signal, {
              emptyTerminalFallback: undefined,
              retryModelMessageEventId: pendingRetryModelMessageEventId,
              forcedAnswer,
            });
            outcome = llmResult.outcome;
            currentModelMessageEventId = llmResult.modelMessageEventId;
            pendingRetryModelMessageEventId = llmResult.retryModelMessageEventId;
            answerNext = llmResult.answerNext === true;
            break;
          }
          case 'tool-response-required': {
            if (signal?.aborted) {
              return;
            }
            outcome = yield* this.stepToolResponse(
              toolMapping,
              unavailableToolsSeen,
              this.toolCallMemo,
              signal,
              currentModelMessageEventId,
            );
            break;
          }
          case 'user-input-required': {
            // Intentionally no cancellation check here — see comment in 'llm-call-required'.
            // source_event_id comes from currentModelMessageEventId; see comment where it is declared.
            outcome = yield* this.stepUserInputRequired(currentModelMessageEventId);
            break;
          }
          default: {
            throw new Error('unreachable');
          }
        }
        if (outcome === 'exit') {
          return;
        }
      }
    } catch (error) {
      if (signal?.aborted) {
        return;
      }
      // Providers / transports often reject with plain objects; instanceof Error would
      // otherwise collapse those into an opaque "Unknown error occurred" in Agent Steps.
      this.logger.error('Agent thread execution failed', extractErrorLogFields(error));
      // The chat gets plain words; the details above stay in the log.
      const message = error instanceof RequestOverLimitError ? CHAT_TOO_LONG_MESSAGE : describeTurnFailure(error);
      yield this.generateErrorEvent(message, undefined, 'fatal_error');
    } finally {
      this.contextBusy = false;
    }
  }
}

/**
 * Cheap text-length estimate over the raw context, without the full message
 * conversion that transformToLLMRequest performs. Used as a pre-flight guard so a
 * giant context compacts first (or fails fast) instead of blocking the event loop
 * inside the synchronous request assembly.
 */
/**
 * Text-only character length of one context message: string content as-is, and only
 * `text` parts of multipart content. Binary/base64 payloads in image_url,
 * input_audio, and file parts are deliberately skipped: the length/4 token
 * heuristic would inflate them wildly (a 1MB image reads as ~340k tokens)
 * while the provider does not bill those bytes as text tokens.
 */
function contextMessageTextLength(message: ContextMessage): number {
  if (!isLLMContextMessage(message)) {
    return 0;
  }
  const content: unknown = message.content;
  if (typeof content === 'string') {
    return content.length;
  }
  if (Array.isArray(content)) {
    let total = 0;
    for (const part of content) {
      if (
        typeof part === 'object' &&
        part !== null &&
        (part as { type?: unknown }).type === 'text' &&
        typeof (part as { text?: unknown }).text === 'string'
      ) {
        total += (part as { text: string }).text.length;
      }
    }
    return total;
  }
  return 0;
}

function estimateRawContextTextLength(context: readonly ContextMessage[]): number {
  let total = 0;
  for (const message of context) {
    total += contextMessageTextLength(message);
    // Early exit: precision past the ceiling buys nothing.
    if (total > MAX_MODEL_REQUEST_CHARS) {
      return total;
    }
  }
  return total;
}

/** Where per-reply host context goes: just before the person's message, or at the end when there is none. */
function replyInsertIndex(messages: readonly ChatCompletionMessageParam[]): number {
  const index = personMessageIndex(messages);
  return index === -1 ? messages.length : index;
}

function assertUniqueStateKeys(capabilities: readonly AgentCapability[]): void {
  const seen = new Set<string>();
  for (const capability of capabilities) {
    const key = capability.state?.key;
    if (!key) {
      continue;
    }
    if (seen.has(key)) {
      throw new AgentHarnessError(
        'capability_state_error',
        `Duplicate capability state key '${key}' — each key may be claimed by at most one capability`,
      );
    }
    seen.add(key);
  }
}

function claimCapabilityState(
  capabilities: readonly AgentCapability[],
  input: CapabilityState | undefined,
  logger: Logger,
): CapabilityState {
  if (!input) {
    return {};
  }
  const claimedKeys = new Set(capabilities.map(c => c.state?.key).filter((k): k is string => typeof k === 'string'));
  const claimed: CapabilityState = {};
  for (const [key, value] of Object.entries(input)) {
    if (!claimedKeys.has(key)) {
      logger.warn(`Dropping unclaimed capability_state key '${key}' — no capability declares it`);
      continue;
    }
    claimed[key] = value;
  }
  return claimed;
}
