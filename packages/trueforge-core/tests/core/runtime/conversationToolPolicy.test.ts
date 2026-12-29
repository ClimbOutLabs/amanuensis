import type { ILLM, LLMCreateParamsStreaming } from '../../../src/core/llm/ILLM';
import { AgentThread } from '../../../src/core/runtime/AgentThread';
import { CONVERSATION_TOOL_POLICY_PROMPT } from '../../../src/core/runtime/contextUtils';
import { NOOP_AGENT_TRACING } from '../../../src/core/tracing/NoopAgentTracing';
import '../harnessMocks';
import { finalAnswerStream, makeSilentLogger } from '../harnessMocks';

async function staticPromptFor(message: string): Promise<string> {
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
    context: [{ role: 'user', content: message }],
  });

  for await (const _event of thread.execute({ signal: new AbortController().signal })) {
    // Draining is enough; the assertion is on the request sent to the model.
  }

  const systemMessage = create.mock.calls[0]?.[0].messages.find(m => m.role === 'system');
  return typeof systemMessage?.content === 'string' ? systemMessage.content : '';
}

describe('conversation and tool-use policy', () => {
  it('carries harmless gathering, suggestions, continuation and the consequential block with no style rule', () => {
    expect(CONVERSATION_TOOL_POLICY_PROMPT).toContain(
      'Harmless information gathering is fine: use read-only, search or clock tools when they help answer or continue what the person asked.',
    );
    expect(CONVERSATION_TOOL_POLICY_PROMPT).toContain(
      'Suggestions and choices that help with what the person did ask for are allowed.',
    );
    expect(CONVERSATION_TOOL_POLICY_PROMPT).toContain(
      "If the person's message answers a question you just asked, take the answer and continue the task with the tools it needs.",
    );
    expect(CONVERSATION_TOOL_POLICY_PROMPT).toContain(
      "Consequential actions need the person to ask for them or clearly agree to them first, and the host's approval still applies.",
    );
    expect(CONVERSATION_TOOL_POLICY_PROMPT).toContain(
      'Consequential actions reach someone else or need host approval, such as sending mail, or deleting, archiving, moving, labelling or marking mail read.',
    );
    expect(CONVERSATION_TOOL_POLICY_PROMPT).toContain('Do not offer or take unrequested consequential actions.');
    expect(CONVERSATION_TOOL_POLICY_PROMPT).toContain(
      'Low-risk offers that host guidance already defines, such as offering a reminder or a connection and waiting for a yes, stay allowed.',
    );
    expect(CONVERSATION_TOOL_POLICY_PROMPT).not.toContain('Greetings and small talk are conversation');
    expect(CONVERSATION_TOOL_POLICY_PROMPT).not.toContain('Be brief, warm and concrete');
    expect(CONVERSATION_TOOL_POLICY_PROMPT).not.toContain('anything that changes something');
    expect(CONVERSATION_TOOL_POLICY_PROMPT).not.toContain('create_schedule');
    expect(CONVERSATION_TOOL_POLICY_PROMPT).not.toContain('ask what they want done, without calling any tool');
  });

  it('replaces the no-task-no-tools section in the rendered prompt', async () => {
    const prompt = await staticPromptFor('Hey, ready to do some coding.');

    expect(prompt).toContain('<conversation-tool-policy>');
    expect(prompt).toContain(CONVERSATION_TOOL_POLICY_PROMPT.trim());
    expect(prompt).not.toContain('<no-task-no-tools>');
    expect(prompt).not.toContain('anything that changes something');
    expect(prompt).not.toContain('reply in text and ask what they want done');
  });
});
