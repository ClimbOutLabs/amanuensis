import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { weeklyReport } from '../scripts/weekly/report.mjs';

const REVISION = 'abc123';
const INVENTORY = { 'route:example': { set: 'example', tests: [] } };
const PLAN = { 'route:example': { file: 'packages/example/test.ts', name: 'the example works' } };
const JOURNEYS = {
  'journey:model-evals': { case: { kind: 'model-eval' } },
  'journey:morning-brief-linked': { case: { kind: 'brief', scenario: 'linked' } },
  'journey:longmemeval-retrieval': { case: { kind: 'longmemeval-retrieval' } },
  'journey:longmemeval-answers': { case: { kind: 'longmemeval-answers' } },
  'journey:sandbox-coding': { case: { kind: 'job', job: 'sandbox-coding' } },
};
const JOBS = { 'sandbox-coding': { result: 'success' } };

async function artifactsWith(write) {
  const dir = await mkdtemp(join(tmpdir(), 'weekly-report-'));
  const put = async (name, file, value) => {
    await mkdir(join(dir, name), { recursive: true });
    await writeFile(join(dir, name, file), JSON.stringify(value));
  };
  await put('weekly-tests-trueforge', 'weekly-tests.json', {
    revision: REVISION,
    tests: [{ file: 'packages/example/test.ts', name: 'the example works', pass: true }],
  });
  await write(put);
  return dir;
}

const fullEvidence = async put => {
  await put('model-eval-results', 'results.json', {
    models: ['meta/muse-spark-1-1'],
    rows: [{ model: 'meta/muse-spark-1-1', case_id: 'case-1', run: 1, pass: true }],
  });
  await put('weekly-brief-linked', 'weekly-brief.json', {
    revision: REVISION,
    rows: [
      { model: 'meta/muse-spark-1-1', run: 1, scenario: 'linked', checks: [{ name: 'link', pass: true }], pass: true },
    ],
  });
  await put('longmemeval-retrieval', 'scores.json', {
    mode: 'panel',
    questions: 7,
    scores: { 'single-session-user': { questions: 7, supporting_sessions: 9, retrieved_supporting_sessions: 9 } },
    regressions: [],
  });
  await put('longmemeval-answers', 'scores.json', {
    mode: 'panel',
    questions: 7,
    reader_and_judge: 'muse-spark-1-1',
    scores: {
      'single-session-user': { questions: 7, supporting_sessions: 9, retrieved_supporting_sessions: 9, correct: 7 },
    },
    regressions: [],
  });
};

async function reportWith(write, overrides = {}) {
  const artifacts = await artifactsWith(write);
  return weeklyReport({
    inventory: INVENTORY,
    plan: PLAN,
    journeys: JOURNEYS,
    jobs: JOBS,
    artifacts,
    revision: REVISION,
    ...overrides,
  });
}

function journeyRow(result, id) {
  const row = result.journeys.find(entry => entry.id === id);
  assert.ok(row, 'the report has a row for ' + id);
  return row;
}

test('a run with every journey evidenced passes and names each journey', async () => {
  const result = await reportWith(fullEvidence);
  assert.equal(result.pass, true);
  assert.equal(result.journeys.length, Object.keys(JOURNEYS).length);
  assert.ok(result.journeys.every(row => row.pass));
});

test('a missing brief artifact fails that journey and the run', async () => {
  // The omission is built directly: every artifact except the brief is written.
  const omitted = await reportWith(async put => {
    await put('model-eval-results', 'results.json', {
      models: ['meta/muse-spark-1-1'],
      rows: [{ model: 'meta/muse-spark-1-1', case_id: 'case-1', run: 1, pass: true }],
    });
    await put('longmemeval-retrieval', 'scores.json', {
      mode: 'panel',
      questions: 7,
      scores: { 'single-session-user': { questions: 7, supporting_sessions: 9, retrieved_supporting_sessions: 9 } },
      regressions: [],
    });
    await put('longmemeval-answers', 'scores.json', {
      mode: 'panel',
      questions: 7,
      reader_and_judge: 'muse-spark-1-1',
      scores: {
        'single-session-user': { questions: 7, supporting_sessions: 9, retrieved_supporting_sessions: 9, correct: 7 },
      },
      regressions: [],
    });
  });
  const row = journeyRow(omitted, 'journey:morning-brief-linked');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /was not in this run/);
  assert.equal(omitted.pass, false);
});

test('a brief artifact from another revision fails the journey', async () => {
  const result = await reportWith(async put => {
    await fullEvidence(put);
    await put('weekly-brief-linked', 'weekly-brief.json', {
      revision: 'someone-else',
      rows: [{ model: 'm', run: 1, scenario: 'linked', checks: [{ name: 'link', pass: true }], pass: true }],
    });
  });
  const row = journeyRow(result, 'journey:morning-brief-linked');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /another revision/);
  assert.equal(result.pass, false);
});

