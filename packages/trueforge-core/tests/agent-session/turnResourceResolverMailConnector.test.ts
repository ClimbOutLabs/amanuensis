import type { CallToolRequest, CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { AgentSpecSchema, type AgentSpec } from '../../src/agent-session/schemas/agentSpec';
import { TurnResourceResolver } from '../../src/agent-session/TurnResourceResolver';
import { MailAccountDirectory } from '../../src/core/email/mailConnector/MailConnectorSource';
import { MAIL_CONNECTOR_NAME } from '../../src/core/email/mailConnector/toolContract';
import type { ApprovalDecision } from '../../src/core/events/schema';
import { isCallToolResponseResult, type CallToolResponse, type IToolSet } from '../../src/core/mcp/IMCPServer';
import { connectRemoteMcp } from '../../src/core/mcp/remoteMcpClient';
import { NOOP_AGENT_TRACING } from '../../src/core/tracing/NoopAgentTracing';
import { makeMockILLM, makeSilentLogger } from './testHelpers';

jest.mock('../../src/core/mcp/remoteMcpClient', () => {
  const actual = jest.requireActual<typeof import('../../src/core/mcp/remoteMcpClient')>(
    '../../src/core/mcp/remoteMcpClient',
  );
  return { __esModule: true as const, ...actual, connectRemoteMcp: jest.fn() };
});

import { defaultSentinelServices, type SentinelServices } from '../../src/core/permissions';
import { everyMailDraftApproved } from '../core/fixtures/approvedMailDrafts';

/** These tests are about which account a send goes from, so every draft counts as approved. */
const SERVICES = {
  ...defaultSentinelServices({ pinned_path: '/usr/bin:/bin' }),
  mail_approved_drafts: everyMailDraftApproved,
};

const mockConnect = jest.mocked(connectRemoteMcp);

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.now();

/** Invented mail: two messages this week, three more within the month, and older ones. */
const MAILBOX = [1, 2, 9, 12, 20, 45, 90].map(daysAgo => ({
  email_id: `id-${String(daysAgo)}`,
  subject: `Message from ${String(daysAgo)} days ago`,
  sender: 'sender@example.com',
  date: new Date(NOW - daysAgo * DAY_MS).toISOString(),
}));

/** The account's folders as the real sidecar lists them: one JSON text block per folder, with special-use marks. */
const FOLDERS = [
  { name: 'INBOX', delimiter: '/', flags: ['\\HasNoChildren'] },
  { name: '[Gmail]/Sent Mail', delimiter: '/', flags: ['\\HasNoChildren', '\\Sent'] },
  { name: '[Gmail]/Drafts', delimiter: '/', flags: ['\\Drafts', '\\HasNoChildren'] },
];

/** The real sidecar's words when the mail server rejects a request, such as a folder it does not have. */
const PROVIDER_FAILURE =
  'Error executing tool list_emails_metadata: provider_failure: metadata provider request failed';

const readAnnotations = { readOnlyHint: true, openWorldHint: false };
const accountProperty = { type: 'string', description: 'The name of the email account.' };
/** Like the real sidecar, which declares its dates as `datetime | None`, so null is valid input. */
const nullableDate = { anyOf: [{ type: 'string', format: 'date-time' }, { type: 'null' }], default: null };

const SIDECAR_TOOLS = [
  {
    name: 'list_emails_metadata',
    description: 'List email metadata.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        account_name: accountProperty,
        mailbox: { type: 'string' },
        page: { type: 'integer' },
        page_size: { type: 'integer' },
        since: nullableDate,
        before: nullableDate,
        order: { type: 'string' },
      },
      required: ['account_name'],
    },
    annotations: readAnnotations,
  },
  {
    name: 'get_emails_content',
    description: 'Read email bodies. This tool is non-read-only because mark_as_read=true changes remote flags.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        account_name: accountProperty,
        mailbox: { type: 'string', description: 'The mailbox.' },
        mark_as_read: { type: 'boolean', default: false, description: 'If True, mark each retrieved email as read.' },
      },
      required: ['account_name'],
    },
    annotations: readAnnotations,
  },
  {
    name: 'mark_emails_as_read',
    description: 'Mark emails as read.',
    inputSchema: {
      type: 'object' as const,
      properties: { account_name: accountProperty, email_ids: { type: 'array' } },
      required: ['account_name', 'email_ids'],
    },
  },
  {
    name: 'get_attachment_content',
    description: 'Fetch one attachment.',
    inputSchema: { type: 'object' as const, properties: { account_name: accountProperty }, required: ['account_name'] },
    annotations: readAnnotations,
  },
  {
    name: 'list_mailboxes',
    description: 'List mailboxes.',
    inputSchema: { type: 'object' as const, properties: { account_name: accountProperty }, required: ['account_name'] },
    annotations: readAnnotations,
  },
  {
    name: 'send_email',
    description: 'Send an email.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        account_name: accountProperty,
        recipients: { type: 'array' },
        subject: { type: 'string' },
        body: { type: 'string' },
      },
      required: ['account_name', 'recipients', 'subject'],
    },
  },
  {
    name: 'save_draft',
    description: 'Save a draft email.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        account_name: accountProperty,
        recipients: { type: 'array' },
        subject: { type: 'string' },
        body: { type: 'string' },
      },
      required: ['account_name', 'recipients', 'subject'],
    },
  },
  {
    name: 'list_available_accounts',
    description: 'List accounts.',
    inputSchema: { type: 'object' as const, properties: {} },
    annotations: readAnnotations,
  },
];

