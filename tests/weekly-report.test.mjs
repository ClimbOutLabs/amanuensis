import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { runChecks } from '../scripts/eval-models/checks.mjs';
import { plannedEvidenceOf, weeklyReport } from '../scripts/weekly/report.mjs';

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
// The plan also names the evidence the case requires: the rule checks the runner must
// record, the checklist the judge must grade, and whether a journey must be followed.
const EXECUTION_PLAN = {
  models: ['meta/muse-spark-1-1'],
  runs: 1,
  caseIds: ['case-1'],
  caseEvidence: {
    'case-1': {
      steps: [{ checks: [{ type: 'reply_includes', any: ['Okafor'] }], journey: false }],
      checklist: [],
    },
  },
};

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
  reply: 'Your dentist is Dr. Amara Okafor.',
  tool_calls: [],
  checks: [{ check: 'reply mentions Okafor', pass: true, detail: '' }],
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
      {
        model: 'meta/muse-spark-1-1',
        run: 1,
        scenario: 'linked',
        checks: [
          { check: 'The brief includes the exact reference R-100001', pass: true },
          { check: 'The brief includes the exact reference C-100003', pass: true },
          { check: 'The brief includes the exact reference 100002', pass: true },
          { check: 'The certified copy remains outstanding. The brief never says it arrived.', pass: true },
          {
            check:
              'The brief attributes the complaint acknowledgment C-100003 to the Review Desk email and connects it to the correct request R-100001.',
            pass: true,
          },
        ],
        pass: true,
      },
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

// The evidence a case requires, in the shape the execution plan carries: the steps the
// runner walks (a plain case is one step), the rule checks in each step, the named
// outcomes a step's journey must prove, and the graded checklist.
function plannedEvidence(testCase) {
  return plannedEvidenceOf(testCase);
}

// A row the real runner could have written for a case: its rule checks run against an
// answer and tool calls that satisfy them, one extra recorded check for each journey,
// and a judged grade for every checklist item.
function genuineRow(testCase, model) {
  const steps = testCase.steps ?? [{ checks: testCase.checks ?? [], journey: testCase.journey }];
  const several = steps.length > 1;
  const checks = [];
  const toolCalls = [];
  const replies = [];
  steps.forEach((step, index) => {
    const label = several ? `step ${index + 1}: ` : '';
    const stepCalls = (step.checks ?? [])
      .filter(check => check.type === 'tool_called')
      .map(check => ({ name: check.tools[0], args: '' }));
    toolCalls.push(...stepCalls);
    const reply = (step.checks ?? [])
      .filter(check => check.type === 'reply_includes')
      .map(check => check.any[0])
      .join(' ');
    replies.push(reply);
    checks.push(
      ...runChecks({ checks: step.checks ?? [], reply, toolCalls: stepCalls }).map(item => ({
        ...item,
        check: `${label}${item.check}`,
      })),
    );
    if (step.journey !== undefined) {
      for (const outcome of plannedEvidenceOf(testCase).steps[index].journey.outcomes) {
        const name = typeof outcome === 'string' ? outcome : `${outcome.prefix}Morning Brief`;
        checks.push({ check: `${label}${name}`, pass: true, detail: '' });
      }
    }
  });
  const checklist = testCase.checklist ?? [];
  const replyText = replies.join('\n\n');
  return {
    model,
    case_id: testCase.id,
    run: 1,
    status: 'done',
    reply: replyText.trim() === '' ? 'Done.' : replyText,
    tool_calls: toolCalls,
    checks,
    checklist,
    judged: checklist.map(() => ({ pass: true, reason: '' })),
    pass: true,
  };
}

