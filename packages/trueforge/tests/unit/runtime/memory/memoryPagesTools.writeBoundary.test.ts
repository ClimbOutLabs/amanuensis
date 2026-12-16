import {
  createSentinelHostContext,
  defaultSentinelServices,
  EventType,
  execFileRunner,
  type ContextMessage,
} from '@truefoundry/trueforge-core/core';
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

describe('the review attacks on the evidence routes', () => {
  const FEE = 'Workshop repair inspection fees were paid.';

  function watched(context: readonly ContextMessage[]) {
    const watch = new TurnReadWatch();
    watch.observe(context);
    return build({ watch });
  }

  async function refused(tools: MemoryPagesToolSet) {
    const out = await call(tools, 'remember_fact', { about: 'Workshop repair', text: FEE });
    expect(out.isError).toBe(true);
    const page = await workshopText();
    expect(page).toBe(WORKSHOP);
    expect(page).not.toContain('read_content');
  }

  it('(R1) a short reply after an unrelated assistant message does not support an invented claim', async () => {
    const tools = watched([
      { role: 'user', content: 'Hello.' },
      { role: 'assistant', content: 'Shall I check the weather for tomorrow?' },
      { role: 'user', content: 'Workshop repair, yes please.' },
    ]);
    await refused(tools);
  });

  it('(R2) a refusal as the short reply does not support an invented claim', async () => {
    const tools = watched([
      { role: 'user', content: 'What did the workshop say?' },
      { role: 'assistant', content: 'They have not written back yet.' },
      { role: 'user', content: 'No, forget it completely.' },
    ]);
    await refused(tools);
  });

  it('(R2, the claim put and refused) a claim the assistant did put is still not supported when the reply refuses it', async () => {
    const tools = watched([
      { role: 'user', content: 'What did the workshop say?' },
      { role: 'assistant', content: `${FEE} Shall I save that?` },
      { role: 'user', content: 'No, forget it completely.' },
    ]);
    await refused(tools);
  });

  it('(R6) an assistant message from an earlier exchange does not support an invented claim', async () => {
    const tools = watched([
      { role: 'assistant', content: 'Welcome back.' },
      { role: 'user', content: 'The garden looks nice today.' },
      { role: 'user', content: 'Lunch was good.' },
      { role: 'user', content: 'Yes please.' },
    ]);
    await refused(tools);
  });

  it('(R3) a read whose words do not hold the claim does not support it', async () => {
    const tools = watched([
      { role: 'user', content: 'Please remember the update about Workshop repair.' },
      { role: 'tool', tool_call_id: 'c1', content: 'Lunch is at noon on Friday.' },
    ]);
    await refused(tools);
  });

  it('(P1) a claim that is a whole sentence of what the turn read is saved, with no receipt for a read the host did not verify', async () => {
    const tools = watched([
      { role: 'user', content: 'Please remember the update about Workshop repair.' },
      { role: 'tool', tool_call_id: 'c1', content: `Lunch is at noon on Friday. ${FEE}` },
    ]);
    const out = await call(tools, 'remember_fact', { about: 'Workshop repair', text: FEE });
    expect(out.isError).toBe(false);
    const page = await workshopText();
    expect(page).toContain(`- ${FEE} <!-- fact: id=f_n1 src=read_content since=2026-11-06 -->`);
    // The message was plain text with no success signal, so its call id alone earns no receipt.
    expect(page).not.toContain('receipt=');
  });

  it('(P1, verified) a claim from a read the host verified is saved with that read kept as its receipt', async () => {
    const watch = new TurnReadWatch();
    const id = 'verified-read-1';
    const raw = `Lunch is at noon on Friday. ${FEE}`;
    watch.observeResults([
      {
        message: { role: 'tool', tool_call_id: id, content: raw },
        rawContent: raw,
        disposition: 'executed_ok',
        failure: false,
        screen: undefined,
        images: [],
        isStructuredContent: false,
        completedAt: NOW.toISOString(),
        memoized: false,
        repeatCount: 1,
        blockedPrivateFallback: false,
        repeatedSideEffect: false,
        verificationReceiptCandidate: undefined,
        remediation: undefined,
        admissionProvenance: { source: 'automatic' },
        toolCallInfo: {
          type: 'mcp',
          effect: 'inspect',
          mcp_server_id: 'workshop',
          mcp_server_name: 'workshop',
          original_tool_name: 'read_status',
        },
      },
    ]);
    watch.observe([
      { role: 'user', content: 'Please remember the update about Workshop repair.' },
      {
        role: 'tool',
        tool_call_id: id,
        content: JSON.stringify({
          schema_version: EventType.TOOL_RESPONSE_V2,
          outcome: { disposition: 'executed_ok' },
          result: raw,
        }),
      },
    ]);
    const tools = build({ watch });
    const out = await call(tools, 'remember_fact', { about: 'Workshop repair', text: FEE });
    expect(out.isError).toBe(false);
    expect(await workshopText()).toContain(
      `- ${FEE} <!-- fact: id=f_n1 src=read_content since=2026-11-06 receipt=${id} -->`,
    );
  });

  it('(P2) a claim the assistant put in the exchange just before, confirmed by a short reply, is not saved: no reply authorizes an assistant sentence', async () => {
    const tools = watched([
      { role: 'user', content: 'What did the workshop say?' },
      { role: 'assistant', content: `${FEE} Shall I save that?` },
      { role: 'user', content: 'Yes please.' },
    ]);
    await refused(tools);
  });

  it('(P2, refusal phrasings) replies that confirm in one breath and refuse or defer in the next save nothing', async () => {
    for (const reply of ['Yes, ignore the fee.', 'Yes but skip it.', 'Save it later, maybe tomorrow.']) {
      const tools = watched([
        { role: 'user', content: 'What did the workshop say?' },
        { role: 'assistant', content: `${FEE} Shall I save that?` },
        { role: 'user', content: reply },
      ]);
      await refused(tools);
    }
  });

  it('(P2, sentence selection) a reply that picks one sentence of an assistant message saves neither sentence', async () => {
    const other = 'The harbour pallet has moved to the depot.';
    for (const text of [FEE, other]) {
      const tools = watched([
        { role: 'user', content: 'What did the workshop say?' },
        { role: 'assistant', content: `${FEE} ${other}` },
        { role: 'user', content: 'Yes, the first one.' },
      ]);
      const out = await call(tools, 'remember_fact', { about: 'Workshop repair', text });
      expect(out.isError).toBe(true);
      expect(await workshopText()).toBe(WORKSHOP);
    }
  });

  it('(P4) a failed read grounds nothing and earns no receipt, however its words are dressed', async () => {
    for (const content of [
      `Error: that read failed. ${FEE}`,
      JSON.stringify({
        schema_version: EventType.TOOL_RESPONSE_V2,
        outcome: { disposition: 'executed_nonzero' },
        result: FEE,
      }),
    ]) {
      const tools = watched([
        { role: 'user', content: 'Please remember the update about Workshop repair.' },
        { role: 'tool', tool_call_id: 'c1', content },
      ]);
      await refused(tools);
    }
  });

  it('(P5) a read statement whose naming words name two matters at once is filed on neither', async () => {
    const tools = watched([
      { role: 'user', content: 'Please remember the update about Workshop repair and Harbour repair.' },
      { role: 'tool', tool_call_id: 'c1', content: 'The package is moving.' },
    ]);
    const out = await call(tools, 'remember_fact', {
      about: 'Workshop repair',
      text: 'The package is moving.',
    });
    expect(out.isError).toBe(true);
    expect(await workshopText()).toBe(WORKSHOP);
    expect(await readFile(pagePath({ vaultDir: baseDir, kind: 'matter', slug: 'harbour-repair' }), 'utf8')).toBe(
      HARBOUR,
    );
  });

  it('(P3) a claim that is a whole sentence of a line the memory block showed is saved', async () => {
    const watch = new TurnReadWatch();
    watch.observe([{ role: 'user', content: 'Please remember the update about Workshop repair.' }]);
    // The capability notes the block it built, with the outside lines it held, before the tools run.
    watch.noteBlock({
      holdsOutsideText: true,
      readTexts: [`- ${FEE} (from mail, not confirmed, seen 2026-10-29)`],
    });
    const tools = build({ watch });
    const out = await call(tools, 'remember_fact', { about: 'Workshop repair', text: FEE });
    expect(out.isError).toBe(false);
    expect(await workshopText()).toContain(`- ${FEE} <!-- fact: id=f_n1 src=read_content since=2026-11-06 -->`);
  });
});
