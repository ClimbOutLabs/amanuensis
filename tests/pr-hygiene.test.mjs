import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  L10_HOSTNAMES,
  findHygieneProblems,
  parseAddedLines,
  parseLeakAllowlist,
  readLeakAllowlist,
} from '../scripts/check-pr-hygiene.mjs';

const SYNTHETIC = {
  runId: ['oak', '20260101T000000Z_01234567'].join('_'),
  sessionId: ['ses', 'A'.repeat(24)].join('_'),
  cgnat: ['100', '64', '1', '2'].join('.'),
  privateIp: ['192', '168', '42', '7'].join('.'),
  tsHost: ['box', 'example', 'ts', 'net'].join('.'),
  localHost: ['box', 'example', 'local'].join('.'),
  homePath: ['', 'home', 'synthetic', 'notes.txt'].join('/'),
  winPath: ['C:', 'Users', 'synthetic', 'notes.txt'].join('\\'),
  sshHost: ['owner', 'host.internal'].join('@'),
};

const clean = { body: '## Description\n\nFixes the reply recipient.\n', commits: [], addedLines: [] };

test('a plain description, commit and diff pass', () => {
  assert.deepEqual(
    findHygieneProblems({
      ...clean,
      commits: [{ sha: 'a'.repeat(40), message: 'Fix the reply recipient\n\nUse Reply-To first.\n' }],
      addedLines: [{ file: 'src/a.ts', line: 3, text: "const host = 'claude.ai';" }],
    }),
    [],
  );
});

test('the attribution block and footer in a description fail', () => {
  const body = [
    '<!-- claude-projects-attribution: {"github_login":"someone"} -->',
    '_Requested by **Someone** · [project thread](https://claude.ai/code/project/chan_x?thread=y)_',
    '',
    'Body.',
    '',
    '🤖 Generated with [Claude Code](https://claude.com/claude-code)',
  ].join('\n');
  const problems = findHygieneProblems({ ...clean, body });
  assert.equal(problems.length, 4);
  assert.ok(problems.every(problem => problem.startsWith('PR description:')));
});

test('assistant trailers in a commit message fail and name the commit', () => {
  const problems = findHygieneProblems({
    ...clean,
    commits: [
      {
        sha: 'b'.repeat(40),
        message:
          'Fix\n\nCo-Authored-By: Claude Opus <noreply@anthropic.com>\nClaude-Session: https://claude.ai/code/session_01abcdefghijklmnopqrstuvwxyz\n',
      },
    ],
  });
  assert.ok(problems.some(problem => problem.includes('co-author trailer')));
  assert.ok(problems.some(problem => problem.includes('session trailer')));
  assert.ok(problems.every(problem => problem.startsWith(`Commit ${'b'.repeat(12)}`)));
});

test('a human co-author trailer passes', () => {
  assert.deepEqual(
    findHygieneProblems({
      ...clean,
      commits: [{ sha: 'c'.repeat(40), message: 'Fix\n\nCo-Authored-By: Pat Lee <pat@example.com>\n' }],
    }),
    [],
  );
});

test('a project-folder path on an added line fails with its file and line', () => {
  const problems = findHygieneProblems({
    ...clean,
    addedLines: [{ file: 'docs/x.md', line: 12, text: 'See /mnt/project-files/briefs/plan.md' }],
  });
  assert.deepEqual(problems.length, 1);
  assert.match(problems[0], /^docs\/x\.md:12: private project-folder path/);
});

test('this check and its test are not scanned for the patterns they spell out', () => {
  assert.deepEqual(
    findHygieneProblems({
      ...clean,
      addedLines: [{ file: 'scripts/check-pr-hygiene.mjs', line: 1, text: '/mnt/project-files' }],
    }),
    [],
  );
});

test('a privacy or license checklist in the description fails, ticked or not', () => {
  for (const line of [
    '- [x] No Private Info',
    '- [ ] Private data scan passes',
    '* [x] License OK',
    '- [x] No new dependencies with copyleft or AGPL licenses',
    '- [x] Aman is licensed under MPL-2.0; per-file headers are not required',
  ]) {
    const problems = findHygieneProblems({ ...clean, body: `## Testing\n\n${line}\n` });
    assert.equal(problems.length, 1, line);
    assert.match(problems[0], /privacy or license checklist/);
  }
});

