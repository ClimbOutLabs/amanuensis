import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { planSharingRestore } from '../../../src/dataImport/modelProviderImport';
import { destinationClassFingerprint, modelDestinationFingerprint } from '../../../src/db/modelPrivacyStore';
import type { Persona } from '../../../src/personas/persona';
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

const ZARA = { id: 'p-zara', display_name: 'Zara', model_name: 'lab/m-1' };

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

describe('boot stamping preserves withheld grants (DR-08)', () => {
  it('never upgrades an empty withheld stamp, but stamps a legacy unstamped grant', async () => {
    const baseDir = await mkdtemp(path.join(tmpdir(), 'sharing-restore-'));
    try {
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
      const persona = (id: string, displayName: string): Persona => ({
        tenant_id: 'default',
        id,
        display_name: displayName,
        aliases: [],
        instructions: 'Answer briefly.',
        model_name: 'lab/m-1',
        created_by: 'user-1',
        created_at: '2026-11-01T00:00:00.000Z',
        updated_at: '2026-11-01T00:00:00.000Z',
        updated_by: 'user-1',
        context_authorization: {
          general_memory: { status: 'denied', destination_fingerprint: null },
          learned_profile: { status: 'denied', destination_fingerprint: null },
        },
        authorization_revision: 0,
      });
      await stampLegacyVaultGrants({
        tenant_id: 'default',
        baseDir,
        personaStore: {
          listPersonaOwners: () => Promise.resolve(['user-1']),
          listPersonas: () => Promise.resolve([persona('p-zara', 'Zara'), persona('p-ana', 'Ana')]),
        } as never,
        modelProviderStore: {
          getProvider: () =>
            Promise.resolve({
              tenant_id: 'default',
              name: 'lab',
              manifest: MANIFEST,
              last_check: null,
              created_at: '',
              updated_at: '',
            }),
        } as never,
        modelPrivacyStore: { getDesignation: () => Promise.resolve(undefined) } as never,
      });

      const sharing = await readVaultSharing({ baseDir, tenantNamespace });
      expect(sharing.grant_fingerprints?.['p-zara']?.['persona:June']).toBe('');
      expect(sharing.grant_fingerprints?.['p-ana']?.['persona:June']).toBe(CLASS_EXTERNAL);
    } finally {
      await rm(baseDir, { recursive: true, force: true });
    }
  });
});
