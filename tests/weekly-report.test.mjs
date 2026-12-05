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
// The plan the scheduled job chose before anything ran: one model, one repetition of it,
// and the single case the model eval was asked to run. The reporter must judge the artifacts
// against this plan, never against a plan read back out of the artifacts themselves.
const EXECUTION_PLAN = { models: ['meta/muse-spark-1-1'], runs: 1, caseIds: ['case-1'] };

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

const PASSING_MODEL_ROW = {
  model: 'meta/muse-spark-1-1',
  case_id: 'case-1',
  run: 1,
  status: 'done',
  checks: [{ check: 'the rule held', pass: true }],
  checklist: [],
  judged: [],
  pass: true,
};

const fullEvidence = async put => {
  await put('model-eval-results', 'results.json', {
    models: ['meta/muse-spark-1-1'],
    runs: 1,
    scores: [{ model: 'meta/muse-spark-1-1', passed: 1, total: 1 }],
    rows: [PASSING_MODEL_ROW],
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
    executionPlan: EXECUTION_PLAN,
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
      runs: 1,
      scores: [{ model: 'meta/muse-spark-1-1', passed: 1, total: 1 }],
      rows: [PASSING_MODEL_ROW],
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
      runs: 1,
      scores: [{ model: 'meta/muse-spark-1-1', passed: 1, total: 1 }],
      rows: [PASSING_MODEL_ROW, PASSING_MODEL_ROW],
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
      runs: 1,
      scores: [{ model: 'meta/muse-spark-1-1', passed: 1, total: 1 }],
      rows: [PASSING_MODEL_ROW],
    });
  });
  const row = journeyRow(result, 'journey:model-evals');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /no rows for other\/model/);
});

test('duplicate ambiguous attempts under the linked artifact fail the linked journey', async () => {
  // The probe that held this PR: two copies of one ambiguous attempt, each with a failing
  // check, each carrying a passing row flag, filed under the linked scenario.
  const attempt = {
    model: 'meta/muse-spark-1-1',
    run: 1,
    scenario: 'ambiguous',
    checks: [{ check: 'The brief includes the exact reference R-100001', pass: false }],
    pass: true,
  };
  const result = await reportWith(async put => {
    await fullEvidence(put);
    await put('weekly-brief-linked', 'weekly-brief.json', { revision: REVISION, rows: [attempt, attempt] });
  });
  const row = journeyRow(result, 'journey:morning-brief-linked');
  assert.equal(row.pass, false);
  assert.equal(result.pass, false);
});

test('a brief attempt whose checks failed fails the journey even when its row flag says passed', async () => {
  const result = await reportWith(async put => {
    await fullEvidence(put);
    await put('weekly-brief-linked', 'weekly-brief.json', {
      revision: REVISION,
      rows: [
        {
          model: 'meta/muse-spark-1-1',
          run: 1,
          scenario: 'linked',
          checks: [{ check: 'The brief includes the exact reference R-100001', pass: false }],
          pass: true,
        },
      ],
    });
  });
  const row = journeyRow(result, 'journey:morning-brief-linked');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /failing check/);
  assert.equal(result.pass, false);
});

test('the same brief attempt recorded twice fails the journey', async () => {
  const attempt = {
    model: 'meta/muse-spark-1-1',
    run: 1,
    scenario: 'linked',
    checks: [{ check: 'The brief includes the exact reference R-100001', pass: true }],
    pass: true,
  };
  const result = await reportWith(async put => {
    await fullEvidence(put);
    await put('weekly-brief-linked', 'weekly-brief.json', { revision: REVISION, rows: [attempt, attempt] });
  });
  const row = journeyRow(result, 'journey:morning-brief-linked');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /duplicate attempt/);
  assert.equal(result.pass, false);
});

test('a model with only one passing case while the others are absent fails the model eval journey', async () => {
  // The score summary, recorded separately from the rows, counted three cases for the model.
  // Only one passing row arrived, so the row list cannot stand in for the missing cases.
  const result = await reportWith(async put => {
    await fullEvidence(put);
    await put('model-eval-results', 'results.json', {
      models: ['meta/muse-spark-1-1'],
      runs: 1,
      scores: [{ model: 'meta/muse-spark-1-1', passed: 3, total: 3 }],
      rows: [PASSING_MODEL_ROW],
    });
  });
  const row = journeyRow(result, 'journey:model-evals');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /recorded 1 results for meta\/muse-spark-1-1 but its score summary counted 3/);
  assert.equal(result.pass, false);
});

test('a model eval row whose grades failed fails the journey even when its row flag says passed', async () => {
  const result = await reportWith(async put => {
    await fullEvidence(put);
    await put('model-eval-results', 'results.json', {
      models: ['meta/muse-spark-1-1'],
      runs: 1,
      scores: [{ model: 'meta/muse-spark-1-1', passed: 1, total: 1 }],
      rows: [
        {
          ...PASSING_MODEL_ROW,
          checklist: ['the reply names the right request'],
          judged: [{ pass: false, reason: 'It named the other request.' }],
        },
      ],
    });
  });
  const row = journeyRow(result, 'journey:model-evals');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /checks and grades do not support/);
  assert.equal(result.pass, false);
});

test('a brief attempt at a repetition the plan did not request fails the run', async () => {
  // The plan requested repetition 1. The artifact's only attempt names repetition 999, and
  // everything inside the artifact agrees with itself, so only the plan can catch it.
  const result = await reportWith(async put => {
    await fullEvidence(put);
    await put('weekly-brief-linked', 'weekly-brief.json', {
      revision: REVISION,
      rows: [
        {
          model: 'meta/muse-spark-1-1',
          run: 999,
          scenario: 'linked',
          checks: [{ name: 'link', pass: true }],
          pass: true,
        },
      ],
    });
  });
  const row = journeyRow(result, 'journey:morning-brief-linked');
  assert.equal(row.pass, false);
  assert.equal(result.pass, false);
});

test('a case missing from every model fails the model eval journey even when the scores match the shortened run', async () => {
  // The plan asked both models for case-1 and case-2. Every model omitted case-2, and each
  // score summary counts only the shortened run, so the artifact is internally consistent
  // and only the plan can catch the missing case.
  const otherRow = { ...PASSING_MODEL_ROW, model: 'other/model' };
  const result = await reportWith(
    async put => {
      await fullEvidence(put);
      await put('model-eval-results', 'results.json', {
        models: ['meta/muse-spark-1-1', 'other/model'],
        runs: 1,
        scores: [
          { model: 'meta/muse-spark-1-1', passed: 1, total: 1 },
          { model: 'other/model', passed: 1, total: 1 },
        ],
        rows: [PASSING_MODEL_ROW, otherRow],
      });
    },
    { executionPlan: { models: ['meta/muse-spark-1-1', 'other/model'], runs: 1, caseIds: ['case-1', 'case-2'] } },
  );
  const row = journeyRow(result, 'journey:model-evals');
  assert.equal(row.pass, false);
  assert.equal(result.pass, false);
});

test('a brief or model eval journey with no execution plan fails instead of passing', async () => {
  const result = await reportWith(fullEvidence, { executionPlan: undefined });
  assert.equal(journeyRow(result, 'journey:morning-brief-linked').pass, false);
  assert.equal(journeyRow(result, 'journey:model-evals').pass, false);
  assert.equal(result.pass, false);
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
