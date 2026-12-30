/**
 * Sentinel service container and per-call identity.
 *
 * The classifier and the dispatch guards need a small set of server-owned
 * services: the tracked-executable store, the approval-token store, the audit
 * writer, the shell allowlist, the per-user connector tool grants, and readers
 * for the per-user offline toggle and Tier 2 relaxations. Defaults are
 * in-memory (offline off, nothing relaxed, so Tier 2 asks) so core works
 * without server wiring.
 */
import { inMemoryApprovedMailDrafts, type ApprovedMailDrafts } from '../email/mailConnector/approvedDrafts';
import { InMemoryApprovalTokenStore, type ApprovalTokenStore } from './approvalTokens';
import type { AuditLogWriter } from './audit';
import { InMemoryConnectorReadGrantStore, type ConnectorReadGrantStore } from './connectorReadGrants';
import { seedShellAllowlist, type ShellAllowlistConfig } from './shellAllowlist';
import type { SkillNetworkAnswer } from './skillNetworkCards';
import type { Tier2ActionKind, Tier3SkillNetwork } from './tier';
import { InMemoryToolGrantStore, type ToolGrantStore } from './toolGrants';
import { InMemoryTrackedExecutableStore, type TrackedExecutableStore } from './trackedExecutables';
import { createWebSearchTurnState, type WebSearchTurnState } from './webSearch';

export interface SentinelServices {
  tracked_store: TrackedExecutableStore;
  token_store: ApprovalTokenStore;
  audit: AuditLogWriter | null;
  shell_allowlist: ShellAllowlistConfig;
  tool_grants: ToolGrantStore;
  /** The owner's Settings-given permission for a connector's read tools, open-world ones included. */
  connector_read_grants: ConnectorReadGrantStore;
  isOffline: (input: { tenant_id: string; created_by: string }) => Promise<boolean>;
  /** Tier 2 kinds the user relaxed to run without asking. */
  tier2AutoAllow: (input: { tenant_id: string; created_by: string }) => Promise<ReadonlySet<Tier2ActionKind>>;
  /** Whether the user lets the designated search provider run without asking. Default on. */
  searchWithoutAsking: (input: { tenant_id: string; created_by: string }) => Promise<boolean>;
  /** Whether the user lets embedded maps run without asking, behind the outbound secret guard. Off unless the host says. */
  mapsWithoutAsking: (input: { tenant_id: string; created_by: string }) => Promise<boolean>;
  /** Records that the user answered a maps card with "Always allow everywhere": maps run without asking from then on. */
  allowMapsWithoutAsking: (input: { tenant_id: string; created_by: string }) => Promise<void>;
  /** Whether the user lets in-sandbox work (code, commands, workspace files, package installs) run without asking. Default off. */
  sandboxWithoutAsking: (input: { tenant_id: string; created_by: string }) => Promise<boolean>;
  /** Exact secret values the host holds for this user, for the outbound secret guard. */
  outboundSecrets: (input: { tenant_id: string; created_by: string }) => Promise<readonly string[]>;
  /** True when no person watches this turn (a scheduled run), so a call that would ask is held for the owner. */
  unattended: boolean;
  /** True in an incognito chat: a call that would make or change something that outlives the chat is refused. */
  incognito: boolean;
  /** On a demo instance, the only addresses mail may go to; null when this is not a demo. Empty allows no send. */
  demoSendAllowlist: readonly string[] | null;
  /**
   * Addresses the Email connector may send to from one account without a new-recipient card, lowercased.
   * The account is named by its address; null means the default account. Empty allows no send.
   */
  mail_listed_addresses: (input: {
    tenant_id: string;
    created_by: string;
    account: string | null;
  }) => Promise<readonly string[]>;
  /**
   * Adds exact addresses to one account's Email send list, then waits until the sidecar loads it. The
   * default adds nothing, so a host that does not implement it fails closed.
   */
  mail_add_recipients: (
    input: { tenant_id: string; created_by: string; account: string },
    addresses: readonly string[],
  ) => Promise<MailAddRecipientsResult>;
  /**
   * The connected Email accounts and which of them is the default, for the approval card's account
   * picker. Empty when no account is connected or the accounts cannot be read.
   */
  mail_accounts: (input: {
    tenant_id: string;
    created_by: string;
  }) => Promise<{ accounts: readonly string[]; default_account: string | null }>;
  /**
   * Waits until the sidecar runs the Email list the server holds. Checked before every approved mail send, so a
   * send never runs on a list the sidecar has not loaded. Fails closed by default.
   */
  mail_list_loaded: (input: { tenant_id: string; created_by: string }) => Promise<MailListLoadedResult>;
  /**
   * The Email drafts the person approved and has not sent yet. A send or a forward through the Email
   * connector goes out only when it matches one. The default keeps them in memory.
   */
  mail_approved_drafts: ApprovedMailDrafts;
  /**
   * Records the owner's answer to a skill network card: allow once for this chat, always allow
   * for the skill, or deny. The default records nothing, so a host without skill wiring never
   * grants a site by answering. An implementation that binds the answer to the skill's code
   * version may refuse it, recording nothing, by rejecting with an error named
   * SkillCodePinRefusedError whose message is written for the person: the send carrying the
   * answer is refused with that message and the card stays undecided.
   */
  skill_network_record_answer: (input: {
    tenant_id: string;
    created_by: string;
    session_id: string;
    skill_network: Tier3SkillNetwork;
    answer: SkillNetworkAnswer;
  }) => Promise<void>;
}

