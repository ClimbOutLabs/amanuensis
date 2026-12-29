import type { ILLM, LLMCreateParamsStreaming } from '../../../src/core/llm/ILLM';
import type { ExtendedChatCompletionChunk, RawAssistantMessageWithUsage } from '../../../src/core/llm/LLMTypes';
import { getEmptyUsage } from '../../../src/core/llm/LLMTypes';
import { AgentThread } from '../../../src/core/runtime/AgentThread';
import { ABILITY_BOUNDARIES_PROMPT, WEB_IMAGES_PROMPT } from '../../../src/core/runtime/contextUtils';
import { NOOP_AGENT_TRACING } from '../../../src/core/tracing/NoopAgentTracing';
import '../harnessMocks';
import { hostText, makeSilentLogger, readGuidanceModel } from '../harnessMocks';

// eslint-disable-next-line @typescript-eslint/require-await -- async generator fixture, not awaiting I/O
async function* finalAnswerStream(): AsyncGenerator<
  ExtendedChatCompletionChunk,
  RawAssistantMessageWithUsage,
  unknown
> {
  yield {
    id: 'chunk-1',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'test-model',
    choices: [{ index: 0, delta: { role: 'assistant', content: 'done' }, finish_reason: 'stop' }],
  };
  return { output: { role: 'assistant', content: 'done' }, usage: getEmptyUsage(), finish_reason: 'stop' };
}

describe('AgentThread ability boundaries instruction', () => {
  it('names offered and conditionally deferred tools without naming unoffered meta-tools', () => {
    expect(ABILITY_BOUNDARIES_PROMPT).toContain(
      'The Agent may use only the tools offered to it on this request and, when the deferred-tools guidance is present, the deferred tools that guidance lets it discover and call.',
    );
    expect(ABILITY_BOUNDARIES_PROMPT).toContain(
      'Never claim or promise a capability you cannot perform with those tools.',
    );
    expect(ABILITY_BOUNDARIES_PROMPT).toContain(
      'If asked to generate, edit, or transform images, audio, or video and no available tool does that, say plainly that no such tool is available instead of describing how it would be done.',
    );
    expect(ABILITY_BOUNDARIES_PROMPT).toContain(
      'An attached image can be viewed only when the model supports image input.',
    );
    expect(ABILITY_BOUNDARIES_PROMPT).not.toContain('list_tools');
    expect(ABILITY_BOUNDARIES_PROMPT).not.toContain('get_tool_info');
    expect(ABILITY_BOUNDARIES_PROMPT).not.toContain('only the tools listed in this prompt');
  });

  it('tells the model it has no image, audio, or video tools unless one is listed', async () => {
    const create = jest.fn((_request: LLMCreateParamsStreaming) => finalAnswerStream());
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
      definition: { modelId: undefined, configuredModels: undefined, modelClient, instruction: 'test', toolSets: [] },
      context: [{ role: 'user', content: 'Are you able to generate images?' }],
    });

    for await (const _event of thread.execute({ signal: new AbortController().signal })) {
      // Draining is enough; the assertion is on the request sent to the model.
    }

    const request = create.mock.calls[0]?.[0];
    const systemMessage = request?.messages.find(m => m.role === 'system');
    expect(systemMessage?.content).toContain('<ability-boundaries>');
    expect(systemMessage?.content).toContain(ABILITY_BOUNDARIES_PROMPT.trim());
  });

  it('names no deferred meta-tools in a read-only prompt', async () => {
    const create = jest.fn((_request: LLMCreateParamsStreaming) => finalAnswerStream());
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
        modelId: undefined,
        configuredModels: undefined,
        modelClient,
        instruction: 'test',
        toolSets: [],
        readOnly: true,
      },
      context: [{ role: 'user', content: 'Are you able to generate images?' }],
    });

    for await (const _event of thread.execute({ signal: new AbortController().signal })) {
      // Draining is enough; the assertion is on the request sent to the model.
    }

    const request = create.mock.calls[0]?.[0];
    const system = (request?.messages ?? [])
      .filter(message => message.role === 'system')
      .map(message => String(message.content))
      .join('\n');
    expect(system).toContain(ABILITY_BOUNDARIES_PROMPT.trim());
    expect(system).not.toContain('list_tools');
    expect(system).not.toContain('get_tool_info');
    expect(system).not.toContain('get_current_datetime');
  });

  it('tells the model not to embed decorative images from web pages in its reply', async () => {
    const modelClient = readGuidanceModel('web');
    const thread = new AgentThread({
      threadId: 'main',
      title: 'Main',
      toolCallMemo: undefined,
      turnToolCallLedger: undefined,
      taskState: undefined,
      isRequestContinuation: undefined,
      tracing: NOOP_AGENT_TRACING,
      logger: makeSilentLogger(),
      definition: { modelId: undefined, configuredModels: undefined, modelClient, instruction: 'test', toolSets: [] },
      context: [{ role: 'user', content: 'Check my bills on the web.' }],
    });

    for await (const _event of thread.execute({ signal: new AbortController().signal })) {
      // Draining is enough; the assertion is on the request sent to the model.
    }

    // The web guidance comes back when the model reads it, never in the system prompt.
    const [system] = (modelClient.create.mock.calls[0]?.[0].messages ?? []).filter(m => m.role === 'system');
    expect(system?.content).not.toContain('<web-images>');
    expect(hostText(modelClient.create)).toContain(WEB_IMAGES_PROMPT.trim());
  });
});
