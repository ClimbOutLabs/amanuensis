/**
 * Host context at the provider serialization boundary. A temporal grounding investigation
 * verified by hand, once, that the per-reply host context (the current-date block and the
 * recall block) survives conversion and provider serialization into the HTTP request body.
 * This test makes that delivery a permanent gate: it drives a real AgentThread turn through
 * a real VercelAILLM streaming call for a Token Factory shaped provider, with the fetch at
 * the adapter seat stubbed to capture the request and return a canned streamed reply.
 *
 * Assertions are semantic, on the parsed body's messages array, never on a snapshot: the
 * first message is the static instruction, the merged host-context user message sits
 * immediately before the person's message with its parts in order (current date, recall
 * block, closing line), and the person's message follows unchanged, byte for byte.
 */
import type { ChatCompletionMessageParam } from 'openai/resources/chat';
import type { AgentCapability } from '../../../src/core/capabilities/AgentCapability';
import { VercelAILLM } from '../../../src/core/llm/VercelAILLM';
import { AgentThread } from '../../../src/core/runtime/AgentThread';
import { personMessageIndex } from '../../../src/core/runtime/contextUtils';
import { NOOP_AGENT_TRACING } from '../../../src/core/tracing/NoopAgentTracing';
import { makeSilentLogger } from '../harnessMocks';

// Model HTTP rides the configured outbound fetch in production (util/outboundFetch);
// in these suites it delegates to the global fetch the tests stub.
jest.mock('../../../src/core/util/outboundFetch', () => {
  const actual = jest.requireActual<typeof import('../../../src/core/util/outboundFetch')>(
    '../../../src/core/util/outboundFetch',
  );
  return {
    ...actual,
    modelOutboundFetch: (input: string | URL | Request, init?: RequestInit): Promise<Response> =>
      globalThis.fetch(input, init),
  };
});

const STATIC_INSTRUCTION = 'Always answer in plain, brief sentences.';
const PERSON_MESSAGE = 'Please book my dentist appointment for next Tuesday morning.';
const RECALL_FACT = "The person's dentist is Dr. Alvarez at the Pine Street Clinic.";
const TURN_CONTEXT_CLOSING_OPENING = 'That is all the host context for this reply.';

/**
 * A recall block in the shape the memory capability builds: the framing sentence, one
 * recalled item line, and the stats line, wrapped in the aman-memory tags. The capability
 * inserts it as a system message just before the person's message, after the per-reply
 * block, which the fixture processor below mirrors.
 */
const RECALL_BLOCK = [
  '<aman-memory>',
  'This is background about the person from earlier chats. Use it only where it helps with what they ask now.',
  `[2026-12-20, said by the person] ${RECALL_FACT}`,
  '(memory: 1 items; 12 tokens of 2000 budget)',
  '</aman-memory>',
].join('\n');

/** Inserts the recall block the way the production memory processor does: a system message just before the person's message. */
function recallCapability(): AgentCapability {
  return {
    preLLMEphemeralProcessors: [
      {
        processPreLLMEphemeral: (messages: ChatCompletionMessageParam[]) => {
          const index = personMessageIndex(messages);
          if (index === -1) {
            return undefined;
          }
          const next = messages.slice();
          next.splice(index, 0, { role: 'system', content: RECALL_BLOCK });
          return next;
        },
      },
    ],
  };
}

function sseBodyFor(pieces: string[]): string {
  const frame = (delta: Record<string, unknown>, finishReason: 'stop' | null) =>
    `data: ${JSON.stringify({
      id: 'tf-synthetic',
      object: 'chat.completion.chunk',
      created: 0,
      model: 'nvidia/nemotron-3-super-120b-a12b',
      choices: [{ index: 0, delta, finish_reason: finishReason }],
    })}\n\n`;
  const body = [
    frame({ role: 'assistant' }, null),
    ...pieces.map(piece => frame({ content: piece }, null)),
    frame({}, 'stop'),
  ].join('');
  return `${body}data: [DONE]\n\n`;
}

interface CapturedRequest {
  url: string;
  body: string;
}

/** Stubs fetch to capture each request and answer with one canned streamed reply. */
function mockProvider(): { requests: CapturedRequest[] } {
  const requests: CapturedRequest[] = [];
  jest.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const body = typeof init?.body === 'string' ? init.body : '';
    requests.push({ url, body });
    return Promise.resolve(
      new Response(sseBodyFor(['Booked.']), { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    );
  });
  return { requests };
}

function modelClient(): VercelAILLM {
  return new VercelAILLM({
    logger: makeSilentLogger(),
    providerConfig: {
      provider: { type: 'tokenfactory', name: 'tokenfactory' },
      model: { id: 'nvidia/nemotron-3-super-120b-a12b', name: 'nemotron' },
      name: 'tokenfactory',
      baseUrl: 'https://tokenfactory.invalid/v1',
      apiKey: 'not-a-real-key',
      headers: {},
    },
  });
}