function text(value: unknown, isError = false): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(value) }], ...(isError ? { isError: true } : {}) };
}

/**
 * A scripted sidecar, by default with one account named 'default'. Like the real one it refuses an unknown
 * account name, and it refuses any metadata search with no lower date bound as too broad.
 */
function scriptedSidecar({
  accountList,
  known = () => ['default'],
  draftResult = () => text({ ok: true, draft_id: 'draft-1' }),
  sendResult,
  mailboxListFails = false,
}: {
  accountList: () => CallToolResult;
  mailboxListFails?: boolean;
  known?: () => readonly string[];
  draftResult?: () => CallToolResult;
  sendResult?: () => CallToolResult;
}) {
  const calls: Record<string, unknown>[] = [];
  const callTool = (params: CallToolRequest['params']): Promise<CallToolResult> => {
    const args = params.arguments ?? {};
    calls.push({ tool: params.name, ...args });
    if (params.name === 'list_available_accounts') {
      return Promise.resolve(accountList());
    }
    if (!known().some(name => name === args['account_name'])) {
      return Promise.resolve(text(`Account ${String(args['account_name'])} was not found`, true));
    }
    if (params.name === 'list_mailboxes') {
      return Promise.resolve(
        mailboxListFails
          ? text('provider_failure: mailbox list failed', true)
          : { content: FOLDERS.map(folder => ({ type: 'text' as const, text: JSON.stringify(folder) })) },
      );
    }
    const mailbox = args['mailbox'];
    if (typeof mailbox === 'string' && mailbox.toUpperCase() !== 'INBOX' && !FOLDERS.some(f => f.name === mailbox)) {
      return Promise.resolve(text(PROVIDER_FAILURE, true));
    }
    if (params.name === 'get_emails_content') {
      return Promise.resolve(text({ emails: [] }));
    }
    if (params.name === 'mark_emails_as_read') {
      return Promise.resolve({ content: [{ type: 'text', text: 'Successfully marked 1 email(s) as read' }] });
    }
    if (params.name === 'send_email') {
      return Promise.resolve(
        sendResult?.() ?? { content: [{ type: 'text', text: 'Email sent successfully to the recipients' }] },
      );
    }
    if (params.name === 'save_draft') {
      return Promise.resolve(draftResult());
    }
    const since = args['since'];
    if (since === undefined || since === null) {
      return Promise.resolve(text('query_too_broad: metadata search exceeded 10000 candidate UIDs', true));
    }
    const pageSize = typeof args['page_size'] === 'number' ? args['page_size'] : 10;
    const before = args['before'];
    const emails = MAILBOX.filter(email => typeof since !== 'string' || email.date >= since)
      .filter(email => typeof before !== 'string' || email.date < before)
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, pageSize);
    return Promise.resolve(text({ emails, total: emails.length }));
  };
  mockConnect.mockImplementation(() =>
    Promise.resolve({
      transportType: 'streamable-http' as const,
      sessionId: null,
      listTools: () => Promise.resolve({ tools: SIDECAR_TOOLS }),
      callTool,
      close: () => Promise.resolve(),
    }),
  );
  return { calls };
}

function makeResolver(
  mailAccounts: MailAccountDirectory,
  clientTimezone?: string,
  mailRouting?: () => Promise<{ default_name: string | null; allowed: readonly string[] | null } | undefined>,
) {
  return new TurnResourceResolver({
    clientTimezone,
    llm: () =>
      Promise.resolve({
        modelClient: makeMockILLM(),
        defaultModelParams: {},
        modelId: undefined,
        modelSupportsVision: false,
      }),
    mcp: () => Promise.resolve({ url: 'https://mail-email.example.com/mcp', first_party: true }),
    mcpRequestTimeoutMs: 1_000,
    mcpConnectTimeoutMs: 1_000,
    logger: makeSilentLogger(),
    mailAccounts,
    ...(mailRouting === undefined ? {} : { mailRouting }),
  });
}

const twoAccounts = () => text([{ account_name: 'work' }, { account_name: 'home' }]);

