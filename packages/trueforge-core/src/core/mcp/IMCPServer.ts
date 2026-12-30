import type { CallToolRequest, CallToolResult, ListToolsResult } from '@modelcontextprotocol/sdk/types.js';
import type { RegisteredPassthroughEvent } from '../events/PassthroughEvents';
import type {
  AgentInfo,
  ApprovalDecision,
  MCPServerAuthInfo,
  MCPServerInitInfo,
  ToolAdmissionProvenance,
} from '../events/schema';
import type { BrowserElementReview, InternalToolCallInfo } from '../llm/LLMTypes';
import type { ConnectorBinding } from '../permissions/approvalTokens';
import type { SkillNetworkCardRequest } from '../permissions/skillNetworkCards';
import type { SandboxInfo, WorkspaceVerificationReceiptCandidate } from '../sandbox/Sandbox';
import type { StructuredEditPrecondition } from '../sandbox/structuredEditPrecondition';
import type { GitRemotePrecondition } from '../sandbox/gitRemoteObservation';
import type { ToolBundleName } from '../runtime/toolBundleCatalog';

export interface MCPAuthRequired {
  servers: MCPServerAuthInfo[];
}
/** Internal-only admission facts carried beside the public approval decision. */
export interface ToolInvocationContext {
  admission_provenance: ToolAdmissionProvenance;
  /** Stable host identity for one requested provider invocation. */
  dispatch_id?: string | undefined;
  /** The model's tool call being run; a tool that reports back to the chat names it. */
  tool_call_id?: string | undefined;
  /** Host-observed structured-edit target state captured before approval. */
  structured_edit_precondition?: StructuredEditPrecondition | undefined;
  /** The params the approval was minted over, for tools that tie an approval to state outside the call. */
  approved_params?: Record<string, unknown> | undefined;
  /**
   * What the live page said about a browser click's element when the call was classified. The click
   * runs only while the element still reads exactly this way, so it never lands on an element nobody checked.
   */
  browser_element_precondition?: BrowserElementReview | undefined;
  /** Host-observed git remotes captured before approval; the call runs authenticated only against these. */
  git_remote_precondition?: GitRemotePrecondition | undefined;
  /**
   * What the card the person approved presented for a mail call, settled when the card was made:
   * 'keep' saves the message as a draft and sends nothing, 'send' sends it. Dispatch runs this,
   * never a fresh read of the draft state.
   */
  mail_step?: 'keep' | 'send' | undefined;
  /** True when that card presented a send backed by an approved draft; the send must use the draft up, and must not go out without it. */
  mail_draft_backed?: boolean | undefined;
  /**
   * True when the approved card was stored before mail_step existed and its own record cannot
   * establish what it presented. Dispatch must not settle such a card from the current draft
   * state: it sends nothing and asks afresh instead.
   */
  mail_step_unknown?: boolean | undefined;
  /**
   * the turn's abort signal. Tools with bounded multi-phase work (e.g.
   * run_code's explicit image-provisioning step) observe it so a cancelled
   * turn stops the underlying operation instead of running detached.
   */
  signal?: AbortSignal | undefined;
}

export type ToolSchema = ListToolsResult['tools'][number];

export interface AgentToolSchema extends ToolSchema {
  preload: boolean;
  /**
   * The tool's own declaration, made where it was registered, that it needs the network.
   * Offline mode reads this and nothing else. Absent for tools another server serves, which
   * offline mode treats as needing the network.
   */
  requires_network?: boolean | undefined;
}

export interface AuthRequiredResponse {
  authRequired: MCPAuthRequired;
}

export function isAuthRequired(response: ListToolsResponse | CallToolResponse): response is AuthRequiredResponse {
  return 'authRequired' in response;
}

export interface ListToolsResolvedResponse {
  result: { tools: AgentToolSchema[] };
  wasInitialized: MCPServerInitInfo | undefined;
}

export type ListToolsResponse = ListToolsResolvedResponse | AuthRequiredResponse;