test('privacy and license words in ordinary lines and checklist items pass', () => {
  const body = [
    'Moves the license check into CI.',
    '- [x] Docs updated for this change: docs/privacy.md, THIRD_PARTY_NOTICES',
    '- [x] `pnpm test` passes: `pnpm test:licenses`',
  ].join('\n');
  assert.deepEqual(findHygieneProblems({ ...clean, body }), []);
});

test('added lines carry the file and the line they land on', () => {
  const diff = [
    'diff --git a/a.txt b/a.txt',
    '--- a/a.txt',
    '+++ b/a.txt',
    '@@ -1,0 +2,2 @@',
    '+second',
    '+third',
    '@@ -9 +11 @@',
    '-old',
    '+new',
    'diff --git a/gone.txt b/gone.txt',
    '--- a/gone.txt',
    '+++ /dev/null',
    '@@ -1 +0,0 @@',
    '-bye',
  ].join('\n');
  assert.deepEqual(parseAddedLines(diff), [
    { file: 'a.txt', line: 2, text: 'second' },
    { file: 'a.txt', line: 3, text: 'third' },
    { file: 'a.txt', line: 11, text: 'new' },
  ]);
});

test('other footer spellings and a bare tool link fail', () => {
  for (const body of ['Generated by Claude Code', 'Made with https://claude.com/claude-code']) {
    const problems = findHygieneProblems({ ...clean, body });
    assert.equal(problems.length, 1, body);
    assert.match(problems[0], /assistant footer/);
  }
});

test('the title is read like a commit message, since a squash merge makes it one', () => {
  const problems = findHygieneProblems({ ...clean, title: 'Fix the thing (Claude-Session: x)' });
  assert.deepEqual(problems, []);
  const footer = findHygieneProblems({ ...clean, title: 'Fix the thing, generated by Claude Code' });
  assert.equal(footer.length, 1);
  assert.match(footer[0], /^PR title: assistant footer/);
});

const syntheticLeaks = [
  ['L1', SYNTHETIC.runId],
  ['L2', SYNTHETIC.sessionId],
  ['L3', SYNTHETIC.cgnat],
  ['L4', SYNTHETIC.privateIp],
  ['L5', SYNTHETIC.tsHost],
  ['L6', SYNTHETIC.localHost],
  ['L7', SYNTHETIC.homePath],
  ['L8', SYNTHETIC.winPath],
  ['L9', SYNTHETIC.sshHost],
];

test('L1 to L9 synthetic shapes fail in body, commit, and added lines', () => {
  for (const [label, value] of syntheticLeaks) {
    const bodyProblems = findHygieneProblems({ ...clean, body: `Evidence: ${value}` });
    assert.equal(bodyProblems.length, 1, `${label} body`);
    assert.match(bodyProblems[0], /^PR description: L\d /, label);
    const commitProblems = findHygieneProblems({
      ...clean,
      commits: [{ sha: 'd'.repeat(40), message: `Add fixture\n\nEvidence: ${value}` }],
    });
    assert.equal(commitProblems.length, 1, `${label} commit`);
    const addedProblems = findHygieneProblems({
      ...clean,
      addedLines: [{ file: 'src/fixture.ts', line: 1, text: `const value = '${value}';` }],
    });
    assert.equal(addedProblems.length, 1, `${label} added`);
    assert.match(addedProblems[0], /^src\/fixture\.ts:1: L\d /, label);
  }
});

test('L10 exact machine hostnames fail while bare host words pass', () => {
  assert.ok(L10_HOSTNAMES.length > 0);
  for (const host of L10_HOSTNAMES) {
    assert.equal(findHygieneProblems({ ...clean, body: `Host ${host}` }).length, 1);
    assert.equal(findHygieneProblems({ ...clean, addedLines: [{ file: 'src/a.ts', line: 1, text: host }] }).length, 1);
  }
  assert.deepEqual(
    findHygieneProblems({
      ...clean,
      body: 'Runs on the buildbox and the DGX host.',
      addedLines: [{ file: 'src/a.ts', line: 1, text: 'buildbox' }],
    }),
    [],
  );
});

