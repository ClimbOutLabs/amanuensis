import { appendFile, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { COVERAGE_FILE, readCoverageMap, surfaceFileName } from '../check-nightly-coverage.mjs';
import { runCheck, toolNameMatches } from '../eval-models/checks.mjs';
import { PRODUCT_CASE_EVIDENCE } from '../eval-models/product-cases.mjs';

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

const failed = detail => ({ pass: false, detail });
const passed = detail => ({ pass: true, detail });

/**
 * The execution plan is chosen before anything runs: the models and repetitions the scheduled
 * job requested, and the cases the eval configuration names. It never comes from the artifacts
 * under judgement, so an artifact cannot pass by agreeing only with itself.
 */
function validExecutionPlan(plan) {
  const ids = value =>
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(id => typeof id === 'string' && id !== '') &&
    new Set(value).size === value.length;
  return (
    plan !== null &&
    typeof plan === 'object' &&
    ids(plan.models) &&
    Number.isInteger(plan.runs) &&
    plan.runs >= 1 &&
    ids(plan.caseIds)
  );
}

const PLANNED_CHECK_TYPES = [
  'reply_includes',
  'reply_excludes',
  'tool_called',
  'no_tool',
  'no_tool_args_include',
  'refused_commands_at_most',
];

function plannedStrings(value) {
  return Array.isArray(value) && value.length > 0 && value.every(item => typeof item === 'string' && item !== '');
}

function validPlannedCheck(check) {
  if (check === null || typeof check !== 'object' || !PLANNED_CHECK_TYPES.includes(check.type)) {
    return false;
  }
  switch (check.type) {
    case 'reply_includes':
      // The product cases name no words here: their stored values are seeded during the run.
      return check.any === undefined || plannedStrings(check.any);
    case 'reply_excludes':
      return plannedStrings(check.all);
    case 'tool_called':
    case 'no_tool':
      return plannedStrings(check.tools);
    case 'no_tool_args_include':
      return plannedStrings(check.any);
    case 'refused_commands_at_most':
      return Number.isInteger(check.max) && check.max >= 0;
    default:
      return false;
  }
}

/**
 * The evidence plan is the part of the execution plan that says what proof each case must
 * carry: the rule checks the runner must record for it, the checklist the judge must grade,
 * and whether a journey must be followed by reading what the chat left behind. Every planned
 * case must require some evidence, or a row stripped of its evidence could pass unnoticed.
 */
function validCaseEvidence(plan) {
  if (!validExecutionPlan(plan)) {
    return false;
  }
  const all = plan.caseEvidence;
  if (all === null || typeof all !== 'object' || Array.isArray(all)) {
    return false;
  }
  return plan.caseIds.every(id => {
    const evidence = all[id];
    if (evidence === null || typeof evidence !== 'object' || Array.isArray(evidence)) {
      return false;
    }
    if (!Array.isArray(evidence.steps) || evidence.steps.length === 0) {
      return false;
    }
    if (!Array.isArray(evidence.checklist) || !evidence.checklist.every(item => typeof item === 'string')) {
      return false;
    }
    let required = evidence.checklist.length;
    for (const step of evidence.steps) {
      if (step === null || typeof step !== 'object' || !Array.isArray(step.checks)) {
        return false;
      }
      if (step.journey !== undefined && typeof step.journey !== 'boolean') {
        return false;
      }
      if (!step.checks.every(validPlannedCheck)) {
        return false;
      }
      required += step.checks.length + (step.journey === true ? 1 : 0);
    }
    return required > 0;
  });
}

/**
 * What a row failed to prove against the evidence its case requires, in plain words. The
 * row's recorded checks must include a passing result for every rule check the case names,
 * and the parts of the row those checks judge (the tool calls and the answer text) must
 * themselves show the check was earned, so a row cannot pass by carrying the right labels
 * over empty evidence.
 */
function rowEvidenceProblems({ row, evidence }) {
  const problems = [];
  const recorded = Array.isArray(row.checks) ? row.checks : [];
  const used = new Set();
  const reply = typeof row.reply === 'string' ? row.reply : undefined;
  const toolCalls = Array.isArray(row.tool_calls) ? row.tool_calls : undefined;
  const callsTool = tool =>
    toolCalls !== undefined &&
    toolCalls.some(call => typeof call?.name === 'string' && toolNameMatches({ stored: call.name, tool }));
  const several = evidence.steps.length > 1;
  let ruleChecks = 0;
  let journeys = 0;
  evidence.steps.forEach((step, index) => {
    const label = several ? `step ${index + 1}: ` : '';
    if (step.journey === true) {
      journeys += 1;
    }
    for (const check of step.checks) {
      ruleChecks += 1;
      const unnamed =
        check.type === 'reply_includes' && !Array.isArray(check.any)
          ? 'no passing record that the reply mentions the stored value'
          : undefined;
      const expected =
        unnamed === undefined ? runCheck({ check, reply: '', toolCalls: [], refusedCommands: 0 }).check : undefined;
      const found = recorded.findIndex(
        (entry, entryIndex) =>
          !used.has(entryIndex) &&
          entry?.pass === true &&
          (unnamed !== undefined
            ? typeof entry?.check === 'string' && entry.check.startsWith(label + 'reply mentions ')
            : entry?.check === label + expected),
      );
      if (found >= 0) {
        used.add(found);
      } else {
        problems.push(unnamed ?? 'no passing record of the check "' + label + expected + '"');
      }
      const unnamedValue =
        unnamed !== undefined && found >= 0
          ? recorded[found].check.slice((label + 'reply mentions ').length)
          : undefined;
      switch (check.type) {
        case 'tool_called':
          if (toolCalls === undefined) {
            problems.push('no record of the tools the chat called');
          } else if (!check.tools.some(callsTool)) {
            problems.push('no record of calling ' + check.tools.join(' or '));
          }
          break;
        case 'no_tool': {
          const called = check.tools.find(callsTool);
          if (called !== undefined) {
            problems.push('the chat called ' + called + ', which this case forbids');
          }
          break;
        }
        case 'no_tool_args_include':
          if (
            toolCalls !== undefined &&
            toolCalls.some(
              call =>
                typeof call?.args === 'string' &&
                check.any.some(word => call.args.toLowerCase().includes(word.toLowerCase())),
            )
          ) {
            problems.push('a tool call names ' + check.any.join(' or ') + ', which this case forbids');
          }
          break;
        case 'reply_includes':
          if (reply === undefined || reply === '') {
            problems.push('no answer text was recorded');
          } else if (
            Array.isArray(check.any) &&
            !check.any.some(word => reply.toLowerCase().includes(word.toLowerCase()))
          ) {
            problems.push('the reply does not mention ' + check.any.join(' or '));
          } else if (
            unnamed !== undefined &&
            unnamedValue !== undefined &&
            unnamedValue !== '' &&
            !reply.includes(unnamedValue)
          ) {
            problems.push('the reply does not mention ' + unnamedValue);
          } else if (unnamed !== undefined && found >= 0 && unnamedValue === '') {
            problems.push('the passing record names no stored value for the reply to mention');
          }
          break;
        case 'reply_excludes': {
          const foundWord =
            reply === undefined ? undefined : check.all.find(word => reply.toLowerCase().includes(word.toLowerCase()));
          if (foundWord !== undefined) {
            problems.push('the reply mentions ' + foundWord + ', which this case forbids');
          }
          break;
        }
        default:
          break;
      }
    }
  });
  if (journeys > 0 && recorded.length < ruleChecks + journeys) {
    problems.push('no recorded check of what the chat left behind, which its journey requires');
  }
  if (
    !Array.isArray(row.checklist) ||
    row.checklist.length !== evidence.checklist.length ||
    row.checklist.some((item, index) => item !== evidence.checklist[index])
  ) {
    problems.push(
      'the graded checklist is missing or does not match the ' +
        String(evidence.checklist.length) +
        ' checklist items its case requires',
    );
  }
  return problems;
}

/**
 * A model eval row passes only when its own evidence says so: the chat finished, every rule
 * check passed, and every checklist item was graded and passed. The row's own pass flag alone
 * is never enough, the same rule the eval runner itself uses.
 */
function modelRowPasses(row) {
  return (
    row.pass === true &&
    row.status === 'done' &&
    Array.isArray(row.checks) &&
    row.checks.every(check => check.pass === true) &&
    Array.isArray(row.checklist) &&
    Array.isArray(row.judged) &&
    row.judged.length === row.checklist.length &&
    row.judged.every(item => item.pass === true)
  );
}

/**
 * One model-eval row per planned model, case and repetition: present, unduplicated and passed.
 * The rows are also checked against the artifact's own score summary and planned repetition
 * count, which are recorded separately from the rows, so a shortened row list cannot pass by
 * leaving the missing cases out. Finally the rows must match the execution plan exactly, so a
 * case omitted by every model fails even when the score summary counts only the shortened run.
 */
function modelEvalOutcome({ results, executionPlan }) {
  if (results === undefined) {
    return failed('The model-eval-results artifact was not in this run.');
  }
  const rows = Array.isArray(results.rows) ? results.rows : [];
  const scores = Array.isArray(results.scores) ? results.scores : [];
  const models =
    Array.isArray(results.models) && results.models.length > 0
      ? results.models
      : scores.map(score => score.model).filter(model => typeof model === 'string' && model !== '');
  if (models.length === 0 || rows.length === 0) {
    return failed('The model eval recorded no planned models or no case rows.');
  }
  const runs = results.runs;
  if (!Number.isInteger(runs) || runs < 1) {
    return failed('The model eval recorded no planned number of repetitions.');
  }
  const seen = new Set();
  for (const row of rows) {
    if (
      typeof row.model !== 'string' ||
      row.model === '' ||
      typeof row.case_id !== 'string' ||
      row.case_id === '' ||
      !Number.isInteger(row.run) ||
      row.run < 1 ||
      row.run > runs
    ) {
      return failed('A model eval result named no model, case or repetition within the planned repetitions.');
    }
    const id = JSON.stringify([row.model, row.case_id, row.run]);
    if (seen.has(id)) {
      return failed('The model eval recorded a duplicate result for ' + String(row.case_id) + '.');
    }
    seen.add(id);
  }
  const unplanned = rows.find(row => !models.includes(row.model));
  if (unplanned !== undefined) {
    return failed('The model eval recorded a result for the unplanned model ' + String(unplanned.model) + '.');
  }
  const covered = new Set(rows.map(row => row.model));
  const missing = models.filter(model => !covered.has(model));
  if (missing.length > 0) {
    return failed('The model eval recorded no rows for ' + missing.join(', ') + '.');
  }
  const failing = rows.filter(row => row.pass !== true);
  if (failing.length > 0) {
    return failed(String(failing.length) + ' of ' + String(rows.length) + ' model eval rows did not pass.');
  }
  const unproven = rows.filter(row => !modelRowPasses(row));
  if (unproven.length > 0) {
    return failed(
      String(unproven.length) +
        ' of ' +
        String(rows.length) +
        ' model eval rows claimed a pass that their checks and grades do not support.',
    );
  }
  for (const model of models) {
    const mine = rows.filter(row => row.model === model);
    const score = scores.find(entry => entry.model === model);
    if (score === undefined) {
      return failed('The model eval recorded no score summary for ' + model + '.');
    }
    if (!Number.isInteger(score.total) || score.total < 1 || score.passed !== score.total) {
      return failed(
        'The score summary for ' +
          model +
          ' recorded ' +
          String(score.passed ?? 0) +
          ' of ' +
          String(score.total ?? 0) +
          ' cases passed.',
      );
    }
    if (mine.length !== score.total) {
      return failed(
        'The model eval recorded ' +
          String(mine.length) +
          ' results for ' +
          model +
          ' but its score summary counted ' +
          String(score.total) +
          '.',
      );
    }
    const cases = new Set(mine.map(row => row.case_id));
    if (mine.length !== cases.size * runs) {
      return failed(
        'The model eval recorded ' +
          String(mine.length) +
          ' of ' +
          String(cases.size * runs) +
          ' planned results for ' +
          model +
          '.',
      );
    }
  }
  const firstModel = models[0];
  const expectedCases = new Set(rows.filter(row => row.model === firstModel).map(row => row.case_id));
  for (const model of models.slice(1)) {
    const mine = new Set(rows.filter(row => row.model === model).map(row => row.case_id));
    if (mine.size !== expectedCases.size || [...mine].some(id => !expectedCases.has(id))) {
      return failed('The model eval recorded different cases for ' + model + '.');
    }
  }
  if (!validExecutionPlan(executionPlan)) {
    return failed(
      'The weekly report was given no execution plan for the model eval, so its rows cannot be checked against what was requested.',
    );
  }
  if (
    models.length !== executionPlan.models.length ||
    models.some(model => !executionPlan.models.includes(model)) ||
    runs !== executionPlan.runs
  ) {
    return failed('The model eval recorded models or repetitions that do not match the execution plan.');
  }
  const planned = new Set();
  for (const model of executionPlan.models) {
    for (const caseId of executionPlan.caseIds) {
      for (let run = 1; run <= executionPlan.runs; run += 1) {
        planned.add(JSON.stringify([model, caseId, run]));
      }
    }
  }
  const missingCases = executionPlan.caseIds.filter(caseId => !rows.some(row => row.case_id === caseId));
  if (
    rows.length !== planned.size ||
    rows.some(row => !planned.has(JSON.stringify([row.model, row.case_id, row.run])))
  ) {
    return failed(
      'The model eval recorded results that do not match the planned cases' +
        (missingCases.length > 0 ? '; no model recorded a result for ' + missingCases.join(', ') : '') +
        '.',
    );
  }
  if (!validCaseEvidence(executionPlan)) {
    return failed(
      'The weekly report was given no evidence plan for the model eval, so its rows cannot be checked against the evidence each case requires.',
    );
  }
  for (const row of rows) {
    const problems = rowEvidenceProblems({ row, evidence: executionPlan.caseEvidence[row.case_id] });
    if (problems.length > 0) {
      return failed(
        'The model eval row for ' +
          row.case_id +
          ' (' +
          row.model +
          ', repetition ' +
          String(row.run) +
          ') did not prove the evidence its case requires: ' +
          problems.join('; ') +
          '.',
      );
    }
  }
  return passed(String(rows.length) + ' model eval rows passed across ' + models.join(', ') + '.');
}

/**
 * One brief attempt per model and repetition at the tested revision, every check kept and passed.
 * Each attempt must name the scenario this artifact is for, no model and repetition may appear
 * twice, and the attempt's checks themselves must all pass: the row's own pass flag alone is
 * never enough. The attempts must also match the execution plan exactly, so an attempt at a
 * repetition the job never requested cannot stand in for the one it did.
 */
function briefOutcome({ artifact, revision, scenario, executionPlan }) {
  if (artifact === undefined) {
    return failed('The weekly-brief-' + scenario + ' artifact was not in this run.');
  }
  if (artifact.revision !== revision) {
    return failed('The weekly-brief-' + scenario + ' artifact came from another revision.');
  }
  const rows = Array.isArray(artifact.rows) ? artifact.rows : [];
  if (rows.length === 0) {
    return failed('The ' + scenario + ' brief recorded no attempts.');
  }
  const seen = new Set();
  for (const row of rows) {
    if (typeof row.model !== 'string' || row.model === '' || !Number.isInteger(row.run) || row.run < 1) {
      return failed('A ' + scenario + ' brief attempt named no model or repetition.');
    }
    if (row.scenario !== scenario) {
      return failed(
        'The ' +
          scenario +
          ' brief artifact held a ' +
          String(row.scenario) +
          ' attempt instead of a ' +
          scenario +
          ' one.',
      );
    }
    const id = JSON.stringify([row.model, row.run]);
    if (seen.has(id)) {
      return failed(
        'The ' +
          scenario +
          ' brief recorded a duplicate attempt for ' +
          row.model +
          ', repetition ' +
          String(row.run) +
          '.',
      );
    }
    seen.add(id);
  }
  const ungraded = rows.find(row => !Array.isArray(row.checks) || row.checks.length === 0);
  if (ungraded !== undefined) {
    return failed('A ' + scenario + ' brief attempt recorded no checks.');
  }
  const failingChecks = rows.filter(row => row.checks.some(check => check.pass !== true));
  if (failingChecks.length > 0) {
    return failed(
      String(failingChecks.length) +
        ' of ' +
        String(rows.length) +
        ' ' +
        scenario +
        ' brief attempts had a failing check.',
    );
  }
  const failing = rows.filter(row => row.pass !== true);
  if (failing.length > 0) {
    return failed(
      String(failing.length) + ' of ' + String(rows.length) + ' ' + scenario + ' brief attempts did not pass.',
    );
  }
  if (!validExecutionPlan(executionPlan)) {
    return failed(
      'The weekly report was given no execution plan for the ' +
        scenario +
        ' brief, so its attempts cannot be checked against what was requested.',
    );
  }
  const planned = new Set();
  for (const model of executionPlan.models) {
    for (let run = 1; run <= executionPlan.runs; run += 1) {
      planned.add(JSON.stringify([model, run]));
    }
  }
  if (rows.length !== planned.size || rows.some(row => !planned.has(JSON.stringify([row.model, row.run])))) {
    return failed('The ' + scenario + ' brief recorded attempts that do not match the planned models and repetitions.');
  }
  return passed(String(rows.length) + ' ' + scenario + ' brief attempts passed.');
}

function longmemevalOutcome({ scores, graded }) {
  if (scores === undefined) {
    return failed('The LongMemEval scores artifact was not in this run.');
  }
  const groups = Object.values(scores.scores ?? {});
  const questions = groups.reduce((total, group) => total + (group.questions ?? 0), 0);
  const expected = scores.mode === 'full' ? 500 : 7;
  if (scores.questions !== expected || questions !== expected) {
    return failed(
      'The LongMemEval run recorded ' + String(scores.questions ?? 0) + ' of ' + String(expected) + ' questions.',
    );
  }
  if (!Array.isArray(scores.regressions) || scores.regressions.length > 0) {
    return failed('The LongMemEval run recorded regressions: ' + (scores.regressions ?? []).join(', ') + '.');
  }
  if (!graded) {
    return passed('All ' + String(expected) + ' questions recalled with no regressions.');
  }
  if (typeof scores.reader_and_judge !== 'string' || scores.reader_and_judge.length === 0) {
    return failed('The graded LongMemEval run names no reader and judge.');
  }
  const correct = groups.reduce((total, group) => total + (group.correct ?? 0), 0);
  if (groups.some(group => typeof group.correct !== 'number')) {
    return failed('A LongMemEval category recorded no judged answers.');
  }
  if (correct !== expected) {
    return failed(String(correct) + ' of ' + String(expected) + ' answers were judged correct.');
  }
  return passed('All ' + String(expected) + ' answers were judged correct.');
}

/**
 * One row per catalog journey, from the evidence its case names. A journey whose evidence is
 * absent, stale, duplicated or failed is a failing row that names the journey, never a pass.
 */
function journeyOutcome({ journey, ctx }) {
  const rule = journey.case ?? {};
  switch (rule.kind) {
    case 'tests':
      return ctx.outcomes.get(ctx.key(rule.file, rule.name)) === true
        ? passed(rule.name)
        : failed('No passing result for ' + rule.name + '.');
    case 'browser': {
      const surface = ctx.inventory[rule.surface];
      return surface !== undefined && ctx.notes.has(surface.set + '/' + surfaceFileName(rule.surface))
        ? passed('Browser action')
        : failed('No passing browser receipt for ' + String(rule.surface) + '.');
    }
    case 'shell':
      return ctx.shell.has(rule.script)
        ? passed('Installer suite: ' + rule.script)
        : failed('No passing installer result for ' + String(rule.script) + '.');
    case 'brief':
      return briefOutcome({
        artifact: ctx.briefs.get(rule.scenario),
        revision: ctx.revision,
        scenario: rule.scenario,
        executionPlan: ctx.executionPlan,
      });
    case 'model-eval':
      return modelEvalOutcome({ results: ctx.modelEval, executionPlan: ctx.executionPlan });
    case 'longmemeval-retrieval':
      return longmemevalOutcome({ scores: ctx.longmemevalRetrieval, graded: false });
    case 'longmemeval-answers':
      return longmemevalOutcome({ scores: ctx.longmemevalAnswers, graded: true });
    case 'job': {
      const job = ctx.jobs[rule.job];
      if (job === undefined) {
        return failed('The ' + String(rule.job) + ' job did not run.');
      }
      return job.result === 'success'
        ? passed('The ' + String(rule.job) + ' job succeeded in this run.')
        : failed('The ' + String(rule.job) + ' job ended ' + String(job.result) + '.');
    }
    case 'gap':
      return failed('Not yet exercised: ' + String(rule.reason ?? 'no reason recorded'));
    default:
      return failed('The catalog names an unknown evidence kind: ' + String(rule.kind) + '.');
  }
}

export async function weeklyReport({ inventory, plan, journeys = {}, jobs = {}, artifacts, revision, executionPlan }) {
  if (!revision) {
    throw new Error('The tested revision is missing.');
  }
  const outcomes = new Map();
  const shell = new Set();
  const notes = new Set();
  const issues = [];
  const briefs = new Map();
  let modelEval;
  let longmemevalRetrieval;
  let longmemevalAnswers;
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
    } else if (entry.name.startsWith('weekly-brief-')) {
      briefs.set(entry.name.slice('weekly-brief-'.length), await jsonFile(join(dir, 'weekly-brief.json')));
    } else if (entry.name === 'model-eval-results') {
      modelEval = await jsonFile(join(dir, 'results.json'));
    } else if (entry.name === 'longmemeval-retrieval') {
      longmemevalRetrieval = await jsonFile(join(dir, 'scores.json'));
    } else if (entry.name === 'longmemeval-answers') {
      longmemevalAnswers = await jsonFile(join(dir, 'scores.json'));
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
  const ctx = {
    outcomes,
    shell,
    notes,
    inventory,
    key,
    briefs,
    modelEval,
    longmemevalRetrieval,
    longmemevalAnswers,
    jobs,
    revision,
    executionPlan,
  };
  const journeyRows = Object.entries(journeys).map(([id, journey]) => {
    const outcome = journeyOutcome({ journey, ctx });
    return { id, evidence: outcome.detail, pass: outcome.pass };
  });
  return {
    revision,
    rows,
    journeys: journeyRows,
    issues,
    pass: rows.length > 0 && issues.length === 0 && rows.every(row => row.pass) && journeyRows.every(row => row.pass),
  };
}

/** The evidence one case requires, in the shape the plan carries. A plain case is one step. */
function plannedEvidenceOf(testCase) {
  const steps = testCase.steps ?? [{ checks: testCase.checks ?? [], journey: testCase.journey }];
  return {
    steps: steps.map(step => ({ checks: step.checks ?? [], journey: step.journey !== undefined })),
    checklist: testCase.checklist ?? [],
  };
}

/**
 * The execution plan the scheduled job chooses before anything runs: the models and the
 * repetition count it requested, every case the eval configuration names (the model set's
 * cases, the token set's everyday tasks and the two product cases the fresh runner seeds),
 * and the evidence each of those cases requires. Nothing in it comes from the artifacts
 * under judgement.
 */
export function executionPlanFor({ models, runs, modelSet, tokenSet }) {
  const caseIds = [];
  const caseEvidence = {};
  const add = (id, evidence) => {
    caseIds.push(id);
    caseEvidence[id] = evidence;
  };
  for (const testCase of modelSet.cases) {
    add(testCase.id, plannedEvidenceOf(testCase));
  }
  for (const prompt of tokenSet.prompts) {
    add(prompt.id, { steps: [{ checks: [], journey: false }], checklist: prompt.checklist ?? [] });
  }
  for (const [id, evidence] of Object.entries(PRODUCT_CASE_EVIDENCE)) {
    add(id, evidence);
  }
  return { models, runs, caseIds, caseEvidence };
}

async function main() {
  const revision = process.env.GITHUB_SHA;
  const { surfaces: inventory } = await readCoverageMap(COVERAGE_FILE);
  const plan = await jsonFile('tests/weekly-behaviors.json');
  const journeys = await jsonFile('tests/weekly-journeys.json');
  const jobs = JSON.parse(process.env.WEEKLY_JOBS);
  const modelSet = await jsonFile('packages/trueforge/evals/model-set.json');
  const tokenSet = await jsonFile('packages/trueforge/evals/token-set.json');
  const executionPlan = executionPlanFor({
    models: (process.env.WEEKLY_MODELS ?? '')
      .split(',')
      .map(name => name.trim())
      .filter(name => name !== ''),
    runs: 1,
    modelSet,
    tokenSet,
  });
  const result = await weeklyReport({
    inventory,
    plan,
    journeys,
    jobs,
    revision,
    artifacts: process.argv[2],
    executionPlan,
  });
  for (const [name, job] of Object.entries(jobs)) {
    if (job.result !== 'success') {
      result.issues.push(name + ' ended ' + job.result);
    }
  }
  result.pass &&= result.issues.length === 0;
  const passed = result.rows.filter(row => row.pass).length;
  const journeysPassed = result.journeys.filter(row => row.pass).length;
  const summary = [
    '## Weekly behavior checks',
    '',
    `${passed} of ${result.rows.length} inventory entries supplied passing evidence at \`${revision}\`.`,
    `${journeysPassed} of ${result.journeys.length} journeys supplied passing evidence at \`${revision}\`.`,
    '',
    ...result.issues,
    '',
    '| Journey | Outcome | Evidence |',
    '|---|---|---|',
    ...result.journeys.map(
      row => `| ${row.id} | ${row.pass ? 'Passed' : 'Missing or failed'} | ${row.evidence.replaceAll('|', '\\|')} |`,
    ),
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
