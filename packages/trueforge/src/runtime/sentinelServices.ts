import {
  DEFAULT_PINNED_PATH,
  defaultSentinelServices,
  type ApprovalTokenStore,
  type AuditLogWriter,
  type ConnectorReadGrantStore,
  type SentinelServices,
  type ToolGrantStore,
} from '@truefoundry/trueforge-core/core';
import { normalizeMailAddress } from '@truefoundry/trueforge-core/core/email/mailConnector/recipientList';
import type { ISentinelSettingsStore } from '../db/sentinelSettingsStore';
import type { ISkillStore } from '../db/skillStore';
import { recordSkillNetworkAnswer } from '../sandbox/skillnet/skillNetworkGrant';
import { skillNetworkTokens } from '../sandbox/skillnet/skillNetworkTokens';
import {
  accountRecipientListsExist,
  accountRecipientListsPath,
  addAccountRecipients,
  readAccountRecipientLists,
  seedAccountListsFromSidecarList,
} from './mailAccountRecipients';
import {
  readAllowedRecipientsFile,
  SIDECAR_LOAD_TIMEOUT_MS,
  waitForCurrentSidecarList,
  waitForSidecarLoadedHash,
} from './mailAllowedRecipients';
import { approvedMailDraftsPath, fileApprovedMailDrafts } from './mailApprovedDrafts';
import { sentinelSettingsServices } from './sentinelSettingsServices';

/**
 * Server Sentinel services over durable stores; the approval token and grant stores are
 * required so none falls back to memory.
 */
export function createSentinelServices(stores: {
  audit: AuditLogWriter;
  settings: ISentinelSettingsStore;
  approvalTokens: ApprovalTokenStore;
  toolGrants: ToolGrantStore;
  connectorReadGrants: ConnectorReadGrantStore;
  /** Exact secret values the server holds, for the outbound secret guard. */
  outboundSecrets: SentinelServices['outboundSecrets'];
  /** Whether this instance is a demo; only then is mail limited to the send list. */
  demoMode: boolean;
  /** The only addresses a demo instance may send mail to. */
  demoSendAllowlist: readonly string[];
  /** The Email send list the server writes; unset when no sidecar is configured, so nothing is listed. */
  mailPolicyPath: string | undefined;
  /** Where the sidecar records the list it loaded; the server waits on it after a change. */
  mailPolicyStatusPath: string | undefined;
  /** The skill store answers to skill network cards are recorded against; unset records nothing. */
  skillStore?: ISkillStore | undefined;
  /** How long to wait for the sidecar to load a list; defaults to a full sidecar restart. */
  mailPolicyLoadTimeoutMs?: number;
  /**
   * The connected Email accounts and the default among them, read from the account agent; unset
   * when no agent is configured, so no account can be named and every send is checked as new.
   */
  mailAccounts?: (() => Promise<{ accounts: readonly string[]; default_account: string | null }>) | undefined;
}): SentinelServices {
  const loadTimeoutMs = stores.mailPolicyLoadTimeoutMs ?? SIDECAR_LOAD_TIMEOUT_MS;

  /** The connected accounts; a read that fails names none, so checks fail closed. */
  async function readMailAccounts(): Promise<{ accounts: readonly string[]; default_account: string | null }> {
    if (stores.mailAccounts === undefined) {
      return { accounts: [], default_account: null };
    }
    try {
      return await stores.mailAccounts();
    } catch {
      return { accounts: [], default_account: null };
    }
  }

  /**
   * One account's own send list. Before an install's lists are seeded (the per-account file is not
   * there yet), the one connected account's list is the shared list the sidecar already holds, which
   * is exactly what the seed records when it runs.
   */
  async function listedFor(account: string | null): Promise<readonly string[]> {
    const { mailPolicyPath } = stores;
    if (mailPolicyPath === undefined) {
      return [];
    }
    const listsPath = accountRecipientListsPath(mailPolicyPath);
    const lists = await readAccountRecipientLists({ path: listsPath });
    const named = account ?? (await readMailAccounts()).default_account;
    const target = named === null ? null : normalizeMailAddress(named);
    if (target !== null) {
      const own = lists.get(target);
      if (own !== undefined) {
        return own;
      }
    }
    if (!(await accountRecipientListsExist({ path: listsPath }))) {
      const routing = await readMailAccounts();
      const [sole] = routing.accounts;
      if (
        target !== null &&
        routing.accounts.length === 1 &&
        sole !== undefined &&
        normalizeMailAddress(sole) === target
      ) {
        return readAllowedRecipientsFile({ path: mailPolicyPath });
      }
    }
    return [];
  }

  return {
    ...defaultSentinelServices({ pinned_path: DEFAULT_PINNED_PATH }),
    audit: stores.audit,
    token_store: stores.approvalTokens,
    tool_grants: stores.toolGrants,
    connector_read_grants: stores.connectorReadGrants,
    outboundSecrets: stores.outboundSecrets,
    demoSendAllowlist: stores.demoMode ? stores.demoSendAllowlist : null,
    // Without a mail folder there is no Email connector, and the default keeps drafts in memory.
    ...(stores.mailPolicyPath === undefined
      ? {}
      : { mail_approved_drafts: fileApprovedMailDrafts({ path: approvedMailDraftsPath(stores.mailPolicyPath) }) }),
    mail_accounts: () => readMailAccounts(),
    mail_listed_addresses: ({ account }) => listedFor(account),
    mail_add_recipients: async ({ account }, addresses) => {
      const { mailPolicyPath, mailPolicyStatusPath } = stores;
      if (mailPolicyPath === undefined || mailPolicyStatusPath === undefined) {
        return 'refused';
      }
      const listsPath = accountRecipientListsPath(mailPolicyPath);
      let hash: string;
      try {
        // An install whose lists were never seeded keeps its shared list under its one account
        // first, so this add cannot lend those addresses to a different account by omission.
        const routing = await readMailAccounts();
        await seedAccountListsFromSidecarList({ policyPath: mailPolicyPath, listsPath, accounts: routing.accounts });
        hash = await addAccountRecipients({
          policyPath: mailPolicyPath,
          listsPath,
          account,
          addresses: [...addresses],
        });
      } catch {
        return 'refused';
      }
      return (await waitForSidecarLoadedHash({ statusPath: mailPolicyStatusPath, hash, timeoutMs: loadTimeoutMs }))
        ? 'loaded'
        : 'not_loaded';
    },
    mail_list_loaded: async () => {
      const { mailPolicyPath, mailPolicyStatusPath } = stores;
      if (mailPolicyPath === undefined || mailPolicyStatusPath === undefined) {
        return 'not_loaded';
      }
      return (await waitForCurrentSidecarList({
        path: mailPolicyPath,
        statusPath: mailPolicyStatusPath,
        timeoutMs: loadTimeoutMs,
      }))
        ? 'loaded'
        : 'not_loaded';
    },
    skill_network_record_answer: async input => {
      if (stores.skillStore === undefined) {
        return;
      }
      await recordSkillNetworkAnswer({
        store: stores.skillStore,
        registry: skillNetworkTokens,
        tenant_id: input.tenant_id,
        created_by: input.created_by,
        session_id: input.session_id,
        skill_name: input.skill_network.skill_name,
        hosts: input.skill_network.hosts,
        reason: input.skill_network.reason,
        answer: input.answer,
      });
    },
    ...sentinelSettingsServices(stores.settings),
  };
}
