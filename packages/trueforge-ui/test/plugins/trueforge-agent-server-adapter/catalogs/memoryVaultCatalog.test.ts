import assert from 'node:assert/strict';
import { describe, it, vi } from 'vitest';

import { createMemoryVaultCatalog } from '@/plugins/trueforge-agent-server-adapter/catalogs/memoryVaultCatalog.js';

const ENTRY = {
  id: 'md:tenant-1:2026-09-27.md#0',
  text: 'Prefers morning meetings',
  timestamp: '2026-09-27T10:00:00.000Z',
  persona: null,
};

function fetchFor(handler: (path: string, method: string) => unknown) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof URL ? input.href : String(input), 'http://localhost');
    const body = await handler(url.pathname + url.search, init?.method ?? 'GET');
    return Response.json({ data: body });
  });
}

describe('createMemoryVaultCatalog', () => {
  it('reads the summary status for a namespace, and dismisses it', async () => {
    const calls: Array<{ path: string; method: string }> = [];
    const catalog = createMemoryVaultCatalog({
      fetch: fetchFor((path, method) => {
        calls.push({ path, method });
        if (path === '/api/v1/memory/vault/summary-status?namespace=persona%3AZara' && method === 'GET')
          return {
            summary_pending: true,
            failed_at: '2026-08-14T12:00:00.000Z',
            cause: 'model_too_slow',
            session_id: 'chat-oat-bars',
          };
        if (path === '/api/v1/memory/vault/summary-status' && method === 'GET') return { summary_pending: false };
        if (path === '/api/v1/memory/vault/summary-status?namespace=persona%3AZara' && method === 'DELETE') return {};
        throw new Error(`unexpected request ${method} ${path}`);
      }),
    });

    assert.deepEqual(await catalog.getSummaryStatus('persona:Zara'), {
      summaryPending: true,
      failedAt: '2026-08-14T12:00:00.000Z',
      cause: 'model_too_slow',
      sessionId: 'chat-oat-bars',
    });
    // A server from before the time, the cause and the chat were sent still reads.
    assert.deepEqual(await catalog.getSummaryStatus(), {
      summaryPending: false,
      failedAt: null,
      cause: null,
      sessionId: null,
    });
    await catalog.dismissSummaryStatus('persona:Zara');
    assert.deepEqual(calls, [
      { path: '/api/v1/memory/vault/summary-status?namespace=persona%3AZara', method: 'GET' },
      { path: '/api/v1/memory/vault/summary-status', method: 'GET' },
      { path: '/api/v1/memory/vault/summary-status?namespace=persona%3AZara', method: 'DELETE' },
    ]);
  });

  it('lists, updates, deletes, exports, imports, and round-trips sharing', async () => {
    const calls: Array<{ path: string; method: string }> = [];
    const catalog = createMemoryVaultCatalog({
      fetch: fetchFor((path, method) => {
        calls.push({ path, method });
        if (path === '/api/v1/memory/vault' && method === 'GET') return [ENTRY];
        if (path === '/api/v1/memory/vault?namespace=persona%3Aplanner' && method === 'GET') return [];
        if (path === '/api/v1/memory/vault/sharing' && method === 'GET') return { shares: {} };
        if (path === '/api/v1/memory/vault/sharing' && method === 'PUT') return { shares: { planner: ['work'] } };
        if (path === '/api/v1/memory/vault/export' && method === 'GET')
          return { namespace: 'default', exported_at: '2026-09-27T12:00:00.000Z', entries: [ENTRY] };
        if (path === '/api/v1/memory/vault/import' && method === 'POST') return { namespace: 'default', imported: 1 };
        if (path.startsWith('/api/v1/memory/vault/') && method === 'PUT') return ENTRY;
        if (path.startsWith('/api/v1/memory/vault/') && method === 'DELETE') return {};
        throw new Error(`unexpected request ${method} ${path}`);
      }),
    });

    const listed = await catalog.listEntries();
    assert.deepEqual(listed, [ENTRY]);

    const personaListed = await catalog.listEntries('persona:planner');
    assert.deepEqual(personaListed, []);

    const updated = await catalog.updateEntry({ entryId: ENTRY.id, text: 'Evening meetings' });
    assert.equal(updated.text, 'Prefers morning meetings');

    await catalog.deleteEntry(ENTRY.id);

    const exported = await catalog.exportEntries();
    assert.equal(exported.namespace, 'default');
    assert.equal(exported.exportedAt, '2026-09-27T12:00:00.000Z');
    assert.deepEqual(exported.entries, [ENTRY]);

    const imported = await catalog.importEntries({
      entries: [{ text: 'Uses metric units' }],
    });
    assert.equal(imported.imported, 1);

    const sharing = await catalog.getSharing();
    assert.deepEqual(sharing.shares, {});
    const saved = await catalog.updateSharing({ shares: { planner: ['work'] }, expectedRevision: 0 });
    assert.deepEqual(saved.shares, { planner: ['work'] });

    assert.ok(calls.some(call => call.method === 'PUT' && call.path.includes(encodeURIComponent(ENTRY.id))));
  });

  it('throws a readable error when the server rejects a request', async () => {
    const catalog = createMemoryVaultCatalog({
      fetch: vi.fn(async () => Response.json({ error: { message: 'Entry not found' } }, { status: 404 })),
    });
    await assert.rejects(() => catalog.listEntries(), /Entry not found/);
  });

  it('throws when the server payload is malformed', async () => {
    const catalog = createMemoryVaultCatalog({
      fetch: vi.fn(async () => Response.json({ data: [{ id: 1 }] })),
    });
    await assert.rejects(() => catalog.listEntries(), /unexpected memory payload/);
  });
  it('lists older notes to review and marks only the ids it is given', async () => {
    const calls: Array<{ path: string; method: string; body: string }> = [];
    const catalog = createMemoryVaultCatalog({
      fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(input instanceof URL ? input.href : String(input), 'http://localhost');
        calls.push({ path: url.pathname + url.search, method: init?.method ?? 'GET', body: String(init?.body ?? '') });
        if (init?.method === 'POST') {
          return Response.json({
            data: { marked_count: 1, marked_ids: ['a'], refused: [{ entry_id: 'b', reason: 'Stays external.' }] },
          });
        }
        return Response.json({
          data: {
            notes: [{ entry_id: 'a', day: '2026-10-02', text: 'Likes tea.', chat_title: null }],
            note_count: 1,
            next_cursor: '200',
          },
        });
      }),
    });

    assert.deepEqual(await catalog.listReviewNotes?.({ namespace: 'persona:Zara', cursor: '200' }), {
      notes: [{ entryId: 'a', day: '2026-10-02', text: 'Likes tea.', chatTitle: null }],
      nextCursor: '200',
    });
    assert.deepEqual(await catalog.markReviewNotes?.({ entryIds: ['a', 'b'] }), {
      markedIds: ['a'],
      refused: [{ entryId: 'b', reason: 'Stays external.' }],
    });
    assert.deepEqual(calls, [
      { path: '/api/v1/memory/vault/review?namespace=persona%3AZara&cursor=200', method: 'GET', body: '' },
      { path: '/api/v1/memory/vault/review', method: 'POST', body: JSON.stringify({ entry_ids: ['a', 'b'] }) },
    ]);
  });
});
