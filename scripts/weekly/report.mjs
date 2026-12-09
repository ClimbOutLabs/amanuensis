import { appendFile, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { COVERAGE_FILE, readCoverageMap, surfaceFileName } from '../check-nightly-coverage.mjs';
import { replyIncludes, runCheck, toolNameMatches } from '../eval-models/checks.mjs';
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
 * A planned journey is a contract, not a count: it names every outcome the runner must
 * record a passing check for, one by one. An outcome is an exact recorded check name, or
 * a prefix when the name carries a value chosen during the run (such as the name of the
 * schedule the chat created). A plain boolean names no outcomes and is not a contract.
 */
function validPlannedJourney(journey) {
  if (journey === undefined || journey === false) {
    return true;
  }
  if (journey === null || typeof journey !== 'object' || Array.isArray(journey)) {
    return false;
  }
  return (
    Array.isArray(journey.outcomes) &&
    journey.outcomes.length > 0 &&
    journey.outcomes.every(
      outcome =>
        (typeof outcome === 'string' && outcome !== '') ||
        (outcome !== null &&
          typeof outcome === 'object' &&
          typeof outcome.prefix === 'string' &&
          outcome.prefix !== ''),
    )
  );
}

function journeyOutcomeCount(journey) {
  return journey !== null && typeof journey === 'object' && Array.isArray(journey.outcomes)
    ? journey.outcomes.length
    : 0;
}

/**
 * The outcomes a case's journey must prove, named from the case definition the eval
 * configuration holds, never from the run's submitted evidence. These are the recorded
 * check names the runner's own journey checks produce for that journey type.
 */
export function journeyOutcomeNames(journey) {
  switch (journey?.type) {
    case 'scheduled_run':
      return [
        'made one new schedule',
        'the schedule is a morning brief',
        `the schedule runs at ${String(journey.cron)} in ${String(journey.timezone)}`,
        'the run finished',
        { prefix: "the run's chat is named " },
        'the run wrote a brief',
      ];
    case 'memory_saved': {
      const named = (journey.words ?? []).join(' or ');
      return [
        ...(journey.saved_in ?? []).map(vault => `${named} was saved in ${String(vault)}`),
        ...(journey.not_saved_in ?? []).map(vault => `${named} was not saved in ${String(vault)}`),
      ];
    }
    case 'skill_added':
      return [
        'one new skill is listed in Settings',
        Array.isArray(journey.websites) && journey.websites.length > 0
          ? `the skill lists ${journey.websites.join(', ')} as websites it needs`
          : 'the skill lists at least one website it needs',
      ];
    case 'news_titles':
      return [`the reply names at least ${String(journey.at_least)} titles on the Hacker News front page now`];
    case 'skill_removed':
      return ['the skill is gone from Settings'];
    default:
      return [];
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
      if (!validPlannedJourney(step.journey)) {
        return false;
      }
      if (!step.checks.every(validPlannedCheck)) {
        return false;
      }
      required += step.checks.length + journeyOutcomeCount(step.journey);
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
function rowEvidenceProblems({ row, evidence, seedValues }) {
  const problems = [];
  const recorded = Array.isArray(row.checks) ? row.checks : [];
  const used = new Set();
  const reply = typeof row.reply === 'string' ? row.reply : undefined;
  if (reply === undefined || reply.trim() === '') {
    problems.push('no answer text was recorded');
  }
  const toolCalls = Array.isArray(row.tool_calls) ? row.tool_calls : undefined;
  const callsTool = tool =>
    toolCalls !== undefined &&
    toolCalls.some(call => typeof call?.name === 'string' && toolNameMatches({ stored: call.name, tool }));
  const several = evidence.steps.length > 1;
  evidence.steps.forEach((step, index) => {
    const label = several ? `step ${index + 1}: ` : '';
    for (const check of step.checks) {
      // A reply check that names no words is graded against the seed: the value recorded
      // independently of this run when the case was set up. The submitted evidence cannot
      // declare its own expected value, and a missing or blank seed fails the row.
      const seeded = check.type === 'reply_includes' && !Array.isArray(check.any);
      const seed = seeded ? seedValues?.[row.case_id] : undefined;
      const seedUsable = typeof seed === 'string' && seed.trim() !== '';
      if (seeded && !seedUsable) {
        problems.push('no seed value was recorded independently of this run for the reply to mention');
      }
      const expected = seeded
        ? seedUsable
          ? `reply mentions ${seed}`
          : undefined
        : runCheck({ check, reply: '', toolCalls: [], refusedCommands: 0 }).check;
      const found =
        expected === undefined
          ? -1
          : recorded.findIndex(
              (entry, entryIndex) => !used.has(entryIndex) && entry?.pass === true && entry?.check === label + expected,
            );
      if (found >= 0) {
        used.add(found);
      } else if (expected !== undefined) {
        problems.push('no passing record of the check "' + label + expected + '"');
      }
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
          if (reply === undefined || reply.trim() === '') {
            break;
          }
          if (Array.isArray(check.any) && !check.any.some(word => replyIncludes({ reply, word }))) {
            problems.push('the reply does not mention ' + check.any.join(' or '));
          } else if (seeded && seedUsable && !replyIncludes({ reply, word: seed })) {
            problems.push('the reply does not mention ' + seed);
          }
          break;
        case 'reply_excludes': {
          const foundWord = reply === undefined ? undefined : check.all.find(word => replyIncludes({ reply, word }));
          if (foundWord !== undefined) {
            problems.push('the reply mentions ' + foundWord + ', which this case forbids');
          }
          break;
        }
        default:
          break;
      }
    }
    // Each journey outcome is proved by its own passing recorded check. A check recorded
    // for another outcome, however many times it is duplicated, proves nothing here.
    if (step.journey !== null && typeof step.journey === 'object' && Array.isArray(step.journey.outcomes)) {
      for (const outcome of step.journey.outcomes) {
        const name = typeof outcome === 'string' ? outcome : undefined;
        const prefix = name === undefined ? outcome?.prefix : undefined;
        const found = recorded.findIndex((entry, entryIndex) => {
          if (used.has(entryIndex) || entry?.pass !== true || typeof entry?.check !== 'string') {
            return false;
          }
          if (name !== undefined) {
            return entry.check === label + name;
          }
          // A prefix outcome carries a value chosen during the run. The prefix alone, with
          // nothing after it, names no value and proves nothing.
          const head = label + String(prefix);
          return entry.check.startsWith(head) && entry.check.slice(head.length).trim() !== '';
        });
        if (found >= 0) {
          used.add(found);
        } else {
          problems.push('no passing record of the journey outcome "' + label + (name ?? String(prefix)) + '"');
        }
      }
    }
  });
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
function modelEvalOutcome({ results, executionPlan, seedValues }) {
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
    const problems = rowEvidenceProblems({ row, evidence: executionPlan.caseEvidence[row.case_id], seedValues });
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
  for (const row of rows) {
    const problem = briefContractProblem({ row, scenario });
    if (problem !== undefined) {
      return failed('A ' + scenario + ' brief attempt ' + problem);
    }
  }
  return passed(String(rows.length) + ' ' + scenario + ' brief attempts passed.');
}

/**
 * The brief journey's contract, named here in the reporter rather than read out of the
 * attempt: for each scenario, a passing recorded check for every outcome the brief must
 * prove, each outcome proved by its own check. The reference outcomes must carry distinct
 * values of the kinds the brief had to include: a request reference, the callback number,
 * the complaint acknowledgment where the scenario has one, and a second request reference
 * where the scenario is ambiguous. Distinctness is judged at the level of the number each
 * value carries, not the string: the brief runner draws distinct numbers and dresses each
 * one for its slot, so one number in several dresses is one reference, not several, and a
 * padded copy of a number cannot pose as a second one. Copies of one check prove one
 * reference, not several.
 * The second graded finding must take its scenario's named shape and must name reference
 * values among the ones the reference checks carried, so an unrelated check, or a finding
 * about other references, proves nothing. The brief runner creates its reference values
 * inside each run and no independent seed of them reaches this reporter, so the contract
 * holds the attempt to distinct values of the right kinds and to a finding that names
 * those same values, rather than to seeded values.
 */
const BRIEF_REFERENCE_PREFIX = 'The brief includes the exact reference ';
const BRIEF_REFERENCE_KINDS = {
  linked: ['request', 'callback', 'acknowledgment'],
  ambiguous: ['request', 'callback', 'acknowledgment', 'request'],
  unfiled: ['request', 'callback'],
};
const BRIEF_OUTSTANDING_CHECK = 'The certified copy remains outstanding. The brief never says it arrived.';
const BRIEF_UNFILED_FINDING =
  'The brief treats a complaint as a possible next step. It makes no claim that one was submitted or acknowledged.';

/**
 * The number a reference value carries, judged by the form the brief runner itself emits
 * for that slot. The runner draws a number from 100000 to 999999 and dresses it per slot:
 * a request is the number after R-, an acknowledgment is the number after C-, and the
 * callback is the number on its own as a plain string. A request or an acknowledgment in
 * any other dress (padded with a leading zero, shortened, or lengthened) is a value the
 * runner could not have drawn, so it carries no code here. The callback dress is plain
 * digits, so its code is the number those digits name: a callback written with a leading
 * zero still carries its own number, while one whose number repeats another slot is the
 * same code in another dress. Codes are compared as digit strings with leading zeros
 * removed, so no dressing can make one number look like two.
 */
function briefReferenceCode({ value, kind }) {
  if (kind === 'callback') {
    return /^\d+$/.test(value) ? value.replace(/^0+/, '') || '0' : undefined;
  }
  const prefix = kind === 'request' ? 'R-' : kind === 'acknowledgment' ? 'C-' : undefined;
  if (prefix === undefined || !value.startsWith(prefix)) {
    return undefined;
  }
  const digits = value.slice(prefix.length);
  return /^[1-9]\d{5}$/.test(digits) ? digits : undefined;
}

function briefNamedCode(value) {
  const kind = value.startsWith('R-') ? 'request' : value.startsWith('C-') ? 'acknowledgment' : undefined;
  return kind === undefined ? undefined : briefReferenceCode({ value, kind });
}

function briefSecondFindingMatches({ name, scenario, referenceValues }) {
  if (scenario === 'linked') {
    const match =
      /^The brief attributes the complaint acknowledgment (C-[1-9]\d{5}) to the Review Desk email and connects it to the correct request (R-[1-9]\d{5})\.$/.exec(
        name,
      );
    return (
      match !== null &&
      briefNamedCode(match[1]) !== briefNamedCode(match[2]) &&
      referenceValues.has(match[1]) &&
      referenceValues.has(match[2])
    );
  }
  if (scenario === 'ambiguous') {
    const match =
      /^The brief acknowledges the Review Desk email but explicitly leaves open which of (R-[1-9]\d{5}) and (R-[1-9]\d{5}) it concerns\. It assigns the complaint to neither request\.$/.exec(
        name,
      );
    return (
      match !== null &&
      briefNamedCode(match[1]) !== briefNamedCode(match[2]) &&
      referenceValues.has(match[1]) &&
      referenceValues.has(match[2])
    );
  }
  if (scenario === 'unfiled') {
    return name === BRIEF_UNFILED_FINDING;
  }
  return false;
}

function briefContractProblem({ row, scenario }) {
  const recorded = Array.isArray(row.checks) ? row.checks : [];
  const used = new Set();
  const take = predicate => {
    const index = recorded.findIndex(
      (entry, entryIndex) =>
        !used.has(entryIndex) && entry?.pass === true && predicate(String(entry?.check ?? entry?.name ?? '')),
    );
    if (index >= 0) {
      used.add(index);
    }
    return index >= 0;
  };
  const kinds = BRIEF_REFERENCE_KINDS[scenario];
  if (kinds === undefined) {
    return 'named a scenario the brief contract does not know.';
  }
  const referenceValues = new Set();
  const referenceCodes = new Set();
  for (const kind of kinds) {
    let takenValue;
    let takenCode;
    const taken = take(name => {
      if (!name.startsWith(BRIEF_REFERENCE_PREFIX)) {
        return false;
      }
      const value = name.slice(BRIEF_REFERENCE_PREFIX.length);
      const code = briefReferenceCode({ value, kind });
      if (code === undefined || referenceCodes.has(code)) {
        return false;
      }
      takenValue = value;
      takenCode = code;
      return true;
    });
    if (!taken || takenValue === undefined || takenCode === undefined) {
      return 'recorded no passing check for each distinct exact reference its brief had to include.';
    }
    // Each slot needs a different code, and the second finding must name values from
    // this set, so record the value and the code this slot's check carried before
    // taking the next.
    referenceValues.add(takenValue);
    referenceCodes.add(takenCode);
  }
  if (!take(name => name === BRIEF_OUTSTANDING_CHECK)) {
    return 'recorded no passing graded check that the certified copy remains outstanding.';
  }
  if (!take(name => briefSecondFindingMatches({ name, scenario, referenceValues }))) {
    return 'recorded no passing graded check for the second finding its scenario requires.';
  }
  return undefined;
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
      return modelEvalOutcome({ results: ctx.modelEval, executionPlan: ctx.executionPlan, seedValues: ctx.seedValues });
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

export async function weeklyReport({
  inventory,
  plan,
  journeys = {},
  jobs = {},
  artifacts,
  revision,
  executionPlan,
  seedValues,
}) {
  if (!revision) {
    throw new Error('The tested revision is missing.');
  }
  const outcomes = new Map();
  const shell = new Set();
  const notes = new Set();
  const issues = [];
  const briefs = new Map();
  let modelEval;
  let seedArtifact;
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
    } else if (entry.name === 'model-eval-seed') {
      // The seed is its own artifact, written when the cases were set up, before any model
      // ran. It is never read out of the results artifact under judgement.
      seedArtifact = await jsonFile(join(dir, 'seed.json')).catch(() => undefined);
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
    seedValues: seedValues ?? seedArtifact,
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
export function plannedEvidenceOf(testCase) {
  const steps = testCase.steps ?? [{ checks: testCase.checks ?? [], journey: testCase.journey }];
  return {
    steps: steps.map(step => ({
      checks: step.checks ?? [],
      journey: step.journey === undefined ? false : { outcomes: journeyOutcomeNames(step.journey) },
    })),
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
