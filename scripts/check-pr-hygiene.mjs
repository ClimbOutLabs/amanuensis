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

// These pre-existing self paths spell out or test patterns; the allowlist file
// must spell the strings it exempts. Other scanner and test files are scanned.
const SELF_PATHS = new Set(['scripts/check-pr-hygiene.mjs', 'tests/pr-hygiene.test.mjs', 'scripts/leak-allowlist.txt']);

export const LEAK_ALLOWLIST_REL_PATH = 'scripts/leak-allowlist.txt';

// The L10 class has no generic regex: it is the exact machine hostnames derived
// from the T0 baseline. Bare build-host and inference-host words stay ungated.
// Keep the literal assembled so the scanner does not match its own source.
export const L10_HOSTNAMES = [['buildbox', 'vcn'].join('-')];

const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const L10_PATTERN = new RegExp(L10_HOSTNAMES.map(escapeRegExp).join('|'), 'i');
const LEAK_STRING_RULE_NAME = /^L(?:[1-9]|10) /;

function leakStringRules() {
  return RULES.filter(rule => LEAK_STRING_RULE_NAME.test(rule.name));
}

/**
 * Parse the leak allowlist: one `path<TAB>exact string<TAB>rationale` line per entry.
 * Fields are trimmed, must be non-empty, paths and strings must not be globs or
 * whitespace fragments, and each string must match at least one L1-L10 rule.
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
    if (parts.length !== 3) {
      throw new Error(
        `${LEAK_ALLOWLIST_REL_PATH}:${index + 1}: expected path, exact matched string, and rationale separated by tabs`,
      );
    }
    const pathValue = parts[0].trim();
    const stringValue = parts[1].trim();
    const rationale = parts[2].trim();
    if (!pathValue || !stringValue || !rationale) {
      throw new Error(`${LEAK_ALLOWLIST_REL_PATH}:${index + 1}: path, exact string, and rationale must be non-empty`);
    }
    if (/[\s*?[\]{}]/.test(pathValue)) {
      throw new Error(
        `${LEAK_ALLOWLIST_REL_PATH}:${index + 1}: path must be one exact path without whitespace or glob characters`,
      );
    }
    if (/[\s*?[\]{}]/.test(stringValue)) {
      throw new Error(
        `${LEAK_ALLOWLIST_REL_PATH}:${index + 1}: exact string must not contain whitespace or glob characters`,
      );
    }
    if (
      !leakStringRules().some(rule =>
        new RegExp(rule.pattern.source, rule.pattern.flags.replaceAll('g', '')).test(stringValue),
      )
    ) {
      throw new Error(`${LEAK_ALLOWLIST_REL_PATH}:${index + 1}: exact string must match at least one L1 to L10 rule`);
    }
    entries.push({ path: pathValue, string: stringValue, rationale });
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
 * Find every pattern match not fully covered by an occurrence of an exact
 * allowlist string for this scope. A match is exempt only when its complete
 * [start, end) span sits inside an occurrence of the entry's string, so nearby
 * or superstring tokens are never exempted by a partial match.
 * @param {RegExp} pattern
 * @param {string} text
 * @param {{ path: string, string: string, rationale: string }[]} entries
 * @returns {{ matches: { start: number, end: number, text: string }[], coveredEntries: Set<{ path: string, string: string, rationale: string }> }}
 */
