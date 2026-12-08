import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// Only the gate's ids and thresholds are real. Dialogue, topics and answers are synthetic.
const panel = [
  ['001be529', 'single-session-user', 1],
  ['00ca467f', 'single-session-assistant', 1],
  ['01493427', 'multi-session', 2],
  ['06878be2', 'single-session-preference', 0],
  ['08f4fc43', 'knowledge-update', 2],
  ['0e5e2d1a', 'temporal-reasoning', 1],
  ['031748ae_abs', 'single-session-user', 1],
];

function fixture(rows = panel) {
  const questions = rows.map(([id, topic], i) => ({
    question_id: id,
    question_type: topic,
    question: 'Where is exhibit ' + String(i) + '?',
    question_date: '2025/01/03 (Fri) 08:00',
    answer: 'Private reference ' + String(i),
  }));
  const recalls = rows.map(([id, topic, hits], i) => ({
    question_id: id,
    question_type: topic,
    gold: hits + 1,
    hits,
    memories: [{ date: '2025-01-02', text: 'Room ' + String(i) }],
  }));
  return { questions, recalls };
}

function readLines(file) {
  const text = existsSync(file) ? readFileSync(file, 'utf8').trim() : '';
  return text ? text.split('\n').map(line => JSON.parse(line)) : [];
}

