#!/usr/bin/env node
// Read-only compatibility measurement for the origin/main-bound guardrail gates
// against the real Phase 5 candidate ref. Prints counts/classes only.
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findHygieneProblems, parseAddedLines } from '../../../scripts/check-pr-hygiene.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const args = process.argv.slice(2);
function argValue(name, fallback) {
  const index = args.indexOf(name);
  return index === -1 ? fallback : args[index + 1];
}
const baseRef = argValue('--base', 'origin/main');
const phase5Ref = argValue('--phase5', 'ac68b05b2949733d3d3abed3f69642da53acbfdd');
const harnessModule = argValue('--harness-module', undefined);

function git(commandArgs) {
  return execFileSync('git', commandArgs, {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
}

const base = git(['rev-parse', '--verify', `${baseRef}^{commit}`]).trim();
const phase5 = git(['rev-parse', '--verify', `${phase5Ref}^{commit}`]).trim();
const mergeBase = git(['merge-base', base, phase5]).trim();
const planningNames = git(['diff', '--name-status', `${base}...${phase5}`, '--', '.planning'])
  .split('\n')
  .filter(Boolean);
const planningAdded = planningNames.filter(line => line.startsWith('A\t')).length;
const planningNumstat = git(['diff', '--numstat', `${base}...${phase5}`, '--', '.planning'])
  .split('\n')
  .filter(Boolean);
let planningAddedLines = 0;
for (const row of planningNumstat) {
  const total = row.split('\t')[0];
  if (/^\d+$/.test(total)) {
    planningAddedLines += Number(total);
  }
}

const diff = git(['diff', '--no-color', '--no-ext-diff', '-U0', `${base}...${phase5}`]);
const addedLines = parseAddedLines(diff);
const problems = findHygieneProblems({ title: '', body: '', commits: [], addedLines }, { allowlist: [] });
const byRule = {};
const planningFlaggedFiles = new Set();
let planningProblems = 0;
let l7Problems = 0;
for (const problem of problems) {
  const locationRule = /^(.+?):\d+: (.*?)\. /.exec(problem);
  if (locationRule && locationRule[1].startsWith('.planning/')) {
    planningProblems += 1;
    planningFlaggedFiles.add(locationRule[1]);
  }
  if (problem.includes('L7 Unix home path')) {
    l7Problems += 1;
  }
  const ruleName = /: (L(?:[1-9]|10)|D[12]) /.exec(problem)?.[1] ?? 'other';
  byRule[ruleName] = (byRule[ruleName] ?? 0) + 1;
}

const cli = spawnSync(process.execPath, ['scripts/check-pr-hygiene.mjs', '--base', base, '--head', phase5], {
  cwd: repoRoot,
  encoding: 'utf8',
  env: { ...process.env, PR_TITLE: '', PR_BODY: '' },
  maxBuffer: 256 * 1024 * 1024,
});
const cliProblemLines = String(cli.stderr ?? '')
  .split('\n')
  .filter(line => line.startsWith('- ')).length;

let harness = { status: 'not-run', reason: 'pass --harness-module to run the installed pre-upload scanner' };
if (harnessModule) {
  try {
    const module = await import(pathToFileURL(path.resolve(harnessModule)).href);
    const runner = (command, runnerArgs, root) =>
      spawnSync(command, runnerArgs, { cwd: root, encoding: 'utf8', timeout: 120000, maxBuffer: 32 * 1024 * 1024 });
    module.scanOutgoingLeaks({ root: repoRoot, runner, baseCommit: base, commit: phase5, title: '', body: '' });
    harness = { status: 'pass' };
  } catch (error) {
    harness = {
      status: error?.code === 'leak_check_blocked' ? 'blocked' : 'unavailable',
      code: error?.code ?? 'error',
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

console.log(
  JSON.stringify(
    {
      baseRef,
      base,
      phase5Ref,
      phase5,
      mergeBase,
      planningFilesAdded: planningAdded,
      planningAddedLines,
      totalAddedLines: addedLines.length,
      hygieneProblems: problems.length,
      hygieneProblemsByRule: byRule,
      planningProblems,
      planningFilesFlagged: planningFlaggedFiles.size,
      l7HomePathProblems: l7Problems,
      hygieneCli: { exit: cli.status, problemLines: cliProblemLines },
      harness,
    },
    null,
    2,
  ),
);
