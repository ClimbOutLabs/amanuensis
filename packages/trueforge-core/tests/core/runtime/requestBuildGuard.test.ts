import type { AgentCapability } from '../../../src/core/capabilities/AgentCapability';
import type {
  AgentContextProcessorOutput,
  AgentThreadExecutionContext,
} from '../../../src/core/capabilities/AgentContextProcessor';
import { EventType, newEventId } from '../../../src/core/events/schema';
import type { ILLM } from '../../../src/core/llm/ILLM';
import type { ExtendedChatCompletionChunk, RawAssistantMessageWithUsage } from '../../../src/core/llm/LLMTypes';
import { getEmptyUsage } from '../../../src/core/llm/LLMTypes';
import type { ModelParams } from '../../../src/core/runtime/AgentDefinition';
import { AgentThread } from '../../../src/core/runtime/AgentThread';
import type {
  AgentThreadEvent,
  ContextMessage,
  InternalThreadDoneEvent,
} from '../../../src/core/runtime/AgentThread.types';
import { InternalEventType } from '../../../src/core/runtime/AgentThread.types';
import { NOOP_AGENT_TRACING } from '../../../src/core/tracing/NoopAgentTracing';
import { makeSilentLogger } from '../harnessMocks';

// eslint-disable-next-line @typescript-eslint/require-await -- async generator fixture, not awaiting I/O
async function* promptStream(): AsyncGenerator<ExtendedChatCompletionChunk, RawAssistantMessageWithUsage, unknown> {
  yield {
    id: 'chunk-1',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'test-model',
    choices: [{ index: 0, delta: { role: 'assistant', content: 'answer' }, finish_reason: 'stop' }],
  };
  return {
    output: { role: 'assistant', content: 'answer' },
    usage: getEmptyUsage(),
    finish_reason: 'stop',
  };
}

function makeThread(input: {
  context?: ContextMessage[] | undefined;
  modelProperties?: { contextLength: number | undefined } | undefined;
  modelParams?: ModelParams | undefined;
  capabilities?: readonly AgentCapability[] | undefined;
  modelSupportsVision?: boolean | undefined;
}): { thread: AgentThread; create: jest.Mock } {
  const create = jest.fn(promptStream);
  const modelClient: ILLM = { create, createNonStream: jest.fn() };
  const thread = new AgentThread({
    threadId: 'main',
    title: 'Main',
    toolCallMemo: undefined,
    turnToolCallLedger: undefined,
    taskState: undefined,
    isRequestContinuation: undefined,
    tracing: NOOP_AGENT_TRACING,
    logger: makeSilentLogger(),
    definition: {
      modelClient,
      modelId: undefined,
      configuredModels: undefined,
      instruction: 'test',
      toolSets: [],
      modelProperties: input.modelProperties,
      modelParams: input.modelParams,
      ...(input.modelSupportsVision === undefined ? {} : { modelSupportsVision: input.modelSupportsVision }),
    },
    context: input.context ?? [{ role: 'user', content: 'A question.' }],
    // No capabilities by default: no pre-LLM processors, so forced compaction is a
    // no-op and the guard's fail-fast path is deterministic.
    capabilities: input.capabilities ?? [],
  });
  return { thread, create };
}

async function drainEvents(thread: AgentThread, signal: AbortSignal): Promise<AgentThreadEvent[]> {
  const events: AgentThreadEvent[] = [];
  for await (const event of thread.execute({ signal })) {
    events.push(event);
  }
  return events;
}

function doneEvent(events: readonly AgentThreadEvent[]): InternalThreadDoneEvent | undefined {
  return events.find((event): event is InternalThreadDoneEvent => event.type === InternalEventType.AGENT_DONE);
}

function expectErrorDone(events: readonly AgentThreadEvent[]): InternalThreadDoneEvent & { status: 'error' } {
  const done = doneEvent(events);
  if (done?.status !== 'error') {
    throw new Error(`Expected an error done event, got status ${String(done?.status)}`);
  }
  return done;
}

describe('request assembly pre-flight guard', () => {
  it('fails fast before the synchronous transform on a giant context', async () => {
    const oversized = 'x'.repeat(4_000_001);
    const { thread, create } = makeThread({
      context: [{ role: 'user', content: oversized }],
    });
    const events = await drainEvents(thread, new AbortController().signal);

    // The request is never assembled and never sent: the guard fires before
    // transformToLLMRequest does its synchronous work.
    expect(create).not.toHaveBeenCalled();
    const done = expectErrorDone(events);
    expect(done.handoff_cause).toBe('fatal_error');
    // The chat gets plain words; the size and the ceiling go to the log.
    expect(done.error).toBe('The chat is too long for this model. Start a new chat or use a different model.');
  });

  it('lets a normal context through to the model', async () => {
    const { thread, create } = makeThread({});
    const events = await drainEvents(thread, new AbortController().signal);

    expect(create).toHaveBeenCalledTimes(1);
    expect(doneEvent(events)?.status).toBe('done');
  });
});

