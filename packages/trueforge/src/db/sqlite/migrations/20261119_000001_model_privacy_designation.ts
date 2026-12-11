import { sql, type Kysely } from 'kysely';

/**
 * Per-model privacy designations bound to a destination fingerprint (PRIV-01).
 * Mirrors db/postgres/migrations/20261119_000001_model_privacy_designation.ts.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // Kysely's SqliteAdapter reports supportsTransactionalDdl: false, so every schema-touching migration opens its own transaction.
  await db.transaction().execute(async trx => {
    await sql`
      CREATE TABLE model_privacy_designation (
        tenant_id TEXT NOT NULL,
        provider_name TEXT NOT NULL,
        model_id TEXT NOT NULL,
        destination_fingerprint TEXT NOT NULL,
        designated_private INTEGER NOT NULL DEFAULT 0 CHECK (designated_private IN (0, 1)),
        updated_at TEXT NOT NULL,
        PRIMARY KEY (tenant_id, provider_name, model_id)
      ) STRICT
    `.execute(trx);
  });
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.transaction().execute(async trx => {
    await sql`DROP TABLE model_privacy_designation`.execute(trx);
  });
}
