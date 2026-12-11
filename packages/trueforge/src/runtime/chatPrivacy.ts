/**
 * Where a chat's words go, by designation (PRIV-01): a model may answer
 * without leaving the user's trust boundary only when the user has marked
 * it private for its current destination. A local address alone establishes
 * nothing — undeclared models count as external wherever they run.
 */
import type { IModelPrivacyStore } from '../db/modelPrivacyStore';
import type { IModelProviderStore } from '../db/modelProviderStore';
import { classifyModelFqn, parseModelFqn } from './privacyPolicy';

/** A provider that answers the chat from a model not marked private. */
export interface HostedModelProvider {
  /** Adapter type, for example `anthropic` or `custom`. */
  type: string;
  /** The provider's configured name. */
  name: string;
}

export interface ChatPrivacy {
  /** True when any model that may answer the chat is not marked private. */
  leaves_machine: boolean;
  hosted_providers: HostedModelProvider[];
}

/**
 * Where the chat's words go, given every model that may answer it. A model
 * whose provider or model is not configured counts as hosted under its
 * provider's name, since nothing says it is private.
 */
export async function chatPrivacy({
  tenantId,
  modelNames,
  modelProviderStore,
  modelPrivacyStore,
}: {
  tenantId: string;
  modelNames: readonly string[];
  modelProviderStore: Pick<IModelProviderStore, 'getProvider'>;
  modelPrivacyStore: IModelPrivacyStore;
}): Promise<ChatPrivacy> {
  const hosted = new Map<string, HostedModelProvider>();
  for (const modelName of new Set(modelNames)) {
    const parsed = parseModelFqn(modelName);
    const providerName = parsed?.provider_name ?? modelName;
    if (hosted.has(providerName)) {
      continue;
    }
    const classified = await classifyModelFqn({
      tenant_id: tenantId,
      fqn: modelName,
      modelProviderStore,
      modelPrivacyStore,
    });
    if (classified?.classification === 'private') {
      continue;
    }
    const provider =
      parsed === undefined
        ? undefined
        : await modelProviderStore.getProvider({
            tenant_id: tenantId,
            name: parsed.provider_name,
            model_name: parsed.model_name,
          });
    hosted.set(providerName, {
      type: provider?.manifest.type ?? 'custom',
      name: providerName,
    });
  }
  const hostedProviders = [...hosted.values()];
  return { leaves_machine: hostedProviders.length > 0, hosted_providers: hostedProviders };
}
