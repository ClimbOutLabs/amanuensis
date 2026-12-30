/**
 * The per-turn budget for reads the owner's connector read grant covers. Granted reads draw on
 * their own budget (MAX_GRANTED_READ_CALLS_PER_TURN) and never on the write cap; ungranted outside
 * actions keep the write cap exactly, counted separately even when the two interleave in one reply.
 * The tool shapes are the ones the classifier stamps: a granted read is tier 1 with the grant's
 * reason, an ungranted read on the same connector is a tier 3 call.
 */
import type { ITurnResourceResolver } from '../../src/agent-session/ITurnResourceResolver';
import { MAIN_THREAD_ID } from '../../src/agent-session/models/TurnRecord';
import { EventType } from '../../src/agent-session/schemas/events';
import { Sessions } from '../../src/agent-session/Sessions';
import { InMemorySessionStore } from '../../src/agent-session/store/InMemorySessionStore';
import type { ExtendedChatCompletionChunk, RawAssistantMessageWithUsage } from '../../src/core/llm/LLMTypes';
import { getEmptyUsage } from '../../src/core/llm/LLMTypes';
import { MAX_GRANTED_READ_CALLS_PER_TURN, MAX_WRITE_CALLS_PER_TURN } from '../../src/core/mcp/executeToolCalls';
import type { ToolSource } from '../../src/core/mcp/IMCPServer';
import { toolResultResponse } from '../../src/core/mcp/IMCPServer';
import { ToolSet } from '../../src/core/mcp/ToolSet';
import { createSentinelHostContext, defaultSentinelServices } from '../../src/core/permissions';
import { CONNECTOR_READ_GRANT_REASON } from '../../src/core/permissions/connectorReadGrants';
import { GRANTED_READ_CAP_STOP_MESSAGE, WRITE_CAP_STOP_MESSAGE } from '../../src/core/runtime/replyActionChecks';
import { makeAgentSpec, makeMockILLM, makeTestResolver, mintTestTurnId } from './testHelpers';

// Guard tests run longer replies than the production step budget, and so would stop at it before the
// guard under test can fire. The budget itself is covered by replyStepBudget.test.ts at production values.
const RAISED_REPLY_STEP_BUDGET = { main: 1000, sub: 1000 };

const OWNER = { subject_id: 'user-1', subject_type: 'user' as const, subject_display_name: 'user-1' };

function toolCallStream(
  id: string,
  call: { name: string; args: string },
): AsyncGenerator<ExtendedChatCompletionChunk, RawAssistantMessageWithUsage, unknown> {
  const calls = [{ id, type: 'function' as const, function: { name: call.name, arguments: call.args } }];
  return (async function* () {
    yield {
      id: `chunk-${id}`,
      object: 'chat.completion.chunk',
      created: 0,
      model: 'test-model',
      choices: [
        {
          index: 0,
          delta: { role: 'assistant', tool_calls: calls.map((toolCall, index) => ({ index, ...toolCall })) },
          finish_reason: 'tool_calls',
        },
      ],
    };
    return {
      output: { role: 'assistant', content: null, tool_calls: calls },
      usage: getEmptyUsage(),
      finish_reason: 'tool_calls',
    };
  })();
}

function textStream(text: string): AsyncGenerator<ExtendedChatCompletionChunk, RawAssistantMessageWithUsage, unknown> {
  return (async function* () {
    yield {
      id: 'chunk-text',
      object: 'chat.completion.chunk',
      created: 0,
      model: 'test-model',
      choices: [{ index: 0, delta: { role: 'assistant', content: text }, finish_reason: 'stop' }],
    };
    return { output: { role: 'assistant', content: text }, usage: getEmptyUsage(), finish_reason: 'stop' };
  })();
}

type Reply = { id: string; name: string; args: string } | { text: string };

function readReply(index: number): Reply {
  return { id: `read-${index}`, name: 'get_transactions', args: JSON.stringify({ window: `window-${index}` }) };
}

function sendReply(index: number): Reply {
  return { id: `send-${index}`, name: 'send_note', args: JSON.stringify({ body: `Note ${index}` }) };
}

