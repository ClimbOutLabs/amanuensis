import { isCallToolResponseResult } from '../../../src/core/mcp/IMCPServer';
import {
  SANDBOX_FILE_WRITE_TOOLS,
  SANDBOX_READ_TOOL_RESULT_TOOL_NAME,
  SANDBOX_TOOL_DECLARATIONS,
  Sandbox,
} from '../../../src/core/sandbox/Sandbox';
import { SlotSandboxProvider } from '../../../src/core/sandbox/slots/SlotSandboxProvider';
import { NOOP_AGENT_TRACING } from '../../../src/core/tracing/NoopAgentTracing';
import { MAX_BYTES_PER_DOCUMENT } from '../../../src/documents/documentExtraction';
import { makeSilentLogger } from '../harnessMocks';
import type { FakeAgent } from './slots/fakeAgent';
import { fakeWorkspaceAgent, type ShellAnswer } from './slots/fakeWorkspace';

const DUMP_DIR = '/workspace/.aman/tool-results';
const SPILL_PATH = `${DUMP_DIR}/list_items_0.txt`;
const FIXTURE_LINES = [
  'first spilled line',
  'second spilled line',
  'third spilled line',
  'fourth spilled line',
  'fifth spilled line',
];

interface ReadToolResultBody {
  path: string;
  total_lines: number;
  total_chars: number;
  shown_lines: number;
  omitted_lines: number;
  text: string;
}

describe('read_tool_result', () => {
  let agent: FakeAgent | undefined;

  afterEach(async () => {
    await agent?.stop();
    agent = undefined;
  });

  async function slotSandbox(answerShell?: (command: string) => ShellAnswer | undefined): Promise<{
    sandbox: Sandbox;
    files: Map<string, Buffer>;
    commands: string[];
  }> {
    const commands: string[] = [];
    const workspace = fakeWorkspaceAgent([], command => {
      commands.push(command);
      return answerShell?.(command);
    });
    agent = workspace.agent;
    const sandbox = new Sandbox({
      provider: new SlotSandboxProvider({
        socketPaths: [await agent.start()],
        defaultExecTimeoutSeconds: 30,
        treeDiskMb: 100,
        fileMaxBytesForDownload: MAX_BYTES_PER_DOCUMENT,
        logger: makeSilentLogger(),
        sleepMs: undefined,
        gitBridge: undefined,
      }),
      workspaceVerificationCoordinator: undefined,
      blockDestructiveToolsInCodeMode: true,
      mcpRequestTimeoutMs: 60_000,
      mcpConnectTimeoutMs: 5_000,
      logger: makeSilentLogger(),
      tracing: NOOP_AGENT_TRACING,
    });
    return { sandbox, files: workspace.files, commands };
  }

  function seedSpill(files: Map<string, Buffer>, lines: readonly string[] = FIXTURE_LINES): string {
    const text = lines.join('\n');
    files.set(SPILL_PATH, Buffer.from(text, 'utf8'));
    return text;
  }

  async function readBack(
    sandbox: Sandbox,
    args: Record<string, unknown>,
  ): Promise<{ body: ReadToolResultBody; isError: boolean }> {
    const result = await sandbox.callTool({ name: SANDBOX_READ_TOOL_RESULT_TOOL_NAME, arguments: args });
    if (!isCallToolResponseResult(result)) {
      throw new Error('expected a tool result');
    }
    const contentItem = result.result.content[0];
    if (!contentItem || contentItem.type !== 'text') {
      throw new Error('expected text content');
    }
    const body: ReadToolResultBody = JSON.parse(contentItem.text);
    return { body, isError: result.result.isError ?? false };
  }

  it('is declared writesFiles false and absent from the file-write tool set', async () => {
    const declaration = SANDBOX_TOOL_DECLARATIONS.find(entry => entry.name === SANDBOX_READ_TOOL_RESULT_TOOL_NAME);
    expect(declaration?.writesFiles).toBe(false);
    expect(SANDBOX_FILE_WRITE_TOOLS.has(SANDBOX_READ_TOOL_RESULT_TOOL_NAME)).toBe(false);

    const { sandbox } = await slotSandbox();
    const listed = await sandbox.listTools();
    if (!('result' in listed && listed.result)) {
      throw new Error('expected a tool list');
    }
    const tool = listed.result.tools.find(entry => entry.name === SANDBOX_READ_TOOL_RESULT_TOOL_NAME);
    expect(tool?.requires_network).toBe(false);
  });

  it('returns a bounded head slice with omission counts in snake_case fields', async () => {
    const { sandbox, files } = await slotSandbox();
    const fixtureText = seedSpill(files);

    const { body, isError } = await readBack(sandbox, { path: SPILL_PATH, head_lines: 2 });

    expect(isError).toBe(false);
    expect(body.path).toBe(SPILL_PATH);
    expect(body.total_lines).toBe(FIXTURE_LINES.length);
    expect(body.total_chars).toBe(fixtureText.length);
    expect(body.shown_lines).toBe(2);
    expect(body.omitted_lines).toBe(3);
    expect(body.text).toContain('first spilled line');
    expect(body.text).toContain('second spilled line');
    expect(body.text).not.toContain('third spilled line');
  });

  it('runs no model command and no write to read a spill back', async () => {
    const { sandbox, files, commands } = await slotSandbox();
    seedSpill(files);
    await readBack(sandbox, { path: SPILL_PATH, head_lines: 1 });
    commands.length = 0;

    const { isError } = await readBack(sandbox, { path: SPILL_PATH, head_lines: 1 });

    expect(isError).toBe(false);
    for (const command of commands) {
      expect(command).toMatch(/^(realpath -e --|test -e) /);
    }
  });

  it('rejects a call with no bound specified', async () => {
    const { sandbox, files } = await slotSandbox();
    seedSpill(files);

    const result = await sandbox.callTool({
      name: SANDBOX_READ_TOOL_RESULT_TOOL_NAME,
      arguments: { path: SPILL_PATH },
    });
    if (!isCallToolResponseResult(result)) {
      throw new Error('expected a tool result');
    }
    expect(result.result.isError).toBe(true);
    const contentItem = result.result.content[0];
    expect(contentItem?.type).toBe('text');
    if (contentItem?.type === 'text') {
      expect(contentItem.text).toContain('head_lines');
    }
  });
});