function score(t, { questions, recalls, mode = 'panel', grade = false, env = {} }) {
  const dir = mkdtempSync(join(tmpdir(), 'longmemeval-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const calls = join(dir, 'calls');
  const report = join(dir, 'scores.json');
  function input(name, rows) {
    const file = join(dir, name);
    writeFileSync(file, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
    return file;
  }
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      './tests/fixtures/longmemeval-provider.mjs',
      'scripts/longmemeval/score.mjs',
      input('questions', questions),
      input('recalls', recalls),
      dir,
      mode,
    ],
    {
      encoding: 'utf8',
      timeout: 15000,
      env: { CALLS: calls, ...(grade && { LONGMEMEVAL_GRADE: '1', META_API_KEY: 'fixture-only' }), ...env },
    },
  );
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return {
    status: result.status,
    error: result.stderr,
    report: existsSync(report) ? JSON.parse(readFileSync(report, 'utf8')) : undefined,
    calls: readLines(calls),
    hypotheses: readLines(join(dir, 'hypotheses.jsonl')),
  };
}

function refused(result, reason) {
  assert.equal(result.status, 1);
  assert.match(result.error, reason);
  assert.equal(result.report, undefined);
}

test('retrieval counts sessions, isolates abstentions and never calls a model', t => {
  const result = score(t, fixture());
  assert.equal(result.status, 0, result.error);
  assert.deepEqual(result.calls, []);
  assert.deepEqual(result.hypotheses, []);
  assert.equal(result.report.reader_and_judge, null);
  assert.equal(result.report.questions, 7);
  assert.deepEqual(result.report.regressions, []);
  assert.deepEqual(result.report.scores['knowledge-update'], {
    questions: 1,
    supporting_sessions: 3,
    retrieved_supporting_sessions: 2,
  });
  assert.deepEqual(result.report.scores.abstention, {
    questions: 1,
    supporting_sessions: 0,
    retrieved_supporting_sessions: 0,
  });
});

test('losing one required supporting session fails the panel and identifies the question', t => {
  const data = fixture();
  data.recalls[4].hits--;
  const result = score(t, data);
  assert.equal(result.status, 1);
  assert.deepEqual(result.report.regressions, ['08f4fc43']);
});

test('full split enforces each topic floor even when the total is unchanged', t => {
  const totals = [55, 54, 201, 16, 127, 209];
  const rows = [...panel];
  for (const [index, total] of totals.entries()) {
    const [, topic, baseline] = panel[index];
    rows.push(['extra-' + String(index), topic, total - baseline]);
  }
  while (rows.length < 500) {
    rows.push(['filler-' + String(rows.length), 'multi-session', 0]);
  }
  const data = fixture(rows);
  const passing = score(t, { ...data, mode: 'full' });
  assert.equal(passing.status, 0, passing.error);
  assert.equal(passing.report.questions, 500);
  data.recalls[7].hits++;
  data.recalls[8].hits--;
  const failing = score(t, { ...data, mode: 'full' });
  assert.equal(failing.status, 1);
  assert.deepEqual(failing.report.regressions, ['single-session-assistant']);
});

test('refuses truncated, extra, out-of-order, duplicated and substituted rows', t => {
  const { questions, recalls } = fixture();
  refused(score(t, { questions, recalls: recalls.slice(1) }), /Unmatched/);
  refused(score(t, { questions, recalls: recalls.slice(0, -1) }), /Missing recall/);
  refused(score(t, { questions, recalls: [...recalls, recalls[0]] }), /Incomplete/);
  refused(score(t, fixture([...panel.slice(0, -1), panel[0]])), /duplicate/);
  refused(score(t, fixture([...panel.slice(0, -1), ['other_abs', 'multi-session', 0]])), /Incomplete/);
  refused(score(t, { questions, recalls, mode: 'full' }), /Incomplete/);
});

test('missing, negative, fractional and impossible hit counts cannot bypass the retrieval gate', t => {
  for (const invalid of [{ hits: undefined }, { hits: -1 }, { hits: 1.5 }, { hits: 3 }, { gold: undefined }]) {
    const data = fixture();
    Object.assign(data.recalls[0], invalid);
    refused(score(t, data), /session counts/);
  }
});

test('only the judge receives references and a failing grade stays separate from retrieval', t => {
  const data = fixture();
  const result = score(t, { ...data, grade: true });
  assert.equal(result.status, 0, result.error);
  assert.equal(result.calls.length, 14);
  assert.equal(result.hypotheses.length, 7);
  for (const [index, row] of data.questions.entries()) {
    const reader = result.calls[index * 2];
    const judge = result.calls[index * 2 + 1];
    assert.deepEqual(
      reader.map(message => message.role),
      ['system', 'user'],
    );
    assert.deepEqual(JSON.parse(reader[1].content), {
      question: row.question,
      date: row.question_date,
      memories: data.recalls[index].memories,
    });
    assert.doesNotMatch(JSON.stringify(reader), /Private reference|question_type|question_id|_abs/);
    const answer = 'Reply ' + String(index) + '\nSecond line';
    assert.deepEqual(result.hypotheses[index], { question_id: row.question_id, hypothesis: answer });
    assert.ok(judge[0].content.includes(answer));
    assert.ok(judge[0].content.includes(row.question));
    if (row.question_id.endsWith('_abs')) {
      assert.match(judge[0].content, /cannot be established/);
      assert.doesNotMatch(judge[0].content, /Private reference/);
    } else {
      assert.ok(judge[0].content.includes(row.answer));
    }
  }
  assert.match(result.calls[9][0].content, /updated fact/);
  assert.equal(result.report.scores['single-session-assistant'].correct, 0);
  assert.equal(result.report.scores.abstention.correct, 1);
  assert.equal(result.report.scores['knowledge-update'].correct, 1);
  assert.deepEqual(result.report.regressions, []);
});

test('grading fails closed on missing credentials, provider errors and empty answers', t => {
  const data = { ...fixture(), grade: true };
  const noKey = score(t, { ...data, env: { META_API_KEY: '' } });
  refused(noKey, /model and key/);
  assert.deepEqual(noKey.calls, []);
  refused(score(t, { ...data, env: { FAILURE: 'http' } }), /HTTP 503/);
  refused(score(t, { ...data, env: { FAILURE: 'blank' } }), /no text/);
});

test('a judge must return exactly one verdict for item one', t => {
  for (const verdict of [
    'unreadable',
    '{"items":[]}',
    '{"items":[{"n":2,"pass":true}]}',
    '{"items":[{"n":1,"pass":true},{"n":1,"pass":false}]}',
  ]) {
    refused(score(t, { ...fixture(), grade: true, env: { VERDICT: verdict } }), /Unreadable judge verdict/);
  }
});
