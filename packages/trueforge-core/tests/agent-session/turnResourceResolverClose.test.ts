/**
 * TurnResourceResolver.close must shut down every source the turn created, in
 * isolation: one source failing to close, including by throwing synchronously,
 * never skips the others. And a source created after close has already run is
 * closed on creation instead of leaking past the teardown that missed it.
 */
import { TurnResourceResolver } from '../../src/agent-session/TurnResourceResolver';
import { toolResultResponse, type ToolSource } from '../../src/core/mcp/IMCPServer';
import { makeMockILLM, makeSilentLogger } from './testHelpers';

function fakeSource(id: string, close: () => Promise<void>): ToolSource {
  return {
    name: id,
    id,
    listTools: () => Promise.resolve({ result: { tools: [] }, wasInitialized: undefined }),
    callTool: () => Promise.resolve(toolResultResponse({ text: 'ok' })),
    toolCallInfo: params =>
      Promise.resolve({
        type: 'mcp',
        original_tool_name: params.name,
        mcp_server_id: id,
        mcp_server_name: id,
        is_approval_required: false,
      }),
    close,
  };
}

function makeResolver() {
  return new (class extends TurnResourceResolver {
    async addSource(id: string, source: ToolSource): Promise<ToolSource> {
      return this.getOrCreateToolSource({ id, create: () => Promise.resolve(source) });
    }
  })({
    llm: () =>
      Promise.resolve({
        modelClient: makeMockILLM(),
        defaultModelParams: {},
        modelId: undefined,
        modelSupportsVision: false,
      }),
    mcp: () => Promise.reject(new Error('unused in this suite')),
    mcpRequestTimeoutMs: 1_000,
    mcpConnectTimeoutMs: 1_000,
    logger: makeSilentLogger(),
  });
}

describe('TurnResourceResolver close lifecycle', () => {
  it('closes every source once, and a second close is a no-op', async () => {
    const resolver = makeResolver();
    let firstCloses = 0;
    let secondCloses = 0;
    await resolver.addSource(
      'first',
      fakeSource('first', () => {
        firstCloses += 1;
        return Promise.resolve();
      }),
    );
    await resolver.addSource(
      'second',
      fakeSource('second', () => {
        secondCloses += 1;
        return Promise.resolve();
      }),
    );

    await resolver.close();
    expect(firstCloses).toBe(1);
    expect(secondCloses).toBe(1);

    await resolver.close();
    expect(firstCloses).toBe(1);
    expect(secondCloses).toBe(1);
  });

  it('still closes the other sources when one source throws synchronously from close', async () => {
    const resolver = makeResolver();
    let goodCloses = 0;
    // A plain, non-async close that throws: the throw happens before any
    // promise exists, so a .catch chain on the call would never see it.
    const throwing = fakeSource('throwing', () => {
      throw new Error('sync close failure');
    });
    const good = fakeSource('good', () => {
      goodCloses += 1;
      return Promise.resolve();
    });
    await resolver.addSource('throwing', throwing);
    await resolver.addSource('good', good);

    await expect(resolver.close()).resolves.toBeUndefined();
    expect(goodCloses).toBe(1);
  });

  it('closes a source created after close has already run', async () => {
    const resolver = makeResolver();
    await resolver.close();

    let closes = 0;
    await resolver.addSource(
      'late',
      fakeSource('late', () => {
        closes += 1;
        return Promise.resolve();
      }),
    );
    // The close rides the creation promise; give it a turn of the loop to land.
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(closes).toBe(1);
  });
});