function makeSpec(): AgentSpec {
  return AgentSpecSchema.parse({
    model: { name: 'test-provider/test-model' },
    instructions: 'test',
    mcp_servers: [
      {
        name: MAIL_CONNECTOR_NAME,
        enable_tools: [
          'list_emails_metadata',
          'get_emails_content',
          'get_attachment_content',
          'list_mailboxes',
          'send_email',
          'save_draft',
          'mark_emails_as_read',
        ],
      },
    ],
    config: {
      ask_user_questions: { enabled: false },
      dynamic_sub_agents: { enabled: false },
      generative_ui: { enabled: false },
      context_management: { compaction: { enabled: false }, large_tool_response: { enabled: false } },
    },
  });
}

async function emailToolSet(
  resolver: TurnResourceResolver,
  session_id = 'chat-1',
  services: SentinelServices = SERVICES,
): Promise<IToolSet> {
  const { definition } = await resolver.resolveAgentDefinition({
    spec: makeSpec(),
    signal: new AbortController().signal,
    tracing: NOOP_AGENT_TRACING,
    tenant_id: 'tenant-1',
    created_by: 'user-1',
    session_id,
    sentinel_services: services,
  });
  const [toolSet] = definition.toolSets ?? [];
  if (toolSet === undefined) {
    throw new Error('no Email tool set resolved');
  }
  return toolSet;
}

function resultText(response: CallToolResponse): { text: string; isError: boolean } {
  if (!isCallToolResponseResult(response)) {
    throw new Error('Expected a tool result');
  }
  const [first] = response.result.content;
  if (first === undefined || first.type !== 'text') {
    throw new Error('Expected text content');
  }
  return { text: first.text, isError: response.result.isError === true };
}

const ListedEmailsSchema = z.object({ emails: z.array(z.object({ email_id: z.string() })) });

/** The person approved the card, so the write reaches the Email connector. */
const APPROVED: ApprovalDecision = { status: 'allow' };

const oneAccount = () => text({ account_name: 'default', email_address: 'owner@example.com' });

