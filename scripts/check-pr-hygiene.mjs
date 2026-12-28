#!/usr/bin/env node
// Fails (exit 1) when a pull request carries text that must not reach this public repository:
// assistant attribution blocks, footers and trailers, links to private assistant workspaces,
// private project-folder paths, or a privacy/license checklist in the description.
//
// It reads the title (PR_TITLE), which a squash merge makes the commit's first line, the description
// (PR_BODY), the message of every commit in BASE..HEAD, and every line the pull request adds. Each pattern names the places it applies to,
// because a word that is wrong in a description can be fine in code.
//
// Usage: PR_TITLE="..." PR_BODY="..." node scripts/check-pr-hygiene.mjs --base <sha> --head <sha>

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// These files spell out leak patterns or synthetic fixtures, so their added lines are not scanned.
const SELF_PATHS = new Set([
  'scripts/check-pr-hygiene.mjs',
  'scripts/check-no-private-data.mjs',
  'scripts/leak-allowlist.txt',
  'tests/pr-hygiene.test.mjs',
  'tests/private-data-scan.test.mjs',
]);

export const LEAK_ALLOWLIST_REL_PATH = 'scripts/leak-allowlist.txt';

// The L10 class has no generic regex: it is the exact machine hostnames derived
// from the T0 baseline. Bare build-host and inference-host words stay ungated.
export const L10_HOSTNAMES = ['buildbox-vcn'];

const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const L10_PATTERN = new RegExp(L10_HOSTNAMES.map(escapeRegExp).join('|'), 'i');

/**
 * Parse the leak allowlist: one `path<TAB>exact string<TAB>rationale` line per entry.
 * @param {string} text
 * @returns {{ path: string, string: string, rationale: string }[]}
 */
export function parseLeakAllowlist(text) {
  const entries = [];
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (line.trim().length === 0 || line.trimStart().startsWith('#')) {
      continue;
    }
    const parts = line.split('\t');
    if (parts.length !== 3 || !parts[0] || !parts[1] || parts[2].trim().length === 0) {
      throw new Error(
        `${LEAK_ALLOWLIST_REL_PATH}:${index + 1}: expected path, exact matched string, and rationale separated by tabs`,
      );
    }
    entries.push({ path: parts[0], string: parts[1], rationale: parts[2] });
  }
  return entries;
}

/**
 * Read the shared exact-string allowlist from a repository root.
 * @param {string} rootDirectory
 * @returns {{ path: string, string: string, rationale: string }[]}
 */