function scriptedModel(script: Reply[]) {
  const create = jest.fn();
  for (const reply of script) {
    create.mockImplementationOnce(() => ('text' in reply ? textStream(reply.text) : toolCallStream(reply.id, reply)));
  }
  create.mockImplementation(() => textStream('Finished.'));
  return create;
}

async function setup({ granted, script }: { granted: boolean; script: Reply[] }) {
  const callTool = jest.fn((params: { name: string }) =>
    Promise.resolve(
      toolResultResponse({ text: params.name === 'get_transactions' ? 'one page of transactions' : 'sent' }),
    ),
  );
  const source: ToolSource = {
    name: 'plaid',
    id: 'plaid',
    listTools: () =>
      Promise.resolve({
        result: {
          tools: [
            {
              name: 'get_transactions',
              description: 'Read transactions',
              inputSchema: { type: 'object' as const, properties: {} },
              preload: true,
            },
            {
              name: 'send_note',
              description: 'Send a note',
              inputSchema: { type: 'object' as const, properties: {} },
              preload: true,
            },
          ],
        },
        wasInitialized: undefined,
      }),
    callTool,
    toolCallInfo: params =>
      Promise.resolve(
        params.name === 'get_transactions'
          ? {
              type: 'mcp',
              mcp_server_id: 'plaid',
              mcp_server_name: 'plaid',
              original_tool_name: params.name,
              is_approval_required: false,
              read_only_hint: true,
              // The shape the classifier stamps for a read the owner's grant covers, and the shape
              // of the same read with no grant standing: tier 3, where the write cap counts it.
              ...(granted ? { tier: 1 as const, tier_reason: CONNECTOR_READ_GRANT_REASON } : { tier: 3 as const }),
            }
          : {
              type: 'mcp',
              mcp_server_id: 'plaid',
              mcp_server_name: 'plaid',
              original_tool_name: params.name,
              is_approval_required: false,
              tier: 3 as const,
            },
      ),
  };
  const create = scriptedModel(script);
  const sentinelServices = defaultSentinelServices({ pinned_path: '/usr/bin:/bin' });
  const base = makeTestResolver({ modelClient: makeMockILLM({ create }) });
  const resolver: ITurnResourceResolver = {
    get logger() {
      return base.logger;
    },
    get webSearchTurn() {
      return base.webSearchTurn;
    },
    createTracing: () => base.createTracing(),
    resolveAgentSpec: input => base.resolveAgentSpec(input),
    resolveSandbox: input => base.resolveSandbox(input),
    resolveAgentDefinition: async input => {
      const resolved = await base.resolveAgentDefinition(input);
      const toolSet = new ToolSet({
        source,
        selectors: { enableTools: ['@all'], disableTools: [], preloadTools: [], requireApprovalForTools: undefined },
        preload: true,
        sentinel: createSentinelHostContext({
          tenant_id: input.tenant_id,
          created_by: input.created_by,
          conversation_id: input.session_id,
          services: input.sentinel_services,
        }),
      });
      return {
        ...resolved,
        definition: { ...resolved.definition, stepBudget: RAISED_REPLY_STEP_BUDGET },
        extraCapabilities: [
          ...(resolved.extraCapabilities ?? []),
          {
            systemToolSets: [toolSet],
            preSendProcessors: undefined,
            preLLMProcessors: undefined,
            preLLMEphemeralProcessors: undefined,
            postToolCallProcessors: undefined,
            toolResponseProcessors: undefined,
            instructionBuilders: undefined,
          },
        ],
      };
    },
    close: () => base.close(),
  };
  const store = new InMemorySessionStore();
  return { store, sentinelServices, resolver, callTool, create };
}

type Fixture = Awaited<ReturnType<typeof setup>>;

async function runTurn(fixture: Fixture) {
  const session = await new Sessions({
    sessionStore: fixture.store,
    sentinelServices: fixture.sentinelServices,
  }).create({
    tenant_id: 't',
    session_id: 'spend-chat',
    external_id: 'spend-chat-1',
    created_by_subject: OWNER,
    // A high iteration limit, like the raised step budget above: the budget under test, not the
    // reply's step limits, is what may stop these runs.
    agent: { type: 'inline', spec: makeAgentSpec({ config: { iteration_limit: 1000 } }) },
  });
  const handle = await session.createTurn({
    turn_id: mintTestTurnId(),
    input: [{ type: EventType.USER_MESSAGE, content: 'Add up this year of spending' }],
    signal: new AbortController().signal,
    resolver: fixture.resolver,
  });
  for await (const event of handle.stream()) {
    void event;
  }
  return await fixture.store.getTurn({ session_id: 'spend-chat', turn_id: handle.id });
}

