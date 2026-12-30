/**
 * Archiving a chat takes it out of the active list without deleting it: it waits in the
 * archived list, and restoring it brings back the whole conversation. Needs `pnpm build`
 * first. Nothing here reaches an outside host.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { chromium, type Browser } from 'playwright-core';

import { FINAL_TEXT, startScriptedModelServer } from '../../../trueforge/tests/fixtures/scriptedModelServer.ts';
import { findChromiumExecutable } from '../support/findChromiumExecutable.ts';
import { startBuiltApp } from './support/builtApp.ts';

const STEP_TIMEOUT_MS = 30_000;
const PROVIDER_NAME = 'scripted';
const MODEL_ID = 'scripted-model';
const MESSAGE = 'The ferry leaves from Pier 41 at dawn';

test('archiving a chat shelves it and restoring brings its history back', { timeout: 300_000 }, async () => {
  const email = 'owner@example.test';
  const password = 'synthetic password for the archive journey';
  const model = await startScriptedModelServer();
  const app = await startBuiltApp({
    localModelEndpoints: [new URL(model.baseUrl).host],
    localAccount: { email, password },
  });
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({ executablePath: findChromiumExecutable(chromium.executablePath()) });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.setDefaultTimeout(STEP_TIMEOUT_MS);

    await page.goto(app.origin + '/api/v1/auth/login');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL(app.origin + '/');

    // Add the scripted model the way a person does, in Settings.
    await page.goto(app.origin + '/settings');
    await page.getByRole('button', { name: 'Add custom provider' }).click();
    const form = page.getByRole('dialog');
    await form.locator('#custom-provider-name').fill(PROVIDER_NAME);
    await form.locator('#custom-provider-base-url').fill(model.baseUrl);
    await form.locator('#custom-provider-api-key').fill('scripted-key');
    await form.locator('#custom-provider-model-0-id').fill(MODEL_ID);
    await form.locator('#custom-provider-model-0-context-length').fill('128000');
    await form.locator('#custom-provider-model-0-max-output-tokens').fill('4096');
    await form.getByRole('button', { name: 'Add provider' }).click();
    await page.getByText('Connected', { exact: true }).waitFor();

    // Past-chat search is opt-in: turn it on in Settings, under Memory, then its Settings tab.
    await page.getByRole('tab', { name: 'Memory' }).click();
    await page.getByRole('tab', { name: 'Settings', exact: true }).click();
    const searchSwitch = page.getByRole('switch', { name: /search your past chats/ });
    await searchSwitch.waitFor();
    if ((await searchSwitch.getAttribute('aria-checked')) !== 'true') {
      await searchSwitch.click();
      await page.waitForFunction(
        () => document.querySelector('#chat-search-toggle')?.getAttribute('aria-checked') === 'true',
      );
    }

    // One chat with a message and an answer.
    await page.goto(app.origin);
    await page.getByRole('textbox', { name: 'Message input' }).fill(MESSAGE);
    await page.getByRole('button', { name: 'Send message' }).click();
    await page.getByText(FINAL_TEXT).first().waitFor();
    await page.waitForURL(/\/sessions\/[a-z0-9]+$/);
    const chatId = new URL(page.url()).pathname.split('/').at(-1);
    assert.ok(chatId);

    const chatRow = page.locator('[data-slot="aui_thread-list-item-title"]').filter({ hasText: MESSAGE });
    await chatRow.first().waitFor();

    // Archive it from its row menu: it leaves the active list.
    await page.getByRole('button', { name: 'Session actions' }).first().click();
    await page.getByRole('menuitem', { name: 'Archive chat' }).click();
    await chatRow.first().waitFor({ state: 'detached' });
    assert.equal(await chatRow.count(), 0, 'the archived chat leaves the active list');

    // Both search paths still find it. The title search crosses the archive split.
    await page.getByRole('button', { name: 'Search chats' }).click();
    const searchBox = page.getByRole('searchbox', { name: 'Search chats' });
    await searchBox.fill('ferry');
    await chatRow.first().waitFor();

    // The message search finds words that appear only in the answer, not the title.
    const matches = page.locator('section[aria-label="Matches inside chats"]');
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await searchBox.fill('inert connector');
      try {
        await matches.getByText('The ferry leaves from Pier 41 at dawn').waitFor({ timeout: 10_000 });
        break;
      } catch {
        if (attempt === 1) throw new Error('message search did not find the archived chat');
        await searchBox.fill('');
      }
    }
    await page.getByRole('button', { name: 'Search chats' }).click();

    // The archived list holds it.
    await page.getByRole('button', { name: 'Archived chats' }).click();
    await chatRow.first().waitFor();

    // Restore it: it returns to the active list.
    await page.getByRole('button', { name: 'Session actions' }).first().click();
    await page.getByRole('menuitem', { name: 'Restore chat' }).click();
    await page.getByRole('button', { name: 'Back to chats' }).click();
    await chatRow.first().waitFor();

    // Reopening it shows the whole conversation again.
    await page.goto(app.origin + '/sessions/' + chatId);
    await page.getByText(MESSAGE).first().waitFor();
    await page.getByText(FINAL_TEXT).first().waitFor();
  } finally {
    await browser?.close();
    await app.close();
    await model.close();
  }
});
