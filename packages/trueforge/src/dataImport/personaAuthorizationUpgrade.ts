import { isRecord } from './lenient';

/**
 * Brings the personas section from an older export up to today's shape before the strict
 * read. Exports made before context decisions existed carry no decision record: both
 * sources start unconfigured (OD-1), with revision 0, exactly like a persona created
 * before the record existed. A record that is present is left as it is, so the strict
 * read still refuses a damaged one rather than inventing a decision.
 */
export function upgradeArchivedPersonaAuthorization(json: unknown): unknown {
  if (!Array.isArray(json)) {
    return json;
  }
  const entries: unknown[] = json;
  return entries.map(entry => {
    if (!isRecord(entry) || !isRecord(entry['persona'])) {
      return entry;
    }
    const persona: Record<string, unknown> = { ...entry['persona'] };
    if (persona['context_authorization'] === undefined) {
      persona['context_authorization'] = {
        general_memory: { status: 'unconfigured', destination_fingerprint: null },
        learned_profile: { status: 'unconfigured', destination_fingerprint: null },
      };
    }
    if (typeof persona['authorization_revision'] !== 'number') {
      persona['authorization_revision'] = 0;
    }
    return { ...entry, persona };
  });
}