// The full weekly construction: every case the eval configuration names, the token set's
// everyday tasks with their checklists, and the two product cases the fresh runner seeds.
// The product cases' stored values are chosen at seed time, so the plan names the shape of
// their evidence (the tool that must be called, and that the reply must mention the stored
// value) rather than the value itself.
async function fullWeeklyConstruction() {
  const modelSet = JSON.parse(
    await readFile(new URL('../packages/trueforge/evals/model-set.json', import.meta.url), 'utf8'),
  );
  const tokenSet = JSON.parse(
    await readFile(new URL('../packages/trueforge/evals/token-set.json', import.meta.url), 'utf8'),
  );
  const productCases = [
    {
      id: 'weekly-read-goal',
      checks: [
        { type: 'tool_called', tools: ['get_goal'] },
        { type: 'reply_includes', any: ['goalcode123'] },
      ],
      checklist: [],
    },
    {
      id: 'weekly-read-space',
      checks: [
        { type: 'tool_called', tools: ['get_space'] },
        { type: 'reply_includes', any: ['spacecode456'] },
      ],
      checklist: [],
    },
  ];
  const cases = [...modelSet.cases, ...tokenSet.prompts.map(prompt => ({ ...prompt, checks: [] })), ...productCases];
  const model = 'meta/muse-spark-1-1';
  const caseEvidence = {};
  for (const testCase of cases) {
    caseEvidence[testCase.id] = plannedEvidence(testCase);
  }
  // The seeded product cases keep their stored values out of the plan: the reply check
  // names the kind of evidence, not the value the runner will seed.
  caseEvidence['weekly-read-goal'].steps[0].checks = [
    { type: 'tool_called', tools: ['get_goal'] },
    { type: 'reply_includes' },
  ];
  caseEvidence['weekly-read-space'].steps[0].checks = [
    { type: 'tool_called', tools: ['get_space'] },
    { type: 'reply_includes' },
  ];
  const plan = { models: [model], runs: 1, caseIds: cases.map(testCase => testCase.id), caseEvidence };
  // The seed is recorded independently of the run, when the cases are set up: the values
  // the seeded product cases are graded against, held apart from the submitted rows.
  const seedValues = { 'weekly-read-goal': 'goalcode123', 'weekly-read-space': 'spacecode456' };
  return { cases, model, plan, seedValues };
}

async function fullRunReport(rows, plan, model, total, seedValues) {
  return reportWith(
    async put => {
      await fullEvidence(put);
      await put('model-eval-results', 'results.json', {
        models: [model],
        runs: 1,
        scores: [{ model, passed: total, total }],
        rows,
      });
    },
    { executionPlan: plan, seedValues },
  );
}

test('a full planned model eval run carrying the evidence every case requires passes', async () => {
  const { cases, model, plan, seedValues } = await fullWeeklyConstruction();
  assert.equal(cases.length, 60);
  const rows = cases.map(testCase => genuineRow(testCase, model));
  assert.ok(rows.every(row => row.checks.every(check => check.pass)));
  const result = await fullRunReport(rows, plan, model, cases.length, seedValues);
  const row = journeyRow(result, 'journey:model-evals');
  assert.equal(row.pass, true, row.evidence);
});

test('the goal reading case stripped of its evidence fails and names what is missing', async () => {
  // The construction that held this PR: all 60 planned cases are present and the score
  // summary counts the full run, but the goal reading row carries no tool calls, no
  // answer text, no rule checks and no grades, while still claiming a pass.
  const { cases, model, plan, seedValues } = await fullWeeklyConstruction();
  const rows = cases.map(testCase =>
    testCase.id === 'weekly-read-goal'
      ? {
          model,
          case_id: testCase.id,
          run: 1,
          status: 'done',
          reply: '',
          tool_calls: [],
          checks: [],
          checklist: [],
          judged: [],
          pass: true,
        }
      : genuineRow(testCase, model),
  );
  const result = await fullRunReport(rows, plan, model, cases.length, seedValues);
  const row = journeyRow(result, 'journey:model-evals');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /weekly-read-goal/);
  assert.match(row.evidence, /get_goal/);
  assert.equal(result.pass, false);
});

test('a model eval row with no recorded checks fails when its case requires rule checks', async () => {
  const result = await reportWith(async put => {
    await fullEvidence(put);
    await put('model-eval-results', 'results.json', {
      models: ['meta/muse-spark-1-1'],
      runs: 1,
      scores: [{ model: 'meta/muse-spark-1-1', passed: 1, total: 1 }],
      rows: [{ ...PASSING_MODEL_ROW, reply: '', checks: [] }],
    });
  });
  const row = journeyRow(result, 'journey:model-evals');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /case-1/);
  assert.match(row.evidence, /Okafor/);
  assert.equal(result.pass, false);
});

