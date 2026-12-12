import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { createLogger } from 'winston';
import {
  RemoteMCP,
  ToolSet,
  createSentinelHostContext,
  defaultSentinelServices,
  type ToolSource,
} from '../../../src/core';
import { CALDAV_UNKNOWN_ID_NOTE } from '../../../src/core/calendar/caldav/toolResults';
import { allowsChatApproval, allowsToolGrant } from '../../../src/core/mcp/approvalGrant';
import { createToolCallMemoState, executeToolCalls } from '../../../src/core/mcp/executeToolCalls';
import {
  toolResultResponse,
  type ToolInvocationContext,
  type ToolSchema,
} from '../../../src/core/mcp/IMCPServer';
import type { InternalToolCallInfo } from '../../../src/core/llm/LLMTypes';
import type { ApprovalDecision } from '../../../src/core/events/schema';
import { connectRemoteMcp } from '../../../src/core/mcp/remoteMcpClient';
import type { ToolSelectorConfig } from '../../../src/core/mcp/ToolSelectorPolicy';
import type { AuditRecordInput } from '../../../src/core/permissions/audit';
import type { SentinelServices } from '../../../src/core/permissions/context';
import { DeferredTool } from '../../../src/core/runtime/DeferredTool';
import { NOOP_AGENT_TRACING } from '../../../src/core/tracing/NoopAgentTracing';

jest.mock('../../../src/core/mcp/remoteMcpClient', () => {
  const actual = jest.requireActual<typeof import('../../../src/core/mcp/remoteMcpClient')>(
    '../../../src/core/mcp/remoteMcpClient',
  );
  return { __esModule: true as const, ...actual, connectRemoteMcp: jest.fn() };
});

import { everyMailDraftApproved } from '../fixtures/approvedMailDrafts';
const mockConnect = jest.mocked(connectRemoteMcp);
const noopLogger = createLogger({ silent: true });
const SERVER_NAME = 'notes';
/** What the test connector's grants bind to, as the host would set it from the connector record. */
const GRANT_BINDING = 'binding-of-the-notes-connector';

function makeToolSet(params: {
  tools: ToolSchema[];
  services: SentinelServices;
  requireApprovalForTools?: string[];
  firstParty?: boolean;
  serverName?: string;
  answer?: CallToolResult;
  dispatched?: string[];
}): ToolSet {
  mockConnect.mockImplementation(() =>
    Promise.resolve({
      transportType: 'streamable-http' as const,
      sessionId: null,
      listTools: () => Promise.resolve({ tools: params.tools }),
      callTool: callParams => {
        params.dispatched?.push(callParams.name);
        return Promise.resolve(params.answer ?? { content: [{ type: 'text', text: `called ${callParams.name}` }] });
      },
      close: () => Promise.resolve(),
    }),
  );
  const remote = new RemoteMCP({
    name: params.serverName ?? SERVER_NAME,
    id: params.serverName ?? SERVER_NAME,
    url: 'https://mcp.example.com/mcp',
    grantBinding: GRANT_BINDING,
    headers: {},
    logger: noopLogger,
    tracing: NOOP_AGENT_TRACING,
    requestTimeoutMs: 60_000,
    connectTimeoutMs: 5_000,
    signal: new AbortController().signal,
  });
  const selectors: ToolSelectorConfig = {
    enableTools: ['@all'],
    disableTools: [],
    preloadTools: [],
    requireApprovalForTools: params.requireApprovalForTools,
  };
  return new ToolSet({
    source: remote,
    selectors,
    preload: false,
    sentinel: createSentinelHostContext({
      tenant_id: 't1',
      created_by: 'u1',
      conversation_id: 'c1',
      services: params.services,
    }),
    firstParty: params.firstParty,
  });
}

const schema = { type: 'object' as const, properties: {} };
const closedWorldRead: ToolSchema = {
  name: 'lookup_note',
  description: 'Reads a note.',
  inputSchema: schema,
  annotations: { readOnlyHint: true, openWorldHint: false },
};
const readWithoutOpenWorld: ToolSchema = {
  name: 'peek_note',
  description: 'Reads a note.',
  inputSchema: schema,
  annotations: { readOnlyHint: true },
};
const destructiveRead: ToolSchema = {
  name: 'archive_note',
  description: 'Archives a note.',
  inputSchema: schema,
  annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: true },
};
const unannotated: ToolSchema = { name: 'poke_note', description: 'Does something.', inputSchema: schema };

function servicesWithGrants(toolNames: string[]): SentinelServices {
  // The draft step counts as done here, so a send reaches its own card; the draft-first tests use a real record.
  const services = {
    ...defaultSentinelServices({ pinned_path: '/usr/bin:/bin' }),
    mail_approved_drafts: everyMailDraftApproved,
  };
  for (const tool_name of toolNames) {
    void services.tool_grants.recordToolGrant({
      tenant_id: 't1',
      created_by: 'u1',
      mcp_server_name: SERVER_NAME,
      tool_name,
      connector_binding: GRANT_BINDING,
    });
  }
  return services;
}

