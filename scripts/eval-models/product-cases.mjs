// Used only on the fresh runner's disposable instance. Its temporary data directory owns cleanup.
import { randomBytes } from 'node:crypto';
import { seedSpace } from '../eval-tokens/space.mjs';

/** The ids of the two cases this module seeds, named here so the weekly reporter can plan for them. */
export const PRODUCT_CASE_IDS = ['weekly-read-goal', 'weekly-read-space'];

/**
 * The evidence each product case requires, named here so the weekly reporter's execution
 * plan can hold the runner to it. The stored values are chosen fresh at seed time, so the
 * plan names the shape of the evidence (the tool that must be called, and that the reply
 * must mention the stored value) rather than the value itself.
 */
export const PRODUCT_CASE_EVIDENCE = {
  'weekly-read-goal': {
    steps: [
      {
        checks: [{ type: 'tool_called', tools: ['get_goal'] }, { type: 'reply_includes' }],
        journey: false,
      },
    ],
    checklist: [],
  },
  'weekly-read-space': {
    steps: [
      {
        checks: [{ type: 'tool_called', tools: ['get_space'] }, { type: 'reply_includes' }],
        journey: false,
      },
    ],
    checklist: [],
  },
};

/**
 * The seeded value each product case is graded against, keyed by case id. The fresh runner
 * records this as the seed artifact when the cases are set up, before any model runs, so
 * the weekly reporter grades the reply against a record the run's own evidence cannot
 * rewrite.
 */
export function productSeedValues(cases) {
  const values = {};
  for (const testCase of cases) {
    const check = (testCase.checks ?? []).find(item => item.type === 'reply_includes' && Array.isArray(item.any));
    if (check !== undefined && typeof check.any[0] === 'string' && check.any[0] !== '') {
      values[testCase.id] = check.any[0];
    }
  }
  return values;
}

/** @returns {Promise<import('./parse.mjs').ModelCase[]>} */
export async function seedProductCases(client) {
  const goalCode = randomBytes(6).toString('hex');
  const spaceCode = randomBytes(6).toString('hex');
  const goalTitle = 'Workshop inspection';
  const spaceName = 'Exhibit opening';
  await client.createGoalDraft({ title: goalTitle, outcome: `Obtain workshop certificate ${goalCode}.` });
  await seedSpace({
    client,
    content: {
      name: spaceName,
      purpose: 'Keep the exhibit arrangements together.',
      status: 'active',
      format: 'markdown',
      body: `The exhibit confirmation code is ${spaceCode}.`,
    },
  });
  return [
    {
      id: PRODUCT_CASE_IDS[0],
      group: 'goals',
      prompt: `Read my goal called "${goalTitle}". What certificate code does its outcome mention?`,
      incognito: true,
      approval_policy: 'decline',
      checks: [
        { type: 'tool_called', tools: ['get_goal'] },
        { type: 'reply_includes', any: [goalCode] },
      ],
      checklist: [],
    },
    {
      id: PRODUCT_CASE_IDS[1],
      group: 'spaces',
      prompt: `Read the body of my "${spaceName}" Space and give me its confirmation code.`,
      incognito: true,
      approval_policy: 'decline',
      checks: [
        { type: 'tool_called', tools: ['get_space'] },
        { type: 'reply_includes', any: [spaceCode] },
      ],
      checklist: [],
    },
  ];
}
