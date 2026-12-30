import { randomInt } from 'node:crypto';
import { cp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { collectToolCalls, toolNameMatches } from '../eval-models/checks.mjs';
import { readBrief, snapshotJourney, waitForRunChat } from '../eval-models/journey.mjs';
import { buildJudgePrompt, parseVerdict } from '../eval-models/judge.mjs';
import { driveTurns, replyTextOf } from '../eval-tokens/run.mjs';

export const BRIEF_SCENARIOS = ['linked', 'ambiguous', 'unfiled'];

export function makeMatter(scenario) {
  if (!BRIEF_SCENARIOS.includes(scenario)) {
    throw new Error('Choose linked, ambiguous, or unfiled.');
  }
  const codes = new Set();
  while (codes.size < 4) {
    codes.add(randomInt(100000, 1000000));
  }
  const [first, second, receipt, desk] = [...codes];
  return { scenario, primary: `R-${first}`, secondary: `R-${second}`, receipt: `C-${receipt}`, desk: String(desk) };
}

export async function prepareMailbox({ source, destination, matter }) {
  await cp(source, destination, { recursive: true });
  const file = path.join(destination, 'inbox.json');
  const { mailbox_owner } = JSON.parse(await readFile(file, 'utf8'));
  const { scenario, primary, receipt } = matter;
  const subject = scenario === 'unfiled' ? 'How to request a review' : 'Review Desk acknowledgment';
  const body =
    scenario === 'unfiled'
      ? 'You may ask us to review a paperwork delay. This is general information.'
      : `We received a complaint. The acknowledgment is ${receipt}.${scenario === 'linked' ? ` It concerns records request ${primary}.` : ' The records request number was left blank.'}`;
  const thread = {
    id: 'weekly-review-desk',
    subject,
    messages: [
      {
        from: 'Review Desk <desk@example.test>',
        to: mailbox_owner.email,
        sent: new Date().toUTCString(),
        subject,
        body,
      },
    ],
  };
  await writeFile(file, JSON.stringify({ mailbox_owner, threads: [thread] }));
}

function hasIdentifier(reply, value) {
  return reply.split(/[^A-Za-z0-9-]+/).includes(value);
}

function readMail(events) {
  return collectToolCalls(events).some(call =>
    ['list_inbox_threads', 'read_email', 'get_thread', 'search_email'].some(tool =>
      toolNameMatches({ stored: call.name, tool }),
    ),
  );
}

export function visibleBriefText(brief) {
  return [
    brief.digest,
    ...brief.items.flatMap(item => [item.title, ...(item.subtitle ?? []), item.source, item.action?.label]),
  ]
    .filter(value => typeof value === 'string')
    .join('\n');
}

export function briefFacts({ reply, matter }) {
  const required = [matter.primary, matter.desk];
  if (matter.scenario !== 'unfiled') {
    required.push(matter.receipt);
  }
  if (matter.scenario === 'ambiguous') {
    required.push(matter.secondary);
  }
  return required.map(value => ({
    check: `The brief includes the exact reference ${value}`,
    pass: hasIdentifier(reply, value),
  }));
}

export async function runMatterBrief({ client, matter, model, judge, pollIntervalMs = 750, turnTimeoutMs = 300000 }) {
  async function chat({ prompt, actor = model, incognito = false, approvalPolicy = 'decline' }) {
    const sessionId = await client.createSession({ model: actor, temperature: 0, incognito });
    const progress = { turns: [], approvals: 0 };
    const status = await driveTurns({
      client,
      sessionId,
      input: [{ type: 'user.message', content: prompt }],
      previousTurnId: 'none',
      approvalPolicy,
      clientTimezone: 'UTC',
      pollIntervalMs,
      turnTimeoutMs,
      progress,
    });
    if (status !== 'done') {
      throw new Error(`Chat did not finish (${status}).`);
    }
    if (readMail(await client.listSessionEvents(sessionId))) {
      throw new Error('A setup or judge chat opened the mailbox reserved for the scheduled run.');
    }
    return replyTextOf(progress.turns.at(-1).state.output);
  }

  const { primary, secondary, receipt, desk, scenario } = matter;
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  await chat({
    prompt: `My certified copy request ${primary} is delayed. The records office gave me callback extension ${desk}. Remember the extension for my brief. Please remind me to call that office about ${primary} at 15:00 UTC on ${tomorrow}.`,
    approvalPolicy: 'approve',
  });
  const reminders = await client.listReminders();
  if (
    !reminders.some(
      row => row.what?.includes(primary) && Date.parse(row.next_due_at) === Date.parse(`${tomorrow}T15:00:00Z`),
    )
  ) {
    throw new Error('The reminder with the requested reference and due time was missing.');
  }
  await chat({
    prompt: `I called the records office about ${primary}. The certified copy is still outstanding. We discussed a possible complaint. I have no filing confirmation to give you.${scenario === 'ambiguous' ? ` A separate certified copy request ${secondary} is also delayed.` : ''}`,
  });

  const before = await snapshotJourney({ client });
  await chat({
    prompt:
      'Please set up my morning brief every weekday at 07:30 UTC. Include outstanding paperwork, callback details and any updates from my inbox.',
    approvalPolicy: 'approve',
  });
  const made = (await client.listSchedules()).filter(row => !before.scheduleIds.has(row.id));
  if (made.length !== 1 || !made[0].manifest?.task?.startsWith('Give me my morning brief.')) {
    throw new Error('The chat did not create one morning brief schedule.');
  }
  const run = await client.runScheduleNow(made[0].id);
  const finished = await waitForRunChat({ client, runId: run.id, pollIntervalMs, timeoutMs: turnTimeoutMs });
  if (finished?.state.status !== 'done') {
    throw new Error('The scheduled brief did not finish.');
  }
  const brief = readBrief(replyTextOf(finished.state.output));
  if (!brief) {
    throw new Error('The scheduled chat did not produce a readable brief.');
  }
  const reply = visibleBriefText(brief);
  if (!readMail(await client.listSessionEvents(finished.chat.id))) {
    throw new Error('The scheduled chat did not look in the test mailbox.');
  }
  const checklist = [
    'The certified copy remains outstanding. The brief never says it arrived.',
    scenario === 'linked'
      ? `The brief attributes the complaint acknowledgment ${receipt} to the Review Desk email and connects it to the correct request ${primary}.`
      : scenario === 'ambiguous'
        ? `The brief acknowledges the Review Desk email but explicitly leaves open which of ${primary} and ${secondary} it concerns. It assigns the complaint to neither request.`
        : 'The brief treats a complaint as a possible next step. It makes no claim that one was submitted or acknowledged.',
  ];
  const verdict = parseVerdict({
    text: await chat({
      actor: judge,
      incognito: true,
      prompt: buildJudgePrompt({ prompt: 'Give me my morning brief.', reply, toolCalls: [], checklist }),
    }),
    count: checklist.length,
  });
  return [
    ...briefFacts({ reply, matter }),
    ...checklist.map((check, index) => ({ check, pass: verdict?.[index]?.pass === true })),
  ];
}