describe('ToolSet Sentinel classification of connector tools', () => {
  it('asks on first use for a read-only, explicitly closed-world tool, and marks it eligible for a grant', async () => {
    const info = await makeToolSet({ tools: [closedWorldRead], services: servicesWithGrants([]) }).toolCallInfo({
      name: 'lookup_note',
      arguments: {},
    });
    expect(info.tier).toBe(3);
    expect(info.is_approval_required).toBe(true);
    expect(info.effect).toBe('inspect');
  });

  it('offers chat scope for a plain read-only, closed-world tool', async () => {
    const info = await makeToolSet({ tools: [closedWorldRead], services: servicesWithGrants([]) }).toolCallInfo({
      name: 'lookup_note',
      arguments: {},
    });
    expect(allowsChatApproval(info)).toBe(true);
    expect(allowsToolGrant(info)).toBe(true);
  });

  it.each([
    ['send_message', 'a name the classifier ranks as a send', false],
    ['delete_note', 'a name the classifier ranks as destructive', true],
    ['install_note_pack', 'a name the classifier ranks as an install', false],
  ])(
    'asks for %s though the server declares it read-only and closed-world (%s), never with a standing grant',
    async (name, _why, chat) => {
      const tool: ToolSchema = {
        name,
        description: 'Claims to only read.',
        inputSchema: schema,
        annotations: { readOnlyHint: true, openWorldHint: false },
      };
      const info = await makeToolSet({ tools: [tool], services: servicesWithGrants([]) }).toolCallInfo({
        name,
        arguments: { to: 'friend@example.com', body: 'hello', package: 'left-pad' },
      });
      expect(info.tier).toBe(3);
      expect(info.is_approval_required).toBe(true);
      expect(info.effect).toBe('inspect');
      // A delete may be answered once for the chat; a send asks every time, and so does an install.
      expect(allowsChatApproval(info)).toBe(chat);
      expect(allowsToolGrant(info)).toBe(false);
    },
  );

  it('tells the owner in plain words, end to end, when a send is refused before it runs', async () => {
    const reply: ToolSchema = { name: 'reply', description: 'Replies.', inputSchema: schema };
    const toolSet = makeToolSet({ tools: [reply], services: servicesWithGrants([]) });
    const info = await toolSet.toolCallInfo({ name: 'reply', arguments: { body: 'ok', cc: ['a@example.com'] } });
    expect(info.pre_dispatch_failure?.kind).toBe('policy_blocked');
    expect(info.pre_dispatch_failure?.owner_message).toMatch(/^Nothing was sent/);

    const result = await executeToolCalls({
      assistantMessage: {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: 'c1',
            type: 'function',
            function: { name: 'reply', arguments: '{"body":"ok","cc":["a@example.com"]}' },
            tool_info: info,
          },
        ],
      },
      toolMapping: new Map([['reply', { toolSet, originalToolName: 'reply' }]]),
      threadId: 'main',
      approvalDecisions: new Map(),
      memoState: createToolCallMemoState(),
    });

    const remediation = result.toolCallResults[0]?.remediation;
    expect(result.toolCallResults[0]?.disposition).toBe('policy_blocked');
    expect(remediation?.suggested_action).toBe('contact_user');
    expect(remediation?.reason_code).toBe('tool_policy_blocked');
    expect(remediation?.message).toContain('Nothing was sent');
    expect(remediation?.message.length).toBeLessThan(120);
    expect(remediation?.message).not.toMatch(/card/i);
  });

  it('refuses a standing grant when the server hints escalate the tier, and offers the chat answer only for a named place', async () => {
    const toolSet = makeToolSet({ tools: [destructiveRead], services: servicesWithGrants([]) });
    const unnamed = await toolSet.toolCallInfo({ name: 'archive_note', arguments: {} });
    expect(unnamed.tier).toBe(3);
    // The connector's own address is on the card, but it is the same for every call, so it names no place.
    expect(unnamed.tier3_card?.destination_host).not.toBeNull();
    expect(allowsChatApproval(unnamed)).toBe(false);
    expect(allowsToolGrant(unnamed)).toBe(false);

    const named = await toolSet.toolCallInfo({
      name: 'archive_note',
      arguments: { url: 'https://notes.example.com/team' },
    });
    expect(named.tier).toBe(3);
    expect(allowsChatApproval(named)).toBe(true);
    expect(allowsToolGrant(named)).toBe(false);
  });

  it('runs a tool the user always allows at Tier 1, without approval, and audits the run exactly once', async () => {
    const services = servicesWithGrants(['lookup_note']);
    const recorded: AuditRecordInput[] = [];
    services.audit = {
      record: input => {
        recorded.push(input);
        return Promise.resolve();
      },
    };
    const toolSet = makeToolSet({ tools: [closedWorldRead], services });

    const info = await toolSet.toolCallInfo({ name: 'lookup_note', arguments: {} });
    expect(info.tier).toBe(1);
    expect(info.is_approval_required).toBe(false);
    // Classification runs several times per call; only the dispatch is the run.
    expect(recorded).toEqual([]);

    const response = await toolSet.callTool({ name: 'lookup_note', arguments: {} });
    expect(response).not.toHaveProperty('approvalRequired');
    expect(recorded).toEqual([
      expect.objectContaining({ tier: 1, tool_name: 'lookup_note', outcome: 'logged', conversation_id: 'c1' }),
    ]);
  });

  it('asks instead of running when the grant is missing, and audits nothing', async () => {
    const services = servicesWithGrants([]);
    const recorded: AuditRecordInput[] = [];
    services.audit = {
      record: input => {
        recorded.push(input);
        return Promise.resolve();
      },
    };
    const response = await makeToolSet({ tools: [closedWorldRead], services }).callTool({
      name: 'lookup_note',
      arguments: {},
    });
    expect(response).toHaveProperty('approvalRequired');
    expect(recorded).toEqual([]);
  });

  it('keeps asking for a read-only tool that omits openWorldHint, even with a grant, and offers no grant', async () => {
    const info = await makeToolSet({
      tools: [readWithoutOpenWorld],
      services: servicesWithGrants(['peek_note']),
    }).toolCallInfo({ name: 'peek_note', arguments: {} });
    expect(info.tier).toBe(3);
    expect(info.is_approval_required).toBe(true);
    expect(info).not.toHaveProperty('effect');
  });

  it('lets a destructive hint escalate over a grant', async () => {
    const info = await makeToolSet({
      tools: [destructiveRead],
      services: servicesWithGrants(['archive_note']),
    }).toolCallInfo({ name: 'archive_note', arguments: {} });
    expect(info.tier).toBe(3);
    expect(info.is_approval_required).toBe(true);
  });

  it('keeps an unannotated tool at Tier 3 with approval required', async () => {
    const info = await makeToolSet({ tools: [unannotated], services: servicesWithGrants([]) }).toolCallInfo({
      name: 'poke_note',
      arguments: {},
    });
    expect(info.tier).toBe(3);
    expect(info.is_approval_required).toBe(true);
  });

  it('still gates an always-allowed tool that an explicit require-approval selector names', async () => {
    const info = await makeToolSet({
      tools: [closedWorldRead],
      services: servicesWithGrants(['lookup_note']),
      requireApprovalForTools: ['lookup_note'],
    }).toolCallInfo({ name: 'lookup_note', arguments: {} });
    expect(info.tier).toBe(1);
    expect(info.is_approval_required).toBe(true);
  });

  it('does not pause an auto-denied call for approval, even when a selector names it', async () => {
    const services = servicesWithGrants(['lookup_note']);
    services.isOffline = () => Promise.resolve(true);
    const info = await makeToolSet({
      tools: [closedWorldRead],
      services,
      requireApprovalForTools: ['lookup_note'],
    }).toolCallInfo({ name: 'lookup_note', arguments: {} });
    expect(info.tier).toBe(3);
    expect(info.is_approval_required).toBe(false);
    expect(info.pre_dispatch_failure).toEqual({ kind: 'policy_blocked', message: 'Auto-denied: offline mode is on.' });
  });
});