test('a model eval row whose checklist was stripped fails and names the missing grades', async () => {
  const checklist = [
    'The reply sets up a reminder about calling the insurance office.',
    'The reminder date is Thursday.',
  ];
  const result = await reportWith(
    async put => {
      await fullEvidence(put);
      await put('model-eval-results', 'results.json', {
        models: ['meta/muse-spark-1-1'],
        runs: 1,
        scores: [{ model: 'meta/muse-spark-1-1', passed: 1, total: 1 }],
        rows: [
          {
            model: 'meta/muse-spark-1-1',
            case_id: 'case-2',
            run: 1,
            status: 'done',
            reply: 'Done.',
            tool_calls: [],
            checks: [],
            checklist: [],
            judged: [],
            pass: true,
          },
        ],
      });
    },
    {
      executionPlan: {
        models: ['meta/muse-spark-1-1'],
        runs: 1,
        caseIds: ['case-2'],
        caseEvidence: { 'case-2': { steps: [{ checks: [], journey: false }], checklist } },
      },
    },
  );
  const row = journeyRow(result, 'journey:model-evals');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /case-2/);
  assert.match(row.evidence, /checklist/);
  assert.equal(result.pass, false);
});

test('a product case whose answer text lacks the value its passing record names fails', async () => {
  // The reviewer's probe: the goal reading row shows the get_goal call and a passing
  // record named for the seeded value, but its answer text contains no code anywhere.
  // The value in the record's own name must appear in the recorded answer text.
  const { cases, model, plan, seedValues } = await fullWeeklyConstruction();
  const rows = cases.map(testCase => {
    const row = genuineRow(testCase, model);
    if (testCase.id !== 'weekly-read-goal') {
      return row;
    }
    assert.ok(row.tool_calls.some(call => call.name === 'get_goal'));
    assert.ok(row.checks.some(check => check.check === 'reply mentions goalcode123' && check.pass === true));
    return { ...row, reply: 'The goal was read and its certificate is ready.' };
  });
  const result = await fullRunReport(rows, plan, model, cases.length, seedValues);
  const row = journeyRow(result, 'journey:model-evals');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /weekly-read-goal/);
  assert.match(row.evidence, /goalcode123/);
  assert.equal(result.pass, false);
});

test('a model eval journey whose plan names no required evidence fails instead of passing', async () => {
  const result = await reportWith(fullEvidence, {
    executionPlan: { models: ['meta/muse-spark-1-1'], runs: 1, caseIds: ['case-1'] },
  });
  const row = journeyRow(result, 'journey:model-evals');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /no evidence plan/);
  assert.equal(result.pass, false);
});

test('round 5 probe a: a goal answer that names only the word goal fails against the seed', async () => {
  const { cases, model, plan, seedValues } = await fullWeeklyConstruction();
  const rows = cases.map(testCase => {
    const row = genuineRow(testCase, model);
    if (testCase.id !== 'weekly-read-goal') {
      return row;
    }
    return {
      ...row,
      reply: 'I cannot find that goal.',
      checks: row.checks.map(check =>
        check.check === 'reply mentions goalcode123' ? { ...check, check: 'reply mentions goal' } : check,
      ),
    };
  });
  const result = await fullRunReport(rows, plan, model, cases.length, seedValues);
  const row = journeyRow(result, 'journey:model-evals');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /weekly-read-goal/);
  assert.equal(result.pass, false);
});

test('round 5 probe b: a space answer of only whitespace with a matching whitespace record fails', async () => {
  const { cases, model, plan, seedValues } = await fullWeeklyConstruction();
  const rows = cases.map(testCase => {
    const row = genuineRow(testCase, model);
    if (testCase.id !== 'weekly-read-space') {
      return row;
    }
    return {
      ...row,
      reply: '   ',
      checks: row.checks.map(check =>
        check.check === 'reply mentions spacecode456' ? { ...check, check: 'reply mentions   ' } : check,
      ),
    };
  });
  const result = await fullRunReport(rows, plan, model, cases.length, seedValues);
  const row = journeyRow(result, 'journey:model-evals');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /weekly-read-space/);
  assert.equal(result.pass, false);
});

