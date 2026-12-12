import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { planSharingRestore } from '../../../src/dataImport/modelProviderImport';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import {
  ModelPrivacyStore,
  destinationClassFingerprint,
  modelDestinationFingerprint,
} from '../../../src/db/modelPrivacyStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteModelProviderStore } from '../../../src/db/sqlite/model-provider-store/SqliteModelProviderStore';
import { SqlitePersonaStore } from '../../../src/db/sqlite/persona-store/SqlitePersonaStore';
import {
  readVaultSharing,
  sanitizeNamespace,
  writeVaultSharing,
} from '../../../src/runtime/memory/markdownMemoryFiles';
import { stampLegacyVaultGrants } from '../../../src/runtime/privacyPolicy';
import type { ModelProviderManifest } from '../../../src/schemas/modelProvider';

const MANIFEST: ModelProviderManifest = {
  type: 'custom',
  name: 'lab',
  base_url: 'https://llm.example.com/v1',
  models: [{ model_id: 'm-1', name: 'm-1', properties: {} }],
};

const DESTINATION = modelDestinationFingerprint({
  provider_type: 'custom',
  base_url: 'https://llm.example.com/v1',
  model_id: 'm-1',
});
const CLASS_EXTERNAL = destinationClassFingerprint({ destination_fingerprint: DESTINATION, designated_private: false });

const ZARA = { id: 'p-zara', display_name: 'Zara', model_name: 'lab/m-1', created_by: 'user-1' };

function restorePlan(input: { archivedStamp?: string; personas?: (typeof ZARA)[]; designatedPrivate?: boolean }) {
  return planSharingRestore({
    archivedShares: { 'p-zara': ['persona:June'] },
    archivedStamps: input.archivedStamp === undefined ? {} : { 'p-zara': { 'persona:June': input.archivedStamp } },
    personas: input.personas ?? [ZARA],
    finalManifests: new Map([['lab', MANIFEST]]),
    designatedFingerprintFor: () => (input.designatedPrivate === true ? DESTINATION : undefined),
  });
}

describe('sharing restore establishment (DR-08)', () => {
  it('re-stamps a grant whose archived fingerprint still matches the restored destination', () => {
    const restored = restorePlan({ archivedStamp: CLASS_EXTERNAL });
    expect(restored.stamps).toEqual({ 'p-zara': { 'persona:June': CLASS_EXTERNAL } });
    expect(restored.withheldCount).toBe(0);
  });

  it('withholds a grant whose destination changed across the restore', () => {
    const restored = restorePlan({ archivedStamp: 'stale-fingerprint' });
    expect(restored.stamps).toEqual({ 'p-zara': { 'persona:June': '' } });
    expect(restored.withheldCount).toBe(1);
  });

  it('withholds a legacy v1 grant with no archived stamp', () => {
    const restored = restorePlan({});
    expect(restored.stamps).toEqual({ 'p-zara': { 'persona:June': '' } });
    expect(restored.withheldCount).toBe(1);
  });

  it('withholds a grant whose grantee persona was not restored', () => {
    const restored = restorePlan({ archivedStamp: CLASS_EXTERNAL, personas: [] });
    expect(restored.stamps).toEqual({ 'p-zara': { 'persona:June': '' } });
    expect(restored.withheldCount).toBe(1);
  });

  it('treats a private-classified destination as a different stamp than external', () => {
    const restored = restorePlan({ archivedStamp: CLASS_EXTERNAL, designatedPrivate: true });
    expect(restored.withheldCount).toBe(1);
  });
});

describe('main-assistant sharing restore (V9)', () => {
  const plan = (input: { archivedStamp?: string; mainClassFingerprint?: string | undefined }) =>
    planSharingRestore({
      archivedShares: { '@assistant': ['persona:June'] },
      archivedStamps:
        input.archivedStamp === undefined ? {} : { '@assistant': { 'persona:June': input.archivedStamp } },
      personas: [ZARA],
      finalManifests: new Map([['lab', MANIFEST]]),
      mainClassFingerprint: input.mainClassFingerprint,
      designatedFingerprintFor: () => undefined,
    });

  it('establishes the reserved grant only when the archived stamp matches the receiving default model', () => {
    expect(plan({ archivedStamp: CLASS_EXTERNAL, mainClassFingerprint: CLASS_EXTERNAL }).stamps).toEqual({
      '@assistant': { 'persona:June': CLASS_EXTERNAL },
    });
    expect(plan({ archivedStamp: CLASS_EXTERNAL, mainClassFingerprint: 'other-destination' }).withheldCount).toBe(1);
    expect(plan({ archivedStamp: CLASS_EXTERNAL }).withheldCount).toBe(1);
  });
});

describe('boot stamping preserves withheld grants (DR-08)', () => {
  it('never upgrades an empty withheld stamp, but stamps a legacy unstamped grant', async () => {
    const baseDir = await mkdtemp(path.join(tmpdir(), 'sharing-restore-'));
    const db = createSqliteDb(':memory:');
    try {
      await migrateSqliteToLatest(db);
      const personaStore = new SqlitePersonaStore(db);
      for (const [id, displayName] of [
        ['p-zara', 'Zara'],
        ['p-ana', 'Ana'],
      ] as const) {
        await personaStore.createPersona({
          tenant_id: 'default',
          created_by: 'user-1',
          id,
          display_name: displayName,
          aliases: [],
          instructions: 'Answer briefly.',
          model_name: 'lab/m-1',
          updated_by: 'user-1',
        });
      }
      await new SqliteModelProviderStore(db).upsertProvider({
        tenant_id: 'default',
        name: 'lab',
        manifest: MANIFEST,
      });
      const tenantNamespace = sanitizeNamespace('default');
      await writeVaultSharing({
        baseDir,
        tenantNamespace,
        sharing: {
          version: 2,
          revision: 5,
          shares: { 'p-zara': ['persona:June'], 'p-ana': ['persona:June'] },
          grant_fingerprints: { 'p-zara': { 'persona:June': '' } },
        },
      });
      await stampLegacyVaultGrants({
        tenant_id: 'default',
        baseDir,
        personaStore,
        modelProviderStore: new SqliteModelProviderStore(db),
        modelPrivacyStore: new ModelPrivacyStore(db),
      });

      const sharing = await readVaultSharing({ baseDir, tenantNamespace });
      expect(sharing.grant_fingerprints?.['p-zara']?.['persona:June']).toBe('');
      expect(sharing.grant_fingerprints?.['p-ana']?.['persona:June']).toBe(CLASS_EXTERNAL);
    } finally {
      await db.destroy();
      await rm(baseDir, { recursive: true, force: true });
    }
  });
});
