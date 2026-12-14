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
import { SandboxFileNotFoundError, SandboxPathIsDirectoryError } from '../../../src/core/sandbox/SandboxErrors';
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

  it('returns a bounded tail slice with correct omission counts', async () => {
    const { sandbox, files } = await slotSandbox();
    seedSpill(files);

    const { body, isError } = await readBack(sandbox, { path: SPILL_PATH, tail_lines: 2 });

    expect(isError).toBe(false);
    expect(body.total_lines).toBe(5);
    expect(body.shown_lines).toBe(2);
    expect(body.omitted_lines).toBe(3);
    expect(body.text).toContain('fourth spilled line');
    expect(body.text).toContain('fifth spilled line');
    expect(body.text).not.toContain('first spilled line');
  });

  it('filters by a literal grep substring, preserving total counts', async () => {
    const { sandbox, files } = await slotSandbox();
    seedSpill(files, ['alpha one', 'beta two', 'alpha three', 'beta four', 'alpha five']);

    const { body, isError } = await readBack(sandbox, { path: SPILL_PATH, grep: 'alpha' });

    expect(isError).toBe(false);
    expect(body.total_lines).toBe(5);
    expect(body.shown_lines).toBe(3);
    expect(body.omitted_lines).toBe(2);
    expect(body.text).toContain('alpha one');
    expect(body.text).toContain('alpha three');
    expect(body.text).toContain('alpha five');
    expect(body.text).not.toContain('beta two');

    const literal = await readBack(sandbox, { path: SPILL_PATH, grep: 'alp[a]ha' });
    expect(literal.body.shown_lines).toBe(0);
    expect(literal.body.text).not.toContain('alpha one');
  });

  it('caps returned text at 20,000 characters at exactly the cap and above it', async () => {
    const { sandbox, files } = await slotSandbox();
    seedSpill(files, ['short first line']);
    const framing = (await readBack(sandbox, { path: SPILL_PATH, head_lines: 1 })).body.text.split('\n')[0] ?? '';
    const exactLine = `${'x'.repeat(20_000 - framing.length - 2)}Z`;
    files.set(SPILL_PATH, Buffer.from(exactLine, 'utf8'));

    const exact = await readBack(sandbox, { path: SPILL_PATH, head_lines: 1 });
    expect(exact.body.text.length).toBe(20_000);
    expect(exact.body.text.endsWith('Z')).toBe(true);
    expect(exact.body.shown_lines).toBe(1);
    expect(exact.body.omitted_lines).toBe(0);

    files.set(`${DUMP_DIR}/over.txt`, Buffer.from(`${exactLine}x`, 'utf8'));
    const over = await readBack(sandbox, { path: `${DUMP_DIR}/over.txt`, head_lines: 1 });
    expect(over.body.text.length).toBe(20_000);
    expect(over.body.text.endsWith('Zx')).toBe(false);
  });

  it('stops adding selected lines once the cap would be exceeded, reporting omissions', async () => {
    const { sandbox, files } = await slotSandbox();
    const lines = Array.from({ length: 4 }, (_, index) => `line-${String(index)}-${'x'.repeat(5990)}`);
    seedSpill(files, lines);

    const { body } = await readBack(sandbox, { path: SPILL_PATH, head_lines: 1000 });

    expect(body.text.length).toBeLessThanOrEqual(20_000);
    expect(body.shown_lines).toBe(3);
    expect(body.omitted_lines).toBe(1);
    expect(body.text).toContain('line-0-');
    expect(body.text).toContain('line-2-');
    expect(body.text).not.toContain('line-3-');
  });

  it('accepts a bare basename and resolves it inside the dump dir', async () => {
    const { sandbox, files } = await slotSandbox();
    seedSpill(files);

    const { body, isError } = await readBack(sandbox, { path: 'list_items_0.txt', head_lines: 1 });

    expect(isError).toBe(false);
    expect(body.path).toBe(SPILL_PATH);
    expect(body.text).toContain('first spilled line');
  });

  it('refuses traversal, absolute-outside, and sibling-prefix paths without leaking content', async () => {
    const { sandbox, files } = await slotSandbox();
    seedSpill(files);
    files.set('/workspace/.aman/secret.txt', Buffer.from('SECRET OUTSIDE THE DUMP', 'utf8'));
    files.set('/workspace/notes.txt', Buffer.from('SECRET WORKSPACE NOTE', 'utf8'));
    files.set('/workspace/.aman/tool-results-evil/spill.txt', Buffer.from('SECRET SIBLING', 'utf8'));

    for (const path of [`${DUMP_DIR}/../secret.txt`, '/workspace/notes.txt', `${DUMP_DIR}-evil/spill.txt`]) {
      const result = await sandbox.callTool({
        name: SANDBOX_READ_TOOL_RESULT_TOOL_NAME,
        arguments: { path, head_lines: 5 },
      });
      if (!isCallToolResponseResult(result)) {
        throw new Error('expected a tool result');
      }
      expect(result.result.isError).toBe(true);
      const contentItem = result.result.content[0];
      if (contentItem?.type !== 'text') {
        throw new Error('expected text content');
      }
      expect(contentItem.text).toContain(DUMP_DIR);
      expect(contentItem.text).not.toContain('SECRET');
    }
  });

  it('refuses a symlink inside the dump dir that resolves outside it', async () => {
    const { sandbox, files } = await slotSandbox(command =>
      command.includes(`realpath -e -- '${DUMP_DIR}/link.txt'`) ? '/workspace/secret.txt\n' : undefined,
    );
    files.set('/workspace/secret.txt', Buffer.from('SECRET SYMLINK TARGET', 'utf8'));
    files.set(`${DUMP_DIR}/link.txt`, Buffer.from('SECRET SYMLINK TARGET', 'utf8'));

    const result = await sandbox.callTool({
      name: SANDBOX_READ_TOOL_RESULT_TOOL_NAME,
      arguments: { path: `${DUMP_DIR}/link.txt`, head_lines: 5 },
    });
    if (!isCallToolResponseResult(result)) {
      throw new Error('expected a tool result');
    }
    expect(result.result.isError).toBe(true);
    const contentItem = result.result.content[0];
    if (contentItem?.type !== 'text') {
      throw new Error('expected text content');
    }
    expect(contentItem.text).toContain(DUMP_DIR);
    expect(contentItem.text).not.toContain('SECRET');
  });

  it('keeps a missing file distinct from a directory, with typed errors', async () => {
    const { sandbox, files } = await slotSandbox();
    seedSpill(files);

    await expect(
      sandbox.readToolResult({
        path: `${DUMP_DIR}/missing.txt`,
        head_lines: 1,
        tail_lines: undefined,
        grep: undefined,
      }),
    ).rejects.toThrow(SandboxFileNotFoundError);
    await expect(
      sandbox.readToolResult({ path: DUMP_DIR, head_lines: 1, tail_lines: undefined, grep: undefined }),
    ).rejects.toThrow(SandboxPathIsDirectoryError);
  });

  it('wraps an unresolvable path with its cause instead of calling it missing', async () => {
    const { sandbox, files } = await slotSandbox(command =>
      command.includes(`realpath -e -- '${DUMP_DIR}/unreadable.txt'`)
        ? { exitCode: 2, output: 'permission denied' }
        : undefined,
    );
    files.set(`${DUMP_DIR}/unreadable.txt`, Buffer.from('some words', 'utf8'));

    let caught: unknown;
    try {
      await sandbox.readToolResult({
        path: `${DUMP_DIR}/unreadable.txt`,
        head_lines: 1,
        tail_lines: undefined,
        grep: undefined,
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    if (caught instanceof Error) {
      expect(caught).not.toBeInstanceOf(SandboxFileNotFoundError);
      expect(caught.cause).toBeInstanceOf(Error);
    }
  });
});
