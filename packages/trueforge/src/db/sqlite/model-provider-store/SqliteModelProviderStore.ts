import type { ExpressionBuilder, Kysely, Transaction } from 'kysely';
import type { AvailableModel, ModelProviderCheck, ModelProviderManifest } from '../../../schemas/modelProvider';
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
import { jsonbBind, jsonText, nowIso } from '../sqlExpressions';
import type { Database } from '../types';

/** Column list projecting the JSONB columns as parsed JSON (see JSON_RESULT_COLUMNS). */
function recordColumns(eb: ExpressionBuilder<Database, 'model_provider'>) {
  return [
    'tenant_id' as const,
    'name' as const,
    jsonText<ModelProviderManifest>(eb.ref('manifest')).as('manifest'),
    jsonText<ModelProviderCheck>(eb.ref('last_check')).as('last_check'),
    'created_at' as const,
    'updated_at' as const,
  ];
}

export class SqliteModelProviderStore implements IModelProviderStore<Transaction<Database>> {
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
    return await db
      .selectFrom('model_provider')
      .select(recordColumns)
      .where('tenant_id', '=', input.tenant_id)
      .orderBy('name')
      .execute();
  }

  async getProvider(
    input: GetModelProviderInput,
    transaction?: Transaction<Database>,
  ): Promise<ModelProviderRecord | undefined> {
    void input.model_name;
    const db = transaction ?? this.#db;
    return await db
      .selectFrom('model_provider')
      .select(recordColumns)
      .where('tenant_id', '=', input.tenant_id)
      .where('name', '=', input.name)
      .executeTakeFirst();
  }

  /**
   * SQLite has no row-level FOR UPDATE; the required write transaction (BEGIN IMMEDIATE)
   * serializes concurrent writers so RMW of secrets stays consistent.
   */
  async getProviderForUpdate(
    input: GetModelProviderForUpdateInput,
    transaction: Transaction<Database>,
  ): Promise<ModelProviderRecord | undefined> {
    return await transaction
      .selectFrom('model_provider')
      .select(recordColumns)
      .where('tenant_id', '=', input.tenant_id)
      .where('name', '=', input.name)
      .executeTakeFirst();
  }

  async createProvider(
    input: CreateModelProviderInput,
    transaction?: Transaction<Database>,
  ): Promise<ModelProviderRecord> {
    const db = transaction ?? this.#db;
    const timestamp = nowIso();
    try {
      return await db
        .insertInto('model_provider')
        .values({
          tenant_id: input.tenant_id,
          name: input.name,
          manifest: jsonbBind(input.manifest),
          last_check: null,
          created_at: timestamp,
          updated_at: timestamp,
        })
        .returning(recordColumns)
        .executeTakeFirstOrThrow();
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
    const timestamp = nowIso();
    return await db
      .insertInto('model_provider')
      .values({
        tenant_id: input.tenant_id,
        name: input.name,
        manifest: jsonbBind(input.manifest),
        last_check: null,
        created_at: timestamp,
        updated_at: timestamp,
      })
      .onConflict(oc =>
        oc.columns(['tenant_id', 'name']).doUpdateSet({
          manifest: jsonbBind(input.manifest),
          updated_at: timestamp,
        }),
      )
      .returning(recordColumns)
      .executeTakeFirstOrThrow();
  }

  async recordProviderCheck(
    input: RecordModelProviderCheckInput,
    transaction?: Transaction<Database>,
  ): Promise<ModelProviderRecord | undefined> {
    const db = transaction ?? this.#db;
    return await db
      .updateTable('model_provider')
      .set({ last_check: jsonbBind(input.check) })
      .where('tenant_id', '=', input.tenant_id)
      .where('name', '=', input.name)
      .returning(recordColumns)
      .executeTakeFirst();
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