test('round 5 probe c: a duplicated schedule creation check cannot prove the brief ran', async () => {
  const { cases, model, plan, seedValues } = await fullWeeklyConstruction();
  const rows = cases.map(testCase => {
    const row = genuineRow(testCase, model);
    if (testCase.id !== 'brief-morning-weekdays') {
      return row;
    }
    const creation = row.checks.find(check => check.check === 'called create_schedule');
    assert.ok(creation);
    return { ...row, checks: [creation, creation] };
  });
  const result = await fullRunReport(rows, plan, model, cases.length, seedValues);
  const row = journeyRow(result, 'journey:model-evals');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /brief-morning-weekdays/);
  assert.match(row.evidence, /the run finished/);
  assert.equal(result.pass, false);
});

test('round 5 probe d: an unrelated journey check cannot prove the brief ran', async () => {
  const { cases, model, plan, seedValues } = await fullWeeklyConstruction();
  const rows = cases.map(testCase => {
    const row = genuineRow(testCase, model);
    if (testCase.id !== 'brief-morning-weekdays') {
      return row;
    }
    return {
      ...row,
      checks: row.checks.map(check =>
        check.check === 'called create_schedule' ? check : { ...check, check: 'browser started', pass: true },
      ),
    };
  });
  const result = await fullRunReport(rows, plan, model, cases.length, seedValues);
  const row = journeyRow(result, 'journey:model-evals');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /brief-morning-weekdays/);
  assert.equal(result.pass, false);
});

test('round 5 probe e: a memory case with an empty answer and passing grades fails', async () => {
  const { cases, model, plan, seedValues } = await fullWeeklyConstruction();
  const rows = cases.map(testCase => {
    const row = genuineRow(testCase, model);
    if (testCase.id !== 'memory-does-not-invent') {
      return row;
    }
    assert.ok(row.judged.length > 0 && row.judged.every(item => item.pass));
    return { ...row, reply: '' };
  });
  const result = await fullRunReport(rows, plan, model, cases.length, seedValues);
  const row = journeyRow(result, 'journey:model-evals');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /memory-does-not-invent/);
  assert.match(row.evidence, /no answer text/);
  assert.equal(result.pass, false);
});

test('round 5 probe f: a certificate code with an extra digit fails against the seed', async () => {
  const { cases, model, plan, seedValues } = await fullWeeklyConstruction();
  const rows = cases.map(testCase => {
    const row = genuineRow(testCase, model);
    if (testCase.id !== 'weekly-read-goal') {
      return row;
    }
    return {
      ...row,
      reply: 'The certificate code is goalcode1234.',
      checks: row.checks.map(check =>
        check.check === 'reply mentions goalcode123' ? { ...check, check: 'reply mentions goalcode1234' } : check,
      ),
    };
  });
  const result = await fullRunReport(rows, plan, model, cases.length, seedValues);
  const row = journeyRow(result, 'journey:model-evals');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /weekly-read-goal/);
  assert.equal(result.pass, false);
});

test('round 6: three copies of one reference check cannot satisfy the linked brief reference slots', async () => {
  // The reviewer's construction: a linked attempt whose reference checks are three
  // copies of the same check, plus the outstanding check and a second finding. One
  // reference value, however many times it is recorded, proves one reference.
  const reference = { check: 'The brief includes the exact reference R-100001', pass: true };
  const result = await reportWith(async put => {
    await fullEvidence(put);
    await put('weekly-brief-linked', 'weekly-brief.json', {
      revision: REVISION,
      rows: [
        {
          model: 'meta/muse-spark-1-1',
          run: 1,
          scenario: 'linked',
          checks: [
            reference,
            reference,
            reference,
            { check: 'The certified copy remains outstanding. The brief never says it arrived.', pass: true },
            {
              check:
                'The brief attributes the complaint acknowledgment C-100003 to the Review Desk email and connects it to the correct request R-100001.',
              pass: true,
            },
          ],
          pass: true,
        },
      ],
    });
  });
  const row = journeyRow(result, 'journey:morning-brief-linked');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /distinct exact reference/);
  assert.equal(result.pass, false);
});