test('canonical network ranges, loopback, localhost, ports, and placeholders pass', () => {
  const body = [
    'Ranges: 100.64.0.0/10, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16.',
    'Loopback: 127.0.0.1 and localhost on port :8791.',
    'Placeholder: `<name>.local`, person@example.com, ~/notes.txt, host.example.com.',
  ].join('\n');
  assert.deepEqual(findHygieneProblems({ ...clean, body }), []);
});

test('D1 and D2 fail in body and commit messages and pass in added lines', () => {
  const ansi = `${String.fromCharCode(27)}[31mred${String.fromCharCode(27)}[0m`;
  assert.equal(findHygieneProblems({ ...clean, body: `Colour ${ansi}` }).length, 1);
  assert.equal(
    findHygieneProblems({ ...clean, commits: [{ sha: 'e'.repeat(40), message: `Fix\n\n${ansi}` }] }).length,
    1,
  );
  assert.deepEqual(
    findHygieneProblems({
      ...clean,
      addedLines: [{ file: 'src/ansi.test.ts', line: 1, text: `const ansi = '${ansi}';` }],
    }),
    [],
  );

  assert.equal(findHygieneProblems({ ...clean, body: 'Human: pasted turn' }).length, 1);
  assert.equal(
    findHygieneProblems({ ...clean, commits: [{ sha: 'f'.repeat(40), message: 'Fix\n\nAssistant: pasted turn' }] })
      .length,
    1,
  );
  assert.deepEqual(
    findHygieneProblems({ ...clean, addedLines: [{ file: 'src/chat.test.ts', line: 1, text: 'User: fixture turn' }] }),
    [],
  );
});

test('D1 and D2 fail in PR titles through commit scope', () => {
  const ansi = `${String.fromCharCode(27)}[31mred${String.fromCharCode(27)}[0m`;
  const d1 = findHygieneProblems({ ...clean, title: `Colour ${ansi}` });
  assert.equal(d1.length, 1);
  assert.match(d1[0], /^PR title: D1 ANSI escape/);
  const d2 = findHygieneProblems({ ...clean, title: 'Human: pasted turn' });
  assert.equal(d2.length, 1);
  assert.match(d2[0], /^PR title: D2 transcript turn framing/);
});

test('a new .planning added line still fails the hygiene gate', () => {
  const problems = findHygieneProblems({
    ...clean,
    addedLines: [{ file: '.planning/phases/example/note.md', line: 1, text: syntheticLeaks[0][1] }],
  });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^\.planning\/phases\/example\/note\.md:1: L1 /);
});

test('the allowlist matches only the exact path and exact string and reports use', () => {
  const allowlist = parseLeakAllowlist(`src/a.ts\t${SYNTHETIC.homePath}\tsynthetic fixture\n`);
  const used = new Set();
  assert.deepEqual(
    findHygieneProblems(
      { ...clean, addedLines: [{ file: 'src/a.ts', line: 2, text: `path=${SYNTHETIC.homePath}` }] },
      { allowlist, usedAllowlistEntries: used },
    ),
    [],
  );
  assert.equal(used.size, 1);
  assert.equal(
    findHygieneProblems(
      {
        ...clean,
        addedLines: [{ file: 'src/b.ts', line: 2, text: `path=${SYNTHETIC.homePath}` }],
      },
      { allowlist },
    ).length,
    1,
  );
  // Same path with a different string in the same class is not exempt.
  const otherHome = ['', 'home', 'other', 'notes.txt'].join('/');
  assert.equal(
    findHygieneProblems(
      { ...clean, addedLines: [{ file: 'src/a.ts', line: 2, text: `path=${otherHome}` }] },
      { allowlist },
    ).length,
    1,
  );
  // File-scoped allowlist entries never suppress PR title, body, or commit text.
  assert.equal(findHygieneProblems({ ...clean, body: `path=${SYNTHETIC.homePath}` }, { allowlist }).length, 1);
  assert.equal(findHygieneProblems({ ...clean, title: `path=${SYNTHETIC.homePath}` }, { allowlist }).length, 1);
  assert.equal(
    findHygieneProblems(
      { ...clean, commits: [{ sha: '1'.repeat(40), message: `path=${SYNTHETIC.homePath}` }] },
      { allowlist },
    ).length,
    1,
  );
});

