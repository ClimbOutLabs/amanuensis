/**
 * `20261119_000002_persona_context_authorization` adds the decision record to a STRICT
 * persona table. A text-literal DEFAULT on the BLOB column fails with "type mismatch on
 * DEFAULT" once the table holds a row (the last-release upgrade job caught this; fresh
 * installs never see it). The migration now defaults to the JSONB blob encoding.
 */
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { sql, type Kysely } from 'kysely';
import { FileMigrationProvider, Migrator } from 'kysely/migration';

import { createSqliteDb } from '../../../../src/db/sqlite/client';
import type { Database } from '../../../../src/db/sqlite/types';

const PREVIOUS_MIGRATION = '20261119_000001_model_privacy_designation';

async function createMigrator(db: Kysely<Database>): Promise<Migrator> {
  return new Migrator({
    db,
    allowUnorderedMigrations: true,
    provider: new FileMigrationProvider({
      fs,
      path,
      migrationFolder: path.join(import.meta.dirname, '..', '..', '..', '..', 'src', 'db', 'sqlite', 'migrations'),
    }),
  });
}

describe('SQLite persona context authorization migration', () => {
  let tempDir: string;
  let db: Kysely<Database>;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'harness-sqlite-persona-ctx-'));
    db = createSqliteDb(path.join(tempDir, 'store.sqlite'));
  }, 120_000);

  afterEach(async () => {
    await db.destroy();
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('migrates a populated persona table and defaults existing rows to unconfigured', async () => {
    const migrator = await createMigrator(db);
    const upToPrevious = await migrator.migrateTo(PREVIOUS_MIGRATION);
    expect(upToPrevious.error).toBeUndefined();

    await sql`
      INSERT INTO persona (
        tenant_id, id, created_by, display_name, aliases, instructions, model_name,
        created_at, updated_at, updated_by
      ) VALUES (
        't1', 'p1', 'alice', 'Zara', jsonb('[]'), 'Be brief.', 'lab/m-1',
        '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z', 'alice'
      )
    `.execute(db);

    const migrated = await migrator.migrateToLatest();
    expect(migrated.error).toBeUndefined();

    const rows = await sql<{ authorization: string; revision: number }>`
      SELECT json(context_authorization) AS authorization, authorization_revision AS revision FROM persona
    `.execute(db);
    expect(rows.rows).toEqual([
      {
        authorization:
          '{"general_memory":{"status":"unconfigured","destination_fingerprint":null},"learned_profile":{"status":"unconfigured","destination_fingerprint":null}}',
        revision: 0,
      },
    ]);
  });
});
