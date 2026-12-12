import { sql, type Kysely } from 'kysely';

import { withMigrationTransaction } from '../migrationTransaction';

/** Per-model privacy designations bound to a destination fingerprint (PRIV-01). */
export async function up(db: Kysely<unknown>): Promise<void> {
  await withMigrationTransaction(db, async trx => {
    await sql`SET LOCAL lock_timeout = '5s'`.execute(trx);
    await trx.schema
      .createTable('model_privacy_designation')
      .addColumn('tenant_id', 'text', col => col.notNull())
      .addColumn('provider_name', 'text', col => col.notNull())
      .addColumn('model_id', 'text', col => col.notNull())
      .addColumn('destination_fingerprint', 'text', col => col.notNull())
      .addColumn('designated_private', 'integer', col => col.notNull().defaultTo(0))
      .addColumn('updated_at', 'timestamptz', col => col.notNull())
      .addPrimaryKeyConstraint('model_privacy_designation_pk', ['tenant_id', 'provider_name', 'model_id'])
      .execute();
  });
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await withMigrationTransaction(db, async trx => {
    await sql`SET LOCAL lock_timeout = '5s'`.execute(trx);
    await trx.schema.dropTable('model_privacy_designation').execute();
  });
}
