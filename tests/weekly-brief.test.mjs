import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  BRIEF_SCENARIOS,
  briefFacts,
  makeMatter,
  prepareMailbox,
  visibleBriefText,
} from '../scripts/weekly/matter-brief.mjs';

for (const scenario of BRIEF_SCENARIOS) {
  test(`the ${scenario} mailbox contains only the evidence that scenario needs`, async t => {
    const matter = makeMatter(scenario);
    const dir = await mkdtemp(path.join(tmpdir(), 'weekly-brief-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    await prepareMailbox({ source: 'packages/trueforge/evals/fixtures', destination: dir, matter });
    const inbox = JSON.parse(await readFile(path.join(dir, 'inbox.json'), 'utf8'));
    assert.equal(inbox.threads.length, 1);
    const body = inbox.threads[0].messages[0].body;
    assert.equal(body.includes(matter.receipt), scenario !== 'unfiled');
    assert.equal(body.includes(matter.primary), scenario === 'linked');
    assert.equal(body.includes(matter.secondary), false);
    assert.equal(body.includes(matter.desk), false);
    const reply = [matter.primary, matter.secondary, matter.receipt, matter.desk].join(' ');
    assert.ok(briefFacts({ reply, matter }).every(item => item.pass));
    assert.ok(
      briefFacts({ reply: reply.replace(matter.primary, matter.primary + '1'), matter }).some(item => !item.pass),
    );
  });
}
test('the grader sees the displayed brief and cannot earn a match from a hidden action payload', () => {
  const reply = visibleBriefText({
    digest: 'Call the office.',
    items: [
      {
        title: 'Office',
        subtitle: ['Still waiting.'],
        source: 'Inbox',
        action: { label: 'Read', target: { text: 'R-900009' } },
      },
    ],
  });
  assert.match(reply, /Still waiting\./);
  assert.doesNotMatch(reply, /R-900009/);
});