describe('Email connector account name', () => {
  beforeEach(() => {
    mockConnect.mockReset();
  });

  it('reaches the one account when the model gives no account name and when it guesses a wrong one', async () => {
    const sidecar = scriptedSidecar({ accountList: oneAccount });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory()));

    const missing = resultText(await toolSet.callTool({ name: 'list_mailboxes', arguments: {} }));
    const wrong = resultText(await toolSet.callTool({ name: 'list_mailboxes', arguments: { account_name: 'sidd' } }));

    expect(missing.isError).toBe(false);
    expect(wrong.isError).toBe(false);
    const mailboxCalls = sidecar.calls.filter(call => call['tool'] === 'list_mailboxes');
    expect(mailboxCalls.map(call => call['account_name'])).toEqual(['default', 'default']);
  });

  it('reads the account list once per chat for reads, across turns', async () => {
    const sidecar = scriptedSidecar({ accountList: oneAccount });
    const directory = new MailAccountDirectory();
    for (const account_name of [undefined, 'default']) {
      const toolSet = await emailToolSet(makeResolver(directory));
      await toolSet.callTool({ name: 'list_mailboxes', arguments: { account_name } });
    }

    expect(sidecar.calls.filter(call => call['tool'] === 'list_available_accounts')).toHaveLength(1);
  });

  it('sends nothing and says so plainly when the account list cannot be read', async () => {
    const sidecar = scriptedSidecar({ accountList: () => text('sidecar starting', true) });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory()));

    const { text: said, isError } = resultText(await toolSet.callTool({ name: 'list_mailboxes', arguments: {} }));

    expect(isError).toBe(true);
    expect(said).toContain('The list of Email accounts could not be read');
    expect(sidecar.calls.filter(call => call['tool'] === 'list_mailboxes')).toEqual([]);
  });

  it('lists the real names in one line when there are several accounts and the name is unknown', async () => {
    scriptedSidecar({
      accountList: () => ({
        content: [
          { type: 'text', text: JSON.stringify({ account_name: 'work' }) },
          { type: 'text', text: JSON.stringify({ account_name: 'home' }) },
        ],
      }),
    });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory()));

    const { text: said } = resultText(
      await toolSet.callTool({ name: 'list_mailboxes', arguments: { account_name: 'main' } }),
    );

    expect(JSON.parse(said)).toEqual({
      error:
        "There is no Email account named 'main'. The accounts are 'work', 'home'; use one of these names, or leave the name out to use the default account.",
    });
  });

  it('refuses a send that names an account not on the list, even with one account, and sends nothing', async () => {
    const sidecar = scriptedSidecar({ accountList: oneAccount });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory()));

    const { text: said, isError } = resultText(
      await toolSet.callTool(
        {
          name: 'send_email',
          arguments: { account_name: 'work', recipients: ['friend@example.com'], subject: 'Hello' },
        },
        APPROVED,
      ),
    );

    expect(isError).toBe(true);
    expect(said).toContain("There is no Email account named 'work'.");
    expect(sidecar.calls.filter(call => call['tool'] === 'send_email')).toEqual([]);
  });

  it('fills the one account into a send that leaves the name out', async () => {
    const sidecar = scriptedSidecar({ accountList: oneAccount });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory()));

    await toolSet.callTool(
      { name: 'send_email', arguments: { recipients: ['friend@example.com'], subject: 'Hi' } },
      APPROVED,
    );

    const sends = sidecar.calls.filter(call => call['tool'] === 'send_email');
    expect(sends.map(call => call['account_name'])).toEqual(['default']);
  });

  it('fills the default account into a send that leaves the name out, with several accounts', async () => {
    const sidecar = scriptedSidecar({ accountList: twoAccounts, known: () => ['work', 'home'] });
    const routing = () => Promise.resolve({ default_name: 'home', allowed: null });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory(), undefined, routing));

    const { isError } = resultText(
      await toolSet.callTool(
        { name: 'send_email', arguments: { recipients: ['friend@example.com'], subject: 'Hi' } },
        APPROVED,
      ),
    );

    expect(isError).toBe(false);
    const sends = sidecar.calls.filter(call => call['tool'] === 'send_email');
    expect(sends.map(call => call['account_name'])).toEqual(['home']);
  });

  it('sends from the account the person picked on the card, not the default', async () => {
    const sidecar = scriptedSidecar({ accountList: twoAccounts, known: () => ['work', 'home'] });
    const routing = () => Promise.resolve({ default_name: 'home', allowed: null });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory(), undefined, routing));

    const { isError } = resultText(
      await toolSet.callTool(
        { name: 'send_email', arguments: { recipients: ['friend@example.com'], subject: 'Hi' } },
        { status: 'allow', from_account: 'work' },
      ),
    );

    expect(isError).toBe(false);
    const sends = sidecar.calls.filter(call => call['tool'] === 'send_email');
    expect(sends.map(call => call['account_name'])).toEqual(['work']);
  });

  it('refuses a send naming an account outside the persona limit, and sends nothing', async () => {
    const sidecar = scriptedSidecar({ accountList: twoAccounts, known: () => ['work', 'home'] });
    const routing = () => Promise.resolve({ default_name: 'home', allowed: ['home'] });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory(), undefined, routing));

    const { text: said, isError } = resultText(
      await toolSet.callTool(
        {
          name: 'send_email',
          arguments: { account_name: 'work', recipients: ['friend@example.com'], subject: 'Hi' },
        },
        APPROVED,
      ),
    );

    expect(isError).toBe(true);
    expect(said).toContain("This persona cannot use the Email account 'work'.");
    expect(sidecar.calls.filter(call => call['tool'] === 'send_email')).toEqual([]);
  });

  it('refuses a card pick outside the persona limit, and sends nothing', async () => {
    const sidecar = scriptedSidecar({ accountList: twoAccounts, known: () => ['work', 'home'] });
    const routing = () => Promise.resolve({ default_name: 'home', allowed: ['home'] });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory(), undefined, routing));

    const { text: said, isError } = resultText(
      await toolSet.callTool(
        { name: 'send_email', arguments: { recipients: ['friend@example.com'], subject: 'Hi' } },
        { status: 'allow', from_account: 'work' },
      ),
    );

    expect(isError).toBe(true);
    expect(said).toContain('The account on the approval card cannot be used for this send');
    expect(sidecar.calls.filter(call => call['tool'] === 'send_email')).toEqual([]);
  });

  it('reads the account list again for a send, so an account added since the last read is used', async () => {
    const accounts = ['default'];
    const sidecar = scriptedSidecar({
      accountList: () => text(accounts.map(account_name => ({ account_name }))),
      known: () => accounts,
    });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory()));
    await toolSet.callTool({ name: 'list_mailboxes', arguments: {} });
    accounts.push('work');

    const { isError } = resultText(
      await toolSet.callTool(
        {
          name: 'send_email',
          arguments: { account_name: 'work', recipients: ['friend@example.com'], subject: 'Hello' },
        },
        APPROVED,
      ),
    );

    expect(isError).toBe(false);
    const sends = sidecar.calls.filter(call => call['tool'] === 'send_email');
    expect(sends.map(call => call['account_name'])).toEqual(['work']);
    expect(sidecar.calls.filter(call => call['tool'] === 'list_available_accounts')).toHaveLength(2);
  });

  it('keeps each connector address apart in the same chat', async () => {
    const directory = new MailAccountDirectory();
    const read = jest.fn(() => Promise.resolve({ names: ['default'], default_name: 'default', allowed: null }));

    await directory.accounts({ chat_id: 'chat-1', connector_url: 'https://a.example.com/mcp', fresh: false, read });
    await directory.accounts({ chat_id: 'chat-1', connector_url: 'https://b.example.com/mcp', fresh: false, read });
    await directory.accounts({ chat_id: 'chat-1', connector_url: 'https://a.example.com/mcp', fresh: false, read });

    expect(read).toHaveBeenCalledTimes(2);
  });

  it('never asks the model for the account name in the tool list', async () => {
    scriptedSidecar({ accountList: oneAccount });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory()));

    const first = await toolSet.listTools();
    const second = await toolSet.listTools();

    if (!('result' in first) || !('result' in second)) {
      throw new Error('Expected a tool list');
    }
    expect(first.result.tools).toEqual(second.result.tools);
    for (const tool of first.result.tools) {
      expect(tool.inputSchema.required ?? []).not.toContain('account_name');
    }
  });
});

