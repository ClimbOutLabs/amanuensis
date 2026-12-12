import { createExportScrubber, normalizeSecrets, REDACTED } from '../../../src/dataExport/secretScrub';

// Credential-shaped samples are assembled so no literal in this file looks like a real secret.
const sample = {
  stripe: ['sk', 'live', 'abcdefghij0123456789'].join('_'),
  slackBot: ['xoxb', '1234567890', 'abcdefghij'].join('-'),
  slackUser: ['xoxs', '1234567890', 'abcdefghij'].join('-'),
  slackRefresh: ['xoxr', '1234567890', 'abcdefghij'].join('-'),
  googleOauth: ['ya29', 'a0AfH6SMBabcdefghij0123456789'].join('.'),
  jwt: ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'abcdefghijKLMNOP'].join('.'),
  github: ['ghp', 'abcdefgh1234567890abcdefgh'].join('_'),
  openai: ['sk', 'abcdefgh12345678'].join('-'),
};

describe('export secret scrubbing', () => {
  it('normalizeSecrets keeps long values and short ones with a digit or symbol, and sorts longest first', () => {
    expect(
      normalizeSecrets([
        'short',
        'a-much-longer-secret',
        'sixteen-chars-ok',
        'mid-length-1',
        'trueforge',
        null,
        undefined,
      ]),
    ).toEqual(['a-much-longer-secret', 'sixteen-chars-ok', 'mid-length-1']);
    expect(normalizeSecrets(['Bearer abcdefgh12345678'])).toEqual(['Bearer abcdefgh12345678', 'abcdefgh12345678']);
  });

  it('redacts a short stored value only where it stands as a whole token', () => {
    const scrubber = createExportScrubber(normalizeSecrets(['hdr-4471', 'Bearer tf12key9']));
    expect(scrubber.text('header hdr-4471, and "tf12key9" pasted')).toBe('header [redacted], and "[redacted]" pasted');
    expect(scrubber.text('xhdr-4471 and tf12key9z stay')).toBe('xhdr-4471 and tf12key9z stay');
    expect(scrubber.redactionCount()).toBe(2);
  });

  it('scrubs objects and arrays under an identity key; only string values there are exempt', () => {
    const secret = 'stored-secret-value-1234';
    const scrubber = createExportScrubber([secret]);
    expect(scrubber.json({ key: { token: 'abc', note: `use ${secret}` }, name: [`x ${secret}`], id: secret })).toEqual({
      key: { token: REDACTED, note: 'use [redacted]' },
      name: ['x [redacted]'],
      id: secret,
    });
    expect(scrubber.redactionCount()).toBe(3);
  });

  it('removes stored secrets from nested JSON values, leaving the text around them', () => {
    const secret = 'stored-secret-value-1234';
    const scrubber = createExportScrubber([secret]);
    expect(scrubber.json({ a: [`prefix ${secret} suffix`], b: { c: secret } })).toEqual({
      a: ['prefix [redacted] suffix'],
      b: { c: REDACTED },
    });
    expect(scrubber.redactionCount()).toBe(2);
  });

  it('redacts only the credential span inside a JSON string, not the whole value', () => {
    const scrubber = createExportScrubber([]);
    expect(scrubber.json({ note: `token ${sample.github} here`, api_key: 'anything', empty: null })).toEqual({
      note: 'token [redacted] here',
      api_key: REDACTED,
      empty: null,
    });
    expect(scrubber.redactionCount()).toBe(2);
  });

  it('redacts credential-named fields by the shared name rule, keeping counts and identity fields', () => {
    const scrubber = createExportScrubber([]);
    expect(
      scrubber.json({
        oauth: { code_verifier: 'v-1', session_cookie: 'c-1' },
        max_tokens: 5,
        approval_token_id: 'a-1',
      }),
    ).toEqual({
      oauth: { code_verifier: REDACTED, session_cookie: REDACTED },
      max_tokens: 5,
      approval_token_id: 'a-1',
    });
    expect(scrubber.redactionCount()).toBe(2);
  });

  it('redacts numbers and booleans under a credential name', () => {
    const scrubber = createExportScrubber([]);
    expect(scrubber.json({ password: 123456, token: 98765432, api_key: true, env: { DB_PASSWORD: 31415926 } })).toEqual(
      { password: REDACTED, token: REDACTED, api_key: REDACTED, env: { DB_PASSWORD: REDACTED } },
    );
  });

  it('keeps counts and descriptors whose names only contain a credential word', () => {
    const scrubber = createExportScrubber([]);
    const record = {
      usage: { input_tokens: 3, input_tokens_breakdown: { cached: 1 }, tokens: { input: 3 } },
      max_tokens: 1024,
      cookie_policy: 'strict',
      credential_type: 'oauth',
      authorization_endpoint: 'https://auth.example.test/authorize',
    };
    expect(scrubber.json(record)).toEqual(record);
    expect(scrubber.redactionCount()).toBe(0);
  });

  it.each(Object.entries(sample))('redacts a %s credential in free text and keeps the prose', (_name, value) => {
    const scrubber = createExportScrubber([]);
    expect(scrubber.text(`before ${value} after`)).toBe('before [redacted] after');
    expect(scrubber.redactionCount()).toBe(1);
  });

  it('redacts the password of a connection URL but keeps its host', () => {
    const scrubber = createExportScrubber([]);
    expect(scrubber.text('use postgres://app:hunter2pass@db.internal:5432/aman now')).toBe(
      'use postgres://app:[redacted]@db.internal:5432/aman now',
    );
    expect(scrubber.text('see postgres://db.internal/aman')).toBe('see postgres://db.internal/aman');
  });

  it('counts every replacement across json and text', () => {
    const scrubber = createExportScrubber(['stored-secret-value-1234']);
    scrubber.text('stored-secret-value-1234 and stored-secret-value-1234');
    scrubber.text(`${sample.openai}`);
    expect(scrubber.redactionCount()).toBe(3);
  });

  it('strips userinfo, query and fragment from a URL and replaces path segments that hold secrets', () => {
    const scrubber = createExportScrubber(['stored-secret-value-1234']);
    expect(scrubber.url('https://user:pw@host.example.com/mcp/stored-secret-value-1234/v1?key=abc#frag')).toBe(
      'https://host.example.com/mcp/[redacted]/v1',
    );
    expect(scrubber.url(`https://host.example.com/${sample.github}`)).toBe('https://host.example.com/[redacted]');
    expect(scrubber.url('https://host.example.com/mcp')).toBe('https://host.example.com/mcp');
    expect(scrubber.url('not a url')).toBe(REDACTED);
  });

  it('leaves the compose default database password alone, so names and chat text that contain it survive', () => {
    const scrubber = createExportScrubber(normalizeSecrets(['trueforge', 'postgres://trueforge:trueforge@db/aman']));
    expect(scrubber.json({ name: 'trueforge-helper', text: 'ask trueforge-helper about the trueforge setup' })).toEqual(
      {
        name: 'trueforge-helper',
        text: 'ask trueforge-helper about the trueforge setup',
      },
    );
    expect(scrubber.redactionCount()).toBe(0);
  });

  it('never rewrites identity fields, even when they hold a stored secret or a credential shape', () => {
    const secret = 'stored-secret-value-1234';
    const scrubber = createExportScrubber([secret]);
    const record = {
      id: secret,
      session_id: secret,
      name: `agent ${sample.github}`,
      display_name: secret,
      path: `files/${secret}.txt`,
      archive_entry: `files/s/t/${secret}.txt`,
      instructions: `use ${secret}`,
    };
    expect(scrubber.json(record)).toEqual({ ...record, instructions: 'use [redacted]' });
    expect(scrubber.redactionCount()).toBe(1);
  });

  it('keeps a persona context authorization record intact for import', () => {
    const scrubber = createExportScrubber([]);
    const record = {
      id: 'p-zara',
      context_authorization: {
        general_memory: { status: 'granted', destination_fingerprint: 'a'.repeat(64) },
        learned_profile: { status: 'denied', destination_fingerprint: null },
      },
      authorization_revision: 3,
    };
    expect(scrubber.json(record)).toEqual(record);
    expect(scrubber.redactionCount()).toBe(0);
  });

  it('removes the body of a PEM private key through its END line, keeping the text around it', () => {
    const body = 'MIIEowIBAAKCAQEAu1SU1LfVLPHCozMxH2Mo4lgOEePzNm0tRgeLezV6ffAt0gun';
    // Banners are assembled so no literal in this file looks like a real key.
    const banner = (edge: string, kind: string) =>
      `-----${[edge, kind, 'PRIVATE', 'KEY'].filter(Boolean).join(' ')}-----`;
    const scrubber = createExportScrubber([]);
    expect(scrubber.text(`key:\n${banner('BEGIN', 'RSA')}\n${body}\n${banner('END', 'RSA')}\nthanks`)).toBe(
      'key:\n[redacted]\nthanks',
    );
    expect(scrubber.text(`${banner('BEGIN', '')}\n${body}`)).toBe(REDACTED);
    expect(scrubber.redactionCount()).toBe(2);
  });
});
