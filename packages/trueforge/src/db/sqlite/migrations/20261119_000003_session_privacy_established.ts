import { sql, type Kysely } from 'kysely';

/**
 * One-way conversation privacy (PRIV-02); existing chats start unestablished.
 * Mirrors db/postgres/migrations/20261119_000003_session_privacy_established.ts.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // Kysely's SqliteAdapter reports supportsTransactionalDdl: false, so every schema-touching migration opens its own transaction.
  await db.transaction().execute(async trx => {
    await sql`ALTER TABLE session ADD COLUMN privacy_established INTEGER NOT NULL DEFAULT 0 CHECK (privacy_established IN (0, 1))`.execute(
      trx,
    );
  });
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.transaction().execute(async trx => {
    await sql`ALTER TABLE session DROP COLUMN privacy_established`.execute(trx);
  });
}