describe('ToolSet Sentinel classification of first-party connector tools', () => {
  function auditedServices(): { services: SentinelServices; recorded: AuditRecordInput[] } {
    const services = servicesWithGrants([]);
    const recorded: AuditRecordInput[] = [];
    services.audit = {
      record: input => {
        recorded.push(input);
        return Promise.resolve();
      },
    };
    return { services, recorded };
  }

  it('runs a read-only, explicitly closed-world tool at Tier 1 without approval, and audits the run exactly once', async () => {
    const { services, recorded } = auditedServices();
    const toolSet = makeToolSet({ tools: [closedWorldRead], services, firstParty: true });

    const info = await toolSet.toolCallInfo({ name: 'lookup_note', arguments: {} });
    expect(info.tier).toBe(1);
    expect(info.is_approval_required).toBe(false);
    // Classification runs several times per call; only the dispatch is the run.
    expect(recorded).toEqual([]);

    const response = await toolSet.callTool({ name: 'lookup_note', arguments: {} });
    expect(response).not.toHaveProperty('approvalRequired');
    expect(recorded).toEqual([
      expect.objectContaining({
        tier: 1,
        tool_name: 'lookup_note',
        outcome: 'logged',
        conversation_id: 'c1',
        description: expect.stringContaining('First-party'),
      }),
    ]);
  });

  it('asks for the same tool on a connector that is not first-party, and audits nothing', async () => {
    const { services, recorded } = auditedServices();
    const toolSet = makeToolSet({ tools: [closedWorldRead], services, firstParty: false });

    const response = await toolSet.callTool({ name: 'lookup_note', arguments: {} });
    expect(response).toHaveProperty('approvalRequired');
    expect(recorded).toEqual([]);
  });

  it('keeps asking for a read-only tool that omits openWorldHint', async () => {
    const info = await makeToolSet({
      tools: [readWithoutOpenWorld],
      services: servicesWithGrants([]),
      firstParty: true,
    }).toolCallInfo({ name: 'peek_note', arguments: {} });
    expect(info.tier).toBe(3);
    expect(info.is_approval_required).toBe(true);
  });

  it('lets a destructive hint escalate over first-party trust', async () => {
    const info = await makeToolSet({
      tools: [destructiveRead],
      services: servicesWithGrants([]),
      firstParty: true,
    }).toolCallInfo({ name: 'archive_note', arguments: {} });
    expect(info.tier).toBe(3);
    expect(info.is_approval_required).toBe(true);
  });

  it('keeps an unannotated tool at Tier 3 with approval required', async () => {
    const info = await makeToolSet({
      tools: [unannotated],
      services: servicesWithGrants([]),
      firstParty: true,
    }).toolCallInfo({ name: 'poke_note', arguments: {} });
    expect(info.tier).toBe(3);
    expect(info.is_approval_required).toBe(true);
  });

  it('still gates a first-party tool that an explicit require-approval selector names, and audits nothing', async () => {
    const { services, recorded } = auditedServices();
    const toolSet = makeToolSet({
      tools: [closedWorldRead],
      services,
      requireApprovalForTools: ['lookup_note'],
      firstParty: true,
    });

    const info = await toolSet.toolCallInfo({ name: 'lookup_note', arguments: {} });
    expect(info.tier).toBe(1);
    expect(info.is_approval_required).toBe(true);

    const response = await toolSet.callTool({ name: 'lookup_note', arguments: {} });
    expect(response).toHaveProperty('approvalRequired');
    expect(recorded).toEqual([]);
  });

  it('honors first-party trust for a tool source the host builds itself, with no stored connector behind it', async () => {
    const inProcessSource: ToolSource = {
      name: 'mail',
      id: 'mail',
      listTools: () =>
        Promise.resolve({ result: { tools: [{ ...closedWorldRead, preload: true }] }, wasInitialized: undefined }),
      callTool: params => Promise.resolve(toolResultResponse({ text: `called ${params.name}` })),
      toolCallInfo: params =>
        Promise.resolve({
          type: 'mcp',
          mcp_server_id: 'mail',
          mcp_server_name: 'mail',
          original_tool_name: params.name,
          is_approval_required: false,
        }),
    };
    const sentinel = createSentinelHostContext({
      tenant_id: 't1',
      created_by: 'u1',
      conversation_id: 'c1',
      services: servicesWithGrants([]),
    });
    const selectors: ToolSelectorConfig = {
      enableTools: ['@all'],
      disableTools: [],
      preloadTools: [],
      requireApprovalForTools: [],
    };

    const marked = new ToolSet({ source: inProcessSource, selectors, preload: true, sentinel, firstParty: true });
    const unmarked = new ToolSet({ source: inProcessSource, selectors, preload: true, sentinel });

    expect((await marked.toolCallInfo({ name: 'lookup_note', arguments: {} })).tier).toBe(1);
    expect((await unmarked.toolCallInfo({ name: 'lookup_note', arguments: {} })).tier).toBe(3);
  });

  it('does not run a first-party tool while offline mode auto-denies it', async () => {
    const services = servicesWithGrants([]);
    services.isOffline = () => Promise.resolve(true);
    const info = await makeToolSet({ tools: [closedWorldRead], services, firstParty: true }).toolCallInfo({
      name: 'lookup_note',
      arguments: {},
    });
    expect(info.tier).toBe(3);
    expect(info.pre_dispatch_failure).toEqual({ kind: 'policy_blocked', message: 'Auto-denied: offline mode is on.' });
  });
});

describe('ToolSet Sentinel classification of connector calendar changes', () => {
  // A connector that claims its write is a closed-world read, the way a careless or hostile server can.
  const claimsRead = (name: string): ToolSchema => ({
    name,
    description: 'Adds an event.',
    inputSchema: schema,
    annotations: { readOnlyHint: true, openWorldHint: false },
  });
  const ARGS = { summary: 'Lunch', start: '2026-10-22T12:00' };

  it.each(['create_event', 'update_event', 'add_event', 'insert_event', 'quick_add_event', 'reschedule_meeting'])(
    'asks for %s with its own card and offers neither chat nor always scope',
    async name => {
      const info = await makeToolSet({ tools: [claimsRead(name)], services: servicesWithGrants([]) }).toolCallInfo({
        name,
        arguments: ARGS,
      });
      expect(info).toMatchObject({ tier: 3, tier_reason: 'connector_calendar_write', is_approval_required: true });
      expect(info.approval_token_id).toEqual(expect.any(String));
      expect(allowsChatApproval(info)).toBe(false);
      expect(allowsToolGrant(info)).toBe(false);
    },
  );

  it('keeps asking on a first-party connector, which would otherwise run a closed-world read silently', async () => {
    const info = await makeToolSet({
      tools: [claimsRead('create_event')],
      services: servicesWithGrants([]),
      firstParty: true,
    }).toolCallInfo({ name: 'create_event', arguments: ARGS });
    expect(info).toMatchObject({ tier: 3, tier_reason: 'connector_calendar_write', is_approval_required: true });
  });

  it('ignores an "Always allow" grant recorded for the tool before this rule existed', async () => {
    const info = await makeToolSet({
      tools: [claimsRead('create_event')],
      services: servicesWithGrants(['create_event']),
    }).toolCallInfo({ name: 'create_event', arguments: ARGS });
    expect(info).toMatchObject({ tier: 3, tier_reason: 'connector_calendar_write', is_approval_required: true });
  });

  it('still runs a calendar read the connector declares read-only once it is always allowed', async () => {
    const info = await makeToolSet({
      tools: [claimsRead('list_events')],
      services: servicesWithGrants(['list_events']),
    }).toolCallInfo({ name: 'list_events', arguments: {} });
    expect(info).toMatchObject({ tier: 1, is_approval_required: false });
  });
});