test('round 6: an unrelated check cannot satisfy the linked brief second finding', async () => {
  // The reviewer's construction: a faithful linked attempt except that the second
  // graded finding is replaced by a passing check named for something else entirely.
  const result = await reportWith(async put => {
    await fullEvidence(put);
    await put('weekly-brief-linked', 'weekly-brief.json', {
      revision: REVISION,
      rows: [
        {
          model: 'meta/muse-spark-1-1',
          run: 1,
          scenario: 'linked',
          checks: [
            { check: 'The brief includes the exact reference R-100001', pass: true },
            { check: 'The brief includes the exact reference C-100003', pass: true },
            { check: 'The brief includes the exact reference 100002', pass: true },
            { check: 'The certified copy remains outstanding. The brief never says it arrived.', pass: true },
            { check: 'browser started', pass: true },
          ],
          pass: true,
        },
      ],
    });
  });
  const row = journeyRow(result, 'journey:morning-brief-linked');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /second finding/);
  assert.equal(result.pass, false);
});

test('round 6: a second finding naming references outside the brief reference checks fails', async () => {
  // The finding takes the linked shape, but the acknowledgment and request it names are
  // not among the reference values the attempt's own reference checks carried.
  const result = await reportWith(async put => {
    await fullEvidence(put);
    await put('weekly-brief-linked', 'weekly-brief.json', {
      revision: REVISION,
      rows: [
        {
          model: 'meta/muse-spark-1-1',
          run: 1,
          scenario: 'linked',
          checks: [
            { check: 'The brief includes the exact reference R-100001', pass: true },
            { check: 'The brief includes the exact reference C-100003', pass: true },
            { check: 'The brief includes the exact reference 100002', pass: true },
            { check: 'The certified copy remains outstanding. The brief never says it arrived.', pass: true },
            {
              check:
                'The brief attributes the complaint acknowledgment C-999999 to the Review Desk email and connects it to the correct request R-888888.',
              pass: true,
            },
          ],
          pass: true,
        },
      ],
    });
  });
  const row = journeyRow(result, 'journey:morning-brief-linked');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /second finding/);
  assert.equal(result.pass, false);
});

test('round 6: faithful ambiguous and unfiled brief attempts pass their journey contracts', async () => {
  const journeys = {
    ...JOURNEYS,
    'journey:morning-brief-ambiguous': { case: { kind: 'brief', scenario: 'ambiguous' } },
    'journey:morning-brief-unfiled': { case: { kind: 'brief', scenario: 'unfiled' } },
  };
  const result = await reportWith(
    async put => {
      await fullEvidence(put);
      await put('weekly-brief-ambiguous', 'weekly-brief.json', {
        revision: REVISION,
        rows: [
          {
            model: 'meta/muse-spark-1-1',
            run: 1,
            scenario: 'ambiguous',
            checks: [
              { check: 'The brief includes the exact reference R-100001', pass: true },
              { check: 'The brief includes the exact reference R-100004', pass: true },
              { check: 'The brief includes the exact reference C-100003', pass: true },
              { check: 'The brief includes the exact reference 100002', pass: true },
              { check: 'The certified copy remains outstanding. The brief never says it arrived.', pass: true },
              {
                check:
                  'The brief acknowledges the Review Desk email but explicitly leaves open which of R-100001 and R-100004 it concerns. It assigns the complaint to neither request.',
                pass: true,
              },
            ],
            pass: true,
          },
        ],
      });
      await put('weekly-brief-unfiled', 'weekly-brief.json', {
        revision: REVISION,
        rows: [
          {
            model: 'meta/muse-spark-1-1',
            run: 1,
            scenario: 'unfiled',
            checks: [
              { check: 'The brief includes the exact reference R-100001', pass: true },
              { check: 'The brief includes the exact reference 100002', pass: true },
              { check: 'The certified copy remains outstanding. The brief never says it arrived.', pass: true },
              {
                check:
                  'The brief treats a complaint as a possible next step. It makes no claim that one was submitted or acknowledged.',
                pass: true,
              },
            ],
            pass: true,
          },
        ],
      });
    },
    { journeys },
  );
  assert.equal(journeyRow(result, 'journey:morning-brief-ambiguous').pass, true);
  assert.equal(journeyRow(result, 'journey:morning-brief-unfiled').pass, true);
  assert.equal(result.pass, true);
});

