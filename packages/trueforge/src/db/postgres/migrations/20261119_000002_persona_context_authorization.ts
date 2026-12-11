import { sql, type Kysely } from 'kysely';

import { withMigrationTransaction } from '../migrationTransaction';

const DEFAULT_AUTHORIZATION =
  '{"general_memory":{"status":"unconfigured","destination_fingerprint":null},"learned_profile":{"status":"unconfigured","destination_fingerprint":null}}';

/** Per-persona General Memory / Learned Profile decisions (CTX-02), unconfigured for existing personas. */
export async function up(db: Kysely<unknown>): Promise<void> {
  await withMigrationTransaction(db, async trx => {
    await sql`SET LOCAL lock_timeout = '5s'`.execute(trx);
    await trx.schema
      .alterTable('persona')
      .addColumn('context_authorization', 'text', col => col.notNull().defaultTo(DEFAULT_AUTHORIZATION))
      .execute();
    await trx.schema
      .alterTable('persona')
      .addColumn('authorization_revision', 'integer', col => col.notNull().defaultTo(0))
      .execute();
  });
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await withMigrationTransaction(db, async trx => {
    await sql`SET LOCAL lock_timeout = '5s'`.execute(trx);
    await trx.schema.alterTable('persona').dropColumn('authorization_revision').execute();
    await trx.schema.alterTable('persona').dropColumn('context_authorization').execute();
  });
}