function callsTo(fixture: Fixture, toolName: string): number {
  return fixture.callTool.mock.calls.filter(call => call[0].name === toolName).length;
}

describe('the per-turn granted-read budget in a full session', () => {
  it('runs more granted reads than the write cap allows, on their own count', async () => {
    const script: Reply[] = Array.from({ length: MAX_WRITE_CALLS_PER_TURN + 3 }, (_, index) => readReply(index));
    script.push({ text: 'Here is the total.' });
    const fixture = await setup({ granted: true, script });
    const turn = await runTurn(fixture);

    expect(callsTo(fixture, 'get_transactions')).toBe(MAX_WRITE_CALLS_PER_TURN + 3);
    expect(turn?.state.status).not.toBe('error');
    const memo = turn?.snapshot.threads[MAIN_THREAD_ID]?.tool_call_memo;
    expect(memo?.granted_read_calls_this_turn).toBe(MAX_WRITE_CALLS_PER_TURN + 3);
    expect(memo?.write_calls_this_turn).toBe(0);
  });

  it('stops the same reads at the write cap when no grant covers them', async () => {
    const script: Reply[] = Array.from({ length: MAX_WRITE_CALLS_PER_TURN + 3 }, (_, index) => readReply(index));
    script.push({ text: 'Here is the total.' });
    const fixture = await setup({ granted: false, script });
    const turn = await runTurn(fixture);

    expect(callsTo(fixture, 'get_transactions')).toBe(MAX_WRITE_CALLS_PER_TURN);
    expect(turn?.state).toMatchObject({ status: 'error', message: WRITE_CAP_STOP_MESSAGE });
  });

  it('counts ungranted outside actions on their own cap while granted reads run beside them', async () => {
    const script: Reply[] = [];
    for (let index = 0; index < MAX_WRITE_CALLS_PER_TURN + 1; index += 1) {
      script.push(readReply(index), sendReply(index));
    }
    script.push({ text: 'Done.' });
    const fixture = await setup({ granted: true, script });
    const turn = await runTurn(fixture);

    // Every read ran, including the one after the fifth send; the sixth send is the one that stops.
    expect(callsTo(fixture, 'get_transactions')).toBe(MAX_WRITE_CALLS_PER_TURN + 1);
    expect(callsTo(fixture, 'send_note')).toBe(MAX_WRITE_CALLS_PER_TURN);
    expect(turn?.state).toMatchObject({ status: 'error', message: WRITE_CAP_STOP_MESSAGE });
    const memo = turn?.snapshot.threads[MAIN_THREAD_ID]?.tool_call_memo;
    expect(memo?.granted_read_calls_this_turn).toBe(MAX_WRITE_CALLS_PER_TURN + 1);
    expect(memo?.write_calls_this_turn).toBe(MAX_WRITE_CALLS_PER_TURN);
  });

  it('stops further granted reads at the budget with its own message', async () => {
    const script: Reply[] = Array.from({ length: MAX_GRANTED_READ_CALLS_PER_TURN + 1 }, (_, index) => readReply(index));
    script.push({ text: 'Here is the total.' });
    const fixture = await setup({ granted: true, script });
    const turn = await runTurn(fixture);

    expect(callsTo(fixture, 'get_transactions')).toBe(MAX_GRANTED_READ_CALLS_PER_TURN);
    expect(turn?.state).toMatchObject({ status: 'error', message: GRANTED_READ_CAP_STOP_MESSAGE });
    const memo = turn?.snapshot.threads[MAIN_THREAD_ID]?.tool_call_memo;
    expect(memo?.granted_read_calls_this_turn).toBe(MAX_GRANTED_READ_CALLS_PER_TURN);
    expect(memo?.write_calls_this_turn).toBe(0);
  });
});