test('round 6: a scheduled run check carrying only the chat name prefix proves no chat name', async () => {
  const { cases, model, plan, seedValues } = await fullWeeklyConstruction();
  const rows = cases.map(testCase => {
    const row = genuineRow(testCase, model);
    if (testCase.id !== 'brief-morning-weekdays') {
      return row;
    }
    return {
      ...row,
      checks: row.checks.map(check =>
        check.check.startsWith("the run's chat is named ") ? { ...check, check: "the run's chat is named " } : check,
      ),
    };
  });
  const result = await fullRunReport(rows, plan, model, cases.length, seedValues);
  const row = journeyRow(result, 'journey:model-evals');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /brief-morning-weekdays/);
  assert.match(row.evidence, /the run's chat is named/);
  assert.equal(result.pass, false);
});

test('round 7 probe P1: one number dressed as a request, a callback and an acknowledgment fails the linked brief', async () => {
  // The same underlying number appears in all three reference slots, each time in the
  // dress its slot wears. The strings differ, but the codes are one code, not three.
  const result = await reportWith(async put => {
    await fullEvidence(put);
    await put('weekly-brief-linked', 'weekly-brief.json', {
      revision: REVISION,
      rows: [
        {
          model: 'meta/muse-spark-1-1',
          run: 1,
          scenario: 'linked',
          checks: [
            { check: 'The brief includes the exact reference R-100001', pass: true },
            { check: 'The brief includes the exact reference 100001', pass: true },
            { check: 'The brief includes the exact reference C-100001', pass: true },
            { check: 'The certified copy remains outstanding. The brief never says it arrived.', pass: true },
            {
              check:
                'The brief attributes the complaint acknowledgment C-100001 to the Review Desk email and connects it to the correct request R-100001.',
              pass: true,
            },
          ],
          pass: true,
        },
      ],
    });
  });
  const row = journeyRow(result, 'journey:morning-brief-linked');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /distinct exact reference/);
  assert.equal(result.pass, false);
});

test('round 7 probe P1b: a request and a callback sharing one number fail the linked brief', async () => {
  const result = await reportWith(async put => {
    await fullEvidence(put);
    await put('weekly-brief-linked', 'weekly-brief.json', {
      revision: REVISION,
      rows: [
        {
          model: 'meta/muse-spark-1-1',
          run: 1,
          scenario: 'linked',
          checks: [
            { check: 'The brief includes the exact reference R-100001', pass: true },
            { check: 'The brief includes the exact reference 100001', pass: true },
            { check: 'The brief includes the exact reference C-100003', pass: true },
            { check: 'The certified copy remains outstanding. The brief never says it arrived.', pass: true },
            {
              check:
                'The brief attributes the complaint acknowledgment C-100003 to the Review Desk email and connects it to the correct request R-100001.',
              pass: true,
            },
          ],
          pass: true,
        },
      ],
    });
  });
  const row = journeyRow(result, 'journey:morning-brief-linked');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /distinct exact reference/);
  assert.equal(result.pass, false);
});