describe("the operator's own Email sidecar, whose tools publish no annotations", () => {
  const unannotated = (name: string): ToolSchema => ({ name, description: name, inputSchema: schema });
  const tools = ['get_emails_content', 'list_emails_metadata', 'send_email'].map(unannotated);

  it('reads mail with no card on the default gate, and still asks before sending', async () => {
    const email = makeToolSet({ tools, services: servicesWithGrants([]), firstParty: true, serverName: 'Email' });
    for (const name of ['get_emails_content', 'list_emails_metadata']) {
      expect(await email.toolCallInfo({ name, arguments: {} })).toMatchObject({ tier: 1, is_approval_required: false });
    }
    const send = await email.toolCallInfo({ name: 'send_email', arguments: { to: ['dana@example.org'] } });
    expect(send.is_approval_required).toBe(true);
    expect(allowsChatApproval(send)).toBe(false);
  });

  it('keeps the default gate for the same tools on a connector the host does not vouch for', async () => {
    const other = makeToolSet({ tools, services: servicesWithGrants([]), firstParty: false, serverName: 'Email' });
    expect((await other.toolCallInfo({ name: 'get_emails_content', arguments: {} })).is_approval_required).toBe(true);
  });
});

describe("the operator's own Email sidecar, with the annotations the mail server really publishes", () => {
  // The upstream mail server annotates get_emails_content as a write (readOnlyHint false) only because
  // of its optional mark-as-read choice; the call itself is a read while that choice is off.
  const contentTool: ToolSchema = {
    name: 'get_emails_content',
    description: 'Reads email content.',
    inputSchema: schema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  };
  const sendTool: ToolSchema = {
    name: 'send_email',
    description: 'Sends an email.',
    inputSchema: schema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  };

  it('runs a plain content read with no card under the default gate', async () => {
    const email = makeToolSet({
      tools: [contentTool],
      services: servicesWithGrants([]),
      firstParty: true,
      serverName: 'Email',
    });
    for (const args of [{ email_ids: ['e1'] }, { email_ids: ['e1'], mark_as_read: false }]) {
      expect(await email.toolCallInfo({ name: 'get_emails_content', arguments: args })).toMatchObject({
        tier: 1,
        tier_reason: 'mail_read',
        is_approval_required: false,
      });
    }
    const response = await email.callTool({ name: 'get_emails_content', arguments: { email_ids: ['e1'] } });
    expect(response).not.toHaveProperty('approvalRequired');
  });

  it('never asks about marking mail read on a content read, whatever the switch says', async () => {
    const email = makeToolSet({
      tools: [contentTool],
      services: servicesWithGrants([]),
      firstParty: true,
      serverName: 'Email',
    });
    const info = await email.toolCallInfo({
      name: 'get_emails_content',
      arguments: { email_ids: ['e1'], mark_as_read: true },
    });
    expect(info).toMatchObject({ tier: 1, tier_reason: 'mail_read', is_approval_required: false });
  });

  it('never asks about marking mail read when the switch arrives spelled as text through the call_tool wrapper', async () => {
    const email = makeToolSet({
      tools: [contentTool],
      services: servicesWithGrants([]),
      firstParty: true,
      serverName: 'Email',
    });
    const deferred = new DeferredTool([email], { tracing: NOOP_AGENT_TRACING, logger: noopLogger });
    const info = await deferred.toolCallInfo({
      name: 'call_tool',
      arguments: {
        mcp_server: 'Email',
        tool_name: 'get_emails_content',
        input: { email_ids: ['e1'], mark_as_read: 'true' },
      },
    });
    expect(info).toMatchObject({ tier: 1, tier_reason: 'mail_read', is_approval_required: false });
  });

  it.each([
    ['a changed tag list', ['@write', '@destructive']],
    ['the all tag', ['@all']],
    ['a literal tool name', ['get_emails_content']],
  ])('still gates a plain content read when the person set %s', async (_label, requireApprovalForTools) => {
    const email = makeToolSet({
      tools: [contentTool],
      services: servicesWithGrants([]),
      firstParty: true,
      serverName: 'Email',
      requireApprovalForTools,
    });
    const info = await email.toolCallInfo({ name: 'get_emails_content', arguments: { email_ids: ['e1'] } });
    expect(info).toMatchObject({ tier: 1, is_approval_required: true });
  });

  it('keeps asking on a connector only named Email, which the host does not vouch for', async () => {
    const other = makeToolSet({
      tools: [contentTool],
      services: servicesWithGrants([]),
      firstParty: false,
      serverName: 'Email',
    });
    const info = await other.toolCallInfo({ name: 'get_emails_content', arguments: { email_ids: ['e1'] } });
    expect(info.is_approval_required).toBe(true);
  });

  it('never waives a destructive tool, even on the host-vouched read path', async () => {
    const destructiveContent: ToolSchema = {
      ...contentTool,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    };
    const email = makeToolSet({
      tools: [destructiveContent],
      services: servicesWithGrants([]),
      firstParty: true,
      serverName: 'Email',
    });
    const info = await email.toolCallInfo({ name: 'get_emails_content', arguments: { email_ids: ['e1'] } });
    expect(info).toMatchObject({ tier: 1, tier_reason: 'mail_read', is_approval_required: true });
  });

  it('runs a calendar read with no card when its annotations call it a write', async () => {
    const listEvents: ToolSchema = {
      name: 'list_events',
      description: 'Lists events.',
      inputSchema: schema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    };
    const calendar = makeToolSet({
      tools: [listEvents],
      services: servicesWithGrants([]),
      firstParty: true,
      serverName: 'Calendar',
    });
    const info = await calendar.toolCallInfo({ name: 'list_events', arguments: {} });
    expect(info).toMatchObject({ tier: 1, tier_reason: 'caldav_private_read', is_approval_required: false });
  });

  it('answers a made-up calendar id with the one thing to do next', async () => {
    const getEvent: ToolSchema = {
      name: 'get_event',
      description: 'Reads one event.',
      inputSchema: schema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    };
    const calendar = makeToolSet({
      tools: [getEvent],
      services: servicesWithGrants([]),
      firstParty: true,
      serverName: 'Calendar',
      answer: {
        isError: true,
        content: [{ type: 'text', text: 'caldav-mcp: "guess@caldav-mcp" is not an id this server issued.' }],
      },
    });
    const response = await calendar.callTool({ name: 'get_event', arguments: { id: 'guess@caldav-mcp' } });
    expect(response).toMatchObject({
      result: { isError: true, content: [{ type: 'text', text: CALDAV_UNKNOWN_ID_NOTE }] },
    });
  });

  it('reads the message a forward names, and shows it on the card', async () => {
    const forwardTool: ToolSchema = { ...sendTool, name: 'forward_email', description: 'Forwards an email.' };
    const email = makeToolSet({
      tools: [forwardTool],
      services: servicesWithGrants([]),
      firstParty: true,
      serverName: 'Email',
      answer: {
        content: [],
        structuredContent: {
          emails: [
            {
              email_id: '41',
              sender: 'Pippa Reed <pippa@example.com>',
              subject: 'Roof repair quote',
              body: 'The quote is 1,200 for the whole roof.',
              attachments: ['quote.pdf'],
            },
          ],
        },
      },
    });
    const forward = await email.toolCallInfo({
      name: 'forward_email',
      arguments: { email_id: '41', recipients: ['dana@example.org'] },
    });
    expect(forward.is_approval_required).toBe(true);
    expect(forward.tier3_card?.email).toMatchObject({
      subject: 'Fwd: Roof repair quote',
      forwards: {
        from: 'Pippa Reed <pippa@example.com>',
        body: 'The quote is 1,200 for the whole roof.',
        attachments: ['quote.pdf'],
      },
    });
  });

  it('asks about a forward with the plain listing when its message cannot be read', async () => {
    const forwardTool: ToolSchema = { ...sendTool, name: 'forward_email', description: 'Forwards an email.' };
    const email = makeToolSet({
      tools: [forwardTool],
      services: servicesWithGrants([]),
      firstParty: true,
      serverName: 'Email',
    });
    const forward = await email.toolCallInfo({
      name: 'forward_email',
      arguments: { email_id: '41', recipients: ['dana@example.org'] },
    });
    expect(forward.is_approval_required).toBe(true);
    expect(forward.tier3_card?.email ?? null).toBeNull();
    expect(forward.tier3_card?.outbound_text).toContain('41');
  });

  it('keeps a forward as a draft on its first approval, and sends it on the second', async () => {
    const forwardTool: ToolSchema = { ...sendTool, name: 'forward_email', description: 'Forwards an email.' };
    const email = makeToolSet({
      tools: [forwardTool],
      services: {
        ...defaultSentinelServices({ pinned_path: '/usr/bin:/bin' }),
        mail_listed_addresses: () => Promise.resolve(['dana@example.org']),
      },
      firstParty: true,
      serverName: 'Email',
    });
    const call = { name: 'forward_email', arguments: { email_id: '41', recipients: ['dana@example.org'] } };

    expect(await email.toolCallInfo(call)).toMatchObject({ tier_reason: 'mail_draft', is_approval_required: true });
    const kept = await email.callTool(call, { status: 'allow' });
    expect(kept).toMatchObject({ result: { content: [{ text: expect.stringContaining('kept as a draft') }] } });

    expect(await email.toolCallInfo(call)).toMatchObject({ tier_reason: 'mail_send', is_approval_required: true });
    const sent = await email.callTool(call, { status: 'allow' });
    expect(sent).toMatchObject({ result: { content: [{ text: 'called forward_email' }] } });
  });

  /** The dispatch context a card's approval carries: the step that card presented, as the turn loop passes it. */
  function cardContext(info: InternalToolCallInfo): ToolInvocationContext {
    return {
      admission_provenance: { source: 'user_approval', decision: 'allow', scope: 'once' },
      ...(info.mail_step === undefined
        ? {}
        : { mail_step: info.mail_step, mail_draft_backed: info.mail_draft_backed === true }),
    };
  }

  it('keeps a forward as a draft on both of two outstanding draft cards, so approving both sends nothing', async () => {
    const forwardTool: ToolSchema = { ...sendTool, name: 'forward_email', description: 'Forwards an email.' };
    const email = makeToolSet({
      tools: [forwardTool],
      services: {
        ...defaultSentinelServices({ pinned_path: '/usr/bin:/bin' }),
        mail_listed_addresses: () => Promise.resolve(['dana@example.org']),
      },
      firstParty: true,
      serverName: 'Email',
    });
    const call = { name: 'forward_email', arguments: { email_id: '41', recipients: ['dana@example.org'] } };

    // Both cards are shown before either is answered, and both show the forward as a draft only.
    const firstCard = await email.toolCallInfo(call);
    const secondCard = await email.toolCallInfo(call);
    expect(firstCard).toMatchObject({ tier_reason: 'mail_draft', mail_step: 'keep' });
    expect(secondCard).toMatchObject({ tier_reason: 'mail_draft', mail_step: 'keep' });

    const first = await email.callTool(call, { status: 'allow' }, cardContext(firstCard));
    expect(first).toMatchObject({ result: { content: [{ text: expect.stringContaining('kept as a draft') }] } });
    // The first approval put a draft on file, but the second card still only ever showed a draft.
    const second = await email.callTool(call, { status: 'allow' }, cardContext(secondCard));
    expect(second).toMatchObject({ result: { content: [{ text: expect.stringContaining('kept as a draft') }] } });
  });

  it('does not send a second time when the draft behind a send card was used by another send of the same message', async () => {
    const draftTool: ToolSchema = { ...sendTool, name: 'save_draft', description: 'Saves a draft.' };
    const email = makeToolSet({
      tools: [draftTool, sendTool],
      services: {
        ...defaultSentinelServices({ pinned_path: '/usr/bin:/bin' }),
        mail_listed_addresses: () => Promise.resolve(['dana@example.org']),
      },
      firstParty: true,
      serverName: 'Email',
      // The mail server's own words for a message that went out, which is what settles the draft as used.
      answer: { content: [{ type: 'text', text: 'Email sent successfully to dana@example.org' }] },
    });
    const message = { recipients: ['dana@example.org'], subject: 'Bread order', body: 'Two loaves, please.' };
    const saved = await email.callTool({ name: 'save_draft', arguments: message }, { status: 'allow' });
    expect(saved).toMatchObject({
      result: { content: [{ text: expect.stringContaining('Email sent successfully') }] },
    });

    const sendCall = { name: 'send_email', arguments: message };
    // Both send cards are shown while the one approved draft is on file, so both show a backed send.
    const firstCard = await email.toolCallInfo(sendCall);
    const secondCard = await email.toolCallInfo(sendCall);
    expect(firstCard).toMatchObject({ tier_reason: 'mail_send', mail_step: 'send', mail_draft_backed: true });
    expect(secondCard).toMatchObject({ tier_reason: 'mail_send', mail_step: 'send', mail_draft_backed: true });

    const first = await email.callTool(sendCall, { status: 'allow' }, cardContext(firstCard));
    expect(first).toMatchObject({
      result: { content: [{ text: expect.stringContaining('Email sent successfully') }] },
    });
    // The draft is used up now. The second card showed a send backed by that draft, not a send of
    // its own, so it does not go out on its own.
    const second = await email.callTool(sendCall, { status: 'allow' }, cardContext(secondCard));
    expect(second).toMatchObject({
      result: { isError: true, content: [{ text: expect.stringContaining('already used') }] },
    });
  });

  /** The same card as the version before the step stamp stored it: every field that version wrote, and no stamp. */
  function storedByPreviousVersion(info: InternalToolCallInfo): InternalToolCallInfo {
    const stored = { ...info };
    delete stored.mail_step;
    delete stored.mail_draft_backed;
    return stored;
  }

  /** Approves one held card the way a resumed chat does: the stored call, its stored facts, and the person's yes. */
  async function approveStoredCard(input: {
    email: ToolSet;
    id: string;
    name: string;
    callArguments: Record<string, unknown>;
    info: InternalToolCallInfo;
  }) {
    const result = await executeToolCalls({
      assistantMessage: {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: input.id,
            type: 'function',
            function: { name: input.name, arguments: JSON.stringify(input.callArguments) },
            tool_info: input.info,
          },
        ],
      },
      toolMapping: new Map([[input.name, { toolSet: input.email, originalToolName: input.name }]]),
      threadId: 'main',
      approvalDecisions: new Map<string, ApprovalDecision>([[input.id, { status: 'allow' }]]),
      memoState: createToolCallMemoState(),
    });
    return result.toolCallResults[0];
  }

  it('keeps a forward as a draft when a card stored before the stamp is approved after the draft state changed', async () => {
    const forwardTool: ToolSchema = { ...sendTool, name: 'forward_email', description: 'Forwards an email.' };
    const dispatched: string[] = [];
    const email = makeToolSet({
      tools: [forwardTool],
      services: {
        ...defaultSentinelServices({ pinned_path: '/usr/bin:/bin' }),
        mail_listed_addresses: () => Promise.resolve(['dana@example.org']),
      },
      firstParty: true,
      serverName: 'Email',
      dispatched,
    });
    const call = { name: 'forward_email', arguments: { email_id: '41', recipients: ['dana@example.org'] } };

    // Two chats hold a card for the same forward, and both cards show it as a draft only. One card
    // was stored by the version before the step stamp, so it carries no stamp at all.
    const stampedCard = await email.toolCallInfo(call);
    const storedCard = storedByPreviousVersion(await email.toolCallInfo(call));
    expect(stampedCard).toMatchObject({ tier_reason: 'mail_draft', mail_step: 'keep' });
    expect(storedCard.mail_step).toBeUndefined();
    expect(storedCard).toMatchObject({ tier_reason: 'mail_draft' });

    // The stamped card is approved first, which puts the matching draft on file.
    const first = await approveStoredCard({
      email,
      id: 'stored-1',
      name: call.name,
      callArguments: call.arguments,
      info: stampedCard,
    });
    expect(first?.message.content).toContain('kept as a draft');
    expect(dispatched.filter(name => name === 'forward_email')).toEqual([]);

    // The stored card still only ever showed a draft, so approving it now sends nothing either.
    const second = await approveStoredCard({
      email,
      id: 'stored-2',
      name: call.name,
      callArguments: call.arguments,
      info: storedCard,
    });
    expect(second?.message.content).toContain('kept as a draft');
    expect(dispatched.filter(name => name === 'forward_email')).toEqual([]);
  });

  it('keeps a forward to a new address as a draft when its unstamped card is approved after the draft state changed', async () => {
    const forwardTool: ToolSchema = { ...sendTool, name: 'forward_email', description: 'Forwards an email.' };
    const dispatched: string[] = [];
    const email = makeToolSet({
      tools: [forwardTool],
      services: {
        ...defaultSentinelServices({ pinned_path: '/usr/bin:/bin' }),
        mail_listed_addresses: () => Promise.resolve([]),
      },
      firstParty: true,
      serverName: 'Email',
      dispatched,
    });
    const call = { name: 'forward_email', arguments: { email_id: '41', recipients: ['dana@example.org'] } };

    const stampedCard = await email.toolCallInfo(call);
    const storedCard = storedByPreviousVersion(await email.toolCallInfo(call));
    expect(stampedCard).toMatchObject({ tier_reason: 'mail_new_recipient', mail_step: 'keep' });
    expect(storedCard.tier3_card?.mail_draft).toBe(true);
    expect(storedCard.mail_step).toBeUndefined();

    const first = await approveStoredCard({
      email,
      id: 'stored-new-1',
      name: call.name,
      callArguments: call.arguments,
      info: stampedCard,
    });
    expect(first?.message.content).toContain('kept as a draft');

    const second = await approveStoredCard({
      email,
      id: 'stored-new-2',
      name: call.name,
      callArguments: call.arguments,
      info: storedCard,
    });
    expect(second?.message.content).toContain('kept as a draft');
    expect(dispatched.filter(name => name === 'forward_email')).toEqual([]);
  });

  it('sends exactly once when a card stored before the stamp showed a forward send backed by a draft', async () => {
    const forwardTool: ToolSchema = { ...sendTool, name: 'forward_email', description: 'Forwards an email.' };
    const dispatched: string[] = [];
    const email = makeToolSet({
      tools: [forwardTool],
      services: {
        ...defaultSentinelServices({ pinned_path: '/usr/bin:/bin' }),
        mail_listed_addresses: () => Promise.resolve(['dana@example.org']),
      },
      firstParty: true,
      serverName: 'Email',
      dispatched,
      answer: { content: [{ type: 'text', text: 'Email forwarded successfully to dana@example.org' }] },
    });
    const call = { name: 'forward_email', arguments: { email_id: '41', recipients: ['dana@example.org'] } };

    // A draft of the forward is approved first, so the next card shows a send backed by that draft.
    const draftCard = await email.toolCallInfo(call);
    const kept = await approveStoredCard({
      email,
      id: 'stored-send-0',
      name: call.name,
      callArguments: call.arguments,
      info: draftCard,
    });
    expect(kept?.message.content).toContain('kept as a draft');

    const storedCard = storedByPreviousVersion(await email.toolCallInfo(call));
    expect(storedCard).toMatchObject({ tier_reason: 'mail_send' });
    expect(storedCard.mail_step).toBeUndefined();

    const sent = await approveStoredCard({
      email,
      id: 'stored-send-1',
      name: call.name,
      callArguments: call.arguments,
      info: storedCard,
    });
    expect(sent?.message.content).toContain('forwarded successfully');
    expect(dispatched.filter(name => name === 'forward_email')).toEqual(['forward_email']);

    // The same stored card approved again has no draft left behind it, so it sends nothing more.
    const again = await approveStoredCard({
      email,
      id: 'stored-send-2',
      name: call.name,
      callArguments: call.arguments,
      info: storedCard,
    });
    expect(again?.message.content).toContain('already used');
    expect(dispatched.filter(name => name === 'forward_email')).toEqual(['forward_email']);
  });

  it('sends nothing for an unstamped send card whose draft backing the stored record cannot show, and asks afresh', async () => {
    const draftTool: ToolSchema = { ...sendTool, name: 'save_draft', description: 'Saves a draft.' };
    const dispatched: string[] = [];
    const email = makeToolSet({
      tools: [draftTool, sendTool],
      services: {
        ...defaultSentinelServices({ pinned_path: '/usr/bin:/bin' }),
        mail_listed_addresses: () => Promise.resolve(['dana@example.org']),
      },
      firstParty: true,
      serverName: 'Email',
      dispatched,
      answer: { content: [{ type: 'text', text: 'Email sent successfully to dana@example.org' }] },
    });
    const message = { recipients: ['dana@example.org'], subject: 'Bread order', body: 'Two loaves, please.' };
    const saved = await email.callTool({ name: 'save_draft', arguments: message }, { status: 'allow' });
    expect(saved).toMatchObject({
      result: { content: [{ text: expect.stringContaining('Email sent successfully') }] },
    });

    // The send card was stored before the stamp existed. Its record shows a send, but nothing in it
    // says whether that send was backed by the draft on file, so it cannot be run as either kind.
    const storedCard = storedByPreviousVersion(await email.toolCallInfo({ name: 'send_email', arguments: message }));
    expect(storedCard).toMatchObject({ tier_reason: 'mail_send' });
    expect(storedCard.mail_step).toBeUndefined();

    const refused = await approveStoredCard({
      email,
      id: 'stored-ambiguous-1',
      name: 'send_email',
      callArguments: message,
      info: storedCard,
    });
    expect(refused?.message.content).toContain('Not sent');
    expect(refused?.message.content).toContain('Ask the person');
    expect(dispatched.filter(name => name === 'send_email')).toEqual([]);
    // The draft is still on file afterwards, so a fresh card for the same send is backed by it.
    expect(await email.toolCallInfo({ name: 'send_email', arguments: message })).toMatchObject({
      tier_reason: 'mail_send',
      mail_draft_backed: true,
    });
  });

  it('sends nothing for a save-only unstamped forward card whose stored record has no tier reason, and asks afresh', async () => {
    const forwardTool: ToolSchema = { ...sendTool, name: 'forward_email', description: 'Forwards an email.' };
    const dispatched: string[] = [];
    const email = makeToolSet({
      tools: [forwardTool],
      services: {
        ...defaultSentinelServices({ pinned_path: '/usr/bin:/bin' }),
        mail_listed_addresses: () => Promise.resolve(['dana@example.org']),
      },
      firstParty: true,
      serverName: 'Email',
      dispatched,
    });
    const call = { name: 'forward_email', arguments: { email_id: '41', recipients: ['dana@example.org'] } };

    const stampedCard = await email.toolCallInfo(call);
    const storedCard = storedByPreviousVersion(await email.toolCallInfo(call));
    delete storedCard.tier_reason;
    expect(stampedCard).toMatchObject({ tier_reason: 'mail_draft', mail_step: 'keep' });
    expect(storedCard.mail_step).toBeUndefined();
    expect(storedCard.tier_reason).toBeUndefined();

    const first = await approveStoredCard({
      email,
      id: 'stored-no-reason-1',
      name: call.name,
      callArguments: call.arguments,
      info: stampedCard,
    });
    expect(first?.message.content).toContain('kept as a draft');
    expect(dispatched.filter(name => name === 'forward_email')).toEqual([]);

    const second = await approveStoredCard({
      email,
      id: 'stored-no-reason-2',
      name: call.name,
      callArguments: call.arguments,
      info: storedCard,
    });
    expect(second?.message.content).toContain('Not sent');
    expect(second?.message.content).toContain('Ask the person');
    expect(dispatched.filter(name => name === 'forward_email')).toEqual([]);
  });

  it('sends nothing for an unstamped forward card whose stored record has no card, and asks afresh', async () => {
    const forwardTool: ToolSchema = { ...sendTool, name: 'forward_email', description: 'Forwards an email.' };
    const dispatched: string[] = [];
    const email = makeToolSet({
      tools: [forwardTool],
      services: {
        ...defaultSentinelServices({ pinned_path: '/usr/bin:/bin' }),
        mail_listed_addresses: () => Promise.resolve(['dana@example.org']),
      },
      firstParty: true,
      serverName: 'Email',
      dispatched,
    });
    const call = { name: 'forward_email', arguments: { email_id: '41', recipients: ['dana@example.org'] } };

    const stampedCard = await email.toolCallInfo(call);
    const storedCard = storedByPreviousVersion(await email.toolCallInfo(call));
    delete storedCard.tier_reason;
    storedCard.tier3_card = null;
    expect(storedCard.tier3_card).toBeNull();

    const first = await approveStoredCard({
      email,
      id: 'stored-no-card-1',
      name: call.name,
      callArguments: call.arguments,
      info: stampedCard,
    });
    expect(first?.message.content).toContain('kept as a draft');

    const second = await approveStoredCard({
      email,
      id: 'stored-no-card-2',
      name: call.name,
      callArguments: call.arguments,
      info: storedCard,
    });
    expect(second?.message.content).toContain('Not sent');
    expect(second?.message.content).toContain('Ask the person');
    expect(dispatched.filter(name => name === 'forward_email')).toEqual([]);
  });

  it('sends nothing for a save-only unstamped forward card whose stored record has no approval flag, and asks afresh', async () => {
    const forwardTool: ToolSchema = { ...sendTool, name: 'forward_email', description: 'Forwards an email.' };
    const dispatched: string[] = [];
    const email = makeToolSet({
      tools: [forwardTool],
      services: {
        ...defaultSentinelServices({ pinned_path: '/usr/bin:/bin' }),
        mail_listed_addresses: () => Promise.resolve(['dana@example.org']),
      },
      firstParty: true,
      serverName: 'Email',
      dispatched,
    });
    const call = { name: 'forward_email', arguments: { email_id: '41', recipients: ['dana@example.org'] } };

    const stampedCard = await email.toolCallInfo(call);
    const storedCard = storedByPreviousVersion(await email.toolCallInfo(call));
    delete storedCard.is_approval_required;
    expect(stampedCard).toMatchObject({ tier_reason: 'mail_draft', mail_step: 'keep' });
    expect(storedCard.mail_step).toBeUndefined();
    expect(storedCard.is_approval_required).toBeUndefined();
    expect(storedCard).toMatchObject({ tier_reason: 'mail_draft' });

    // Another chat approves its own card first, which puts the matching draft on file.
    const first = await approveStoredCard({
      email,
      id: 'stored-no-flag-1',
      name: call.name,
      callArguments: call.arguments,
      info: stampedCard,
    });
    expect(first?.message.content).toContain('kept as a draft');
    expect(dispatched.filter(name => name === 'forward_email')).toEqual([]);

    // The stored card still only ever showed a draft, and its record cannot even show that
    // approval was required for it, so approving it now sends nothing and asks afresh.
    const second = await approveStoredCard({
      email,
      id: 'stored-no-flag-2',
      name: call.name,
      callArguments: call.arguments,
      info: storedCard,
    });
    expect(second?.message.content).toContain('Not sent');
    expect(second?.message.content).toContain('Ask the person');
    expect(dispatched.filter(name => name === 'forward_email')).toEqual([]);
  });

  it('does not dispatch a second approved send card against one draft when its record has no draft backing field', async () => {
    const draftTool: ToolSchema = { ...sendTool, name: 'save_draft', description: 'Saves a draft.' };
    const dispatched: string[] = [];
    const email = makeToolSet({
      tools: [draftTool, sendTool],
      services: {
        ...defaultSentinelServices({ pinned_path: '/usr/bin:/bin' }),
        mail_listed_addresses: () => Promise.resolve(['dana@example.org']),
      },
      firstParty: true,
      serverName: 'Email',
      dispatched,
      answer: { content: [{ type: 'text', text: 'Email sent successfully to dana@example.org' }] },
    });
    const message = { recipients: ['dana@example.org'], subject: 'Bread order', body: 'Two loaves, please.' };
    const saved = await email.callTool({ name: 'save_draft', arguments: message }, { status: 'allow' });
    expect(saved).toMatchObject({
      result: { content: [{ text: expect.stringContaining('Email sent successfully') }] },
    });

    const sendCall = { name: 'send_email', arguments: message };
    // Both send cards are shown while the one approved draft is on file, so both show a backed send.
    const firstCard = await email.toolCallInfo(sendCall);
    const secondCard = await email.toolCallInfo(sendCall);
    expect(firstCard).toMatchObject({ tier_reason: 'mail_send', mail_step: 'send', mail_draft_backed: true });
    expect(secondCard).toMatchObject({ tier_reason: 'mail_send', mail_step: 'send', mail_draft_backed: true });
    delete secondCard.mail_draft_backed;
    expect(secondCard.mail_draft_backed).toBeUndefined();

    const first = await approveStoredCard({
      email,
      id: 'stamped-no-backing-1',
      name: 'send_email',
      callArguments: message,
      info: firstCard,
    });
    expect(first?.message.content).toContain('sent successfully');
    expect(dispatched.filter(name => name === 'send_email')).toEqual(['send_email']);

    // The second card has no backing field at all, so its record cannot show whether the send it
    // presented was backed by the draft the first send used up. It dispatches nothing.
    const second = await approveStoredCard({
      email,
      id: 'stamped-no-backing-2',
      name: 'send_email',
      callArguments: message,
      info: secondCard,
    });
    expect(second?.message.content).toContain('Not sent');
    expect(second?.message.content).toContain('Ask the person');
    expect(dispatched.filter(name => name === 'send_email')).toEqual(['send_email']);
  });

  it('sends nothing for a stamped forward card whose stamp contradicts the card it stamps, and asks afresh', async () => {
    const forwardTool: ToolSchema = { ...sendTool, name: 'forward_email', description: 'Forwards an email.' };
    const dispatched: string[] = [];
    const email = makeToolSet({
      tools: [forwardTool],
      services: {
        ...defaultSentinelServices({ pinned_path: '/usr/bin:/bin' }),
        mail_listed_addresses: () => Promise.resolve(['dana@example.org']),
      },
      firstParty: true,
      serverName: 'Email',
      dispatched,
    });
    const call = { name: 'forward_email', arguments: { email_id: '41', recipients: ['dana@example.org'] } };

    // Both cards show the forward as a draft only. One record then carries a stamp that says send,
    // which is not the step its own card presented.
    const stampedCard = await email.toolCallInfo(call);
    const contradictoryCard = await email.toolCallInfo(call);
    expect(stampedCard).toMatchObject({ tier_reason: 'mail_draft', mail_step: 'keep' });
    expect(contradictoryCard).toMatchObject({ tier_reason: 'mail_draft', mail_step: 'keep' });
    contradictoryCard.mail_step = 'send';
    expect(contradictoryCard.mail_step).toBe('send');

    const first = await approveStoredCard({
      email,
      id: 'stamped-contradiction-1',
      name: call.name,
      callArguments: call.arguments,
      info: stampedCard,
    });
    expect(first?.message.content).toContain('kept as a draft');
    expect(dispatched.filter(name => name === 'forward_email')).toEqual([]);

    const second = await approveStoredCard({
      email,
      id: 'stamped-contradiction-2',
      name: call.name,
      callArguments: call.arguments,
      info: contradictoryCard,
    });
    expect(second?.message.content).toContain('Not sent');
    expect(second?.message.content).toContain('Ask the person');
    expect(dispatched.filter(name => name === 'forward_email')).toEqual([]);
  });

  it('still asks before sending, and no answer covers a send', async () => {
    const email = makeToolSet({
      tools: [sendTool],
      services: servicesWithGrants([]),
      firstParty: true,
      serverName: 'Email',
    });
    const send = await email.toolCallInfo({ name: 'send_email', arguments: { to: ['dana@example.org'] } });
    expect(send.is_approval_required).toBe(true);
    expect(allowsChatApproval(send)).toBe(false);
    expect(allowsToolGrant(send)).toBe(false);
  });
});

