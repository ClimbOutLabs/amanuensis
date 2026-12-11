import { Kysely, type Transaction } from 'kysely';
import { createHash } from 'node:crypto';

/**
 * Per-model privacy designations (PRIV-01): the user's declaration that a model
 * is private, bound to the exact destination fingerprint it was confirmed for.
 * Kept in its own table beside the provider manifest so env-managed providers
 * rebuilt at boot and whole-manifest replaces cannot lose or revive them;
 * destination changes delete rows at write time (see `reconcileDesignations`
 * in runtime/privacyPolicy.ts).
 */
export interface ModelPrivacyDesignationTable {
  tenant_id: string;
  provider_name: string;
  model_id: string;
  destination_fingerprint: string;
  designated_private: number;
  updated_at: string | Date;
}

export interface ModelPrivacyDatabase {
  model_privacy_designation: ModelPrivacyDesignationTable;
}

export interface ModelPrivacyDesignation {
  tenant_id: string;
  provider_name: string;
  model_id: string;
  destination_fingerprint: string;
  designated_private: boolean;
  updated_at: string;
}

export interface ModelPrivacyDesignationKey {
  provider_name: string;
  model_id: string;
}

/** Fingerprint of the destination a model_id is served by: provider type + base_url + model_id. */
export function modelDestinationFingerprint(input: {
  provider_type: string;
  base_url: string | undefined;
  model_id: string;
}): string {
  return createHash('sha256')
    .update(`${input.provider_type}\n${input.base_url ?? ''}\n${input.model_id}`)
    .digest('hex');
}

/** Grant/confirmation fingerprint: destination plus classification at confirmation time (PRIV-07). */
export function destinationClassFingerprint(input: {
  destination_fingerprint: string;
  designated_private: boolean;
}): string {
  return createHash('sha256')
    .update(`${input.destination_fingerprint}\n${input.designated_private ? 'private' : 'external'}`)
    .digest('hex');
}

function toDesignation(row: ModelPrivacyDesignationTable): ModelPrivacyDesignation {
  return {
    tenant_id: row.tenant_id,
    provider_name: row.provider_name,
    model_id: row.model_id,
    destination_fingerprint: row.destination_fingerprint,
    designated_private: row.designated_private !== 0,
    updated_at: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
  };
}

/** A connection or transaction this store can run on; transactions make designation writes atomic with provider writes. */
export type ModelPrivacyDb = Kysely<ModelPrivacyDatabase> | Transaction<ModelPrivacyDatabase>;

/**
 * Narrows an unknown transaction handle (from a host store's transaction) to this
 * store's connection type. A transaction from either dialect's Kysely is one at
 * runtime; anything else reads as no transaction rather than running elsewhere.
 */
export function modelPrivacyDbFor(transaction: unknown): ModelPrivacyDb | undefined {
  return transaction instanceof Kysely ? transaction : undefined;
}

export interface IModelPrivacyStore<TTransaction = ModelPrivacyDb> {
  getDesignation(
    input: {
      tenant_id: string;
      provider_name: string;
      model_id: string;
    },
    transaction?: TTransaction,
  ): Promise<ModelPrivacyDesignation | undefined>;
  listDesignations(input: { tenant_id: string }, transaction?: TTransaction): Promise<ModelPrivacyDesignation[]>;
  setDesignation(
    input: Omit<ModelPrivacyDesignation, 'updated_at'> & { now?: Date },
    transaction?: TTransaction,
  ): Promise<ModelPrivacyDesignation>;
  deleteDesignation(
    input: { tenant_id: string; provider_name: string; model_id: string },
    transaction?: TTransaction,
  ): Promise<void>;
  deleteProviderDesignations(
    input: { tenant_id: string; provider_name: string },
    transaction?: TTransaction,
  ): Promise<void>;
  /** Deletes every designation for the tenant whose key is not in `keep` (destination-change reconciliation). */
  deleteStaleDesignations(
    input: { tenant_id: string; keep: ModelPrivacyDesignationKey[] },
    transaction?: TTransaction,
  ): Promise<void>;
}

