/**
 * Configured model providers: identity columns plus the Zod-validated
 * `ModelProviderManifest` document. Implementations: Postgres, Sqlite, and
 * TrueFoundry (read-only ServiceFoundry server listing).
 */
import type { ResourceName } from '../schemas/common';
import type { AvailableModel, ModelProviderCheck, ModelProviderManifest } from '../schemas/modelProvider';
import { modelDestinationFingerprint, type ModelPrivacyDesignation } from './modelPrivacyStore';

export interface ModelProviderRecord {
  tenant_id: string;
  name: ResourceName;
  manifest: ModelProviderManifest;
  /** Outcome of the save-time connection check; null when no check has run for this provider. */
  last_check: ModelProviderCheck | null;
  /** ISO-8601 UTC instant. */
  created_at: string;
  /** ISO-8601 UTC instant. */
  updated_at: string;
}

export interface ListModelProvidersInput {
  tenant_id: string;
}

export interface GetModelProviderInput {
  tenant_id: string;
  name: string;
  model_name: string;
}

export interface GetModelProviderForUpdateInput {
  tenant_id: string;
  name: string;
}

export interface CreateModelProviderInput {
  tenant_id: string;
  /** Derived from the document by `modelProviderName`, never chosen by the caller. */
  name: ResourceName;
  manifest: ModelProviderManifest;
}

/** Same shape as create for now; kept as a distinct name for the upsert path. */
export type UpsertModelProviderInput = CreateModelProviderInput;

export interface RecordModelProviderCheckInput {
  tenant_id: string;
  name: string;
  check: ModelProviderCheck;
}

/** Unique `(tenant_id, name)` violation on create. */
export class ModelProviderNameConflictError extends Error {
  readonly tenant_id: string;
  readonly provider_name: string;

  constructor({ tenant_id, name }: { tenant_id: string; name: string }, options?: ErrorOptions) {
    super(`Model provider name already exists: ${name}`, options);
    this.name = 'ModelProviderNameConflictError';
    this.tenant_id = tenant_id;
    this.provider_name = name;
  }
}

export interface IModelProviderStore<TTransaction = never> {
  /**
   * True when the providers live somewhere else (TrueFoundry) and every write
   * here is refused. Callers that would write, such as an import, check this
   * instead of finding out from a thrown error.
   */
  readonly managedElsewhere: boolean;
  listProviders(input: ListModelProvidersInput, transaction?: TTransaction): Promise<ModelProviderRecord[]>;
  getProvider(input: GetModelProviderInput, transaction?: TTransaction): Promise<ModelProviderRecord | undefined>;
  /**
   * Load one provider while holding a row lock for the lifetime of `transaction`.
   * Postgres: `SELECT … FOR UPDATE`. SQLite: plain read under a write txn (BEGIN IMMEDIATE).
   * Required before read-modify-write of secrets so concurrent keep/rotate cannot interleave.
   */
  getProviderForUpdate(
    input: GetModelProviderForUpdateInput,
    transaction: TTransaction,
  ): Promise<ModelProviderRecord | undefined>;
  /** Inserts a new provider. Throws ModelProviderNameConflictError on name clash. */
  createProvider(input: CreateModelProviderInput, transaction?: TTransaction): Promise<ModelProviderRecord>;
  /** Single-row write: creates the provider or replaces the whole manifest (models included). */
  upsertProvider(input: UpsertModelProviderInput, transaction?: TTransaction): Promise<ModelProviderRecord>;
  /**
   * Stores the outcome of the save-time connection check on the provider row, apart from the
   * manifest (the check is a fact about the row, not part of the person's configuration).
   * Returns the updated record, or undefined when no row matched.
   */
  recordProviderCheck(
    input: RecordModelProviderCheckInput,
    transaction?: TTransaction,
  ): Promise<ModelProviderRecord | undefined>;
  /** Flattens manifests into the FQN read view for GET /models. */
  listModels(input: ListModelProvidersInput, transaction?: TTransaction): Promise<AvailableModel[]>;
  /** Deletes a provider. Returns true if a row was deleted, false if none matched. */
  deleteProvider(input: GetModelProviderInput, transaction?: TTransaction): Promise<boolean>;
}

/** Application-side flatten shared by both store implementations. */
export function flattenProviderModels(
  records: ModelProviderRecord[],
  designations?: readonly ModelPrivacyDesignation[],
): AvailableModel[] {
  const byKey = new Map((designations ?? []).map(row => [`${row.provider_name}\u0000${row.model_id}`, row]));
  return records.flatMap(record =>
    record.manifest.models.map(model => {
      const designation = byKey.get(`${record.name}\u0000${model.model_id}`);
      const fingerprint = modelDestinationFingerprint({
        provider_type: record.manifest.type,
        base_url: record.manifest.base_url,
        model_id: model.model_id,
      });
      const privacy_designated_private =
        designation?.designated_private === true && designation.destination_fingerprint === fingerprint;
      return {
        name: `${record.name}/${model.name}`,
        model_id: model.model_id,
        provider: { name: record.name },
        properties: model.properties,
        ...(privacy_designated_private ? { privacy_designated_private: true } : {}),
      };
    }),
  );
}
