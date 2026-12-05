import { sql, type Kysely } from 'kysely';

import { withMigrationTransaction } from '../migrationTransaction';

/**
 * The owner's Settings-given permission for a connector's read tools: one row per covered read
 * tool, all rows sharing the connector setup binding and the moment the grant was given. Rows are
 * revoked by the user, or for every user when the connector is deleted or its setup changes.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await withMigrationTransaction(db, async trx => {
    await sql`SET LOCAL lock_timeout = '5s'`.execute(trx);
    await trx.schema
      .createTable('mcp_connector_read_grant')
      .addColumn('tenant_id', 'text', col => col.notNull())
      .addColumn('created_by', 'text', col => col.notNull())
      .addColumn('mcp_server_name', 'text', col => col.notNull())
      .addColumn('tool_name', 'text', col => col.notNull())
      .addColumn('connector_binding', 'text')
      .addColumn('created_at', 'timestamptz', col => col.notNull())
      .addPrimaryKeyConstraint('mcp_connector_read_grant_pkey', [
        'tenant_id',
        'created_by',
        'mcp_server_name',
        'tool_name',
      ])
      .execute();
    await trx.schema
      .createIndex('mcp_connector_read_grant_server_idx')
      .on('mcp_connector_read_grant')
      .columns(['tenant_id', 'mcp_server_name'])
      .execute();
  });
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await withMigrationTransaction(db, async trx => {
    await sql`SET LOCAL lock_timeout = '5s'`.execute(trx);
    await trx.schema.dropTable('mcp_connector_read_grant').execute();
  });
}