export function findUnexemptedMatches(pattern, text, entries = []) {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  const globalPattern = new RegExp(pattern.source, flags);
  const occurrenceCache = new Map();
  const matches = [];
  const coveredEntries = new Set();

  const occurrences = entry => {
    if (occurrenceCache.has(entry)) {
      return occurrenceCache.get(entry);
    }
    const spans = [];
    if (entry.string.length > 0) {
      let from = 0;
      while (from <= text.length) {
        const at = text.indexOf(entry.string, from);
        if (at === -1) {
          break;
        }
        spans.push([at, at + entry.string.length]);
        from = at + 1;
      }
    }
    occurrenceCache.set(entry, spans);
    return spans;
  };

  for (const match of text.matchAll(globalPattern)) {
    if (match[0].length === 0) {
      continue;
    }
    const start = match.index;
    const end = start + match[0].length;
    const covering = entries.filter(entry =>
      occurrences(entry).some(([occurrenceStart, occurrenceEnd]) => occurrenceStart <= start && end <= occurrenceEnd),
    );
    if (covering.length > 0) {
      for (const entry of covering) {
        coveredEntries.add(entry);
      }
    } else {
      matches.push({ start, end, text: match[0] });
    }
  }
  return { matches, coveredEntries };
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
    fix: 'Replace the concrete address with a de-identified placeholder or CIDR notation such as <address>/<prefix>.',
  },
  {
    name: 'L4 private network concrete IP',
    pattern:
      /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})\b(?!\s*\/\d{1,2}\b)/,
    where: ['body', 'commit', 'added'],
    fix: 'Replace the concrete address with a de-identified placeholder or CIDR notation such as <address>/<prefix>.',
  },
  {
    name: 'L5 Tailscale host',
    pattern: /\b[a-z0-9-]+\.ts\.net\b/i,
    where: ['body', 'commit', 'added'],
    fix: 'Remove or replace the tailnet host with a placeholder such as <tailnet-host>.',
  },
  {
    name: 'L6 local network name',
    pattern: /\b[a-z0-9-]+\.local\b/i,
    where: ['body', 'commit', 'added'],
    fix: 'Remove or replace the local network name with a placeholder such as <local-host>.',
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
    fix: 'Remove or replace the SSH user-at-host string with a placeholder such as <ssh-target>.',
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
 * Allowlist entries are path-scoped and apply only to added lines; title, body
 * and commit messages are never exempted by file-scoped entries.
 * @param {{ title?: string, body: string, commits: { sha: string, message: string }[], addedLines: { file: string, line: number, text: string }[] }} input
 * @param {{ allowlist?: { path: string, string: string, rationale: string }[], usedAllowlistEntries?: Set<{ path: string, string: string, rationale: string }> }} [options]
 * @returns {string[]}
 */
export function findHygieneProblems(
  { title = '', body, commits, addedLines },
  { allowlist = [], usedAllowlistEntries } = {},
) {
  const problems = [];
  const matchesRule = (rule, text, entries) => {
    const { matches, coveredEntries } = findUnexemptedMatches(rule.pattern, text, entries);
    if (usedAllowlistEntries) {
      for (const entry of coveredEntries) {
        usedAllowlistEntries.add(entry);
      }
    }
    return matches.length > 0;
  };

  for (const rule of RULES) {
    // A squash merge turns the title into the commit's first line, so it is read like a commit message.
    if (rule.where.includes('commit') && matchesRule(rule, title, [])) {
      problems.push(`PR title: ${rule.name}. ${rule.fix}`);
    }
    if (rule.where.includes('body') && matchesRule(rule, body, [])) {
      problems.push(`PR description: ${rule.name}. ${rule.fix}`);
    }
    if (rule.where.includes('commit')) {
      for (const commit of commits) {
        if (matchesRule(rule, commit.message, [])) {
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
        if (matchesRule(rule, added.text, fileAllowlist)) {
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

function runGit(args, cwd) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  } catch {
    throw new Error(`git ${args[0]} failed`);
  }
}

function resolveCommit(ref, cwd) {
  const oid = runGit(['rev-parse', '--verify', `${ref}^{commit}`], cwd).trim();
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(oid)) {
    throw new Error(`${ref} is not a commit`);
  }
  return oid;
}

function readHeadAllowlist(headOid, cwd) {
  const listing = runGit(['ls-tree', '-z', headOid, '--', LEAK_ALLOWLIST_REL_PATH], cwd);
  if (listing.trim().length === 0) {
    return [];
  }
  const records = listing.split('\0').filter(record => record.length > 0);
  if (records.length !== 1) {
    throw new Error('head tree has an ambiguous leak allowlist path');
  }
  const [metadata, listedPath] = records[0].split('\t');
  const [mode, type, objectId] = (metadata ?? '').split(' ');
  if (
    listedPath !== LEAK_ALLOWLIST_REL_PATH ||
    !mode ||
    type !== 'blob' ||
    !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(objectId ?? '')
  ) {
    throw new Error('head tree leak allowlist is not a blob');
  }
  return parseLeakAllowlist(runGit(['cat-file', 'blob', objectId], cwd));
}

function readCommits({ base, head, cwd }) {
  // NUL-separated so a message can hold any text.
  return runGit(['log', '-z', '--format=%H%n%B', `${base}..${head}`], cwd)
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
  const baseRef = argValue('--base');
  const headRef = argValue('--head');
  if (!baseRef || !headRef) {
    console.error('Usage: PR_TITLE="..." PR_BODY="..." node scripts/check-pr-hygiene.mjs --base <sha> --head <sha>');
    process.exit(2);
  }
  try {
    const cwd = process.cwd();
    const base = resolveCommit(baseRef, cwd);
    const head = resolveCommit(headRef, cwd);
    const allowlist = readHeadAllowlist(head, cwd);
    const usedAllowlistEntries = new Set();
    const problems = findHygieneProblems(
      {
        title: process.env.PR_TITLE ?? '',
        body: process.env.PR_BODY ?? '',
        commits: readCommits({ base, head, cwd }),
        addedLines: parseAddedLines(runGit(['diff', '--no-color', '--no-ext-diff', '-U0', `${base}...${head}`], cwd)),
      },
      { allowlist, usedAllowlistEntries },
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
  } catch (error) {
    console.error(`PR hygiene check failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
