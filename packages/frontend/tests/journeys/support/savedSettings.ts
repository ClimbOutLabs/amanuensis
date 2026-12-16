import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import type { APIRequestContext } from 'playwright-core';

import { GetHelpHealthCheckResponseSchema } from '../../../../trueforge/src/schemas/help.ts';
import { GetMemoryItemTrackingResponseSchema } from '../../../../trueforge/src/schemas/memoryItemTracking.ts';
import { ListPermissionsResponseSchema } from '../../../../trueforge/src/schemas/permissions.ts';
import {
  GetSessionFolderResponseSchema,
  ListSessionFoldersResponseSchema,
} from '../../../../trueforge/src/schemas/sessionFolder.ts';
import { GetSessionMetricsMeterResponseSchema } from '../../../../trueforge/src/schemas/sessionMetrics.ts';

export async function checkSavedSettings({
  t,
  api,
  origin,
  chatId,
}: {
  t: TestContext;
  api: APIRequestContext;
  origin: string;
  chatId: string;
}) {
  // This request context is not a browser page, so its writes carry no Origin of their own and
  // the server's cross-origin guard refuses them. Send the app's own origin, the signal the
  // browser sends for the page's own requests.
  const writeHeaders = { Origin: origin };
  await t.test('saving the brief tracking setting takes effect and clearing restores the default', async () => {
    const url = origin + '/api/v1/settings/memory-item-tracking';
    for (const enabled of [false, null]) {
      assert.equal((await api.put(url, { data: { enabled }, headers: writeHeaders })).status(), 200);
      const stored = GetMemoryItemTrackingResponseSchema.parse(await (await api.get(url)).json()).data;
      assert.equal(stored.enabled, enabled ?? stored.default_enabled);
      assert.equal(stored.overridden, enabled !== null);
    }
  });
  await t.test('renaming a folder changes its listing and deleting removes it', async () => {
    const url = origin + '/api/v1/session-folders';
    const made = await api.post(url, { data: { name: 'Weekly exhibit' }, headers: writeHeaders });
    assert.equal(made.status(), 201);
    const { id } = GetSessionFolderResponseSchema.parse(await made.json()).data;
    const target = url + '/' + encodeURIComponent(id);
    assert.equal((await api.put(target, { data: { name: 'Weekly exhibition' }, headers: writeHeaders })).status(), 200);
    async function names() {
      const response = await api.get(url);
      assert.equal(response.status(), 200);
      return ListSessionFoldersResponseSchema.parse(await response.json())
        .data.filter(row => row.id === id)
        .map(row => row.name);
    }
    assert.deepEqual(await names(), ['Weekly exhibition']);
    assert.equal((await api.delete(target, { headers: writeHeaders })).status(), 200);
    assert.deepEqual(await names(), []);
  });
  await t.test('permissions distinguish the signed-in chat from a missing chat', async () => {
    const missing = 'weekly-missing-chat';
    const response = await api.post(origin + '/api/internal/list-permissions', {
      data: { resource_type: 'session', resource_ids: [chatId, missing] },
      headers: writeHeaders,
    });
    assert.equal(response.status(), 200);
    const permissions = ListPermissionsResponseSchema.parse(await response.json()).data;
    assert.ok(permissions[chatId]?.includes('MANAGE'));
    assert.deepEqual(permissions[missing], []);
  });
  await t.test('an unused agent has zero sessions and an inverted reporting window is refused', async () => {
    const end = new Date().toISOString();
    const url = origin + '/api/internal/metrics/meters?';
    const query = new URLSearchParams({
      agent_id: 'weekly-unused-agent',
      start_timestamp: new Date(Date.now() - 3600000).toISOString(),
      end_timestamp: end,
    });
    const response = await api.get(url + query.toString());
    assert.equal(response.status(), 200);
    const { meters } = GetSessionMetricsMeterResponseSchema.parse(await response.json()).data;
    assert.equal(meters.find(m => m.name === 'total_sessions')?.aggregate_value, 0);
    query.set('start_timestamp', new Date(Date.now() + 60000).toISOString());
    assert.equal((await api.get(url + query.toString())).status(), 400);
  });
  await t.test('Help recognizes the configured model after sign-in and setup', async () => {
    const response = await api.get(origin + '/api/v1/help/health-check');
    assert.equal(response.status(), 200);
    const help = GetHelpHealthCheckResponseSchema.parse(await response.json()).data;
    assert.equal(help.state.setup_steps.find(step => step.id === 'model')?.done, true);
  });
}
