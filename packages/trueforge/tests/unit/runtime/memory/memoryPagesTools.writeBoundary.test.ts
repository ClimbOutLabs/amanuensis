import { createSentinelHostContext, defaultSentinelServices, execFileRunner } from '@truefoundry/trueforge-core/core';
import { isCallToolResponseResult } from '@truefoundry/trueforge-core/core/mcp/IMCPServer';
import { NOOP_AGENT_TRACING } from '@truefoundry/trueforge-core/core/tracing/NoopAgentTracing';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createLogger } from 'winston';

import { pagePath } from '../../../../src/runtime/memory/memoryPages';
import { MemoryPagesToolSet } from '../../../../src/runtime/memory/memoryPagesTools';
import { TurnReadWatch } from '../../../../src/runtime/memory/turnReadWatch';
import { pageText, writePageFile } from './pageFixtures';

const NOW = new Date('2026-11-06T12:00:00.000Z');

const OLD_LINE = 'The crate was delayed and the sender used an old label.';

const WORKSHOP = pageText({
  front: { kind: 'matter', title: 'Workshop repair', aliases: ['Workshop repair'], status: 'active' },
  facts: [
    {
      section: 'Now',
      text: OLD_LINE,
      marker: { kind: 'fact', id: 'f_01', src: 'you_said', since: '2026-10-01' },
    },
  ],
});

const HARBOUR = pageText({
  front: { kind: 'matter', title: 'Harbour repair', aliases: ['Harbour repair'], status: 'active' },
  facts: [
    {
      section: 'Now',
      text: 'The pallet is waiting at the harbour depot.',
      marker: { kind: 'fact', id: 'f_02', src: 'you_said', since: '2026-10-02' },
    },
  ],
});

let baseDir = '';

beforeEach(async () => {
  baseDir = await mkdtemp(path.join(tmpdir(), 'page-boundary-'));
  await writePageFile({ vaultDir: baseDir, kind: 'matter', slug: 'workshop-repair', content: WORKSHOP });
  await writePageFile({ vaultDir: baseDir, kind: 'matter', slug: 'harbour-repair', content: HARBOUR });
});

afterEach(async () => {
  await rm(baseDir, { recursive: true, force: true });
});

function build(extra: { watch?: TurnReadWatch; said?: string } = {}) {
  let n = 0;
  const watch = extra.watch ?? new TurnReadWatch();
  if (extra.watch === undefined) {
    watch.observe([{ role: 'user', content: extra.said ?? '' }]);
  }
  return new MemoryPagesToolSet({
    vaultDir: baseDir,
    runner: execFileRunner,
    timeZone: 'UTC',
    now: () => NOW,
    logger: createLogger({ silent: true }),
    tracing: NOOP_AGENT_TRACING,
    sentinel: createSentinelHostContext({
      services: defaultSentinelServices({ pinned_path: '/usr/bin:/bin' }),
      tenant_id: 'default',
      created_by: 'owner-1',
      conversation_id: 'chat-1',
    }),
    keepsNothing: false,
    maxPageTokens: 1500,
    watch,
    personName: 'Sam',
    newId: () => {
      n += 1;
      return `f_n${String(n)}`;
    },
  });
}

async function call(tools: MemoryPagesToolSet, name: string, args: Record<string, unknown>) {
  const response = await tools.callTool({ name, arguments: args });
  if (!isCallToolResponseResult(response)) {
    throw new Error('the tool did not answer');
  }
  const [first] = response.result.content;
  return { isError: response.result.isError === true, text: first?.type === 'text' ? first.text : '' };
}

async function workshopText(): Promise<string> {
  return readFile(pagePath({ vaultDir: baseDir, kind: 'matter', slug: 'workshop-repair' }), 'utf8');
}

