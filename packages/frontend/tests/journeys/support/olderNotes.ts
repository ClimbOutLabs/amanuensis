import assert from 'node:assert/strict';
import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from 'playwright-core';

import { ListMemoryVaultReviewNotesResponseSchema } from '../../../../trueforge/src/schemas/memoryVault.ts';
import { ListTurnsResponseSchema } from '../../../../trueforge/src/schemas/turn.ts';
import { featureShotPath } from '../../support/featureShots.ts';

export async function reviewOlderNotes({
  page,
  origin,
  chatId,
  memoryDir,
}: {
  page: Page;
  origin: string;
  chatId: string;
  memoryDir: string;
}) {
  const turns = ListTurnsResponseSchema.parse(
    await (await page.request.get(origin + '/api/v1/sessions/' + chatId + '/turns')).json(),
  ).data;
  const turn = turns.find(item => item.state.status === 'done');
  assert.ok(turn?.state.status === 'done');
  const instant = turn.state.completed_at;
  const day = instant.slice(0, 10);
  const directory = join(memoryDir, 'default', 'memory');
  const first = 'The exhibition opens on Thursday.';
  const other = 'The workshop opens on Friday.';
  // The review list carries each saved entry whole, source line included, the same text the
  // Memories screen shows. The comparisons below use that full text.
  const firstText = first + '\n\n> External source: no record';
  const otherText = other + '\n\n> External source: no record';
  await mkdir(directory, { recursive: true });
  for (const note of [first, other]) {
    await appendFile(
      join(directory, day + '.md'),
      '\n## ' + instant + '\n\n' + note + '\n\n<!-- session_id: ' + chatId + ' -->\n\n> External source: no record\n',
    );
  }

  const reviewUrl = origin + '/api/v1/memory/vault/review';
  async function candidates() {
    const response = await page.request.get(reviewUrl);
    assert.equal(response.status(), 200);
    return ListMemoryVaultReviewNotesResponseSchema.parse(await response.json()).data.notes;
  }
  assert.ok((await candidates()).some(row => row.text === firstText));
  await page.goto(origin + '/settings');
  await page.getByRole('tab', { name: 'Memory', exact: true }).click();
  await page.getByRole('tab', { name: 'Memories', exact: true }).click();
  await page.getByRole('button', { name: 'Review older notes' }).click();
  const firstBox = page.getByRole('listitem').filter({ hasText: first }).getByRole('checkbox');
  const otherBox = page.getByRole('listitem').filter({ hasText: other }).getByRole('checkbox');
  assert.equal(await firstBox.isChecked(), false);
  assert.equal(await otherBox.isChecked(), false);
  await firstBox.check();
  const saved = page.waitForResponse(
    response => response.url() === reviewUrl && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Mark the ticked notes as from me' }).click();
  assert.equal((await saved).status(), 200);
  const after = await candidates();
  assert.ok(!after.some(row => row.text === firstText));
  assert.ok(after.some(row => row.text === otherText));
  await page.screenshot({
    path: await featureShotPath({
      surface: 'screen:memory-review',
      step: 'only-ticked',
      did: 'Reviewed two older notes and marked one as mine.',
      expect: 'Only the selected note leaves the review list.',
    }),
  });
}
