/**
 * Plans how an export's model providers land on this instance, shared by the
 * dry run (which only reports) and the real import (which writes the plan).
 *
 * An export carries setups without keys, so a restored provider may still
 * need its key; the plan says which ones. A provider already here under the
 * same name (the one the environment keeps, above all) keeps its key and
 * any models the export does not name.
 */
import { MAIN_ASSISTANT_SHARING_KEY } from '@truefoundry/trueforge-core/core/memory/vaultSharing';
import { destinationClassFingerprint, modelDestinationFingerprint } from '../db/modelPrivacyStore';
import type { ModelProviderRecord } from '../db/modelProviderStore';
import { personaForVaultNamespace } from '../runtime/memory/markdownMemoryFiles';
import { WELL_KNOWN_PROVIDER_BASE_URLS, type ModelProviderManifest } from '../schemas/modelProvider';
import type { ImportModelProviderRecord } from './importSchemas';

/** One provider to write, with the manifest it lands as. */
export interface PlannedModelProvider {
  name: string;
  manifest: ModelProviderManifest;
  /** True when the provider lands without a key, so its models cannot answer yet. */
  needsKey: boolean;
}

export interface ModelProviderImportPlan {
  /** Providers to write, in the order the export listed them. */
  writes: PlannedModelProvider[];
  /** Every model name a persona can point at after the import, as `provider/model`. */
  availableModels: string[];
}

/** A persona whose archived model is not available after the import; it keeps that model name verbatim (owner decision B). */
export interface UnavailablePersonaModel {
  personaId: string;
  personaName: string;
  /** The archived model name the persona keeps; turns refuse visibly until it exists here. */
  modelName: string;
}

/**
 * The setup an imported provider lands with: the imported setup wins, a key
 * already here is kept (an export never carries one), and models already
 * here stay listed unless the import names the same model or upstream id.
 * One limit on the win: a provider that already holds a key keeps the kind
 * and address the key belongs to, and only its models and stream timeout
 * come over. Letting an import move a keyed provider to another host or
 * another kind would send the person's key to a server it was not given to.
 */
export function mergeImportedProvider(input: {
  imported: ModelProviderManifest;
  existing: ModelProviderManifest | undefined;
}): ModelProviderManifest {
  const { imported, existing } = input;
  if (existing === undefined) {
    return imported;
  }
  const importedNames = new Set(imported.models.map(model => model.name));
  const importedIds = new Set(imported.models.map(model => model.model_id));
  const kept = existing.models.filter(model => !importedNames.has(model.name) && !importedIds.has(model.model_id));
  const models = [...imported.models, ...kept];
  if (existing.auth === undefined) {
    return { ...imported, models };
  }
  return {
    ...existing,
    models,
    ...(imported.stream_timeout === undefined ? {} : { stream_timeout: imported.stream_timeout }),
  };
}

/**
 * A well-known provider lands on its own API address. An export carries no key, so the person adds one after
 * the import; an address override from the file would send that key to whatever host the file named.
 */
function onDefaultAddress(manifest: ModelProviderManifest): ModelProviderManifest {
  if (manifest.type === 'custom' || manifest.type === 'truefoundry') {
    return manifest;
  }
  return { ...manifest, base_url: WELL_KNOWN_PROVIDER_BASE_URLS[manifest.type] };
}

export function planModelProviderImport(input: {
  imported: readonly ImportModelProviderRecord[];
  existing: readonly ModelProviderRecord[];
  /**
   * True when this instance's providers are managed elsewhere (TrueFoundry),
   * so none can be written here. Nothing is planned for writing, and personas
   * are checked against the models the instance already has.
   */
  managedElsewhere: boolean;
}): ModelProviderImportPlan {
  const existingByName = new Map(input.existing.map(record => [record.name, record.manifest]));
  const imported = input.managedElsewhere ? [] : input.imported;
  const writes: PlannedModelProvider[] = imported.map(entry => {
    const manifest = mergeImportedProvider({
      imported: onDefaultAddress(entry.manifest),
      existing: existingByName.get(entry.name),
    });
    return { name: entry.name, manifest, needsKey: manifest.auth?.api_key === undefined };
  });
  const finalByName = new Map(existingByName);
  for (const write of writes) {
    finalByName.set(write.name, write.manifest);
  }
  const availableModels: string[] = [];
  for (const name of [...finalByName.keys()].sort()) {
    const manifest = finalByName.get(name);
    if (manifest === undefined) {
      continue;
    }
    for (const model of manifest.models) {
      availableModels.push(`${name}/${model.name}`);
    }
  }
  return { writes, availableModels };
}

/**
 * Personas whose archived model is not available after the import. The import
 * never substitutes another model (owner decision B): the persona keeps its
 * archived model name verbatim, its turns refuse visibly while the model is
 * missing, and the summary tells the person to point it at a model here.
 */
/**
 * Destination fingerprint of one model under its final manifest. Pure, so the dry run
 * and the real import compute the same establishment verdict.
 */