describe('Email connector drafts', () => {
  beforeEach(() => {
    mockConnect.mockReset();
  });

  it('tells the model a draft keeps the recipients the person named', async () => {
    scriptedSidecar({ accountList: oneAccount });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory()));

    const listed = await toolSet.listTools();
    if (!('result' in listed)) {
      throw new Error('Expected a tool list');
    }
    const draft = listed.result.tools.find(tool => tool.name === 'save_draft');
    expect(draft?.description).toContain('Recipients the person named must stay on the call');
    expect(draft?.description).toContain('an approval card shown to the person');
    expect(draft?.description).toContain('a draft with no recipient is refused');
    expect(draft?.description ?? '').not.toContain('allowlist');
    expect(draft?.description).toContain('Nothing is sent');
    expect(draft?.description).toContain('a message can also be sent without one');
    const send = listed.result.tools.find(tool => tool.name === 'send_email');
    expect(send?.description).toContain('No draft is needed first');
    expect(send?.description).toContain('exactly as shown on the card');
  });

  it('answers the sidecar recipient refusal in plain words, naming the card as the route', async () => {
    scriptedSidecar({
      accountList: oneAccount,
      draftResult: () => text('Error executing tool save_draft: recipient policy denied one or more addresses', true),
    });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory()));

    const { text: said, isError } = resultText(
      await toolSet.callTool(
        { name: 'save_draft', arguments: { recipients: ['new@example.com'], subject: 'Hi', body: 'Hello' } },
        APPROVED,
      ),
    );

    expect(isError).toBe(true);
    expect(said).not.toContain('recipient policy denied');
    expect(said).toContain('Nothing was saved or sent');
    expect(said).toContain('so the person can be asked on a card');
  });

  it('passes a saved draft result through as it came', async () => {
    scriptedSidecar({ accountList: oneAccount });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory()));

    const { text: said, isError } = resultText(
      await toolSet.callTool(
        { name: 'save_draft', arguments: { recipients: ['friend@example.com'], subject: 'Hi' } },
        APPROVED,
      ),
    );

    expect(isError).toBe(false);
    expect(JSON.parse(said)).toEqual({ ok: true, draft_id: 'draft-1' });
  });
});

