import { sql, type Kysely } from 'kysely';

/**
 * The owner's Settings-given permission for a connector's read tools: one row per covered read
 * tool, all rows sharing the connector setup binding and the moment the grant was given. Rows are
 * revoked by the user, or for every user when the connector is deleted or its setup changes.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // Kysely's SqliteAdapter reports supportsTransactionalDdl: false, so the Migrator runs this
  // outside any transaction; every schema-touching migration opens its own (see sqlite/AGENTS.md).
  await db.transaction().execute(async trx => {
    await sql`
      CREATE TABLE mcp_connector_read_grant (
        tenant_id TEXT NOT NULL,
        created_by TEXT NOT NULL,
        mcp_server_name TEXT NOT NULL,
        tool_name TEXT NOT NULL,
        connector_binding TEXT,
        created_at TEXT NOT NULL,
        PRIMARY KEY (tenant_id, created_by, mcp_server_name, tool_name)
      ) STRICT
    `.execute(trx);
    await sql`
      CREATE INDEX mcp_connector_read_grant_server_idx
      ON mcp_connector_read_grant (tenant_id, mcp_server_name)
    `.execute(trx);
  });
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.transaction().execute(async trx => {
    await sql`DROP TABLE mcp_connector_read_grant`.execute(trx);
  });
}
