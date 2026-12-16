/**
 * `20261202_000001_mcp_connector_read_grant` adds the table behind the owner's Settings-given
 * permission for a connector's read tools, and its `down` removes it again.
 */
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { sql, type Kysely } from 'kysely';
import { FileMigrationProvider, Migrator } from 'kysely/migration';

import { createSqliteDb } from '../../../../src/db/sqlite/client';
import { SqliteMcpConnectorReadGrantStore } from '../../../../src/db/sqlite/mcp-connector-read-grant-store/SqliteMcpConnectorReadGrantStore';
import type { Database } from '../../../../src/db/sqlite/types';

const PREVIOUS_MIGRATION = '20261118_000001_goals';
const THIS_MIGRATION = '20261202_000001_mcp_connector_read_grant';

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

async function tableExists(db: Kysely<Database>): Promise<boolean> {
  const rows = await sql<{ name: string }>`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'mcp_connector_read_grant'
  `.execute(db);
  return rows.rows.length === 1;
}

describe('20261202_000001_mcp_connector_read_grant migration', () => {
  let tempDir: string;
  let db: Kysely<Database>;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'harness-sqlite-connector-read-grant-'));
    db = createSqliteDb(path.join(tempDir, 'store.sqlite'));
  }, 120_000);

  afterEach(async () => {
    await db.destroy();
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('creates the table at the migration and the store round-trips a grant through it', async () => {
    const migrator = await createMigrator(db);
    expect((await migrator.migrateTo(PREVIOUS_MIGRATION)).error).toBeUndefined();
    expect(await tableExists(db)).toBe(false);

    expect((await migrator.migrateTo(THIS_MIGRATION)).error).toBeUndefined();
    expect(await tableExists(db)).toBe(true);

    const store = new SqliteMcpConnectorReadGrantStore(db);
    await store.recordConnectorReadGrant({
      tenant_id: 't1',
      created_by: 'alice',
      mcp_server_name: 'plaid',
      connector_binding: 'setup-of-plaid',
      tool_names: ['get_transactions'],
    });
    expect(
      await store.hasConnectorReadGrant({
        tenant_id: 't1',
        created_by: 'alice',
        mcp_server_name: 'plaid',
        tool_name: 'get_transactions',
        connector_binding: 'setup-of-plaid',
      }),
    ).toBe(true);
  });

  it('rolls back: migrating down past the migration drops the table', async () => {
    const migrator = await createMigrator(db);
    expect((await migrator.migrateToLatest()).error).toBeUndefined();
    expect(await tableExists(db)).toBe(true);

    expect((await migrator.migrateTo(PREVIOUS_MIGRATION)).error).toBeUndefined();
    expect(await tableExists(db)).toBe(false);
  });
});