export function destinationFingerprintOf(input: {
  manifest: ModelProviderManifest;
  modelId: string;
}): string | undefined {
  const model = input.manifest.models.find(candidate => candidate.model_id === input.modelId);
  if (model === undefined) {
    return undefined;
  }
  return modelDestinationFingerprint({
    provider_type: input.manifest.type,
    base_url: input.manifest.base_url,
    model_id: model.model_id,
  });
}

/**
 * Re-stamps restored sharing grants (DR-08). A grant is established only when its
 * grantee persona was restored, its model exists under the final manifests, and the
 * archived stamp still matches the class fingerprint at that destination. Anything
 * else is preserved but withheld (empty stamp): a later boot never upgrades it, and
 * recall treats it as invalid until the person re-confirms the grant.
 */
/** Class fingerprint for a model FQN against final manifests, or undefined when the model is unavailable here. */
export function classFingerprintForFqn(input: {
  fqn: string;
  finalManifests: ReadonlyMap<string, ModelProviderManifest>;
  designatedFingerprintFor: (input: {
    providerName: string;
    manifest: ModelProviderManifest;
    modelId: string;
  }) => string | undefined;
}): string | undefined {
  const slash = input.fqn.indexOf('/');
  if (slash <= 0) {
    return undefined;
  }
  const providerName = input.fqn.slice(0, slash);
  const modelName = input.fqn.slice(slash + 1);
  const manifest = input.finalManifests.get(providerName);
  const model = manifest?.models.find(candidate => candidate.name === modelName);
  if (manifest === undefined || model === undefined) {
    return undefined;
  }
  const designated = input.designatedFingerprintFor({ providerName, manifest, modelId: model.model_id });
  return destinationClassFingerprint({
    destination_fingerprint: modelDestinationFingerprint({
      provider_type: manifest.type,
      base_url: manifest.base_url,
      model_id: model.model_id,
    }),
    designated_private: designated !== undefined,
  });
}

export function planSharingRestore(input: {
  archivedShares: Readonly<Record<string, readonly string[]>>;
  archivedStamps: Readonly<Record<string, Readonly<Record<string, string>>>>;
  personas: readonly { id: string; display_name: string; model_name: string | null; created_by: string }[];
  finalManifests: ReadonlyMap<string, ModelProviderManifest>;
  /** Class fingerprint of the instance default model, for @assistant grants; absent withholds them. */
  mainClassFingerprint?: string | undefined;
  /** Destination fingerprint a restored or existing designation binds this model to, when designated private. */
  designatedFingerprintFor: (input: {
    providerName: string;
    manifest: ModelProviderManifest;
    modelId: string;
  }) => string | undefined;
}): { stamps: Record<string, Record<string, string>>; withheldCount: number } {
  const byKey = new Map<string, { id: string; display_name: string; model_name: string | null; created_by: string }>();
  const byDisplayName = new Map(input.personas.map(persona => [persona.display_name, persona]));
  for (const persona of input.personas) {
    byKey.set(persona.id, persona);
    byKey.set(persona.display_name, persona);
  }
  const stamps: Record<string, Record<string, string>> = {};
  let withheldCount = 0;
  for (const [key, namespaces] of Object.entries(input.archivedShares)) {
    const persona = byKey.get(key);
    let classFingerprint: string | undefined;
    if (key === MAIN_ASSISTANT_SHARING_KEY) {
      classFingerprint = input.mainClassFingerprint;
    } else if (persona !== undefined && persona.model_name !== null) {
      classFingerprint = classFingerprintForFqn({
        fqn: persona.model_name,
        finalManifests: input.finalManifests,
        designatedFingerprintFor: input.designatedFingerprintFor,
      });
    }
    stamps[key] = {};
    for (const namespace of namespaces) {
      const archivedStamp = input.archivedStamps[key]?.[namespace];
      // Same-owner rule (DEC-25): a persona namespace is withheld when its owner
      // persona was imported under a different owner than the grantee. The reserved
      // @assistant grantee stands for the importing instance owner. An owner with no
      // imported persona record follows the stamp match, as established grants did.
      const ownerName = personaForVaultNamespace(namespace);
      const owner = ownerName === null ? undefined : byDisplayName.get(ownerName);
      const sameOwner = owner === undefined || persona === undefined || owner.created_by === persona.created_by;
      if (
        sameOwner &&
        classFingerprint !== undefined &&
        archivedStamp !== undefined &&
        archivedStamp === classFingerprint
      ) {
        stamps[key][namespace] = classFingerprint;
      } else {
        stamps[key][namespace] = '';
        withheldCount += 1;
      }
    }
  }
  return { stamps, withheldCount };
}

export function planUnavailablePersonaModels(input: {
  personas: readonly { id: string; display_name: string; model_name: string | null }[];
  plan: ModelProviderImportPlan;
}): UnavailablePersonaModel[] {
  const available = new Set(input.plan.availableModels);
  const unavailable: UnavailablePersonaModel[] = [];
  for (const persona of input.personas) {
    if (persona.model_name === null || available.has(persona.model_name)) {
      continue;
    }
    unavailable.push({
      personaId: persona.id,
      personaName: persona.display_name,
      modelName: persona.model_name,
    });
  }
  return unavailable;
}