export function readLeakAllowlist(rootDirectory = rootDir) {
  let raw;
  try {
    raw = readFileSync(path.join(rootDirectory, LEAK_ALLOWLIST_REL_PATH), 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }
  return parseLeakAllowlist(raw);
}

/**
 * Replace exact allowlisted strings with spaces, preserving line numbers.
 * @param {string} text
 * @param {{ path: string, string: string, rationale: string }[]} entries
 * @returns {{ masked: string, applied: { path: string, string: string, rationale: string }[] }}
 */
function maskAllowlisted(text, entries) {
  let masked = text;
  const applied = [];
  for (const entry of entries) {
    if (!masked.includes(entry.string)) {
      continue;
    }
    masked = masked.split(entry.string).join(' '.repeat(entry.string.length));
    applied.push(entry);
  }
  return { masked, applied };
}

function matchesAfterAllowlist(rule, text, entries, usedAllowlistEntries) {
  if (!rule.pattern.test(text)) {
    return false;
  }
  if (entries.length === 0) {
    return true;
  }
  const { masked, applied } = maskAllowlisted(text, entries);
  if (rule.pattern.test(masked)) {
    return true;
  }
  if (usedAllowlistEntries) {
    for (const entry of applied) {
      usedAllowlistEntries.add(entry);
    }
  }
  return false;
}

export const RULES = [
  {
    name: 'attribution marker',
    pattern: /claude-projects-attribution/i,
    where: ['body', 'commit', 'added'],
    fix: 'Remove the attribution comment.',
  },
  {
    name: '"Requested by" attribution line',
    pattern: /^\s*_?Requested by \*\*/im,
    where: ['body', 'commit'],
    fix: 'Remove the "Requested by" line.',
  },
  {
    name: 'link to a private assistant workspace',
    pattern: /\bclaude\.ai\/(?:code|project|chat|artifact|share)\b/i,
    where: ['body', 'commit', 'added'],
    fix: 'Remove the link. Describe what a public reader needs instead.',
  },
  {
    name: 'assistant footer',
    pattern: /Generated (?:with|by) \[?Claude Code|\bclaude\.com\/claude-code\b/i,
    where: ['body', 'commit', 'added'],
    fix: 'Remove the footer.',
  },
  {
    name: 'assistant co-author trailer',
    pattern: /^\s*Co-Authored-By:.*(?:\bClaude\b|@anthropic\.com)/im,
    where: ['body', 'commit'],
    fix: 'Remove the Co-Authored-By trailer and amend the commit.',
  },
  {
    name: 'assistant session trailer',
    pattern: /^\s*Claude-Session:/im,
    where: ['body', 'commit', 'added'],
    fix: 'Remove the Claude-Session trailer and amend the commit.',
  },
  {
    name: 'assistant session id',
    pattern: /\bsession_01[0-9A-Za-z]{20,}\b/,
    where: ['body', 'commit', 'added'],
    fix: 'Remove the session id.',
  },
  {
    name: 'private project-folder path',
    pattern: /\/mnt\/project-files\b/i,
    where: ['body', 'commit', 'added'],
    fix: 'Remove the path. Nothing in the project folder is public.',
  },
  {
    name: 'privacy or license checklist',
    // The checklist items, not the words: a Docs line may list docs/privacy.md, and a Testing line may name a license test.
    pattern:
      /^\s*[-*]\s+\[[ xX]\]\s+.*\b(?:no (?:private|personal) (?:info|information|data)|private data scan|licen[cs]e (?:ok|checked)|licensed under|copyleft|agpl)\b/im,
    where: ['body'],
    fix: 'Remove the checklist. CI checks dependency licenses, and the description does not carry one.',
  },
  {
    name: 'L1 oak run id',
    pattern: /\boak_\d{8}T\d{6}Z_[0-9a-f]{8}\b/,
    where: ['body', 'commit', 'added'],
    fix: 'Remove the run id. Keep run ids in local run records.',
  },
  {
    name: 'L2 session id',
    pattern: /\bses_[0-9A-Za-z]{20,}\b/,
    where: ['body', 'commit', 'added'],
    fix: 'Remove the session id. Keep session ids in local run records.',
  },
  {
    name: 'L3 shared or Tailscale concrete IP',
    pattern: /\b100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}\b(?!\s*\/\d{1,2}\b)/,
    where: ['body', 'commit', 'added'],
    fix: 'Remove the concrete address. Private network ranges stay allowed.',
  },
  {
    name: 'L4 private network concrete IP',
    pattern:
      /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})\b(?!\s*\/\d{1,2}\b)/,
    where: ['body', 'commit', 'added'],
    fix: 'Remove the concrete address. Private network ranges stay allowed.',
  },
  {
    name: 'L5 Tailscale host',
    pattern: /\b[a-z0-9-]+\.ts\.net\b/i,
    where: ['body', 'commit', 'added'],
    fix: 'Remove the tailnet host name.',
  },
  {
    name: 'L6 local network name',
    pattern: /\b[a-z0-9-]+\.local\b/i,
    where: ['body', 'commit', 'added'],
    fix: 'Remove the local network name.',
  },
  {
    name: 'L7 Unix home path',
    pattern: /\/(?:home|Users|root)\/[A-Za-z0-9._-]+\//,
    where: ['body', 'commit', 'added'],
    fix: 'Remove the local path. Describe the file without the home directory.',
  },
  {
    name: 'L8 Windows user path',
    pattern: /\b[A-Za-z]:\\Users\\[A-Za-z0-9._-]+\\/,
    where: ['body', 'commit', 'added'],
    fix: 'Remove the local path. Describe the file without the user directory.',
  },
  {
    name: 'L9 SSH user at host',
    pattern:
      /\b[A-Za-z0-9._-]+@(?:\d{1,3}(?:\.\d{1,3}){3}|[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?:local|lan|internal|home))\b/i,
    where: ['body', 'commit', 'added'],
    fix: 'Remove the SSH login string.',
  },
  {
    name: 'L10 machine hostname',
    pattern: L10_PATTERN,
    where: ['body', 'commit', 'added'],
    fix: 'Remove the machine hostname. Name the role instead.',
  },
  {
    name: 'D1 ANSI escape',
    pattern: new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`),
    where: ['body', 'commit'],
    fix: 'Remove the ANSI escape sequence.',
  },
  {
    name: 'D2 transcript turn framing',
    pattern: /^\s*(?:Human|Assistant|User|You):\s+\S/m,
    where: ['body', 'commit'],
    fix: 'Remove the pasted transcript turn.',
  },
];

/**
 * Every rule broken by the title, the description, a commit message or an added line.
 * @param {{ title?: string, body: string, commits: { sha: string, message: string }[], addedLines: { file: string, line: number, text: string }[] }} input
 * @param {{ allowlist?: { path: string, string: string, rationale: string }[], usedAllowlistEntries?: Set<{ path: string, string: string, rationale: string }> }} [options]
 * @returns {string[]}
 */
export function findHygieneProblems(
  { title = '', body, commits, addedLines },
  { allowlist = [], usedAllowlistEntries } = {},
) {
  const problems = [];
  for (const rule of RULES) {
    // A squash merge turns the title into the commit's first line, so it is read like a commit message.
    if (rule.where.includes('commit') && matchesAfterAllowlist(rule, title, allowlist, usedAllowlistEntries)) {
      problems.push(`PR title: ${rule.name}. ${rule.fix}`);
    }
    if (rule.where.includes('body') && matchesAfterAllowlist(rule, body, allowlist, usedAllowlistEntries)) {
      problems.push(`PR description: ${rule.name}. ${rule.fix}`);
    }
    if (rule.where.includes('commit')) {
      for (const commit of commits) {
        if (matchesAfterAllowlist(rule, commit.message, allowlist, usedAllowlistEntries)) {
          problems.push(`Commit ${commit.sha.slice(0, 12)} message: ${rule.name}. ${rule.fix}`);
        }
      }
    }
    if (rule.where.includes('added')) {
      for (const added of addedLines) {
        if (SELF_PATHS.has(added.file)) {
          continue;
        }
        const fileAllowlist = allowlist.filter(entry => entry.path === added.file);
        if (matchesAfterAllowlist(rule, added.text, fileAllowlist, usedAllowlistEntries)) {
          problems.push(`${added.file}:${added.line}: ${rule.name}. ${rule.fix}`);
        }
      }
    }
  }
  return problems;
}

/**
 * The lines a unified diff with zero context adds, with the file and the line number each lands on.
 * @param {string} diff
 * @returns {{ file: string, line: number, text: string }[]}
 */
export function parseAddedLines(diff) {
  const added = [];
  let file = '';
  let line = 0;
  // Lines still owed to the current hunk, from its header. Inside a hunk an added line may itself start
  // with "++ " or "@@", so headers are only read once the hunk's counts run out.
  let oldLeft = 0;
  let newLeft = 0;
  for (const raw of diff.split('\n')) {
    if (oldLeft > 0 || newLeft > 0) {
      if (raw.startsWith('+')) {
        if (file) {
          added.push({ file, line, text: raw.slice(1) });
        }
        line += 1;
        newLeft -= 1;
      } else if (raw.startsWith('-')) {
        oldLeft -= 1;
      } else if (raw.startsWith(' ')) {
        line += 1;
        oldLeft -= 1;
        newLeft -= 1;
      }
      continue;
    }
    if (raw.startsWith('+++ ')) {
      file = raw === '+++ /dev/null' ? '' : raw.replace(/^\+\+\+ b\//, '');
      continue;
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(raw);
    if (hunk) {
      oldLeft = hunk[1] === undefined ? 1 : Number(hunk[1]);
      line = Number(hunk[2]);
      newLeft = hunk[3] === undefined ? 1 : Number(hunk[3]);
    }
  }
  return added;
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

function readCommits({ base, head }) {
  // NUL-separated so a message can hold any text.
  return git(['log', '-z', '--format=%H%n%B', `${base}..${head}`])
    .split('\0')
    .filter(entry => entry.trim().length > 0)
    .map(entry => {
      const newline = entry.indexOf('\n');
      return { sha: entry.slice(0, newline), message: entry.slice(newline + 1) };
    });
}

function argValue(name) {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

function main() {
  const base = argValue('--base');
  const head = argValue('--head');
  if (!base || !head) {
    console.error('Usage: PR_TITLE="..." PR_BODY="..." node scripts/check-pr-hygiene.mjs --base <sha> --head <sha>');
    process.exit(2);
  }
  const usedAllowlistEntries = new Set();
  const problems = findHygieneProblems(
    {
      title: process.env.PR_TITLE ?? '',
      body: process.env.PR_BODY ?? '',
      commits: readCommits({ base, head }),
      addedLines: parseAddedLines(git(['diff', '--no-color', '--no-ext-diff', '-U0', `${base}...${head}`])),
    },
    { allowlist: readLeakAllowlist(rootDir), usedAllowlistEntries },
  );
  if (usedAllowlistEntries.size > 0) {
    console.log(`Allowlist entries used from ${LEAK_ALLOWLIST_REL_PATH}:`);
    for (const entry of usedAllowlistEntries) {
      console.log(`  - ${entry.path}: ${entry.string} (${entry.rationale})`);
    }
  }
  if (problems.length === 0) {
    console.log('PR title, description, commit messages and added lines are clean.');
    return;
  }
  console.error('This pull request carries text that must not reach the public repository:');
  for (const problem of problems) {
    console.error(`- ${problem}`);
  }
  process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