/**
 * Test capability that replaces the context with a tiny summary when the host
 * forces a compaction pass (execution.forceCompaction). Ignores the normal
 * pre-LLM pass.
 */
// eslint-disable-next-line @typescript-eslint/require-await -- async generator fixture, not awaiting I/O
async function* shrinkOnForcedCompaction(
  execution: Readonly<AgentThreadExecutionContext>,
): AsyncGenerator<AgentContextProcessorOutput, void, unknown> {
  if (execution.forceCompaction !== true) {
    return;
  }
  yield {
    type: EventType.AGENT_CONTEXT_OVERWRITE,
    id: newEventId(),
    created_at: new Date().toISOString(),
    reason: 'compaction',
    context: [{ role: 'user', content: 'Short.' }],
    current_context_usage: { prompt_tokens: 10, completion_tokens: 0 },
    usage: getEmptyUsage(),
  };
}

const forcedShrinkCapability: AgentCapability = {
  preLLMProcessors: [{ processPreLLM: shrinkOnForcedCompaction }],
};

/**
 * Test capability that compacts once during the normal pre-LLM pass (context
 * shrinks but stays over the token limit) and records any forced pass the host
 * asks for afterwards. Lets the test assert no second compaction is forced.
 */
function makeNormalCompactionCapability(onForced: () => void): AgentCapability {
  // eslint-disable-next-line @typescript-eslint/require-await -- async generator fixture, not awaiting I/O
  async function* compactOnce(
    execution: Readonly<AgentThreadExecutionContext>,
  ): AsyncGenerator<AgentContextProcessorOutput, void, unknown> {
    if (execution.forceCompaction === true) {
      onForced();
      return;
    }
    yield {
      type: EventType.AGENT_CONTEXT_OVERWRITE,
      id: newEventId(),
      created_at: new Date().toISOString(),
      reason: 'compaction',
      context: [{ role: 'user', content: 'x'.repeat(15_000) }],
      current_context_usage: { prompt_tokens: 3750, completion_tokens: 0 },
      usage: getEmptyUsage(),
    };
    yield {
      type: EventType.AGENT_CONTEXT_COMPACTION,
      id: newEventId(),
      created_at: new Date().toISOString(),
      mode: 'conversation',
      tokens_before: 5000,
      tokens_after: 3750,
      summary_chars: 0,
      outcome: 'applied',
    };
  }
  return { preLLMProcessors: [{ processPreLLM: compactOnce }] };
}

