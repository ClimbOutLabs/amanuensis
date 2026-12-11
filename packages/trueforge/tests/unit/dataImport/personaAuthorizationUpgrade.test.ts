import { ImportPersonasFileSchema } from '../../../src/dataImport/importSchemas';
import { upgradeArchivedPersonaAuthorization } from '../../../src/dataImport/personaAuthorizationUpgrade';

/** One persona as an export made before context decisions existed wrote it. */
const olderPersonaEntry = {
  persona: {
    tenant_id: 'default',
    id: 'p-zara',
    display_name: 'Zara',
    aliases: [],
    instructions: 'Answer as a careful archivist.',
    model_name: 'anthropic/haiku',
    created_by: 'user-1',
    created_at: '2026-08-24T00:00:00.000Z',
    updated_at: '2026-08-24T00:00:00.000Z',
    updated_by: 'user-1',
  },
  knowledge: { documents: [] },
};

describe('persona authorization import upgrade', () => {
  it('starts both decisions unconfigured for an older-format persona record', () => {
    const upgraded = upgradeArchivedPersonaAuthorization([olderPersonaEntry]);
    const parsed = ImportPersonasFileSchema.parse(upgraded);

    expect(parsed[0]?.persona.context_authorization).toEqual({
      general_memory: { status: 'unconfigured', destination_fingerprint: null },
      learned_profile: { status: 'unconfigured', destination_fingerprint: null },
    });
    expect(parsed[0]?.persona.authorization_revision).toBe(0);
  });

  it('leaves a recorded decision untouched', () => {
    const current = {
      ...olderPersonaEntry,
      persona: {
        ...olderPersonaEntry.persona,
        context_authorization: {
          general_memory: { status: 'granted', destination_fingerprint: 'fp-1' },
          learned_profile: { status: 'denied', destination_fingerprint: null },
        },
        authorization_revision: 4,
      },
    };
    const parsed = ImportPersonasFileSchema.parse(upgradeArchivedPersonaAuthorization([current]));

    expect(parsed[0]?.persona.context_authorization.general_memory.status).toBe('granted');
    expect(parsed[0]?.persona.authorization_revision).toBe(4);
  });

  it('passes a non-array section through for the strict read to refuse', () => {
    expect(upgradeArchivedPersonaAuthorization({ nope: true })).toEqual({ nope: true });
  });
});
