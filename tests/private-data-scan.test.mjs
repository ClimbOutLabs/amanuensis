import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { scanPrivateData } from '../scripts/check-no-private-data.mjs';
import { L10_HOSTNAMES } from '../scripts/check-pr-hygiene.mjs';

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

function git(root, args, options = {}) {
  // Hooks export parent-repository variables; the fixture must remain an
  // independent repository when this test runs from pre-push.
  const environment = { ...process.env };
  for (const name of [
    'GIT_ALTERNATE_OBJECT_DIRECTORIES',
    'GIT_COMMON_DIR',
    'GIT_DIR',
    'GIT_INDEX_FILE',
    'GIT_OBJECT_DIRECTORY',
    'GIT_PREFIX',
    'GIT_WORK_TREE',
  ]) {
    Reflect.deleteProperty(environment, name);
  }
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    env: environment,
    ...options,
  }).trim();
}

test('tree scan cannot be bypassed by an unstaged working-tree cleanup', () => {
  const root = mkdtempSync(join(tmpdir(), 'aman-private-data-scan-'));
  try {
    git(root, ['init', '--quiet']);
    git(root, ['config', 'user.email', 'private-data-test@example.invalid']);
    git(root, ['config', 'user.name', 'Private Data Test']);

    const token = ['ghp', '_', 'a'.repeat(24)].join('');
    writeFileSync(join(root, 'notes.txt'), `credential=${token}\n`);
    git(root, ['add', 'notes.txt']);
    git(root, ['commit', '--quiet', '-m', 'fixture with private data']);
    const pushedHead = git(root, ['rev-parse', 'HEAD']);

    writeFileSync(join(root, 'notes.txt'), 'credential=removed from working tree\n');

    assert.deepEqual(scanPrivateData({ rootDirectory: root }).findings, []);
    assert.deepEqual(scanPrivateData({ rootDirectory: root, treeish: pushedHead }).findings, [
      {
        file: 'notes.txt',
        reasons: ['file content matches GitHub token (ghp_/gho_/ghu_/ghs_/ghr_...)'],
      },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('tree scan preserves distinct slash and literal-backslash paths', () => {
  const root = mkdtempSync(join(tmpdir(), 'aman-private-data-paths-'));
  try {
    git(root, ['init', '--quiet']);
    git(root, ['config', 'user.email', 'private-data-test@example.invalid']);
    git(root, ['config', 'user.name', 'Private Data Test']);

    const token = ['ghp', '_', 'b'.repeat(24)].join('');
    const sensitiveBlob = git(root, ['hash-object', '-w', '--stdin'], { input: `credential=${token}\n` });
    const benignBlob = git(root, ['hash-object', '-w', '--stdin'], { input: 'credential=removed\n' });
    const nestedTree = git(root, ['mktree', '-z'], {
      input: `100644 blob ${sensitiveBlob}\tpath.txt\0`,
    });
    const rootTree = git(root, ['mktree', '-z'], {
      input: `040000 tree ${nestedTree}\tsafe\0` + `100644 blob ${benignBlob}\tsafe\\path.txt\0`,
    });
    const commit = git(root, ['commit-tree', rootTree], { input: 'path collision fixture\n' });

    assert.deepEqual(scanPrivateData({ rootDirectory: root, treeish: commit }).findings, [
      {
        file: 'safe/path.txt',
        reasons: ['file content matches GitHub token (ghp_/gho_/ghu_/ghs_/ghr_...)'],
      },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('tree scan fails closed on duplicate decoded Git pathnames', () => {
  const root = mkdtempSync(join(tmpdir(), 'aman-private-data-duplicate-paths-'));
  try {
    git(root, ['init', '--quiet']);
    git(root, ['config', 'user.email', 'private-data-test@example.invalid']);
    git(root, ['config', 'user.name', 'Private Data Test']);

    const token = ['ghp', '_', 'c'.repeat(24)].join('');
    const sensitiveBlob = git(root, ['hash-object', '-w', '--stdin'], { input: `credential=${token}\n` });
    const benignBlob = git(root, ['hash-object', '-w', '--stdin'], { input: 'credential=removed\n' });
    const rootTree = git(root, ['mktree', '-z'], {
      input: `100644 blob ${sensitiveBlob}\tnotes.txt\0` + `100644 blob ${benignBlob}\tnotes.txt\0`,
    });
    const commit = git(root, ['commit-tree', rootTree], { input: 'duplicate path fixture\n' });

    assert.throws(
      () => scanPrivateData({ rootDirectory: root, treeish: commit }),
      /Git tree contains a duplicate pathname \("notes\.txt"\); refusing to scan it/u,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('tree scan fails closed on non-UTF-8 Git pathnames', () => {
  const root = mkdtempSync(join(tmpdir(), 'aman-private-data-non-utf8-'));
  try {
    git(root, ['init', '--quiet']);
    git(root, ['config', 'user.email', 'private-data-test@example.invalid']);
    git(root, ['config', 'user.name', 'Private Data Test']);

    const token = ['ghp', '_', 'c'.repeat(24)].join('');
    const sensitiveBlob = git(root, ['hash-object', '-w', '--stdin'], { input: `credential=${token}\n` });
    const benignBlob = git(root, ['hash-object', '-w', '--stdin'], { input: 'credential=removed\n' });
    const treeInput = Buffer.concat([
      Buffer.from(`100644 blob ${sensitiveBlob}\t`),
      Buffer.from([0x80]),
      Buffer.from('\0'),
      Buffer.from(`100644 blob ${benignBlob}\t`),
      Buffer.from([0x81]),
      Buffer.from('\0'),
    ]);
    const rootTree = git(root, ['mktree', '-z'], { input: treeInput });
    const commit = git(root, ['commit-tree', rootTree], { input: 'non-UTF-8 path fixture\n' });

    assert.throws(
      () => scanPrivateData({ rootDirectory: root, treeish: commit }),
      /Git tree contains a non-UTF-8 pathname; refusing to scan an ambiguous tree/u,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('scan flags a tracked .env.test-mailbox even with placeholder-only values', () => {
  const root = mkdtempSync(join(tmpdir(), 'aman-private-data-test-mailbox-'));
  try {
    git(root, ['init', '--quiet']);
    git(root, ['config', 'user.email', 'private-data-test@example.invalid']);
    git(root, ['config', 'user.name', 'Private Data Test']);

    // Placeholder-looking values only: the generic .env value rule stays
    // silent on this content, so a finding here can only come from the
    // tracked-name guard.
    writeFileSync(
      join(root, '.env.test-mailbox'),
      'TEST_MAILBOX_SMTP_HOST=dummy-host\nTEST_MAILBOX_SMTP_PASS=dummy-pass\n',
    );
    // Force-add, the way the file could get tracked despite being ignored.
    git(root, ['add', '--force', '.env.test-mailbox']);
    git(root, ['commit', '--quiet', '-m', 'force-added mailbox credentials fixture']);

    assert.deepEqual(scanPrivateData({ rootDirectory: root }).findings, [
      {
        file: '.env.test-mailbox',
        reasons: [
          'the test mailbox credentials file (.env.test-mailbox) is tracked; it holds SMTP credentials for demo/scripts/send-test-mailbox.mjs and must stay local and untracked',
        ],
      },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function scanTailnetFixture(content) {
  const root = mkdtempSync(join(tmpdir(), 'aman-private-data-scan-'));
  try {
    git(root, ['init', '--quiet']);
    git(root, ['config', 'user.email', 'private-data-test@example.invalid']);
    git(root, ['config', 'user.name', 'Private Data Test']);
    writeFileSync(join(root, 'config.mjs'), content);
    git(root, ['add', '.']);
    git(root, ['commit', '--quiet', '-m', 'tailnet fixture']);
    return scanPrivateData({ rootDirectory: root }).findings;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

// Hostnames are assembled from parts so this file does not match its own rule.
const tailnetHost = (...labels) => [...labels, 'ts', 'net'].join('.');
const tailnetFinding = [{ file: 'config.mjs', reasons: ['file content matches Tailscale tailnet hostname'] }];

test('tree scan flags Tailscale tailnet hostnames', () => {
  const host = tailnetHost('box-1', 'tail1234ab');
  assert.deepEqual(scanTailnetFixture(`const base_url = 'https://${host}:8456/v1';\n`), tailnetFinding);
});

test('tree scan flags uppercase and port-suffixed tailnet hostnames', () => {
  assert.deepEqual(scanTailnetFixture(`BOX.${tailnetHost('TAIL1234AB').toUpperCase()}\n`), tailnetFinding);
  assert.deepEqual(scanTailnetFixture(`${tailnetHost('box', 'tail1234ab')}:443\n`), tailnetFinding);
});

test('tree scan ignores tailnet lookalikes', () => {
  assert.deepEqual(scanTailnetFixture('const host = "box.ats.net";\n'), []);
  assert.deepEqual(scanTailnetFixture('const base_url = process.env.BASE_URL;\n'), []);
});

function scanFixtureFiles(files) {
  const root = mkdtempSync(join(tmpdir(), 'aman-private-data-leaks-'));
  try {
    git(root, ['init', '--quiet']);
    git(root, ['config', 'user.email', 'private-data-test@example.invalid']);
    git(root, ['config', 'user.name', 'Private Data Test']);
    for (const [rel, content] of Object.entries(files)) {
      mkdirSync(join(root, rel, '..'), { recursive: true });
      writeFileSync(join(root, rel), content);
    }
    git(root, ['add', '.']);
    git(root, ['commit', '--quiet', '-m', 'leak fixture']);
    return scanPrivateData({ rootDirectory: root });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const syntheticLeaks = [
  ['oak run id', SYNTHETIC.runId],
  ['session id', SYNTHETIC.sessionId],
  ['shared or Tailscale concrete IP', SYNTHETIC.cgnat],
  ['private network concrete IP', SYNTHETIC.privateIp],
  ['Tailscale tailnet hostname', SYNTHETIC.tsHost],
  ['local network name', SYNTHETIC.localHost],
  ['Unix home path', SYNTHETIC.homePath],
  ['Windows user path', SYNTHETIC.winPath],
  ['SSH user at host', SYNTHETIC.sshHost],
];

test('tracked-tree scan flags synthetic L1 to L9 shapes', () => {
  for (const [expected, value] of syntheticLeaks) {
    const result = scanFixtureFiles({ 'notes.txt': `synthetic ${value}\n` });
    assert.deepEqual(result.findings, [{ file: 'notes.txt', reasons: [`file content matches ${expected}`] }], expected);
  }
});

test('tracked-tree scan flags the L10 exact hostname list', () => {
  for (const host of L10_HOSTNAMES) {
    const result = scanFixtureFiles({ 'notes.txt': `host ${host}\n` });
    assert.deepEqual(result.findings, [{ file: 'notes.txt', reasons: ['file content matches machine hostname'] }]);
  }
  assert.deepEqual(scanFixtureFiles({ 'notes.txt': 'buildbox and DGX\n' }).findings, []);
});

test('tracked-tree scan excludes .planning historical evidence including L5 for L1 to L10', () => {
  const result = scanFixtureFiles({
    '.planning/evidence.md': `${SYNTHETIC.runId} ${SYNTHETIC.homePath} ${SYNTHETIC.tsHost}\n`,
  });
  assert.deepEqual(result.findings, []);
});

test('tracked-tree scan matches only the exact path and exact string in the allowlist', () => {
  const result = scanFixtureFiles({
    'scripts/leak-allowlist.txt': `notes.txt\t${SYNTHETIC.homePath}\tsynthetic fixture\n`,
    'notes.txt': `${SYNTHETIC.homePath}\n`,
    'other.txt': `${SYNTHETIC.homePath}\n`,
  });
  assert.deepEqual(result.findings, [
    {
      file: 'other.txt',
      reasons: ['file content matches Unix home path'],
    },
  ]);
  assert.equal(result.usedLeakAllowlistEntries.size, 1);
  const otherHome = ['', 'home', 'other', 'notes.txt'].join('/');
  const mismatch = scanFixtureFiles({
    'scripts/leak-allowlist.txt': `notes.txt\t${SYNTHETIC.homePath}\tsynthetic fixture\n`,
    'notes.txt': `${otherHome}\n`,
  });
  assert.deepEqual(mismatch.findings, [
    {
      file: 'notes.txt',
      reasons: ['file content matches Unix home path'],
    },
  ]);
  assert.equal(mismatch.usedLeakAllowlistEntries.size, 0);
});

test('tracked-tree scan catches scanner and test files except the allowlist self-exemption', () => {
  const result = scanFixtureFiles({
    'scripts/check-no-private-data.mjs': `const id = '${SYNTHETIC.runId}';\n`,
    'tests/private-data-scan.test.mjs': `const path = '${SYNTHETIC.homePath}';\n`,
    'scripts/leak-allowlist.txt': `# ${SYNTHETIC.homePath}\n`,
  });
  assert.deepEqual(result.findings, [
    {
      file: 'scripts/check-no-private-data.mjs',
      reasons: ['file content matches oak run id'],
    },
    {
      file: 'tests/private-data-scan.test.mjs',
      reasons: ['file content matches Unix home path'],
    },
  ]);
});

test('tracked-tree allowlist containment rejects superstrings and near-misses', () => {
  const tsAllowed = ['example', 'ts', 'net'].join('.');
  const localAllowed = ['example', 'local'].join('.');
  const cases = [
    [SYNTHETIC.privateIp, `${SYNTHETIC.privateIp}0`, 'private network concrete IP', 0],
    [SYNTHETIC.sessionId, `${SYNTHETIC.sessionId}A`, 'session id', 0],
    [tsAllowed, `bad${tsAllowed}`, 'Tailscale tailnet hostname', 0],
    [localAllowed, `bad${localAllowed}`, 'local network name', 0],
    [SYNTHETIC.privateIp, `${['user'].join('')}@${SYNTHETIC.privateIp}`, 'SSH user at host', 1],
  ];
  for (const [allowed, value, reason, expectedUsed] of cases) {
    const result = scanFixtureFiles({
      'scripts/leak-allowlist.txt': `notes.txt\t${allowed}\tsynthetic fixture\n`,
      'notes.txt': `${value}\n`,
    });
    assert.equal(result.findings.length, 1, value);
    assert.equal(result.findings[0].file, 'notes.txt');
    assert.ok(result.findings[0].reasons.includes(`file content matches ${reason}`), value);
    assert.equal(result.usedLeakAllowlistEntries.size, expectedUsed, value);
  }
});