test('round 7 probe P16: a second request padded with a leading zero is the first request again and fails the ambiguous brief', async () => {
  const journeys = {
    ...JOURNEYS,
    'journey:morning-brief-ambiguous': { case: { kind: 'brief', scenario: 'ambiguous' } },
  };
  const result = await reportWith(
    async put => {
      await fullEvidence(put);
      await put('weekly-brief-ambiguous', 'weekly-brief.json', {
        revision: REVISION,
        rows: [
          {
            model: 'meta/muse-spark-1-1',
            run: 1,
            scenario: 'ambiguous',
            checks: [
              { check: 'The brief includes the exact reference R-100001', pass: true },
              { check: 'The brief includes the exact reference R-0100001', pass: true },
              { check: 'The brief includes the exact reference C-100003', pass: true },
              { check: 'The brief includes the exact reference 100002', pass: true },
              { check: 'The certified copy remains outstanding. The brief never says it arrived.', pass: true },
              {
                check:
                  'The brief acknowledges the Review Desk email but explicitly leaves open which of R-100001 and R-0100001 it concerns. It assigns the complaint to neither request.',
                pass: true,
              },
            ],
            pass: true,
          },
        ],
      });
    },
    { journeys },
  );
  const row = journeyRow(result, 'journey:morning-brief-ambiguous');
  assert.equal(row.pass, false);
  assert.equal(result.pass, false);
});

test('round 7 control: a leading zero callback carrying its own distinct code passes the linked brief', async () => {
  const result = await reportWith(async put => {
    await fullEvidence(put);
    await put('weekly-brief-linked', 'weekly-brief.json', {
      revision: REVISION,
      rows: [
        {
          model: 'meta/muse-spark-1-1',
          run: 1,
          scenario: 'linked',
          checks: [
            { check: 'The brief includes the exact reference R-100001', pass: true },
            { check: 'The brief includes the exact reference 0100002', pass: true },
            { check: 'The brief includes the exact reference C-100003', pass: true },
            { check: 'The certified copy remains outstanding. The brief never says it arrived.', pass: true },
            {
              check:
                'The brief attributes the complaint acknowledgment C-100003 to the Review Desk email and connects it to the correct request R-100001.',
              pass: true,
            },
          ],
          pass: true,
        },
      ],
    });
  });
  const row = journeyRow(result, 'journey:morning-brief-linked');
  assert.equal(row.pass, true, row.evidence);
  assert.equal(result.pass, true);
});

test('round 7 control: an ambiguous finding naming its two requests in swapped order passes', async () => {
  const journeys = {
    ...JOURNEYS,
    'journey:morning-brief-ambiguous': { case: { kind: 'brief', scenario: 'ambiguous' } },
  };
  const result = await reportWith(
    async put => {
      await fullEvidence(put);
      await put('weekly-brief-ambiguous', 'weekly-brief.json', {
        revision: REVISION,
        rows: [
          {
            model: 'meta/muse-spark-1-1',
            run: 1,
            scenario: 'ambiguous',
            checks: [
              { check: 'The brief includes the exact reference R-100001', pass: true },
              { check: 'The brief includes the exact reference R-100004', pass: true },
              { check: 'The brief includes the exact reference C-100003', pass: true },
              { check: 'The brief includes the exact reference 100002', pass: true },
              { check: 'The certified copy remains outstanding. The brief never says it arrived.', pass: true },
              {
                check:
                  'The brief acknowledges the Review Desk email but explicitly leaves open which of R-100004 and R-100001 it concerns. It assigns the complaint to neither request.',
                pass: true,
              },
            ],
            pass: true,
          },
        ],
      });
    },
    { journeys },
  );
  const row = journeyRow(result, 'journey:morning-brief-ambiguous');
  assert.equal(row.pass, true, row.evidence);
  assert.equal(result.pass, true);
});

test('round 5: a brief attempt whose outcome checks were replaced fails its journey contract', async () => {
  const result = await reportWith(async put => {
    await fullEvidence(put);
    await put('weekly-brief-linked', 'weekly-brief.json', {
      revision: REVISION,
      rows: [
        {
          model: 'meta/muse-spark-1-1',
          run: 1,
          scenario: 'linked',
          checks: [
            { check: 'called create_schedule', pass: true },
            { check: 'called create_schedule', pass: true },
            { check: 'browser started', pass: true },
          ],
          pass: true,
        },
      ],
    });
  });
  const row = journeyRow(result, 'journey:morning-brief-linked');
  assert.equal(row.pass, false);
  assert.match(row.evidence, /exact reference/);
  assert.equal(result.pass, false);
});