test('the allowlist file itself is not scanned for added lines', () => {
  const allowlistText = parseLeakAllowlist('');
  assert.deepEqual(
    findHygieneProblems(
      {
        ...clean,
        addedLines: [{ file: 'scripts/leak-allowlist.txt', line: 1, text: `${SYNTHETIC.homePath}\trationale` }],
      },
      { allowlist: allowlistText },
    ),
    [],
  );
});

test('non-self scanners and tests are scanned for added lines', () => {
  for (const file of ['scripts/check-no-private-data.mjs', 'tests/private-data-scan.test.mjs']) {
    const problems = findHygieneProblems({
      ...clean,
      addedLines: [{ file, line: 1, text: `const leak = '${SYNTHETIC.runId}';` }],
    });
    assert.equal(problems.length, 1, file);
    assert.match(problems[0], /^.*:1: L1 /, file);
  }
});

test('allowlist parser trims fields and rejects malformed entries', () => {
  assert.deepEqual(parseLeakAllowlist(`  src/a.ts \t ${SYNTHETIC.homePath} \t synthetic fixture \n`), [
    { path: 'src/a.ts', string: SYNTHETIC.homePath, rationale: 'synthetic fixture' },
  ]);
  const badLines = [
    `src/a.ts\t${SYNTHETIC.homePath}\n`,
    `src/a.ts\t   \tsynthetic fixture\n`,
    `src/*.ts\t${SYNTHETIC.homePath}\tsynthetic fixture\n`,
    `src/a.ts\t${SYNTHETIC.homePath} extra\tsynthetic fixture\n`,
    `src/a.ts\tordinary text without a rule\tsynthetic fixture\n`,
    `src/a.ts\t${SYNTHETIC.homePath}*\tsynthetic fixture\n`,
  ];
  for (const bad of badLines) {
    assert.throws(
      () => parseLeakAllowlist(bad),
      /leak-allowlist|path, exact string|exact string|glob|non-empty|whitespace|match at least one/,
    );
  }
});

test('real allowlist entries fail near-misses and superstrings in every context', () => {
  const allowlist = readLeakAllowlist();
  const ipEntry = allowlist.find(
    entry => /^(?:10|172|192)\.\d{1,3}\.\d{1,3}\.\d{1,2}$/.test(entry.string) && !entry.string.includes('@'),
  );
  const sessionEntry = allowlist.find(entry => entry.string.startsWith('ses_'));
  const tsEntry = allowlist.find(entry => entry.string.endsWith(['ts', 'net'].join('.')));
  const localEntry = allowlist.find(entry => entry.string.endsWith(['local'].join('.')) && !entry.string.includes('@'));
  assert.ok(ipEntry && sessionEntry && tsEntry && localEntry);

  const nearMisses = [
    [ipEntry, `${ipEntry.string}0`],
    [sessionEntry, `${sessionEntry.string}A`],
    [tsEntry, `bad${tsEntry.string}`],
    [localEntry, `bad${localEntry.string}`],
    [ipEntry, `${['user'].join('')}@${ipEntry.string}`],
  ];
  for (const [entry, value] of nearMisses) {
    assert.equal(findHygieneProblems({ ...clean, title: value }, { allowlist }).length >= 1, true, `title ${value}`);
    assert.equal(findHygieneProblems({ ...clean, body: value }, { allowlist }).length >= 1, true, `body ${value}`);
    assert.equal(
      findHygieneProblems({ ...clean, commits: [{ sha: '2'.repeat(40), message: value }] }, { allowlist }).length >= 1,
      true,
      `commit ${value}`,
    );
    assert.equal(
      findHygieneProblems({ ...clean, addedLines: [{ file: entry.path, line: 1, text: value }] }, { allowlist })
        .length >= 1,
      true,
      `added ${value}`,
    );
  }
});

function gitTemp(root, args) {
  const env = { ...process.env };
  for (const key of [
    'GIT_ALTERNATE_OBJECT_DIRECTORIES',
    'GIT_COMMON_DIR',
    'GIT_DIR',
    'GIT_INDEX_FILE',
    'GIT_OBJECT_DIRECTORY',
    'GIT_PREFIX',
    'GIT_WORK_TREE',
  ]) {
    Reflect.deleteProperty(env, key);
  }
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', env });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return String(result.stdout ?? '').trim();
}

