/**
 * One person's first hour on the built app, as an installed Aman runs: sign in through the real
 * sign-in service, land on first run, add a model in Settings, chat, come back, and sign out.
 * Needs `pnpm build` first. Nothing here reaches an outside host.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { chromium, type Browser, type Page } from 'playwright-core';

import { LOGIN_USER_EMAIL, LOGIN_USER_PASSWORD } from '../../../../scripts/login-service-config.mjs';
import { FINAL_TEXT, startScriptedModelServer } from '../../../trueforge/tests/fixtures/scriptedModelServer.ts';
import { featureShotPath, saveFailureShots } from '../support/featureShots.ts';
import { findChromiumExecutable } from '../support/findChromiumExecutable.ts';
import { startBuiltApp } from './support/builtApp.ts';
import { reviewOlderNotes } from './support/olderNotes.ts';
import { checkSavedSettings } from './support/savedSettings.ts';

const STEP_TIMEOUT_MS = 30_000;
const PROVIDER_NAME = 'scripted';
const MODEL_ID = 'scripted-model';
const MESSAGE = 'Hello from the signed-in journey';

async function shot({
  page,
  surface,
  step,
  did,
  expect,
}: {
  page: Page;
  surface: string;
  step: string;
  did: string;
  expect: string;
}): Promise<void> {
  await page.screenshot({ path: await featureShotPath({ surface, step, did, expect }) });
}

function signInButton(page: Page) {
  return page.getByRole('button', { name: 'Sign in' });
}

test('a person signs in on the built app, adds a model, chats and signs out', { timeout: 300_000 }, async t => {
  const model = await startScriptedModelServer();
  let app: Awaited<ReturnType<typeof startBuiltApp>> | undefined;
  let browser: Browser | undefined;
  try {
    app = await startBuiltApp({ localModelEndpoints: [new URL(model.baseUrl).host] });
    browser = await chromium.launch({ executablePath: findChromiumExecutable(chromium.executablePath()) });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.setDefaultTimeout(STEP_TIMEOUT_MS);

    // Signed out: the app shows only the way in, and its API refuses.
    await page.goto(app.origin);
    await signInButton(page).waitFor();
    assert.equal((await page.request.get(`${app.origin}/api/v1/auth/me`)).status(), 401, 'signed out, the API refuses');
    await shot({
      page,
      surface: 'route:auth',
      step: 'signed-out',
      did: 'Opened the built app without signing in.',
      expect: 'Only the Sign in button shows, and the app refuses to answer requests.',
    });

    // The sign-in service's own page, then back into the app.
    await signInButton(page).click();
    await page.locator('#login').fill(LOGIN_USER_EMAIL);
    await page.locator('#password').fill(LOGIN_USER_PASSWORD);
    await shot({
      page,
      surface: 'route:auth',
      step: 'sign-in-page',
      did: "Pressed Sign in and typed a test email and password on the sign-in service's page.",
      expect: "The sign-in service's own page shows with both boxes filled.",
    });
    await page.locator('#submit-login').click();

    // First run with no model: the app opens Settings on Models.
    await page.waitForURL(`${app.origin}/settings`);
    const addProvider = page.getByRole('button', { name: 'Add custom provider' });
    await addProvider.waitFor();
    assert.equal(await page.getByText('CONFIGURED', { exact: true }).count(), 0, 'a fresh install has no model yet');
    await shot({
      page,
      surface: 'settings:models',
      step: 'first-run-no-model',
      did: 'Signed in for the first time on a fresh install.',
      expect: 'The app opens Settings on Models, with no model set up yet.',
    });

    await addProvider.click();
    const form = page.getByRole('dialog');
    await form.locator('#custom-provider-name').fill(PROVIDER_NAME);
    await form.locator('#custom-provider-base-url').fill(model.baseUrl);
    await form.locator('#custom-provider-api-key').fill('scripted-key');
    await form.locator('#custom-provider-model-0-id').fill(MODEL_ID);
    await form.locator('#custom-provider-model-0-context-length').fill('128000');
    await form.locator('#custom-provider-model-0-max-output-tokens').fill('4096');
    await shot({
      page,
      surface: 'route:modelProvider',
      step: 'custom-provider-form',
      did: 'Pressed Add custom provider and filled in a scripted test model.',
      expect: 'The form shows the provider name, address, key and model details, ready to add.',
    });
    await form.getByRole('button', { name: 'Add provider' }).click();
    await page.getByText('Connected', { exact: true }).waitFor();
    await shot({
      page,
      surface: 'settings:models',
      step: 'model-added',
      did: 'Pressed Add provider.',
      expect: 'The provider shows as Connected.',
    });

    // Home now offers the model, and the first-run guide counts it.
    await page.goto(app.origin);
    await page.getByText(`${PROVIDER_NAME}/${MODEL_ID}`).first().waitFor();
    await shot({
      page,
      surface: 'screen:first-run',
      step: 'built-app-model-added',
      did: 'Went back to home.',
      expect: 'Home offers the new model, and the first-run guide counts it as done.',
    });

    // A chat reaches the model and its answer comes back.
    await page.getByRole('textbox', { name: 'Message input' }).fill(MESSAGE);
    await page.getByRole('button', { name: 'Send message' }).click();
    await page.getByText(FINAL_TEXT).first().waitFor();
    await page.waitForURL(/\/sessions\/[a-z0-9]+$/);
    assert.ok(
      model.requests().some(request => JSON.stringify(request).includes(MESSAGE)),
      'the model was sent the message',
    );
    await shot({
      page,
      surface: 'route:turn',
      step: 'built-app-first-reply',
      did: 'Typed "Hello from the signed-in journey" and pressed Send.',
      expect: 'A chat opens, the model was sent the message, and its answer shows.',
    });

    // Coming back later: still signed in, and the chat was kept.
    await page.reload();
    await page.getByText(FINAL_TEXT).first().waitFor();
    await page.getByText(MESSAGE).first().waitFor();
    await shot({
      page,
      surface: 'route:session',
      step: 'built-app-chat-kept',
      did: 'Reloaded the page.',
      expect: 'Still signed in, and the chat shows the message and the answer.',
    });

    const chatId = new URL(page.url()).pathname.split('/').at(-1);
    assert.ok(chatId);
    await checkSavedSettings({ t, api: page.request, origin: app.origin, chatId });

    await reviewOlderNotes({ page, origin: app.origin, chatId, memoryDir: app.memoryDir });

    // Signing out ends it: the way in shows again and the API refuses.
    await page.getByRole('button', { name: 'More' }).click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByRole('dialog', { name: 'Sign out?' }).getByRole('button', { name: 'Sign out' }).click();
    await signInButton(page).waitFor();
    assert.equal((await page.request.get(`${app.origin}/api/v1/auth/me`)).status(), 401, 'signed out, the API refuses');
    await page.goto(`${app.origin}/settings`);
    await signInButton(page).waitFor();
    await shot({
      page,
      surface: 'route:auth',
      step: 'signed-out-again',
      did: 'Chose More, Sign out, confirmed, then tried to open Settings.',
      expect: 'Only the Sign in button shows again, and the app refuses to answer requests.',
    });
  } catch (error) {
    await saveFailureShots({ browser, surface: 'screen:signed-in-journey' });
    throw error;
  } finally {
    await browser?.close();
    await app?.close();
    await model.close();
  }
});

test('changing the local password in Settings changes which password signs in', { timeout: 120000 }, async () => {
  const email = 'owner@example.test';
  const password = 'initial synthetic password';
  const changed = 'changed synthetic password';
  const app = await startBuiltApp({ localModelEndpoints: [], localAccount: { email, password } });
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch({ executablePath: findChromiumExecutable(chromium.executablePath()) });
    const page = await browser.newPage();
    async function signIn(secret: string) {
      await page.goto(app.origin + '/api/v1/auth/login');
      await page.getByLabel('Email').fill(email);
      await page.getByLabel('Password', { exact: true }).fill(secret);
      await page.getByRole('button', { name: 'Sign in' }).click();
    }
    await signIn(password);
    await page.waitForURL(app.origin + '/');
    await page.goto(app.origin + '/settings');
    await page.getByRole('tab', { name: 'Account', exact: true }).click();
    await page.getByLabel('Current password').fill(password);
    await page.getByLabel('New password', { exact: true }).fill(changed);
    await page.getByLabel('Type the new password again').fill(changed);
    await page.getByRole('button', { name: 'Change password' }).click();
    await page.getByText('Your password is changed. Other devices are signed out.').waitFor();
    await shot({
      page,
      surface: 'settings:account',
      step: 'password-changed',
      did: 'Changed the local password on the Account tab.',
      expect: 'The change is confirmed and only the new password signs in.',
    });
    // The request context sends no Origin of its own; without the app's own origin here the
    // server's cross-origin guard refuses the sign-out and the session stays alive.
    await page.request.post(app.origin + '/api/v1/auth/logout', { headers: { Origin: app.origin } });
    await signIn(password);
    await page.getByText('That email or password is not right').waitFor();
    await signIn(changed);
    await page.waitForURL(app.origin + '/');
    assert.equal((await page.request.get(app.origin + '/api/v1/auth/me')).status(), 200);
  } finally {
    await browser?.close();
    await app.close();
  }
});