/** One real turn: AgentThread builds the request the production way and the real adapter sends it. */
async function runTurn(): Promise<void> {
  const thread = new AgentThread({
    threadId: 'main',
    title: 'Main',
    toolCallMemo: undefined,
    turnToolCallLedger: undefined,
    taskState: undefined,
    isRequestContinuation: undefined,
    tracing: NOOP_AGENT_TRACING,
    logger: makeSilentLogger(),
    capabilities: [recallCapability()],
    definition: {
      modelClient: modelClient(),
      modelId: undefined,
      configuredModels: undefined,
      instruction: STATIC_INSTRUCTION,
      toolSets: [],
      clientTimezone: 'America/Los_Angeles',
    },
    context: [{ role: 'user', content: PERSON_MESSAGE }],
  });
  for await (const _event of thread.execute({ signal: new AbortController().signal })) {
    // Draining is enough; the assertions are on the request that reached the provider.
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

interface WireMessage {
  role: string;
  content: unknown;
}

/** Parses a captured request body and returns its messages, failing loudly on any other shape. */
function wireMessagesOf(body: string): WireMessage[] {
  const parsed: unknown = JSON.parse(body);
  if (!isRecord(parsed) || !Array.isArray(parsed['messages'])) {
    throw new Error('Captured request body has no messages array.');
  }
  const messages: WireMessage[] = [];
  for (const entry of parsed['messages']) {
    if (!isRecord(entry) || typeof entry['role'] !== 'string') {
      throw new Error('Captured request body carries a message with no role.');
    }
    messages.push({ role: entry['role'], content: entry['content'] });
  }
  return messages;
}

/** The text parts of a wire message content, in order; a plain string content is one part. */
function textPartsOf(content: unknown): string[] {
  if (typeof content === 'string') {
    return [content];
  }
  if (!Array.isArray(content)) {
    return [];
  }
  const parts: string[] = [];
  for (const part of content) {
    if (isRecord(part) && part['type'] === 'text' && typeof part['text'] === 'string') {
      parts.push(part['text']);
    }
  }
  return parts;
}

describe('host context in the provider request body', () => {
  beforeEach(() => {
    // Fake only Date, as currentDate.test.ts does: the pinned clock makes the current-date
    // block deterministic, while real timers keep the streamed turn draining.
    jest.useFakeTimers({
      now: new Date('2027-01-07T18:00:00Z'),
      doNotFake: [
        'hrtime',
        'nextTick',
        'performance',
        'queueMicrotask',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'requestIdleCallback',
        'cancelIdleCallback',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
      ],
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('sends the static instruction, then the merged host context, then the person message unchanged', async () => {
    const { requests } = mockProvider();
    await runTurn();

    expect(requests).toHaveLength(1);
    const request = requests[0];
    if (request === undefined) {
      throw new Error('No provider request was captured.');
    }
    expect(request.url).toBe('https://tokenfactory.invalid/v1/chat/completions');

    const messages = wireMessagesOf(request.body);
    expect(messages).toHaveLength(3);

    const instruction = messages[0];
    if (instruction === undefined) {
      throw new Error('Captured request body has no first message.');
    }
    expect(instruction.role).toBe('system');
    const instructionText = textPartsOf(instruction.content).join('\n');
    expect(instructionText).toContain(STATIC_INSTRUCTION);
    expect(instructionText).not.toContain('<current-date>');
    expect(instructionText).not.toContain('<aman-memory>');

    const hostContext = messages[1];
    if (hostContext === undefined) {
      throw new Error('Captured request body has no host-context message.');
    }
    expect(hostContext.role).toBe('user');
    const parts = textPartsOf(hostContext.content);
    const dateIndex = parts.findIndex(part => part.includes('<current-date>'));
    const recallIndex = parts.findIndex(part => part.includes('<aman-memory>'));
    const closingIndex = parts.findIndex(part => part.includes(TURN_CONTEXT_CLOSING_OPENING));
    expect(dateIndex).toBeGreaterThanOrEqual(0);
    expect(recallIndex).toBeGreaterThan(dateIndex);
    expect(closingIndex).toBeGreaterThan(recallIndex);

    const datePart = parts[dateIndex];
    if (datePart === undefined) {
      throw new Error('Host-context message has no current-date part.');
    }
    // 2027-01-07T18:00:00Z is 2027-01-07 10:00 in Los Angeles (UTC-08:00), a Thursday.
    expect(datePart).toContain('<current-date>');
    expect(datePart).toContain("Today's date is 2027-01-07 (Thursday, America/Los_Angeles, UTC-08:00).");
    expect(datePart).toContain('</current-date>');

    const recallPart = parts[recallIndex];
    if (recallPart === undefined) {
      throw new Error('Host-context message has no recall part.');
    }
    expect(recallPart).toContain(RECALL_FACT);
    expect(recallPart).toContain('</aman-memory>');

    const person = messages[2];
    if (person === undefined) {
      throw new Error('Captured request body has no person message.');
    }
    expect(person.role).toBe('user');
    expect(person.content).toBe(PERSON_MESSAGE);
  });
});