function setupCliRepo() {
  const root = mkdtempSync(join(tmpdir(), 'pr-hygiene-cli-'));
  mkdirSync(join(root, 'scripts'));
  copyFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'check-pr-hygiene.mjs'),
    join(root, 'scripts', 'check-pr-hygiene.mjs'),
  );
  gitTemp(root, ['init', '--quiet']);
  gitTemp(root, ['config', 'user.email', 'hygiene-test@example.invalid']);
  gitTemp(root, ['config', 'user.name', 'Hygiene Test']);
  writeFileSync(join(root, 'README.md'), 'base\n');
  gitTemp(root, ['add', 'README.md']);
  gitTemp(root, ['commit', '--quiet', '-m', 'base']);
  return { root, base: gitTemp(root, ['rev-parse', 'HEAD']) };
}

function runCli(root, args, env = {}) {
  return spawnSync(process.execPath, [join(root, 'scripts', 'check-pr-hygiene.mjs'), ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

test('CLI reads the allowlist from the head commit, not the dirty worktree', t => {
  const { root, base } = setupCliRepo();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'allowed.txt'), `${SYNTHETIC.homePath}\n`);
  mkdirSync(join(root, 'scripts'), { recursive: true });
  writeFileSync(join(root, 'scripts', 'leak-allowlist.txt'), `allowed.txt\t${SYNTHETIC.homePath}\tsynthetic fixture\n`);
  gitTemp(root, ['add', 'allowed.txt', 'scripts/leak-allowlist.txt']);
  gitTemp(root, ['commit', '--quiet', '-m', 'allowlisted fixture']);
  const head = gitTemp(root, ['rev-parse', 'HEAD']);
  // Dirty worktree has no allowlist entry; the committed head blob does.
  writeFileSync(join(root, 'scripts', 'leak-allowlist.txt'), '');
  const result = runCli(root, ['--base', base, '--head', head]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Allowlist entries used/);
});

test('CLI treats a missing head allowlist as empty and fails on a leak', t => {
  const { root, base } = setupCliRepo();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'notes.txt'), `${SYNTHETIC.homePath}\n`);
  gitTemp(root, ['add', 'notes.txt']);
  gitTemp(root, ['commit', '--quiet', '-m', 'leak without allowlist']);
  const head = gitTemp(root, ['rev-parse', 'HEAD']);
  const result = runCli(root, ['--base', base, '--head', head]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /notes\.txt:1: L7 /);
});

test('CLI fails closed with a concise error for a malformed head allowlist', t => {
  const { root, base } = setupCliRepo();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'scripts', 'leak-allowlist.txt'), 'notes.txt\tordinary text\trationale\n');
  gitTemp(root, ['add', 'scripts/leak-allowlist.txt']);
  gitTemp(root, ['commit', '--quiet', '-m', 'malformed allowlist']);
  const head = gitTemp(root, ['rev-parse', 'HEAD']);
  const result = runCli(root, ['--base', base, '--head', head]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /PR hygiene check failed: scripts\/leak-allowlist\.txt:1:/);
  assert.doesNotMatch(result.stderr, /\n\s+at /);
});

test('CLI fails closed on an invalid revision', t => {
  const { root, base } = setupCliRepo();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const result = runCli(root, ['--base', base, '--head', 'not-a-commit']);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /PR hygiene check failed: git rev-parse failed/);
});

test('an added line that looks like a file or hunk header stays in its own file', () => {
  const diff = [
    'diff --git a/notes.md b/notes.md',
    '--- a/notes.md',
    '+++ b/notes.md',
    '@@ -0,0 +1,3 @@',
    '+first',
    '+++ b/other.md',
    '+@@ -1 +1 @@',
    'diff --git a/b.txt b/b.txt',
    '--- a/b.txt',
    '+++ b/b.txt',
    '@@ -4 +4 @@',
    '-old',
    '+new',
  ].join('\n');
  assert.deepEqual(parseAddedLines(diff), [
    { file: 'notes.md', line: 1, text: 'first' },
    { file: 'notes.md', line: 2, text: '++ b/other.md' },
    { file: 'notes.md', line: 3, text: '@@ -1 +1 @@' },
    { file: 'b.txt', line: 4, text: 'new' },
  ]);
});
