import { writeFile } from 'node:fs/promises';
import { parseModelArgs } from '../eval-models/cli.mjs';
import { main } from '../eval-models/fresh.mjs';
import { BRIEF_SCENARIOS } from './matter-brief.mjs';

const { MODELS, JUDGE_MODEL, RUNS, SCENARIO, GITHUB_SHA } = process.env;
if (!BRIEF_SCENARIOS.includes(SCENARIO)) {
  throw new Error('Set SCENARIO to one of the weekly brief cases.');
}
const { models, judge, runs } = parseModelArgs([
  '--instance',
  'http://127.0.0.1',
  '--models',
  MODELS,
  '--judge',
  JUDGE_MODEL,
  '--runs',
  RUNS,
  '--label',
  'weekly-brief',
]);
const rows = [];
for (const model of models) {
  for (let run = 1; run <= runs; run += 1) {
    const row = { model, run, scenario: SCENARIO, checks: [], pass: false };
    const exitCode = await main({
      argv: [],
      stdout: text => process.stdout.write(text),
      stderr: text => process.stderr.write(text),
      briefRun: {
        scenario: SCENARIO,
        model,
        judge,
        record: checks => {
          row.checks = checks;
        },
      },
    });
    row.pass = exitCode === 0 && row.checks.length > 0 && row.checks.every(check => check.pass);
    rows.push(row);
    if (!row.pass) {
      process.exitCode = 1;
    }
    await writeFile('weekly-brief.json', JSON.stringify({ revision: GITHUB_SHA, rows }, null, 2));
  }
}