export class ModelPrivacyStore implements IModelPrivacyStore<ModelPrivacyDb> {
  readonly #db: Kysely<ModelPrivacyDatabase>;

  constructor(db: Kysely<ModelPrivacyDatabase>) {
    this.#db = db;
  }

  async getDesignation(
    input: {
      tenant_id: string;
      provider_name: string;
      model_id: string;
    },
    transaction?: ModelPrivacyDb | undefined,
  ): Promise<ModelPrivacyDesignation | undefined> {
    const row = await (transaction ?? this.#db)
      .selectFrom('model_privacy_designation')
      .selectAll()
      .where('tenant_id', '=', input.tenant_id)
      .where('provider_name', '=', input.provider_name)
      .where('model_id', '=', input.model_id)
      .executeTakeFirst();
    return row === undefined ? undefined : toDesignation(row);
  }

  async listDesignations(
    input: { tenant_id: string },
    transaction?: ModelPrivacyDb | undefined,
  ): Promise<ModelPrivacyDesignation[]> {
    const rows = await (transaction ?? this.#db)
      .selectFrom('model_privacy_designation')
      .selectAll()
      .where('tenant_id', '=', input.tenant_id)
      .execute();
    return rows.map(toDesignation);
  }

  async setDesignation(
    input: Omit<ModelPrivacyDesignation, 'updated_at'> & { now?: Date },
    transaction?: ModelPrivacyDb | undefined,
  ): Promise<ModelPrivacyDesignation> {
    const updated_at = (input.now ?? new Date()).toISOString();
    const values: ModelPrivacyDesignationTable = {
      tenant_id: input.tenant_id,
      provider_name: input.provider_name,
      model_id: input.model_id,
      destination_fingerprint: input.destination_fingerprint,
      designated_private: input.designated_private ? 1 : 0,
      updated_at,
    };
    await (transaction ?? this.#db)
      .insertInto('model_privacy_designation')
      .values(values)
      .onConflict(conflict =>
        conflict.columns(['tenant_id', 'provider_name', 'model_id']).doUpdateSet({
          destination_fingerprint: values.destination_fingerprint,
          designated_private: values.designated_private,
          updated_at,
        }),
      )
      .execute();
    return toDesignation(values);
  }

  async deleteDesignation(
    input: { tenant_id: string; provider_name: string; model_id: string },
    transaction?: ModelPrivacyDb | undefined,
  ): Promise<void> {
    await (transaction ?? this.#db)
      .deleteFrom('model_privacy_designation')
      .where('tenant_id', '=', input.tenant_id)
      .where('provider_name', '=', input.provider_name)
      .where('model_id', '=', input.model_id)
      .execute();
  }

  async deleteProviderDesignations(
    input: { tenant_id: string; provider_name: string },
    transaction?: ModelPrivacyDb | undefined,
  ): Promise<void> {
    await (transaction ?? this.#db)
      .deleteFrom('model_privacy_designation')
      .where('tenant_id', '=', input.tenant_id)
      .where('provider_name', '=', input.provider_name)
      .execute();
  }

  async deleteStaleDesignations(
    input: { tenant_id: string; keep: ModelPrivacyDesignationKey[] },
    transaction?: ModelPrivacyDb | undefined,
  ): Promise<void> {
    const db = transaction ?? this.#db;
    const keepKeys = new Set(input.keep.map(entry => `${entry.provider_name}\u0000${entry.model_id}`));
    const rows = await db
      .selectFrom('model_privacy_designation')
      .select(['provider_name', 'model_id'])
      .where('tenant_id', '=', input.tenant_id)
      .execute();
    const stale = rows.filter(row => !keepKeys.has(`${row.provider_name}\u0000${row.model_id}`));
    if (stale.length === 0) {
      return;
    }
    await db
      .deleteFrom('model_privacy_designation')
      .where('tenant_id', '=', input.tenant_id)
      .where(eb =>
        eb.or(
          stale.map(row => eb.and([eb('provider_name', '=', row.provider_name), eb('model_id', '=', row.model_id)])),
        ),
      )
      .execute();
  }
}