export interface CallToolResolvedResponse {
  result: CallToolResult;
  wasInitialized: MCPServerInitInfo | undefined;
  // Set to true on the call that created the sandbox; emits `sandbox.created` upstream.
  sandboxCreated?: boolean | undefined;
  // Set on every sandbox-backed call; used for tracing.
  sandboxInfo?: SandboxInfo | undefined;
  // Host-only candidate. AgentThread activates it only after the terminal
  // response has crossed the durable context-persistence boundary.
  verificationReceiptCandidate: WorkspaceVerificationReceiptCandidate | undefined;
  // Host-only skill network cards this call's outcome asks for, or undefined when it asks for
  // none. AgentThread raises them as held cards after the result is persisted.
  skillNetworkCards?: readonly SkillNetworkCardRequest[] | undefined;
  events?: readonly RegisteredPassthroughEvent[] | undefined;
}

export type CallToolResultResponse = CallToolResolvedResponse | AuthRequiredResponse;

export interface CallToolCreateSubAgentResponse {
  createSubAgent: AgentInfo;
}

export interface ApprovalRequiredResponse {
  approvalRequired: { tool_info: InternalToolCallInfo };
}

export function isApprovalRequiredResponse(response: CallToolResponse): response is ApprovalRequiredResponse {
  return 'approvalRequired' in response;
}

export interface ClientSideToolRequiredResponse {
  clientSideToolRequired: { tool_info: InternalToolCallInfo };
}

export function isClientSideToolRequiredResponse(
  response: CallToolResponse,
): response is ClientSideToolRequiredResponse {
  return 'clientSideToolRequired' in response;
}

export type CallToolResponse =
  CallToolResultResponse | CallToolCreateSubAgentResponse | ApprovalRequiredResponse | ClientSideToolRequiredResponse;

export function isCallToolResponseCreateSubAgent(
  response: CallToolResponse,
): response is CallToolCreateSubAgentResponse {
  return 'createSubAgent' in response;
}

export function isCallToolResponseResult(response: CallToolResponse): response is CallToolResolvedResponse {
  return 'result' in response;
}

type CallToolResultMetadata = Omit<CallToolResolvedResponse, 'result'>;

const EMPTY_METADATA: CallToolResultMetadata = {
  wasInitialized: undefined,
  verificationReceiptCandidate: undefined,
};

export function toolResultResponse(params: {
  text: string;
  overrides?: Partial<CallToolResultMetadata> | undefined;
  isError?: boolean | undefined;
}): CallToolResolvedResponse {
  return {
    result: { content: [{ type: 'text', text: params.text }], ...(params.isError && { isError: true }) },
    ...EMPTY_METADATA,
    ...params.overrides,
  };
}

/** Narrow public MCP server contract. Private implementations may expose additional members. */
export interface IToolSet {
  readonly name: string;
  readonly id: string;
  readonly description?: string | undefined;

  // True when every exposed tool is eager. DeferredTool uses the inverse.
  readonly preload: boolean;

  // Outcome-oriented preflight flag: Tool.ts calls listTools() initially when
  // this is true. It does not expose enable/disable/preload selector policy.
  readonly hasPreloadedTools: boolean;

  // True while auto-preload is still undecided for this server (spec left `preload` unset and no
  // tool count has been learned yet). Optional/absent means "not applicable" (fixed preload, e.g.
  // a local tool source), equivalent to false. convertMCPServersToTools's listTools()-avoidance
  // filter must still admit a pending server, or its tool count is never learned.
  readonly preloadPending?: boolean | undefined;

  listTools(): Promise<ListToolsResponse>;

  callTool(
    params: CallToolRequest['params'],
    approvalDecision?: ApprovalDecision,
    context?: ToolInvocationContext,
  ): Promise<CallToolResponse>;

  toolCallInfo(params: CallToolRequest['params'], resolveUnderlyingTool?: boolean): Promise<InternalToolCallInfo>;

