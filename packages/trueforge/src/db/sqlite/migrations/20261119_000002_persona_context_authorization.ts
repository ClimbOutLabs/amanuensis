import { sql, type Kysely } from 'kysely';

const DEFAULT_AUTHORIZATION =
  '{"general_memory":{"status":"unconfigured","destination_fingerprint":null},"learned_profile":{"status":"unconfigured","destination_fingerprint":null}}';

/**
 * Per-persona General Memory / Learned Profile decisions (CTX-02), unconfigured for existing personas.
 * Mirrors db/postgres/migrations/20261119_000002_persona_context_authorization.ts.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // Kysely's SqliteAdapter reports supportsTransactionalDdl: false, so every schema-touching migration opens its own transaction.
  await db.transaction().execute(async trx => {
    await sql`ALTER TABLE persona ADD COLUMN context_authorization BLOB NOT NULL DEFAULT ${sql.lit(DEFAULT_AUTHORIZATION)}`.execute(
      trx,
    );
    await sql`ALTER TABLE persona ADD COLUMN authorization_revision INTEGER NOT NULL DEFAULT 0`.execute(trx);
  });
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.transaction().execute(async trx => {
    await sql`ALTER TABLE persona DROP COLUMN authorization_revision`.execute(trx);
    await sql`ALTER TABLE persona DROP COLUMN context_authorization`.execute(trx);
  });
}
