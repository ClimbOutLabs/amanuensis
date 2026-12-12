#!/usr/bin/env node
/**
 * Execution-environment preflight for builds and resource-intensive tests.
 *
 * Run on the designated execution host (the buildbox) at the start of a
 * sync → build → test sequence, inside the exclusive execution lock
 * (WORKFLOW §6). Verifies the toolchain the candidate expects and captures
 * the environment fingerprint for the change's verification evidence.
 * Exit 1 only on hard mismatches (Node major); everything else is reported
 * so the coordinator can size heap/worker settings before running suites.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];
const notes = [];

function readText(file) {
  try {
    return readFileSync(path.join(root, file), 'utf8');
  } catch {
    return undefined;
  }
}

const nvmrc = readText('.nvmrc')?.trim();
const runningMajor = Number(process.versions.node.split('.')[0]);
const expectedMajor = nvmrc === undefined ? undefined : Number(nvmrc.replace(/^v/, '').split('.')[0]);
if (expectedMajor !== undefined && runningMajor !== expectedMajor) {
  problems.push(`Node major ${runningMajor} != .nvmrc ${expectedMajor}; use the pinned Node version`);
}

let pnpmVersion = 'unknown';
try {
  pnpmVersion = execFileSync('pnpm', ['--version'], { encoding: 'utf8' }).trim();
} catch (error) {
  problems.push(`pnpm unavailable: ${error instanceof Error ? error.message : String(error)}`);
}

let candidate = 'unknown (no .git in this tree)';
try {
  candidate = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
} catch {
  notes.push('no .git metadata: candidate identity rests on the sync manifest, not git');
}

const [memLine] = readFileSync('/proc/meminfo', 'utf8')
  .split('\n')
  .filter(line => line.startsWith('MemTotal:'));
const totalMb = memLine === undefined ? undefined : Math.round(Number(memLine.replace(/\D/g, '')) / 1024);
const heapMb = Math.round((process.memoryUsage().heapTotal / 1024 / 1024) * 10) / 10;
if (totalMb !== undefined && totalMb < 16_384) {
  notes.push(
    `host RAM ~${totalMb} MB: run full suites single-worker with a raised heap (NODE_OPTIONS=--max-old-space-size=7168, jest --maxWorkers=1)`,
  );
}
notes.push(`process heapTotal now ${heapMb} MB (cap applies at process start via NODE_OPTIONS)`);

function worktreeState() {
  try {
    return execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim() === ''
      ? 'clean'
      : 'dirty';
  } catch {
    return 'unknown';
  }
}
const dirty = worktreeState();

const fingerprint = {
  host: hostname(),
  arch: process.arch,
  node: process.version,
  pnpm: pnpmVersion,
  candidate,
  worktree: dirty,
  totalRamMb: totalMb ?? 'unknown',
};
console.log(JSON.stringify(fingerprint, null, 2));
for (const note of notes) {
  console.log(`note: ${note}`);
}
if (problems.length > 0) {
  for (const problem of problems) {
    console.error(`problem: ${problem}`);
  }
  process.exit(1);
}
console.log('execution environment ok');
