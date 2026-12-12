import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { ModelPrivacyStore, modelDestinationFingerprint } from '../../../src/db/modelPrivacyStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteModelProviderStore } from '../../../src/db/sqlite/model-provider-store/SqliteModelProviderStore';
import { chatPrivacy } from '../../../src/runtime/chatPrivacy';

async function makeStores(): Promise<{
  store: SqliteModelProviderStore;
  privacyStore: ModelPrivacyStore;
}> {
  const db = createSqliteDb(':memory:');
  await migrateSqliteToLatest(db);
  const store = new SqliteModelProviderStore(db);
  const privacyStore = new ModelPrivacyStore(db);
  for (const [name, provider] of Object.entries({
    anthropic: { type: 'anthropic' as const, base_url: 'https://api.anthropic.com/v1' },
    ollama: { type: 'openai' as const, base_url: 'http://localhost:11434/v1' },
  })) {
    await store.upsertProvider({
      tenant_id: 'default',
      name,
      manifest: {
        ...provider,
        auth: { api_key: 'invented-key' },
        models: ['claude-sonnet-4-6', 'claude-haiku-4-5', 'llama3'].map(model => ({
          model_id: model,
          name: model,
          properties: { context_length: 8192, max_output_tokens: 1024 },
        })),
      },
    });
  }
  return { store, privacyStore };
}

async function designate(
  privacyStore: ModelPrivacyStore,
  input: { provider_name: string; provider_type: string; base_url: string; model_id: string },
): Promise<void> {
  await privacyStore.setDesignation({
    tenant_id: 'default',
    provider_name: input.provider_name,
    model_id: input.model_id,
    destination_fingerprint: modelDestinationFingerprint({
      provider_type: input.provider_type,
      base_url: input.base_url,
      model_id: input.model_id,
    }),
    designated_private: true,
  });
}

describe('chatPrivacy', () => {
  it('counts an undeclared local model as external (PRIV-01: local length is not private)', async () => {
    const { store, privacyStore } = await makeStores();

    expect(
      await chatPrivacy({
        tenantId: 'default',
        modelNames: ['ollama/llama3'],
        modelProviderStore: store,
        modelPrivacyStore: privacyStore,
      }),
    ).toEqual({ leaves_machine: true, hosted_providers: [{ type: 'openai', name: 'ollama' }] });
  });

  it('stays private only for models the user designated private at the current destination', async () => {
    const { store, privacyStore } = await makeStores();
    await designate(privacyStore, {
      provider_name: 'anthropic',
      provider_type: 'anthropic',
      base_url: 'https://api.anthropic.com/v1',
      model_id: 'claude-sonnet-4-6',
    });

    expect(
      await chatPrivacy({
        tenantId: 'default',
        modelNames: ['anthropic/claude-sonnet-4-6'],
        modelProviderStore: store,
        modelPrivacyStore: privacyStore,
      }),
    ).toEqual({ leaves_machine: false, hosted_providers: [] });
  });

  it('counts a designation whose destination changed as external', async () => {
    const { store, privacyStore } = await makeStores();
    await designate(privacyStore, {
      provider_name: 'ollama',
      provider_type: 'openai',
      base_url: 'http://localhost:9999/v1',
      model_id: 'llama3',
    });

    expect(
      await chatPrivacy({
        tenantId: 'default',
        modelNames: ['ollama/llama3'],
        modelProviderStore: store,
        modelPrivacyStore: privacyStore,
      }),
    ).toEqual({ leaves_machine: true, hosted_providers: [{ type: 'openai', name: 'ollama' }] });
  });

  it('names each non-private provider once, and a model with no configured provider as hosted', async () => {
    const { store, privacyStore } = await makeStores();

    expect(
      await chatPrivacy({
        tenantId: 'default',
        modelNames: ['ollama/llama3', 'anthropic/claude-sonnet-4-6', 'anthropic/claude-haiku-4-5', 'missing/model'],
        modelProviderStore: store,
        modelPrivacyStore: privacyStore,
      }),
    ).toEqual({
      leaves_machine: true,
      hosted_providers: [
        { type: 'openai', name: 'ollama' },
        { type: 'anthropic', name: 'anthropic' },
        { type: 'custom', name: 'missing' },
      ],
    });
  });
});