/** `loaded`: the sidecar runs the new list. `not_loaded`: it did not in time. `refused`: an address is not allowed. */
export type MailAddRecipientsResult = 'loaded' | 'not_loaded' | 'refused';

/** `loaded`: the sidecar runs the server's list. `not_loaded`: it does not, or there is no list. */
export type MailListLoadedResult = 'loaded' | 'not_loaded';

/** Server-owned identity for one tool call. Never agent-supplied. */
export interface SentinelCallIdentity {
  tenant_id: string;
  created_by: string;
  /** Session id: purges tracked grants on teardown. */
  conversation_id: string;
  repository_id: string | null;
  /** Sandbox cwd for the call, when the tool runs in a workspace. */
  workspace_cwd: string | null;
  /** One sentence from the agent describing what it is trying to do, when present. */
  agent_intent: string | null;
}

/** Default pinned PATH for unconfigured servers. Matches the fallback in classifyContextFor. */
export const DEFAULT_PINNED_PATH = '/usr/bin:/bin';

/** Default services for tests and unconfigured servers. */
export function defaultSentinelServices(input: { pinned_path: string }): SentinelServices {
  let mapsAllowed = false;
  return {
    tracked_store: new InMemoryTrackedExecutableStore(),
    token_store: new InMemoryApprovalTokenStore(),
    audit: null,
    shell_allowlist: seedShellAllowlist(input.pinned_path),
    tool_grants: new InMemoryToolGrantStore(),
    connector_read_grants: new InMemoryConnectorReadGrantStore(),
    isOffline: () => Promise.resolve(false),
    tier2AutoAllow: () => Promise.resolve(new Set<Tier2ActionKind>()),
    searchWithoutAsking: () => Promise.resolve(true),
    mapsWithoutAsking: () => Promise.resolve(mapsAllowed),
    allowMapsWithoutAsking: () => {
      mapsAllowed = true;
      return Promise.resolve();
    },
    sandboxWithoutAsking: () => Promise.resolve(false),
    outboundSecrets: () => Promise.resolve([]),
    unattended: false,
    incognito: false,
    demoSendAllowlist: null,
    mail_listed_addresses: () => Promise.resolve([]),
    mail_add_recipients: () => Promise.resolve('not_loaded'),
    mail_accounts: () => Promise.resolve({ accounts: [], default_account: null }),
    mail_list_loaded: () => Promise.resolve('not_loaded'),
    mail_approved_drafts: inMemoryApprovedMailDrafts(),
    skill_network_record_answer: () => Promise.resolve(),
  };
}

/**
 * Services with the user's relaxations switched off: the Tier 2 ones and the sandbox "without asking" switch, so
 * such an action asks. Used for every turn of a scheduled chat: its context holds what the run read, so the
 * owner's relaxations must not apply even once they are typing. Token and grant stores stay shared with the session.
 */