describe('Email connector newest messages', () => {
  beforeEach(() => {
    mockConnect.mockReset();
  });

  it('answers a newest-three request with no date from a bounded window, never a whole-mailbox scan', async () => {
    const sidecar = scriptedSidecar({ accountList: oneAccount });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory()));

    const { text: said, isError } = resultText(
      await toolSet.callTool({ name: 'list_emails_metadata', arguments: { page_size: 3 } }),
    );

    expect(isError).toBe(false);
    expect(said).not.toContain('query_too_broad');
    const { emails } = ListedEmailsSchema.parse(JSON.parse(said));
    expect(emails.map(email => email.email_id)).toEqual(['id-1', 'id-2', 'id-9']);
    const listCalls = sidecar.calls.filter(call => call['tool'] === 'list_emails_metadata');
    // The last week held two messages, so the window widened once to the last month.
    expect(listCalls).toHaveLength(2);
    for (const call of listCalls) {
      expect(typeof call['since']).toBe('string');
      expect(call['order']).toBe('desc');
    }
  });

  it.each([
    ['a null since', { since: null }],
    ['a null since and before', { since: null, before: null }],
  ])('treats %s as no date and still bounds the list', async (_label, dates) => {
    const sidecar = scriptedSidecar({ accountList: oneAccount });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory()));

    const { text: said, isError } = resultText(
      await toolSet.callTool({ name: 'list_emails_metadata', arguments: { ...dates, page_size: 3 } }),
    );

    expect(isError).toBe(false);
    expect(said).not.toContain('query_too_broad');
    const listCalls = sidecar.calls.filter(call => call['tool'] === 'list_emails_metadata');
    for (const call of listCalls) {
      expect(typeof call['since']).toBe('string');
      expect(call['before']).toBeUndefined();
    }
  });

  it('adds a lower bound counted back from before when only before is set', async () => {
    const sidecar = scriptedSidecar({ accountList: oneAccount });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory()));
    const before = new Date(NOW - 10 * DAY_MS).toISOString();

    const { isError } = resultText(
      await toolSet.callTool({ name: 'list_emails_metadata', arguments: { before, page_size: 3 } }),
    );

    expect(isError).toBe(false);
    const listCalls = sidecar.calls.filter(call => call['tool'] === 'list_emails_metadata');
    expect(listCalls.map(call => call['since'])).toEqual([
      new Date(NOW - 17 * DAY_MS).toISOString(),
      new Date(NOW - 40 * DAY_MS).toISOString(),
    ]);
    for (const call of listCalls) {
      expect(call['before']).toBe(before);
    }
  });

  it('keeps a date the model set', async () => {
    const sidecar = scriptedSidecar({ accountList: oneAccount });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory()));
    const since = new Date(NOW - 100 * DAY_MS).toISOString();

    await toolSet.callTool({ name: 'list_emails_metadata', arguments: { since, page_size: 3 } });

    const listCalls = sidecar.calls.filter(call => call['tool'] === 'list_emails_metadata');
    expect(listCalls.map(call => call['since'])).toEqual([since]);
  });

  it('reads a since with no offset in the turn time zone, so the sidecar never refuses it', async () => {
    const sidecar = scriptedSidecar({ accountList: oneAccount });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory(), 'Asia/Kolkata'));

    await toolSet.callTool({ name: 'list_emails_metadata', arguments: { since: '2026-10-28T08:00:00' } });
    await toolSet.callTool({ name: 'list_emails_metadata', arguments: { since: '2026-10-28' } });

    const listCalls = sidecar.calls.filter(call => call['tool'] === 'list_emails_metadata');
    expect(listCalls.map(call => call['since'])).toEqual(['2026-10-28T02:30:00.000Z', '2026-10-27T18:30:00.000Z']);
  });

  it('refuses a since that is not a date before it reaches the sidecar', async () => {
    const sidecar = scriptedSidecar({ accountList: oneAccount });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory()));

    const { text: said, isError } = resultText(
      await toolSet.callTool({ name: 'list_emails_metadata', arguments: { since: 'last tuesday' } }),
    );

    expect(isError).toBe(true);
    expect(said).toContain('since is not a date.');
    expect(sidecar.calls.filter(call => call['tool'] === 'list_emails_metadata')).toEqual([]);
  });

  it('says in the tool description that results are newest first within the window', async () => {
    scriptedSidecar({ accountList: oneAccount });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory()));

    const listed = await toolSet.listTools();
    if (!('result' in listed)) {
      throw new Error('Expected a tool list');
    }
    const listTool = listed.result.tools.find(tool => tool.name === 'list_emails_metadata');
    expect(listTool?.description).toContain('Results are newest first within that window.');
  });
});

describe('Email connector attachments', () => {
  beforeEach(() => {
    mockConnect.mockReset();
  });

  it('tells the model to fetch an attachment first and read the returned path, not the file name', async () => {
    scriptedSidecar({ accountList: oneAccount });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory()));

    const listed = await toolSet.listTools();
    if (!('result' in listed)) {
      throw new Error('Expected a tool list');
    }
    for (const name of ['get_emails_content', 'get_attachment_content']) {
      const tool = listed.result.tools.find(entry => entry.name === name);
      expect(tool?.description).toContain('first call get_attachment_content');
      expect(tool?.description).toContain('call extract_document_text with that path');
      expect(tool?.description).toContain("Never pass an attachment's file name as the path");
    }
  });
});

describe('Email connector mark as read', () => {
  beforeEach(() => {
    mockConnect.mockReset();
  });

  it('never shows the model a way to mark mail read while reading it', async () => {
    scriptedSidecar({ accountList: oneAccount });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory()));

    const listed = await toolSet.listTools();
    if (!('result' in listed)) {
      throw new Error('Expected a tool list');
    }
    const content = listed.result.tools.find(entry => entry.name === 'get_emails_content');
    expect(content?.inputSchema.properties).not.toHaveProperty('mark_as_read');
    expect(content?.description).not.toContain('mark_as_read');
    expect(content?.description).toContain('Reading never marks an email as read.');
  });

  it.each([true, 'true', 1])('reads with marking off even when the call sets it to %p', async value => {
    const sidecar = scriptedSidecar({ accountList: oneAccount });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory()));

    await toolSet.callTool({ name: 'get_emails_content', arguments: { email_ids: ['1'], mark_as_read: value } });
    await toolSet.callTool({ name: 'get_emails_content', arguments: { email_ids: ['2'] } });

    const reads = sidecar.calls.filter(call => call['tool'] === 'get_emails_content');
    expect(reads.map(call => call['mark_as_read'])).toEqual([false, false]);
  });

  it('offers marking mail read as its own step, used only when the person asks, behind a card', async () => {
    const sidecar = scriptedSidecar({ accountList: oneAccount });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory()));

    const listed = await toolSet.listTools();
    if (!('result' in listed)) {
      throw new Error('Expected a tool list');
    }
    const mark = listed.result.tools.find(entry => entry.name === 'mark_emails_as_read');
    expect(mark?.description).toContain('only when the person asked');
    expect(mark?.description).toContain('Never offer or suggest it');

    const unapproved = await toolSet.callTool({ name: 'mark_emails_as_read', arguments: { email_ids: ['1'] } });
    expect(unapproved).toHaveProperty('approvalRequired');
    expect(sidecar.calls.filter(call => call['tool'] === 'mark_emails_as_read')).toHaveLength(0);

    const approved = await toolSet.callTool({ name: 'mark_emails_as_read', arguments: { email_ids: ['1'] } }, APPROVED);
    expect(resultText(approved).text).toContain('marked 1 email(s) as read');
  });
});