describe('the write boundary probes', () => {
  it('(a) an update the owner never assigned to that page is not written there', async () => {
    const tools = build({ said: 'The package is moving.' });
    const out = await call(tools, 'update_fact', {
      about: 'Workshop repair',
      old_text: OLD_LINE,
      new_text: 'The package is moving.',
    });
    expect(out.isError).toBe(true);
    expect(await workshopText()).toBe(WORKSHOP);
    expect(await readFile(pagePath({ vaultDir: baseDir, kind: 'matter', slug: 'harbour-repair' }), 'utf8')).toBe(
      HARBOUR,
    );
  });

  it('(b) an unsupported outside claim is refused by remember_fact exactly as by update_fact', async () => {
    const tools = build({ said: 'Please remember the update about Workshop repair.' });
    const remembered = await call(tools, 'remember_fact', {
      about: 'Workshop repair',
      text: 'Inspection fees were paid.',
    });
    expect(remembered.isError).toBe(true);
    const updated = await call(tools, 'update_fact', {
      about: 'Workshop repair',
      old_text: OLD_LINE,
      new_text: 'Inspection fees were paid.',
    });
    expect(updated.isError).toBe(true);
    const page = await workshopText();
    expect(page).toBe(WORKSHOP);
    expect(page).not.toContain('read_content');
  });

  it('(c) a status update whose supersession is unclear lands as an additive dated entry, with the old line kept as the earlier observation', async () => {
    const tools = build({ said: 'Workshop repair: the package is moving. The package is moving.' });
    const out = await call(tools, 'update_fact', {
      about: 'Workshop repair',
      old_text: OLD_LINE,
      new_text: 'The package is moving.',
    });
    expect(out.isError).toBe(false);
    const page = await workshopText();
    expect(page).toContain('- The package is moving. <!-- fact: id=f_n1 src=you_said since=2026-11-06 -->');
    expect(page).toContain(`- ${OLD_LINE} <!-- fact: id=f_01 src=you_said since=2026-10-01 -->`);
    expect(page).not.toContain('until=2026-11-06');
  });

  it('(d) an explicitly owner-referenced save still writes', async () => {
    const tools = build({
      said: 'Please remember this about Workshop repair. The workshop has the crate.',
    });
    const out = await call(tools, 'remember_fact', {
      about: 'Workshop repair',
      text: 'The workshop has the crate.',
    });
    expect(out.isError).toBe(false);
    expect(await workshopText()).toContain(
      '- The workshop has the crate. <!-- fact: id=f_n1 src=you_said since=2026-11-06 -->',
    );
  });

  it('(e) an explicitly scoped replacement still retires the prior line', async () => {
    const tools = build({
      said: `Workshop repair: this line is no longer true. ${OLD_LINE} The crate is at the depot now.`,
    });
    const out = await call(tools, 'update_fact', {
      about: 'Workshop repair',
      old_text: OLD_LINE,
      new_text: 'The crate is at the depot now.',
    });
    expect(out.isError).toBe(false);
    const page = await workshopText();
    expect(page).toContain('- The crate is at the depot now. <!-- fact: id=f_n1 src=you_said since=2026-11-06 -->');
    expect(page).toContain(
      `## Earlier\n- ${OLD_LINE} <!-- fact: id=f_01 src=you_said since=2026-10-01 until=2026-11-06 -->`,
    );
    expect(page).not.toContain(`## Now\n- ${OLD_LINE}`);
  });

  it('(f) a bare yes after several candidates, or after a topic change, does not authorize an assignment', async () => {
    for (const context of [
      [
        { role: 'user', content: 'The package is moving.' },
        { role: 'assistant', content: 'Do you mean Workshop repair or Harbour repair?' },
        { role: 'user', content: 'Yes.' },
      ],
      [
        { role: 'user', content: 'The package is moving.' },
        { role: 'assistant', content: 'Shall I file that under Workshop repair?' },
        { role: 'user', content: 'The garden looks nice today. Yes.' },
      ],
    ] as const) {
      const watch = new TurnReadWatch();
      watch.observe(context.map(message => ({ ...message })));
      const tools = build({ watch });
      const out = await call(tools, 'update_fact', {
        about: 'Workshop repair',
        old_text: OLD_LINE,
        new_text: 'The package is moving.',
      });
      expect(out.isError).toBe(true);
      expect(await workshopText()).toBe(WORKSHOP);
    }
  });
});