export function withoutRelaxations(services: SentinelServices): SentinelServices {
  return {
    ...services,
    tier2AutoAllow: () => Promise.resolve(new Set<Tier2ActionKind>()),
    sandboxWithoutAsking: () => Promise.resolve(false),
  };
}

/** Services for one unattended turn: no relaxations, and a call that would ask is held for the owner while nobody watches. */
export function forUnattendedRun(services: SentinelServices): SentinelServices {
  return { ...withoutRelaxations(services), unattended: true };
}

/** Services for a turn of an incognito chat. Token and grant stores stay shared with the session. */
export function forIncognitoChat(services: SentinelServices): SentinelServices {
  return { ...services, incognito: true };
}

/**
 * Server-owned Sentinel context carried by hosts (ToolSet, Sandbox): shared
 * services plus the per-turn identity the classifier and audit log need.
 */
export interface SentinelHostContext {
  services: SentinelServices;
  tenant_id: string;
  created_by: string;
  /** Session id: purges tracked grants on teardown. */
  conversation_id: string;
  /** Workspace root for boundary checks; null when the session has no workspace. */
  workspace_cwd: string | null;
  /** Host state for the turn's lookups and where their links came from. Shared by every thread of the turn. */
  web_search: WebSearchTurnState;
}

/**
 * Canonical factory for SentinelHostContext. Use this instead of building
 * the object literal inline, so all call sites share one construction path.
 *
 * When services are omitted, defaults are used (same as classifyContextFor).
 * For session-scoped sharing (tracked grants, approval tokens visible across
 * threads), pass the session's services explicitly.
 */
export function createSentinelHostContext(input: {
  tenant_id: string;
  created_by: string;
  conversation_id: string;
  workspace_cwd?: string | null | undefined;
  services?: SentinelServices | undefined;
  /** The turn's search state; omit for a context that is its own turn. */
  web_search?: WebSearchTurnState | undefined;
}): SentinelHostContext {
  return {
    services: input.services ?? defaultSentinelServices({ pinned_path: DEFAULT_PINNED_PATH }),
    tenant_id: input.tenant_id,
    created_by: input.created_by,
    conversation_id: input.conversation_id,
    workspace_cwd: input.workspace_cwd ?? null,
    web_search: input.web_search ?? createWebSearchTurnState(),
  };
}

/** What one tool dispatch needs from the sentinel: shared services, this call's identity, and the turn's search state. */
export interface SentinelDispatchContext {
  services: SentinelServices;
  identity: SentinelCallIdentity;
  /** Where each result's links and addresses are recorded before the model sees it. */
  web_search: WebSearchTurnState;
}

/**
 * Converts a SentinelHostContext to the { services, identity, web_search } shape expected
 * by executeToolCalls. Per-call fields not available at the host level
 * (repository_id, workspace_cwd, agent_intent) default to null.
 */
export function toDispatchSentinelContext(host: SentinelHostContext | undefined): SentinelDispatchContext | undefined {
  if (host === undefined) {
    return undefined;
  }
  return {
    services: host.services,
    web_search: host.web_search,
    identity: {
      tenant_id: host.tenant_id,
      created_by: host.created_by,
      conversation_id: host.conversation_id,
      repository_id: null,
      workspace_cwd: host.workspace_cwd,
      agent_intent: null,
    },
  };
}

/** Full per-call classification context from a host context. */
export function classifyContextFor(input: {
  host: SentinelHostContext | undefined;
  repository_id: string | null;
  workspace_cwd: string | null;
  agent_intent?: string | null | undefined;
}): {
  services: SentinelServices;
  tenant_id: string;
  created_by: string;
  conversation_id: string;
  repository_id: string | null;
  workspace_cwd: string | null;
  agent_intent: string | null;
  web_search: WebSearchTurnState;
} {
  const host = input.host;
  return {
    services: host?.services ?? defaultSentinelServices({ pinned_path: DEFAULT_PINNED_PATH }),
    tenant_id: host?.tenant_id ?? '',
    created_by: host?.created_by ?? '',
    conversation_id: host?.conversation_id ?? '',
    repository_id: input.repository_id,
    workspace_cwd: input.workspace_cwd,
    agent_intent: input.agent_intent ?? null,
    web_search: host?.web_search ?? createWebSearchTurnState(),
  };
}
