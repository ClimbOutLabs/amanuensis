/**
 * The vault summary-status endpoint: the Memories page asks, per collection, whether
 * that vault is still owed a turn summary after a failed attempt, so it can show the
 * plain line in place of the missing summary. The mark is per vault: one agent's
 * failed summary never shows as another agent's.
 */
import { OpenAPIHono } from '@hono/zod-openapi';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import winston from 'winston';
import { z } from 'zod';
import { createMemoryVaultRouter } from '../../../src/apis/memoryVault';
import type { RequestContext } from '../../../src/auth/identity';
import configuration from '../../../src/config';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { ModelPrivacyStore } from '../../../src/db/modelPrivacyStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteModelProviderStore } from '../../../src/db/sqlite/model-provider-store/SqliteModelProviderStore';
import { SqlitePersonaStore } from '../../../src/db/sqlite/persona-store/SqlitePersonaStore';
import { MarkdownMemoryClient } from '../../../src/runtime/memory/markdownMemoryClient';

const ALICE: RequestContext = {
  tenant_id: 'default',
  subject: { id: 'alice', type: 'user', display_name: 'alice' },
  roles: [],
  user_credential: null,
};

const SummaryStatusResponseSchema = z.object({
  data: z.object({
    summary_pending: z.boolean(),
    failed_at: z.string().nullable(),
    cause: z.string().nullable(),
    session_id: z.string().nullable(),
  }),
});

describe('memory vault summary status', () => {
  const originalDir = configuration.MEMORY_MARKDOWN_DIR;
  let baseDir: string;
  let app: OpenAPIHono;
  let db: ReturnType<typeof createSqliteDb>;

  beforeEach(async () => {
    db = createSqliteDb(':memory:');
    await migrateSqliteToLatest(db);
    baseDir = await mkdtemp(join(tmpdir(), 'vault-summary-status-'));
    configuration.MEMORY_MARKDOWN_DIR = baseDir;
    app = new OpenAPIHono();
    app.route(
      '/api/v1/memory/vault',
      createMemoryVaultRouter({
        resolveRequestContext: () => ALICE,
        logger: winston.createLogger({ silent: true }),
        personaStore: new SqlitePersonaStore(db),
        modelPrivacyStore: new ModelPrivacyStore(db),
        resolveModelProviderStore: () => new SqliteModelProviderStore(db),
      }),
    );
  });

  afterEach(async () => {
    await db.destroy();
    configuration.MEMORY_MARKDOWN_DIR = originalDir;
    await rm(baseDir, { recursive: true, force: true });
  });

  async function summaryPending(namespace?: string): Promise<boolean> {
    const query = namespace === undefined ? '' : `?namespace=${encodeURIComponent(namespace)}`;
    const response = await app.request(`/api/v1/memory/vault/summary-status${query}`);
    expect(response.status).toBe(200);
    return SummaryStatusResponseSchema.parse(await response.json()).data.summary_pending;
  }

  it('reports a failed summary for its own vault only, and clears after a later success', async () => {
    expect(await summaryPending('persona:Zara')).toBe(false);
    expect(await summaryPending()).toBe(false);

    const zaraClient = new MarkdownMemoryClient({
      baseDir,
      namespace: 'default',
      vaultScope: { personaName: 'Zara', personaId: 'p-zara' },
    });
    await zaraClient.noteSummaryOutcome({ outcome: 'failed', reason: 'model_timeout' });

    expect(await summaryPending('persona:Zara')).toBe(true);
    // Another agent's vault is not marked by Zara's failure.
    expect(await summaryPending()).toBe(false);
    expect(await summaryPending('persona:Nova')).toBe(false);

    await zaraClient.noteSummaryOutcome({ outcome: 'summarized' });
    expect(await summaryPending('persona:Zara')).toBe(false);
  });

  it('says when the summary failed, and puts the note away for that vault only when it is dismissed', async () => {
    const zaraClient = new MarkdownMemoryClient({
      baseDir,
      namespace: 'default',
      vaultScope: { personaName: 'Zara', personaId: 'p-zara' },
    });
    const sharedClient = new MarkdownMemoryClient({ baseDir, namespace: 'default' });
    await zaraClient.noteSummaryOutcome({ outcome: 'failed', reason: 'model_timeout' });
    await sharedClient.noteSummaryOutcome({ outcome: 'failed', reason: 'model_timeout' });

    const status = await app.request('/api/v1/memory/vault/summary-status?namespace=persona%3AZara');
    const failedAt = SummaryStatusResponseSchema.parse(await status.json()).data.failed_at;
    expect(Date.now() - Date.parse(failedAt ?? '')).toBeLessThan(60_000);

    const dismissed = await app.request('/api/v1/memory/vault/summary-status?namespace=persona%3AZara', {
      method: 'DELETE',
    });
    expect(dismissed.status).toBe(200);
    expect(await dismissed.json()).toEqual({});
    expect(await summaryPending('persona:Zara')).toBe(false);
    expect(await summaryPending()).toBe(true);

    // Dismissing again, with nothing to put away, still answers 200.
    const again = await app.request('/api/v1/memory/vault/summary-status?namespace=persona%3AZara', {
      method: 'DELETE',
    });
    expect(again.status).toBe(200);

    // A later failed summary shows the note again.
    await zaraClient.noteSummaryOutcome({ outcome: 'failed', reason: 'model_timeout' });
    expect(await summaryPending('persona:Zara')).toBe(true);
  });

  async function statusAfter(note: { reason: string; sessionId?: string }) {
    const client = new MarkdownMemoryClient({ baseDir, namespace: 'default' });
    await client.noteSummaryOutcome({ outcome: 'failed', ...note });
    const response = await app.request('/api/v1/memory/vault/summary-status');
    return SummaryStatusResponseSchema.parse(await response.json()).data;
  }

  it('says why the summary failed and which chat it was for', async () => {
    expect(await statusAfter({ reason: 'model_timeout', sessionId: 'chat-oat-bars' })).toMatchObject({
      summary_pending: true,
      cause: 'model_too_slow',
      session_id: 'chat-oat-bars',
    });
    expect(await statusAfter({ reason: 'model_failed', sessionId: 'chat-2' })).toMatchObject({ cause: 'model_error' });
    expect(await statusAfter({ reason: 'model_unresolved' })).toMatchObject({ cause: 'model_not_found' });
    for (const reason of ['summary_cut_short', 'summary_empty', 'summary_too_long', 'summary_unreadable']) {
      expect(await statusAfter({ reason })).toMatchObject({ cause: 'answer_unusable' });
    }
    expect(await statusAfter({ reason: 'summary_not_finished', sessionId: 'chat-3' })).toMatchObject({
      cause: 'interrupted',
      session_id: 'chat-3',
    });
  });

  it('still shows a mark left by an older version, with no chat, and one with a reason it has no words for', async () => {
    const folder = join(baseDir, 'default');
    await mkdir(folder, { recursive: true });
    await writeFile(
      join(folder, '.summary-pending.json'),
      JSON.stringify({ failed_at: '2026-08-14T12:00:00.000Z', reason: 'model_timeout' }),
    );
    const older = await app.request('/api/v1/memory/vault/summary-status');
    expect(SummaryStatusResponseSchema.parse(await older.json()).data).toEqual({
      summary_pending: true,
      failed_at: '2026-08-14T12:00:00.000Z',
      cause: 'model_too_slow',
      session_id: null,
    });

    expect(await statusAfter({ reason: 'a_reason_added_later' })).toMatchObject({
      summary_pending: true,
      cause: null,
      session_id: null,
    });
    expect(await summaryPending('persona:Zara')).toBe(false);
  });
});