test('a brief whose checks pass but whose graded outcome failed fails the journey', async () => {
  const result = await reportWith(async put => {
    await fullEvidence(put);
    await put('weekly-brief-linked', 'weekly-brief.json', {
      revision: REVISION,
      rows: [
        {
          model: 'm',
          run: 1,
          scenario: 'linked',
          checks: [{ name: 'every tool call succeeded', pass: true }],
          pass: false,
        },
      ],
    });
  });
  const row = journeyRow(result, 'journey:morning-brief-linked');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /did not pass/);
  assert.equal(result.pass, false);
});

test('a duplicated model eval result fails the journey even when every row passed', async () => {
  const result = await reportWith(async put => {
    await fullEvidence(put);
    await put('model-eval-results', 'results.json', {
      models: ['meta/muse-spark-1-1'],
      rows: [
        { model: 'meta/muse-spark-1-1', case_id: 'case-1', run: 1, pass: true },
        { model: 'meta/muse-spark-1-1', case_id: 'case-1', run: 1, pass: true },
      ],
    });
  });
  const row = journeyRow(result, 'journey:model-evals');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /duplicate/);
  assert.equal(result.pass, false);
});

test('a planned model with no rows fails the model eval journey', async () => {
  const result = await reportWith(async put => {
    await fullEvidence(put);
    await put('model-eval-results', 'results.json', {
      models: ['meta/muse-spark-1-1', 'other/model'],
      rows: [{ model: 'meta/muse-spark-1-1', case_id: 'case-1', run: 1, pass: true }],
    });
  });
  const row = journeyRow(result, 'journey:model-evals');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /no rows for other\/model/);
});

test('an incomplete LongMemEval panel fails retrieval, and a wrong answer fails grading', async () => {
  const result = await reportWith(async put => {
    await fullEvidence(put);
    await put('longmemeval-retrieval', 'scores.json', {
      mode: 'panel',
      questions: 6,
      scores: { 'single-session-user': { questions: 6, supporting_sessions: 8, retrieved_supporting_sessions: 8 } },
      regressions: [],
    });
    await put('longmemeval-answers', 'scores.json', {
      mode: 'panel',
      questions: 7,
      reader_and_judge: 'muse-spark-1-1',
      scores: {
        'single-session-user': { questions: 7, supporting_sessions: 9, retrieved_supporting_sessions: 9, correct: 6 },
      },
      regressions: [],
    });
  });
  const retrieval = journeyRow(result, 'journey:longmemeval-retrieval');
  assert.equal(retrieval.pass, false);
  assert.match(retrieval.evidence, /6 of 7 questions/);
  const answers = journeyRow(result, 'journey:longmemeval-answers');
  assert.equal(answers.pass, false);
  assert.match(answers.evidence, /6 of 7 answers were judged correct/);
  assert.equal(result.pass, false);
});

test('a job journey fails when the job failed and when the job never ran', async () => {
  const failed = await reportWith(fullEvidence, { jobs: { 'sandbox-coding': { result: 'failure' } } });
  assert.equal(journeyRow(failed, 'journey:sandbox-coding').pass, false);
  const absent = await reportWith(fullEvidence, { jobs: {} });
  const row = journeyRow(absent, 'journey:sandbox-coding');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /did not run/);
});

test('the checked-in catalog gives every journey an intent, a sequence and a known evidence kind', async () => {
  const catalog = JSON.parse(await readFile(new URL('./weekly-journeys.json', import.meta.url), 'utf8'));
  const kinds = new Set([
    'tests',
    'browser',
    'shell',
    'brief',
    'model-eval',
    'longmemeval-retrieval',
    'longmemeval-answers',
    'job',
    'gap',
  ]);
  assert.ok(Object.keys(catalog).length > 0);
  for (const [id, journey] of Object.entries(catalog)) {
    assert.ok(id.startsWith('journey:'), id);
    assert.equal(typeof journey.intent, 'string', id);
    assert.ok(journey.intent.length > 0, id);
    assert.equal(typeof journey.starting_point, 'string', id);
    assert.ok(Array.isArray(journey.sequence) && journey.sequence.length > 0, id);
    assert.equal(typeof journey.evidence, 'string', id);
    assert.ok(Array.isArray(journey.surfaces), id);
    assert.ok(kinds.has(journey.case?.kind), id + ' names a known evidence kind');
  }
  const scenarios = Object.values(catalog)
    .filter(journey => journey.case?.kind === 'brief')
    .map(journey => journey.case.scenario)
    .sort();
  assert.deepEqual(scenarios, ['ambiguous', 'linked', 'unfiled']);
  const inventory = JSON.parse(await readFile(new URL('./nightly-coverage.json', import.meta.url), 'utf8'));
  for (const [id, journey] of Object.entries(catalog)) {
    for (const surface of journey.surfaces) {
      assert.ok(Object.hasOwn(inventory.surfaces, surface), id + ' names the unknown surface ' + surface);
    }
  }
});