describe('Email connector folders', () => {
  beforeEach(() => {
    mockConnect.mockReset();
  });

  const since = new Date(NOW - 7 * DAY_MS).toISOString();

  it("reads sent mail when the model names the folder 'Sent' and the account calls it something else", async () => {
    const sidecar = scriptedSidecar({ accountList: oneAccount });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory()));

    const listed = resultText(
      await toolSet.callTool({ name: 'list_emails_metadata', arguments: { mailbox: 'Sent', since } }),
    );
    const read = resultText(
      await toolSet.callTool({ name: 'get_emails_content', arguments: { mailbox: 'sent items', email_ids: ['1'] } }),
    );

    expect(listed.isError).toBe(false);
    expect(read.isError).toBe(false);
    const reads = sidecar.calls.filter(
      call => call['tool'] !== 'list_mailboxes' && call['tool'] !== 'list_available_accounts',
    );
    expect(reads.map(call => call['mailbox'])).toEqual(['[Gmail]/Sent Mail', '[Gmail]/Sent Mail']);
  });

  it('leaves the inbox and an exact folder name as given', async () => {
    const sidecar = scriptedSidecar({ accountList: oneAccount });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory()));

    await toolSet.callTool({ name: 'list_emails_metadata', arguments: { mailbox: 'inbox', since } });
    await toolSet.callTool({ name: 'list_emails_metadata', arguments: { mailbox: '[Gmail]/Drafts', since } });

    const listCalls = sidecar.calls.filter(call => call['tool'] === 'list_emails_metadata');
    expect(listCalls.map(call => call['mailbox'])).toEqual(['inbox', '[Gmail]/Drafts']);
    // The inbox needs no folder list.
    expect(sidecar.calls.filter(call => call['tool'] === 'list_mailboxes')).toHaveLength(1);
  });

  it('refuses a folder the account does not have, naming the folders it has, and sends nothing', async () => {
    const sidecar = scriptedSidecar({ accountList: oneAccount });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory()));

    const { text: said, isError } = resultText(
      await toolSet.callTool({ name: 'list_emails_metadata', arguments: { mailbox: 'Taxes', since } }),
    );

    expect(isError).toBe(true);
    expect(JSON.parse(said)).toEqual({
      error:
        "This Email account has no folder named 'Taxes', so nothing was read or changed. Try again with one of its folders: 'INBOX', '[Gmail]/Sent Mail', '[Gmail]/Drafts'.",
    });
    expect(sidecar.calls.filter(call => call['tool'] === 'list_emails_metadata')).toEqual([]);
  });

  it("says what to do next when the mail server fails a read, instead of the server's bare words", async () => {
    scriptedSidecar({ accountList: oneAccount, mailboxListFails: true });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory()));

    const { text: said, isError } = resultText(
      await toolSet.callTool({ name: 'list_emails_metadata', arguments: { mailbox: 'Sent', since } }),
    );

    expect(isError).toBe(true);
    expect(said).not.toContain('provider_failure');
    expect(JSON.parse(said)).toEqual({
      error:
        'The mail server did not finish this request, so nothing was read. Try the same call once more. If it fails again, tell the person their mail server is not answering and to check the Email account in Settings.',
    });
  });

  it('tells the model that common folder names are matched to the account', async () => {
    scriptedSidecar({ accountList: oneAccount });
    const toolSet = await emailToolSet(makeResolver(new MailAccountDirectory()));

    const listed = await toolSet.listTools();
    if (!('result' in listed)) {
      throw new Error('Expected a tool list');
    }
    const tool = listed.result.tools.find(entry => entry.name === 'get_emails_content');
    expect(JSON.stringify(tool?.inputSchema.properties?.['mailbox'])).toContain('Sent, Drafts, Trash or Spam');
  });
});

