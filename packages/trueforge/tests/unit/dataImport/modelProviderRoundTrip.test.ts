/**
 * The whole path a provider setup travels: seeded with a planted key on one
 * instance, exported (the key in no archive entry, in any field), imported
 * into a fresh instance, and restored as a setup waiting for its key, with
 * the persona that points at it and the person's name intact.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Transaction } from 'kysely';
import { createLogger } from 'winston';

import { McpCatalog } from '../../../src/catalog/McpCatalog';
import { runDataImport, type DataImportDeps } from '../../../src/dataImport/importService';
import { DeliveryStore } from '../../../src/db/deliveryStore';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import {
  ModelPrivacyStore,
  destinationClassFingerprint,
  modelDestinationFingerprint,
} from '../../../src/db/modelPrivacyStore';
import type { IModelProviderStore } from '../../../src/db/modelProviderStore';
import { ReachSettingsStore } from '../../../src/db/reachSettingsStore';
import { SentinelAuditStore } from '../../../src/db/sentinelAuditStore';
import { SqliteAgentStore } from '../../../src/db/sqlite/agent-store/SqliteAgentStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteGlobalSettingsStore } from '../../../src/db/sqlite/global-settings-store/SqliteGlobalSettingsStore';
import { SqliteMcpServerStore } from '../../../src/db/sqlite/mcp-server-store/SqliteMcpServerStore';
import { SqliteModelProviderStore } from '../../../src/db/sqlite/model-provider-store/SqliteModelProviderStore';
import { SqlitePersonaStore } from '../../../src/db/sqlite/persona-store/SqlitePersonaStore';
import { SqlitePersonalizationStore } from '../../../src/db/sqlite/personalization-store/SqlitePersonalizationStore';
import { SqliteScheduleStore } from '../../../src/db/sqlite/schedule-store/SqliteScheduleStore';
import { SqliteSentinelSettingsStore } from '../../../src/db/sqlite/sentinel-settings-store/SqliteSentinelSettingsStore';
import { SqliteSessionStore } from '../../../src/db/sqlite/session-store/SqliteSessionStore';
import { SqliteSpaceStore } from '../../../src/db/sqlite/space-store/SqliteSpaceStore';
import { SqliteTurnArtifactStore } from '../../../src/db/sqlite/turn-artifact-store/SqliteTurnArtifactStore';
import type { Database } from '../../../src/db/sqlite/types';
import { TextContactStore } from '../../../src/db/textContactStore';
import { EMBEDDING_DIMENSIONS } from '../../../src/runtime/memory/embeddingModel';
import {
  readVaultSharing,
  sanitizeNamespace,
  writeVaultSharing,
} from '../../../src/runtime/memory/markdownMemoryFiles';
import { trueFoundryManaged } from '../../../src/truefoundry/errors';
import { exportInstanceArchive } from '../../fixtures/dataTransferExport';
import type { DataTransferSeedStores } from '../../fixtures/dataTransferSeed';
import { readZipEntries } from '../../fixtures/zipReader';

const TENANT = 'default';
const PLANTED_KEY = 'FAKE-KEY-round-trip-secret';
const PLANTED_PASSWORD = 'FAKE-PASSWORD-round-trip-secret';

type Tx = Transaction<Database>;

interface Instance {
  stores: DataTransferSeedStores<Tx>;
  db: ReturnType<typeof createSqliteDb>;
  memoryDir: string;
  knowledgeDir: string;
  close: () => Promise<void>;
}

async function makeInstance(label: string): Promise<Instance> {
  const dir = await mkdtemp(join(tmpdir(), `tfy-provider-roundtrip-${label}-`));
  const db = createSqliteDb(join(dir, 'test.sqlite'));
  await migrateSqliteToLatest(db);
  return {
    stores: {
      sessionStore: new SqliteSessionStore(db),
      agentStore: new SqliteAgentStore(db),
      personaStore: new SqlitePersonaStore(db),
      personalizationStore: new SqlitePersonalizationStore(db),
      spaceStore: new SqliteSpaceStore(db),
      scheduleStore: new SqliteScheduleStore(db),
      globalSettingsStore: new SqliteGlobalSettingsStore(db),
      sentinelSettingsStore: new SqliteSentinelSettingsStore(db),
      auditStore: new SentinelAuditStore(db),
      turnArtifactStore: new SqliteTurnArtifactStore(db),
      mcpServerStore: new SqliteMcpServerStore(db),
      modelProviderStore: new SqliteModelProviderStore(db),
      modelPrivacyStore: new ModelPrivacyStore(db),
      deliveryStore: new DeliveryStore(db),
      reachSettingsStore: new ReachSettingsStore(db),
      textContactStore: new TextContactStore(db),
    },
    db,
    memoryDir: join(dir, 'memory'),
    knowledgeDir: join(dir, 'knowledge'),
    close: async () => {
      await db.destroy();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

function importDeps(instance: Instance): DataImportDeps<Tx> {
  return {
    sessionStore: instance.stores.sessionStore,
    personaStore: instance.stores.personaStore,
    personalizationStore: instance.stores.personalizationStore,
    spaceStore: instance.stores.spaceStore,
    scheduleStore: instance.stores.scheduleStore,
    globalSettingsStore: instance.stores.globalSettingsStore,
    turnArtifactStore: instance.stores.turnArtifactStore,
    auditStore: instance.stores.auditStore,
    mcpServerStore: instance.stores.mcpServerStore,
    modelProviderStore: instance.stores.modelProviderStore,
    modelPrivacyStore: instance.stores.modelPrivacyStore,
    deliveryStore: instance.stores.deliveryStore,
    reachSettingsStore: instance.stores.reachSettingsStore,
    textContactStore: instance.stores.textContactStore,
    agentStore: instance.stores.agentStore,
    mcpCatalog: McpCatalog.loadShipped(),
    withTransaction: callback => instance.db.transaction().execute(callback),
    memoryMarkdownDir: instance.memoryDir,
    personaKnowledgeDir: instance.knowledgeDir,
    ownerName: '',
    knowledgeEmbedder: {
      ensureReady: () => Promise.resolve(true),
      embedPassages: texts => Promise.resolve(texts.map(() => new Array<number>(EMBEDDING_DIMENSIONS).fill(0.5))),
    },
    logger: createLogger({ silent: true }),
  };
}

async function seedSource(source: Instance): Promise<void> {
  await source.stores.modelProviderStore.upsertProvider({
    tenant_id: TENANT,
    name: 'openai',
    manifest: {
      type: 'openai',
      base_url: 'https://api.openai.com/v1',
      auth: { api_key: PLANTED_KEY },
      models: [{ model_id: 'gpt-test', name: 'gpt-test', properties: { context_length: 128000 } }],
    },
  });
  await source.stores.modelProviderStore.upsertProvider({
    tenant_id: TENANT,
    name: 'lab-box',
    manifest: {
      type: 'custom',
      name: 'lab-box',
      base_url: `https://user:${PLANTED_PASSWORD}@llm.example.com/v1`,
      auth: { api_key: PLANTED_KEY },
      models: [{ model_id: 'local-1', name: 'local-1', properties: {} }],
    },
  });
  await source.stores.personaStore.createPersona({
    tenant_id: TENANT,
    created_by: 'alice',
    id: 'persona-helper',
    display_name: 'Helper',
    aliases: [],
    instructions: 'Help carefully.',
    model_name: 'openai/gpt-test',
    updated_by: 'alice',
  });
  await source.stores.personaStore.updatePersonaContextAuthorization({
    tenant_id: TENANT,
    created_by: 'alice',
    updated_by: 'alice',
    id: 'persona-helper',
    authorization: {
      general_memory: { status: 'granted', destination_fingerprint: 'fp-archived' },
      learned_profile: { status: 'denied', destination_fingerprint: null },
    },
    expected_authorization_revision: 0,
  });
  await source.stores.personalizationStore.upsertProfile({
    tenant_id: TENANT,
    created_by: 'alice',
    assistant_name: null,
    assistant_identity: null,
    voice_guidance: null,
    user_name: 'Test Person',
    address_as: 'Tester',
    user_profile: null,
    pinned_preferences: [],
    help_areas: [],
    learned_profile: null,
    learning_enabled: true,
    updated_by: 'alice',
    expected_revision: null,
  });
}

describe('model provider export and import round trip', () => {
  it('restores the setup without the secret planted in it', async () => {
    const source = await makeInstance('source');
    const target = await makeInstance('target');
    try {
      await seedSource(source);

      const archive = await exportInstanceArchive({
        instance: source,
        tenantId: TENANT,
        subjectId: 'alice',
        secrets: [PLANTED_KEY],
      });

      // No planted secret value appears in any entry of the archive.
      for (const entry of readZipEntries(archive)) {
        expect(entry.data.includes(Buffer.from(PLANTED_KEY))).toBe(false);
        expect(entry.data.includes(Buffer.from(PLANTED_PASSWORD))).toBe(false);
      }

      const result = await runDataImport(importDeps(target), {
        archive,
        subject: { tenantId: TENANT, subjectId: 'bob', subjectDisplayName: 'bob', agentIds: [] },
        maxBytes: 1024 * 1024 * 1024,
      });

      const providers = await target.stores.modelProviderStore.listProviders({ tenant_id: TENANT });
      expect(providers.map(provider => provider.name)).toEqual(['lab-box', 'openai']);
      const openAi = providers.find(provider => provider.name === 'openai');
      expect(openAi?.manifest).toEqual({
        type: 'openai',
        base_url: 'https://api.openai.com/v1',
        models: [{ model_id: 'gpt-test', name: 'gpt-test', properties: { context_length: 128000 } }],
      });
      const labBox = providers.find(provider => provider.name === 'lab-box');
      expect(labBox?.manifest).toEqual({
        type: 'custom',
        name: 'lab-box',
        base_url: 'https://llm.example.com/v1',
        models: [{ model_id: 'local-1', name: 'local-1', properties: {} }],
      });

      const personas = await target.stores.personaStore.listPersonas({ tenant_id: TENANT, created_by: 'bob' });
      expect(personas).toHaveLength(1);
      expect(personas[0]?.model_name).toBe('openai/gpt-test');
      expect(personas[0]?.context_authorization).toEqual({
        general_memory: { status: 'granted', destination_fingerprint: 'fp-archived' },
        learned_profile: { status: 'denied', destination_fingerprint: null },
      });

      const profile = await target.stores.personalizationStore.getProfile({ tenant_id: TENANT, created_by: 'bob' });
      expect(profile?.user_name).toBe('Test Person');
      expect(profile?.address_as).toBe('Tester');

      expect(result.summary).toContain('Aman will call you: Tester.');
      expect(result.summary).toContain('  2 model providers');
      expect(result.summary).toContain('Your model settings came over, but their keys never travel in an export.');
      expect(result.summary).toContain('Add the key for openai in Settings under Models, so its models can answer.');
      expect(result.summary).toContain('Add the key for lab-box in Settings under Models, so its models can answer.');
    } finally {
      await source.close();
      await target.close();
    }
  });

  it('imports everything else onto an instance whose models TrueFoundry manages', async () => {
    const source = await makeInstance('source');
    const target = await makeInstance('target');
    try {
      await seedSource(source);
      await target.stores.modelProviderStore.upsertProvider({
        tenant_id: TENANT,
        name: 'gateway',
        manifest: {
          type: 'openai',
          base_url: 'https://gateway.example.com/v1',
          models: [{ model_id: 'gw-1', name: 'gw-1', properties: {} }],
        },
      });
      const archive = await exportInstanceArchive({
        instance: source,
        tenantId: TENANT,
        subjectId: 'alice',
        secrets: [PLANTED_KEY],
      });

      // Reads come from what the instance has; every write is refused, as the TrueFoundry store does.
      const sqlite = target.stores.modelProviderStore;
      const managed: IModelProviderStore<Tx> = {
        managedElsewhere: true,
        listProviders: (input, tx) => sqlite.listProviders(input, tx),
        getProvider: (input, tx) => sqlite.getProvider(input, tx),
        getProviderForUpdate: () => trueFoundryManaged(),
        createProvider: () => trueFoundryManaged(),
        upsertProvider: () => trueFoundryManaged(),
        recordProviderCheck: () => trueFoundryManaged(),
        deleteProvider: () => trueFoundryManaged(),
        listModels: (input, tx) => sqlite.listModels(input, tx),
      };
      const deps = { ...importDeps(target), modelProviderStore: managed };
      const request = {
        archive,
        subject: { tenantId: TENANT, subjectId: 'bob', subjectDisplayName: 'bob', agentIds: [] },
        maxBytes: 1024 * 1024 * 1024,
      };

      const dryRun = await runDataImport(deps, { ...request, dryRun: true });
      const result = await runDataImport(deps, request);

      const providers = await sqlite.listProviders({ tenant_id: TENANT });
      expect(providers.map(provider => provider.name)).toEqual(['gateway']);
      const personas = await target.stores.personaStore.listPersonas({ tenant_id: TENANT, created_by: 'bob' });
      // Owner decision B: the archived model name stays verbatim; no substitute is assigned.
      expect(personas.map(persona => persona.model_name)).toEqual(['openai/gpt-test']);
      for (const summary of [dryRun.summary, result.summary]) {
        expect(summary).toContain(
          "Model settings did not come over, because this Aman's models are managed by TrueFoundry. Personas keep the models they had; point any that are missing at a model here in persona settings.",
        );
        expect(summary).toContain(
          "Helper's model (openai/gpt-test) is not on this Aman. Helper keeps that setting and cannot answer until you point it at a model here in persona settings.",
        );
        expect(summary).not.toContain('model provider');
      }
    } finally {
      await source.close();
      await target.close();
    }
  });

  it('restores a private designation and re-establishes a sharing grant; a stale stamp stays paused', async () => {
    const source = await makeInstance('source-dr08');
    const target = await makeInstance('target-dr08');
    try {
      await seedSource(source);
      const destination = modelDestinationFingerprint({
        provider_type: 'openai',
        base_url: 'https://api.openai.com/v1',
        model_id: 'gpt-test',
      });
      const sourcePrivacy = source.stores.modelPrivacyStore;
      if (sourcePrivacy === undefined) {
        throw new Error('source privacy store missing');
      }
      await sourcePrivacy.setDesignation({
        tenant_id: TENANT,
        provider_name: 'openai',
        model_id: 'gpt-test',
        destination_fingerprint: destination,
        designated_private: true,
      });
      const classFingerprint = destinationClassFingerprint({
        destination_fingerprint: destination,
        designated_private: true,
      });
      await writeVaultSharing({
        baseDir: source.memoryDir,
        tenantNamespace: sanitizeNamespace(TENANT),
        sharing: {
          version: 2,
          revision: 3,
          shares: { 'persona-helper': ['topic:garden'] },
          grant_fingerprints: { 'persona-helper': { 'topic:garden': classFingerprint } },
        },
      });

      const archive = await exportInstanceArchive({ instance: source, tenantId: TENANT, subjectId: 'alice' });
      const result = await runDataImport(importDeps(target), {
        archive,
        subject: { tenantId: TENANT, subjectId: 'bob', subjectDisplayName: 'bob', agentIds: [] },
        maxBytes: 1024 * 1024 * 1024,
      });
      expect(result.summary).not.toContain('came over paused');

      const targetPrivacy = target.stores.modelPrivacyStore;
      if (targetPrivacy === undefined) {
        throw new Error('target privacy store missing');
      }
      const designation = await targetPrivacy.getDesignation({
        tenant_id: TENANT,
        provider_name: 'openai',
        model_id: 'gpt-test',
      });
      expect(designation?.designated_private).toBe(true);
      expect(designation?.destination_fingerprint).toBe(destination);

      const sharing = await readVaultSharing({
        baseDir: target.memoryDir,
        tenantNamespace: sanitizeNamespace(TENANT),
      });
      expect(sharing.shares).toEqual({ 'persona-helper': ['topic:garden'] });
      expect(sharing.grant_fingerprints).toEqual({ 'persona-helper': { 'topic:garden': classFingerprint } });
    } finally {
      await source.close();
      await target.close();
    }

    // Same round trip with a stamp that no longer matches: the grant is preserved paused.
    const staleSource = await makeInstance('source-dr08-stale');
    const staleTarget = await makeInstance('target-dr08-stale');
    try {
      await seedSource(staleSource);
      await writeVaultSharing({
        baseDir: staleSource.memoryDir,
        tenantNamespace: sanitizeNamespace(TENANT),
        sharing: {
          version: 2,
          revision: 3,
          shares: { 'persona-helper': ['topic:garden'] },
          grant_fingerprints: { 'persona-helper': { 'topic:garden': 'stale-fingerprint' } },
        },
      });
      const archive = await exportInstanceArchive({ instance: staleSource, tenantId: TENANT, subjectId: 'alice' });
      const result = await runDataImport(importDeps(staleTarget), {
        archive,
        subject: { tenantId: TENANT, subjectId: 'bob', subjectDisplayName: 'bob', agentIds: [] },
        maxBytes: 1024 * 1024 * 1024,
      });
      expect(result.summary).toContain('1 sharing grant came over paused');
      const sharing = await readVaultSharing({
        baseDir: staleTarget.memoryDir,
        tenantNamespace: sanitizeNamespace(TENANT),
      });
      expect(sharing.grant_fingerprints).toEqual({ 'persona-helper': { 'topic:garden': '' } });
    } finally {
      await staleSource.close();
      await staleTarget.close();
    }
  });

  it('does not revive a stale designation when an import replaces a provider destination', async () => {
    const destinationA = modelDestinationFingerprint({
      provider_type: 'custom',
      base_url: 'https://llm.example.com/v1',
      model_id: 'local-1',
    });
    const target = await makeInstance('target-aba');
    const sourceB = await makeInstance('source-aba-b');
    try {
      await seedSource(sourceB);
      await sourceB.stores.modelProviderStore.upsertProvider({
        tenant_id: TENANT,
        name: 'lab-box',
        manifest: {
          type: 'custom',
          name: 'lab-box',
          base_url: 'https://other.example.com/v1',
          models: [{ model_id: 'local-1', name: 'local-1', properties: {} }],
        },
      });
      const archiveB = await exportInstanceArchive({ instance: sourceB, tenantId: TENANT, subjectId: 'alice' });

      // The target already runs destination A, marked private.
      await target.stores.modelProviderStore.upsertProvider({
        tenant_id: TENANT,
        name: 'lab-box',
        manifest: {
          type: 'custom',
          name: 'lab-box',
          base_url: 'https://llm.example.com/v1',
          models: [{ model_id: 'local-1', name: 'local-1', properties: {} }],
        },
      });
      const targetPrivacy = target.stores.modelPrivacyStore;
      if (targetPrivacy === undefined) {
        throw new Error('target privacy store missing');
      }
      await targetPrivacy.setDesignation({
        tenant_id: TENANT,
        provider_name: 'lab-box',
        model_id: 'local-1',
        destination_fingerprint: destinationA,
        designated_private: true,
      });

      await runDataImport(importDeps(target), {
        archive: archiveB,
        subject: { tenantId: TENANT, subjectId: 'bob', subjectDisplayName: 'bob', agentIds: [] },
        maxBytes: 1024 * 1024 * 1024,
      });
      // The import really landed destination B, and the stale A designation is gone with it.
      const afterImport = await target.stores.modelProviderStore.getProvider({
        tenant_id: TENANT,
        name: 'lab-box',
        model_name: 'local-1',
      });
      expect(afterImport?.manifest.base_url).toBe('https://other.example.com/v1');
      expect(
        await targetPrivacy.getDesignation({ tenant_id: TENANT, provider_name: 'lab-box', model_id: 'local-1' }),
      ).toBeUndefined();

      // Putting the destination back to A by hand must not resurrect the marking.
      await target.stores.modelProviderStore.upsertProvider({
        tenant_id: TENANT,
        name: 'lab-box',
        manifest: {
          type: 'custom',
          name: 'lab-box',
          base_url: 'https://llm.example.com/v1',
          models: [{ model_id: 'local-1', name: 'local-1', properties: {} }],
        },
      });
      const afterPutBack = await target.stores.modelProviderStore.getProvider({
        tenant_id: TENANT,
        name: 'lab-box',
        model_name: 'local-1',
      });
      expect(afterPutBack?.manifest.base_url).toBe('https://llm.example.com/v1');
      expect(
        await targetPrivacy.getDesignation({ tenant_id: TENANT, provider_name: 'lab-box', model_id: 'local-1' }),
      ).toBeUndefined();
    } finally {
      await sourceB.close();
      await target.close();
    }
  });
});