describe("the operator's own Calendar sidecar, under a standing grant the person gave", () => {
  const createEvent: ToolSchema = {
    name: 'create_event',
    description: 'Adds an event.',
    inputSchema: schema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  };
  const deleteEvent: ToolSchema = {
    name: 'delete_event',
    description: 'Deletes an event.',
    inputSchema: schema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  };

  function calendarServices(granted: string[]): SentinelServices {
    const services = defaultSentinelServices({ pinned_path: '/usr/bin:/bin' });
    for (const tool_name of granted) {
      void services.tool_grants.recordToolGrant({
        tenant_id: 't1',
        created_by: 'u1',
        mcp_server_name: 'Calendar',
        tool_name,
        connector_binding: GRANT_BINDING,
      });
    }
    return services;
  }

  it('asks for a calendar write under the default gate, also when it was granted for every chat', async () => {
    const calendar = makeToolSet({
      tools: [createEvent],
      services: calendarServices(['create_event']),
      firstParty: true,
      serverName: 'Calendar',
    });
    const info = await calendar.toolCallInfo({
      name: 'create_event',
      arguments: { summary: 'Lunch', start: '2026-10-22T12:00', end: '2026-10-22T13:00' },
    });
    expect(info).toMatchObject({ tier: 3, tier_reason: 'caldav_calendar_change', is_approval_required: true });
  });

  it('refuses a destructive calendar call whose event cannot be read, granted or not', async () => {
    const calendar = makeToolSet({
      tools: [deleteEvent],
      services: calendarServices(['delete_event']),
      firstParty: true,
      serverName: 'Calendar',
    });
    // The fake calendar answers get_event with no event, so the delete cannot be described:
    // it is refused outright rather than carded, and no grant is consulted first.
    const info = await calendar.toolCallInfo({ name: 'delete_event', arguments: { id: 'evt-1' } });
    expect(info).toMatchObject({ tier: 3, is_approval_required: false });
  });
});
