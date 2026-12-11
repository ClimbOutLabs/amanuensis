import type { Kysely, Selectable, Transaction } from 'kysely';
import type { AvailableModel } from '../../../schemas/modelProvider';
import {
  flattenProviderModels,
  ModelProviderNameConflictError,
  type CreateModelProviderInput,
  type GetModelProviderForUpdateInput,
  type GetModelProviderInput,
  type IModelProviderStore,
  type ListModelProvidersInput,
  type ModelProviderRecord,
  type RecordModelProviderCheckInput,
  type UpsertModelProviderInput,
} from '../../modelProviderStore';
import { isUniqueViolation } from '../client';
import { json, now } from '../sqlExpressions';
import type { Database, ModelProviderTable } from '../types';

function toRecord(row: Selectable<ModelProviderTable>): ModelProviderRecord {
  return {
    tenant_id: row.tenant_id,
    name: row.name,
    manifest: row.manifest,
    last_check: row.last_check,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}

export class PostgresModelProviderStore implements IModelProviderStore<Transaction<Database>> {
  readonly managedElsewhere = false;

  readonly #db: Kysely<Database>;

  constructor(db: Kysely<Database>) {
    this.#db = db;
  }

  async listProviders(
    input: ListModelProvidersInput,
    transaction?: Transaction<Database>,
  ): Promise<ModelProviderRecord[]> {
    const db = transaction ?? this.#db;
    const rows = await db
      .selectFrom('model_provider')
      .selectAll()
      .where('tenant_id', '=', input.tenant_id)
      .orderBy('name')
      .execute();
    return rows.map(toRecord);
  }

  async getProvider(
    input: GetModelProviderInput,
    transaction?: Transaction<Database>,
  ): Promise<ModelProviderRecord | undefined> {
    void input.model_name;
    const db = transaction ?? this.#db;
    const row = await db
      .selectFrom('model_provider')
      .selectAll()
      .where('tenant_id', '=', input.tenant_id)
      .where('name', '=', input.name)
      .executeTakeFirst();
    return row === undefined ? undefined : toRecord(row);
  }

  async getProviderForUpdate(
    input: GetModelProviderForUpdateInput,
    transaction: Transaction<Database>,
  ): Promise<ModelProviderRecord | undefined> {
    const row = await transaction
      .selectFrom('model_provider')
      .selectAll()
      .where('tenant_id', '=', input.tenant_id)
      .where('name', '=', input.name)
      .forUpdate()
      .executeTakeFirst();
    return row ? toRecord(row) : undefined;
  }

  async createProvider(
    input: CreateModelProviderInput,
    transaction?: Transaction<Database>,
  ): Promise<ModelProviderRecord> {
    const db = transaction ?? this.#db;
    try {
      const row = await db
        .insertInto('model_provider')
        .values({
          tenant_id: input.tenant_id,
          name: input.name,
          manifest: json(input.manifest),
          last_check: null,
          created_at: now(),
          updated_at: now(),
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      return toRecord(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ModelProviderNameConflictError({ tenant_id: input.tenant_id, name: input.name }, { cause: error });
      }
      throw error;
    }
  }

  async upsertProvider(
    input: UpsertModelProviderInput,
    transaction?: Transaction<Database>,
  ): Promise<ModelProviderRecord> {
    const db = transaction ?? this.#db;
    const row = await db
      .insertInto('model_provider')
      .values({
        tenant_id: input.tenant_id,
        name: input.name,
        manifest: json(input.manifest),
        last_check: null,
        created_at: now(),
        updated_at: now(),
      })
      .onConflict(oc =>
        oc.columns(['tenant_id', 'name']).doUpdateSet({
          manifest: json(input.manifest),
          updated_at: now(),
        }),
      )
      .returningAll()
      .executeTakeFirstOrThrow();
    return toRecord(row);
  }

  async recordProviderCheck(
    input: RecordModelProviderCheckInput,
    transaction?: Transaction<Database>,
  ): Promise<ModelProviderRecord | undefined> {
    const db = transaction ?? this.#db;
    const row = await db
      .updateTable('model_provider')
      .set({ last_check: json(input.check) })
      .where('tenant_id', '=', input.tenant_id)
      .where('name', '=', input.name)
      .returningAll()
      .executeTakeFirst();
    return row === undefined ? undefined : toRecord(row);
  }

  async listModels(input: ListModelProvidersInput, transaction?: Transaction<Database>): Promise<AvailableModel[]> {
    const db = transaction ?? this.#db;
    const records = await this.listProviders(input, transaction);
    const designationRows = await db
      .selectFrom('model_privacy_designation')
      .selectAll()
      .where('tenant_id', '=', input.tenant_id)
      .execute();
    return flattenProviderModels(
      records,
      designationRows.map(row => ({
        tenant_id: row.tenant_id,
        provider_name: row.provider_name,
        model_id: row.model_id,
        destination_fingerprint: row.destination_fingerprint,
        designated_private: row.designated_private !== 0,
        updated_at: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
      })),
    );
  }

  async deleteProvider(input: GetModelProviderInput, transaction?: Transaction<Database>): Promise<boolean> {
    const db = transaction ?? this.#db;
    const result = await db
      .deleteFrom('model_provider')
      .where('tenant_id', '=', input.tenant_id)
      .where('name', '=', input.name)
      .executeTakeFirst();
    return result.numDeletedRows > 0n;
  }
}