  /**
   * By-name form of isHostVouchedRead, for before a call is classified: whether the host itself
   * vouches this tool only reads. Never reads the tool's own annotations. Absent means never.
   */
  isHostVouchedReadTool?(name: string): boolean;

  /**
   * Whether a call to this tool, with these arguments, can only change things inside this server's
   * own contained workspace, so nothing it does reaches past it. Such calls do not count toward the
   * per-reply cap on outside actions. Absent means never.
   */
  staysInWorkspace?(input: { name: string; argumentsText: string }): boolean;

  /**
   * Whether this set's registered tool by that name declares that it writes files, as its own
   * registration states. Pre-dispatch verification re-checks containment for such tools, because
   * containment can change between classification and execution. Absent means the set declares
   * no file-writing tools.
   */
  isFileWriteTool?(name: string): boolean;

  /**
   * The connector this call goes to as of now, for re-checking an approval at dispatch. Absent on
   * tool sets whose approvals are not bound to a connector.
   */
  resolveConnector?(params: CallToolRequest['params']): ConnectorBinding | undefined;

  /** What an "Always allow" grant for this call binds to as of now (see `ToolGrantKey`); absent when none. */
  resolveGrantBinding?(params: CallToolRequest['params']): string | undefined;

  /**
   * The canonical params an approval for this call is minted over, derived from the wire arguments the same way
   * classification derives them. Absent on tool sets whose wire arguments are already canonical.
   */
  mintCanonicalParams?(params: CallToolRequest['params']): Record<string, unknown>;

  /**
   * Content digest of a file in this tool set's own sandbox, for approvals that bind to file content when the
   * server cannot read that sandbox's disk. Null when the file cannot be read. Absent for tool sets without one.
   */
  fileDigest?(absolutePath: string): Promise<string | null>;

  /**
   * The params an approval is re-checked against at dispatch, rebuilt from state the call does not carry, such as a
   * draft held by Gmail, so an approval ends when that state changes. Absent for tool sets whose approvals bind only
   * to the call's own arguments. A rejection fails the check closed.
   */
  liveMintParams?(params: CallToolRequest['params']): Promise<Record<string, unknown> | undefined>;

  /**
   * Turn events for a call the host stopped at dispatch because it no longer matched its approval, so the chat can
   * say why the action did not happen. Absent for tool sets with nothing to report.
   */
  refusedAtDispatchEvents?(input: {
    params: CallToolRequest['params'];
    tool_call_id: string;
  }): readonly RegisteredPassthroughEvent[];

  /** The guidance topic a tool is grouped under. Every tool is sent on every request either way. */
  bundleOf?(toolName: string): ToolBundleName | undefined;

  // Existing synchronous Code Mode allow-list. Optional implementations fall
  // back to the current unrestricted envelope; callTool still enforces policy.
  getAllowedToolNamesForSandbox?(): string[] | undefined;
}

/** Policy-free tool provider; a {@link ToolSet} wraps it to layer per-agent selector policy on top. */
export interface ToolSource {
  readonly name: string;
  readonly id: string;
  readonly description?: string | undefined;
  /** Host of the remote server's configured URL, shown on approval cards; absent for local sources. */
  readonly serverHost?: string | undefined;
  /** What an "Always allow" grant on this source binds to (see `ToolGrantKey`); absent when the host set none. */
  readonly grantBinding?: string | undefined;

  listTools(): Promise<ListToolsResolvedResponse | AuthRequiredResponse>;

  callTool(
    params: CallToolRequest['params'],
    approvalDecision?: ApprovalDecision,
    context?: ToolInvocationContext,
  ): Promise<CallToolResponse>;

  toolCallInfo(params: CallToolRequest['params'], resolveUnderlyingTool?: boolean): Promise<InternalToolCallInfo>;

  /**
   * Releases any transport this source holds (an SSE stream, a socket), so the
   * owner can shut it down deterministically instead of dropping it. Sources
   * that hold nothing omit it. Closing must be safe to call more than once,
   * and a closed source is not used again: the next turn builds a fresh one.
   */
  close?(): Promise<void>;
}
