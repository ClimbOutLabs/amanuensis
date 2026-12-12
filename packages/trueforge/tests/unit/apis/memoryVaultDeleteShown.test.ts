import { OpenAPIHono } from '@hono/zod-openapi';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ulid } from 'ulid';
import winston from 'winston';
import { z } from 'zod';

import { createMemoryVaultRouter } from '../../../src/apis/memoryVault';
import type { RequestContext } from '../../../src/auth/identity';
import { replaceMemoryWithExample } from '../../../src/cli/memoryExample/replace';
import configuration from '../../../src/config';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { ModelPrivacyStore } from '../../../src/db/modelPrivacyStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteModelProviderStore } from '../../../src/db/sqlite/model-provider-store/SqliteModelProviderStore';
import { SqlitePersonaStore } from '../../../src/db/sqlite/persona-store/SqlitePersonaStore';
import { MarkdownMemoryClient } from '../../../src/runtime/memory/markdownMemoryClient';
import { USER_STATED_ORIGIN } from '../../../src/runtime/memory/memoryOrigin';
import { buildRetainItem } from '../../../src/runtime/memory/memoryRetain';

const ALICE: RequestContext = {
  tenant_id: 'default',
  subject: { id: 'alice', type: 'user', display_name: 'alice' },
  roles: [],
  user_credential: null,
};
const NOW = new Date('2026-11-13T20:00:00.000Z');
const JACKET = 'My Versace jacket has a hole in the sleeve.';
const TAX_MAIL =
  'From an email, found Nov 12: The CPA, Dana Whitfield, said to file taxes early this year, because nothing is expected to be corrected.';
const DeletedSchema = z.object({ data: z.object({ deleted: z.number() }) });
const ErrorSchema = z.object({ error: z.object({ message: z.string() }) });