describe('token-based pre-flight guard', () => {
  // 20_000 chars of text estimates to ~5_000 tokens: over a 4_096-token limit
  // with the 512-token margin, but far under the 4M-character ceiling, so only
  // the token guard fires.
  const OVER_LIMIT_CONTEXT: ContextMessage[] = [{ role: 'user', content: 'x'.repeat(20_000) }];

  it('forces a compaction pass when the estimated request exceeds the model context length', async () => {
    const { thread, create } = makeThread({
      context: OVER_LIMIT_CONTEXT,
      modelProperties: { contextLength: 4096 },
      capabilities: [forcedShrinkCapability],
    });
    const events = await drainEvents(thread, new AbortController().signal);

    // The forced compaction shrank the context under the limit, so the request
    // was assembled and sent.
    expect(create).toHaveBeenCalledTimes(1);
    expect(doneEvent(events)?.status).toBe('done');
    expect(events.some(event => event.type === EventType.AGENT_CONTEXT_OVERWRITE)).toBe(true);
  });

  it('fails fast with a clear error when the request is still over the limit after compaction', async () => {
    const { thread, create } = makeThread({
      context: OVER_LIMIT_CONTEXT,
      modelProperties: { contextLength: 4096 },
      // No capabilities: forced compaction is a no-op, so the estimate stays over.
    });
    const events = await drainEvents(thread, new AbortController().signal);

    expect(create).not.toHaveBeenCalled();
    const done = expectErrorDone(events);
    expect(done.handoff_cause).toBe('fatal_error');
    expect(done.error).toBe('The chat is too long for this model. Start a new chat or use a different model.');
  });

  it('sends the request untouched when the estimate is under the limit', async () => {
    const { thread, create } = makeThread({
      modelProperties: { contextLength: 128_000 },
    });
    const events = await drainEvents(thread, new AbortController().signal);

    expect(create).toHaveBeenCalledTimes(1);
    expect(doneEvent(events)?.status).toBe('done');
    expect(events.some(event => event.type === EventType.AGENT_CONTEXT_COMPACTION)).toBe(false);
    expect(events.some(event => event.type === EventType.AGENT_CONTEXT_OVERWRITE)).toBe(false);
  });

  it('does not force a second compaction pass when normal pre-LLM processing already compacted', async () => {
    let forcedPasses = 0;
    const { thread, create } = makeThread({
      context: OVER_LIMIT_CONTEXT,
      modelProperties: { contextLength: 4096 },
      capabilities: [
        makeNormalCompactionCapability(() => {
          forcedPasses += 1;
        }),
      ],
    });
    const events = await drainEvents(thread, new AbortController().signal);

    // The normal pass compacted (15_000 chars ~= 3_750 tokens, still over the
    // 4_096 - 512 budget), so the guard skips its forced pass and fails clearly
    // instead of re-summarizing the fresh summary.
    expect(forcedPasses).toBe(0);
    expect(create).not.toHaveBeenCalled();
    const done = expectErrorDone(events);
    expect(done.error).toBe('The chat is too long for this model. Start a new chat or use a different model.');
  });

  it('ignores image base64 payloads when estimating request tokens', async () => {
    // 2MB of base64 image data would read as ~500k tokens under the old
    // JSON.stringify estimate and force a bogus compaction; text-only
    // estimation counts just the caption.
    const imageMessage: ContextMessage = {
      role: 'user',
      content: [
        { type: 'text', text: 'Describe this image.' },
        {
          type: 'image_url',
          image_url: { url: `data:image/png;base64,${'A'.repeat(2_000_000)}` },
        },
      ],
    };
    const { thread, create } = makeThread({
      context: [imageMessage],
      modelProperties: { contextLength: 128_000 },
    });
    const events = await drainEvents(thread, new AbortController().signal);

    expect(create).toHaveBeenCalledTimes(1);
    expect(doneEvent(events)?.status).toBe('done');
  });

  const THREE_PICTURES: ContextMessage = {
    role: 'user',
    content: [
      { type: 'text', text: 'Compare these.' },
      ...[1, 2, 3].map(() => ({
        type: 'image_url' as const,
        image_url: { url: 'data:image/png;base64,AAAA' },
      })),
    ],
  };

  it('counts each picture for a model that reads pictures', async () => {
    // Three pictures count as 4,500 tokens: over a 4,096-token model on their own.
    const { thread, create } = makeThread({
      context: [THREE_PICTURES],
      modelProperties: { contextLength: 4096 },
      modelSupportsVision: true,
    });
    const events = await drainEvents(thread, new AbortController().signal);

    expect(create).not.toHaveBeenCalled();
    expect(expectErrorDone(events).error).toBe(
      'The chat is too long for this model. Start a new chat or use a different model.',
    );
  });

  it('does not count pictures for a model that is sent text in their place', async () => {
    const { thread, create } = makeThread({
      context: [THREE_PICTURES],
      modelProperties: { contextLength: 4096 },
      modelSupportsVision: false,
    });
    const events = await drainEvents(thread, new AbortController().signal);

    expect(create).toHaveBeenCalledTimes(1);
    expect(doneEvent(events)?.status).toBe('done');
  });

  it('counts text that is added to one request and never saved', async () => {
    // The chat itself is tiny; the added block alone is about 5,000 tokens.
    const addsLongBlock: AgentCapability = {
      preLLMEphemeralProcessors: [
        {
          processPreLLMEphemeral: messages => [{ role: 'system', content: 'm'.repeat(20_000) }, ...messages],
        },
      ],
    };
    const { thread, create } = makeThread({
      modelProperties: { contextLength: 4096 },
      capabilities: [addsLongBlock],
    });
    const events = await drainEvents(thread, new AbortController().signal);

    expect(create).not.toHaveBeenCalled();
    expect(expectErrorDone(events).error).toBe(
      'The chat is too long for this model. Start a new chat or use a different model.',
    );
  });

  it('does not count a saved message twice when it comes back as a copy', async () => {
    // About 1,850 tokens for the message. Counted once the request is about 3,485 tokens,
    // under the 4,096-token model's 3,584-token budget (context length minus the 512-token
    // safety margin). Counted twice it would be about 5,335 tokens and clearly over that budget.
    // About 99 tokens of headroom remain; if prompt growth pushes this over, adjust this fixture
    // message length rather than the guard or its margin.
    const returnsCopies: AgentCapability = {
      preLLMEphemeralProcessors: [{ processPreLLMEphemeral: messages => messages.map(message => ({ ...message })) }],
    };
    const { thread, create } = makeThread({
      context: [{ role: 'user', content: 'x'.repeat(7_400) }],
      modelProperties: { contextLength: 4096 },
      capabilities: [returnsCopies],
    });
    const events = await drainEvents(thread, new AbortController().signal);

    expect(create).toHaveBeenCalledTimes(1);
    expect(doneEvent(events)?.status).toBe('done');
  });
});
