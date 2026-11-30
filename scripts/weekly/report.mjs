import { appendFile, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { COVERAGE_FILE, readCoverageMap, surfaceFileName } from '../check-nightly-coverage.mjs';

const jsonFile = async path => JSON.parse(await readFile(path, 'utf8'));

async function children(dir) {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }
}

async function pictures({ dir, revision, notes }) {
  for (const entry of await children(dir)) {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) {
      await pictures({ dir: file, revision, notes });
    } else if (entry.name.endsWith('.png') && !entry.name.includes('--FAILED-') && (await stat(file)).size > 0) {
      const note = await jsonFile(file.slice(0, -4) + '.json').catch(() => null);
      if (note?.revision === revision && note.passed === true && note.test && note.did && note.expect) {
        const [surface, step] = entry.name.slice(0, -4).split('--');
        if (step) {
          notes.add(basename(dir) + '/' + surface);
        }
      }
    }
  }
}

export async function weeklyReport({ inventory, plan, artifacts, revision }) {
  if (!revision) {
    throw new Error('The tested revision is missing.');
  }
  const outcomes = new Map();
  const shell = new Set();
  const notes = new Set();
  const issues = [];
  const key = (file, name) => JSON.stringify([file, name]);
  for (const entry of await children(artifacts)) {
    const dir = join(artifacts, entry.name);
    if (entry.name.startsWith('weekly-tests-shell-')) {
      const content = await readFile(join(dir, 'weekly-shell.txt'), 'utf8');
      for (const line of content.trim().split('\n')) {
        const [sha, path] = line.split('\t');
        if (sha === revision) {
          shell.add(path);
        }
      }
    } else if (['weekly-tests-trueforge', 'weekly-tests-aman-installer', 'weekly-tests-built'].includes(entry.name)) {
      const result = await jsonFile(join(dir, 'weekly-tests.json'));
      if (result.revision !== revision) {
        issues.push(entry.name + ' came from another revision');
        continue;
      }
      for (const test of result.tests) {
        const id = key(test.file, test.name);
        outcomes.set(id, (outcomes.get(id) ?? true) && test.pass === true);
      }
    } else if (entry.name === 'screenshots') {
      await pictures({ dir, revision, notes });
    }
  }
  for (const id of Object.keys(plan)) {
    if (!Object.hasOwn(inventory, id)) {
      issues.push('Obsolete mapping: ' + id);
    }
  }
  const rows = Object.entries(inventory).map(([id, surface]) => {
    const rule = plan[id];
    if (!rule) {
      return { id, evidence: 'Missing journey', pass: false };
    }
    if (rule.browser) {
      return { id, evidence: 'Browser action', pass: notes.has(surface.set + '/' + surfaceFileName(id)) };
    }
    if (rule.shell) {
      return { id, evidence: 'Installer suite: ' + rule.shell, pass: shell.has(rule.shell) };
    }
    return { id, evidence: rule.name, pass: outcomes.get(key(rule.file, rule.name)) === true };
  });
  return { revision, rows, issues, pass: rows.length > 0 && issues.length === 0 && rows.every(row => row.pass) };
}

async function main() {
  const revision = process.env.GITHUB_SHA;
  const { surfaces: inventory } = await readCoverageMap(COVERAGE_FILE);
  const plan = await jsonFile('tests/weekly-behaviors.json');
  const result = await weeklyReport({ inventory, plan, revision, artifacts: process.argv[2] });
  const jobs = JSON.parse(process.env.WEEKLY_JOBS);
  for (const [name, job] of Object.entries(jobs)) {
    if (job.result !== 'success') {
      result.issues.push(name + ' ended ' + job.result);
    }
  }
  result.pass &&= result.issues.length === 0;
  const passed = result.rows.filter(row => row.pass).length;
  const summary = [
    '## Weekly behavior checks',
    '',
    `${passed} of ${result.rows.length} inventory entries supplied passing evidence at \`${revision}\`.`,
    '',
    ...result.issues,
    '',
    '| Feature | Outcome | Evidence |',
    '|---|---|---|',
    ...result.rows.map(
      row => `| ${row.id} | ${row.pass ? 'Passed' : 'Missing or failed'} | ${row.evidence.replaceAll('|', '\\|')} |`,
    ),
  ].join('\n');
  await appendFile(process.env.GITHUB_STEP_SUMMARY, summary + '\n');
  await writeFile('weekly-coverage.json', JSON.stringify(result, null, 2) + '\n');
  if (!result.pass) {
    process.exitCode = 1;
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await main();
}