describe('deleting a memory by the words a chat showed', () => {
  const originalDir = configuration.MEMORY_MARKDOWN_DIR;
  let baseDir: string;
  let app: OpenAPIHono;
  let db: ReturnType<typeof createSqliteDb>;

  beforeEach(async () => {
    db = createSqliteDb(':memory:');
    await migrateSqliteToLatest(db);
    baseDir = await mkdtemp(path.join(tmpdir(), 'vault-delete-shown-'));
    configuration.MEMORY_MARKDOWN_DIR = baseDir;
    await replaceMemoryWithExample({ baseDir, namespace: 'default', now: NOW });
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

  async function deleteShown(shownText: string): Promise<Response> {
    return app.request('/api/v1/memory/vault/delete-shown', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shown_text: shownText }),
    });
  }

  async function texts(namespace = ''): Promise<string[]> {
    const listed = await new MarkdownMemoryClient({ baseDir, namespace: 'default' }).listEntries({
      namespace,
      timeoutMs: 10_000,
    });
    return listed.ok ? listed.entries.map(entry => entry.text) : [];
  }

  it('deletes the one memory with those words and leaves the rest', async () => {
    const before = await texts();
    const response = await deleteShown(JACKET);
    expect(response.status).toBe(200);
    expect(DeletedSchema.parse(await response.json()).data.deleted).toBe(1);
    const after = await texts();
    expect(after).toHaveLength(before.length - 1);
    expect(after.some(text => text.includes('Versace'))).toBe(false);
  });

  it('deletes a note found in mail by the line the chat showed for it', async () => {
    const response = await deleteShown(TAX_MAIL);
    expect(response.status).toBe(200);
    expect((await texts()).some(text => text.includes('file taxes early this year, because'))).toBe(false);
  });

  it('deletes the copy an assistant keeps in its own collection as well', async () => {
    await cp(path.join(baseDir, 'default'), path.join(baseDir, 'default__persona_Chef'), { recursive: true });
    const response = await deleteShown(JACKET);
    expect(DeletedSchema.parse(await response.json()).data.deleted).toBe(2);
    expect((await texts('persona:Chef')).some(text => text.includes('Versace'))).toBe(false);
  });

  it('deletes nothing and says what to do when no memory has those words', async () => {
    const before = await texts();
    const response = await deleteShown('My Versace jacket has a hole');
    expect(response.status).toBe(404);
    expect(ErrorSchema.parse(await response.json()).error.message).toContain('Open Settings, then Memory');
    expect(await texts()).toEqual(before);
  });

  async function addNote({ vault, text }: { vault: string; text: string }): Promise<void> {
    const item = buildRetainItem({
      sessionId: 'chat-1',
      turnId: ulid(),
      userText: text,
      completedAt: NOW.toISOString(),
      memoryText: text,
      origin: USER_STATED_ORIGIN,
    });
    const outcome = await new MarkdownMemoryClient({ baseDir, namespace: vault }).retain({
      items: item === undefined ? [] : [item],
      operationId: ulid(),
      timeoutMs: 10_000,
    });
    expect(outcome.ok).toBe(true);
  }

  it('deletes nothing when words that were cut short fit more than one memory', async () => {
    await addNote({ vault: 'default', text: 'The spare key for the shed is under the blue pot.' });
    await addNote({ vault: 'default', text: 'The spare key for the shed is with the neighbour now.' });
    const before = await texts();
    const response = await deleteShown('The spare key for the shed is...');
    expect(response.status).toBe(404);
    expect(await texts()).toEqual(before);

    // The same cut-short words name one memory once the other is gone.
    expect((await deleteShown('The spare key for the shed is with the neighbour now.')).status).toBe(200);
    expect((await deleteShown('The spare key for the shed is...')).status).toBe(200);
    expect((await texts()).some(text => text.includes('spare key'))).toBe(false);
  });

  const PIPPA_PAGE = [
    '---',
    'kind: person',
    'title: Pippa',
    'aliases: [Pippa]',
    '---',
    '# Pippa',
    '',
    '## Now',
    '- Pippa moved to Leeds. <!-- fact: id=f_p1 src=you_said since=2026-11-01 -->',
    '- Pippa likes oat bars. <!-- fact: id=f_p2 src=you_said since=2026-11-01 -->',
    '',
  ].join('\n');

  async function pippaPage(vault = 'default'): Promise<string> {
    return readFile(path.join(baseDir, vault, 'people', 'pippa.md'), 'utf8');
  }

  it('takes a line off its page by the words the chat showed, and leaves the other lines', async () => {
    await mkdir(path.join(baseDir, 'default', 'people'), { recursive: true });
    await writeFile(path.join(baseDir, 'default', 'people', 'pippa.md'), PIPPA_PAGE);
    const response = await deleteShown('Pippa moved to Leeds.');
    expect(response.status).toBe(200);
    expect(DeletedSchema.parse(await response.json()).data.deleted).toBe(1);
    const page = await pippaPage();
    expect(page).not.toContain('Leeds');
    expect(page).toContain('- Pippa likes oat bars.');
  });

  it('deletes nothing when the words fit both a page line and a different memory', async () => {
    await mkdir(path.join(baseDir, 'default', 'people'), { recursive: true });
    await writeFile(path.join(baseDir, 'default', 'people', 'pippa.md'), PIPPA_PAGE);
    await addNote({ vault: 'default', text: 'Pippa moved to Leeds last week with her sister.' });
    const response = await deleteShown('Pippa moved to Leeds...');
    expect(response.status).toBe(404);
    expect(await pippaPage()).toContain('Leeds');
  });

  it('leaves a memory with the same words in another instance\u2019s folder alone', async () => {
    await addNote({ vault: 'other', text: JACKET });
    await addNote({ vault: 'defaultish', text: JACKET });
    const response = await deleteShown(JACKET);
    expect(DeletedSchema.parse(await response.json()).data.deleted).toBe(1);
    for (const vault of ['other', 'defaultish']) {
      const listed = await new MarkdownMemoryClient({ baseDir, namespace: vault }).listEntries({
        namespace: '',
        timeoutMs: 10_000,
      });
      expect(listed.ok && listed.entries.some(entry => entry.text.includes('Versace'))).toBe(true);
    }
  });
});
