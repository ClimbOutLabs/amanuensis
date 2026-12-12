import { sql, type Kysely } from 'kysely';

/**
 * JSONB encoding of the default decision record, as a blob literal. Persona is a
 * STRICT table, so a text-literal DEFAULT on a BLOB column fails with "type mismatch
 * on DEFAULT" as soon as the table holds a row (fresh installs never noticed).
 */
const DEFAULT_AUTHORIZATION_BLOB =
  "X'CC83C70E67656E6572616C5F6D656D6F7279CC2F67737461747573C70C756E636F6E66696775726564C71764657374696E6174696F6E5F66696E6765727072696E7400C70F6C6561726E65645F70726F66696C65CC2F67737461747573C70C756E636F6E66696775726564C71764657374696E6174696F6E5F66696E6765727072696E7400'";

/**
 * Per-persona General Memory / Learned Profile decisions (CTX-02), unconfigured for existing personas.
 * Mirrors db/postgres/migrations/20261119_000002_persona_context_authorization.ts.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // Kysely's SqliteAdapter reports supportsTransactionalDdl: false, so every schema-touching migration opens its own transaction.
  await db.transaction().execute(async trx => {
    await sql`ALTER TABLE persona ADD COLUMN context_authorization BLOB NOT NULL DEFAULT ${sql.raw(DEFAULT_AUTHORIZATION_BLOB)}`.execute(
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