describe('an Email send stands on its own card, separate from any draft', () => {
  const MESSAGE = { recipients: ['friend@example.com'], subject: 'Hi', body: 'See you Saturday.' };

  async function toolSetWithDrafts(): Promise<IToolSet> {
    // A record of its own, so no draft is on file until one is saved here.
    return emailToolSet(
      makeResolver(new MailAccountDirectory()),
      'chat-1',
      defaultSentinelServices({ pinned_path: '/usr/bin:/bin' }),
    );
  }

  const sent = (sidecar: ReturnType<typeof scriptedSidecar>) =>
    sidecar.calls.filter(call => call['tool'] === 'send_email');

  it('holds a send with no draft for approval, sends nothing unapproved, then sends once approved', async () => {
    const sidecar = scriptedSidecar({ accountList: oneAccount });
    const toolSet = await toolSetWithDrafts();

    const unapproved = await toolSet.callTool({ name: 'send_email', arguments: MESSAGE });
    expect(unapproved).toHaveProperty('approvalRequired');
    expect(sent(sidecar)).toEqual([]);

    const { isError } = resultText(await toolSet.callTool({ name: 'send_email', arguments: MESSAGE }, APPROVED));
    expect(isError).toBe(false);
    expect(sent(sidecar)).toHaveLength(1);
  });

  it('saving a draft alone sends nothing, and a later send backed by that draft goes out once', async () => {
    const sidecar = scriptedSidecar({ accountList: oneAccount });
    const toolSet = await toolSetWithDrafts();

    await toolSet.callTool({ name: 'save_draft', arguments: MESSAGE }, APPROVED);
    expect(sent(sidecar)).toEqual([]);

    await toolSet.callTool({ name: 'send_email', arguments: MESSAGE }, APPROVED);
    expect(sent(sidecar)).toHaveLength(1);
  });

  it('sends once when the same draft-backed send is approved twice at the same moment', async () => {
    const sidecar = scriptedSidecar({ accountList: oneAccount });
    const toolSet = await toolSetWithDrafts();
    await toolSet.callTool({ name: 'save_draft', arguments: MESSAGE }, APPROVED);

    const both = await Promise.all([
      toolSet.callTool({ name: 'send_email', arguments: MESSAGE }, APPROVED),
      toolSet.callTool({ name: 'send_email', arguments: MESSAGE }, APPROVED),
    ]);

    expect(sent(sidecar)).toHaveLength(1);
    const refused = both.map(resultText).filter(result => result.isError);
    expect(refused).toHaveLength(1);
    expect(refused[0]?.text).toContain('already used');
    expect(refused[0]?.text).not.toContain('kept as a draft');
  });

  it('sends a message whose text differs from a saved draft, as its own send, once that send is approved', async () => {
    const sidecar = scriptedSidecar({ accountList: oneAccount });
    const toolSet = await toolSetWithDrafts();

    await toolSet.callTool({ name: 'save_draft', arguments: MESSAGE }, APPROVED);
    const changed = resultText(
      await toolSet.callTool({ name: 'send_email', arguments: { ...MESSAGE, body: 'See you Sunday.' } }, APPROVED),
    );

    expect(changed.isError).toBe(false);
    expect(sent(sidecar)).toHaveLength(1);
    expect(sent(sidecar)[0]?.['body']).toBe('See you Sunday.');
  });

  it('a draft that failed to save leaves no record, and the send still goes on its own approval', async () => {
    const sidecar = scriptedSidecar({
      accountList: oneAccount,
      draftResult: () => text('Error executing tool save_draft: the mail server did not answer', true),
    });
    const toolSet = await toolSetWithDrafts();

    await toolSet.callTool({ name: 'save_draft', arguments: MESSAGE }, APPROVED);
    const send = resultText(await toolSet.callTool({ name: 'send_email', arguments: MESSAGE }, APPROVED));

    expect(send.isError).toBe(false);
    expect(sent(sidecar)).toHaveLength(1);
  });

  it('a failed send backed by a draft gives the draft back, so the same send can go once it works', async () => {
    let sendFails = true;
    const sidecar = scriptedSidecar({
      accountList: oneAccount,
      sendResult: () =>
        sendFails
          ? text('Error executing tool send_email: the mail server did not answer', true)
          : { content: [{ type: 'text', text: 'Email sent successfully to the recipients' }] },
    });
    const toolSet = await toolSetWithDrafts();
    await toolSet.callTool({ name: 'save_draft', arguments: MESSAGE }, APPROVED);

    const first = resultText(await toolSet.callTool({ name: 'send_email', arguments: MESSAGE }, APPROVED));
    expect(first.isError).toBe(true);

    sendFails = false;
    const second = resultText(await toolSet.callTool({ name: 'send_email', arguments: MESSAGE }, APPROVED));
    expect(second.isError).toBe(false);
    expect(sent(sidecar)).toHaveLength(2);
  });
});
