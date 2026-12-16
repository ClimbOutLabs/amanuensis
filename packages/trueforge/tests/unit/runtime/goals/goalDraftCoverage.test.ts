/**
 * Regression: a draft's plan must cover the goal's outcome. The chat tool and
 * the API both hand createDraft two independent lists, the criteria and the
 * steps, and a plan that names only some of the criteria leaves the rest
 * invisible to every later check, because checks record evidence against
 * steps only. The service is the one place both entry points share, so the
 * coverage guarantee lives there: a criterion no step represents is appended
 * as a step carrying that criterion.
 */
import { createGoalService, type GoalService } from '../../../../src/runtime/goals/goalService';
import { AGENT_ID, FakeAgentStore, FakeSkillStore, FIXED_NOW, ownerActor } from './fundraiserFixture';
import { InMemoryGoalStore } from './inMemoryGoalStore';

const CRITERIA = [
  'The application form is filled in for both people',
  'The identity documents are copied and current',
  'The fee receipt is in hand',
  'The appointment letters are printed',
  'The bank letter covers the full required window',
  'The insurance certificate names both people',
  'The address proof is dated within the window',
  'The translations cover every foreign document',
  'The photographs meet the size rules',
  'The household register extract is apostilled',
  'The income evidence covers the last full year',
  'The submission checklist is signed',
  'Copies of the whole package are kept',
];

function setup(): GoalService {
  const store = new InMemoryGoalStore(() => FIXED_NOW);
  return createGoalService({
    store,
    agentStore: new FakeAgentStore(),
    skillStore: new FakeSkillStore(),
    now: () => FIXED_NOW,
  });
}

function coveredCriteria(
  criteria: readonly string[],
  steps: readonly { description: string; acceptance_criteria: string }[],
): string[] {
  return criteria.filter(criterion =>
    steps.some(step => step.description === criterion || step.acceptance_criteria === criterion),
  );
}

describe('draft plan coverage', () => {
  it('appends a step for every criterion the given plan leaves out', async () => {
    const service = setup();
    const actor = ownerActor('persona-1');
    const { goal, steps } = await service.createDraft(actor, {
      agent_id: AGENT_ID,
      title: 'Paperwork submission',
      outcome: 'Both applications are submitted complete and on time.',
      success_criteria: CRITERIA,
      target_at: null,
      timezone: 'UTC',
      selected_sources: [],
      steps: [
        {
          description: 'Fill in the application form',
          acceptance_criteria: CRITERIA[0] ?? '',
          source_refs: [],
        },
      ],
    });

    expect(goal.success_criteria).toEqual(CRITERIA);
    // The step the caller composed is kept, first and unchanged.
    expect(steps[0]?.description).toBe('Fill in the application form');
    // Every criterion is carried by some step, so every criterion can gather
    // evidence and be confirmed later.
    expect(coveredCriteria(CRITERIA, steps)).toEqual(CRITERIA);
    expect(steps).toHaveLength(CRITERIA.length);
  });

  it('builds the whole plan from the criteria when no steps are given', async () => {
    const service = setup();
    const actor = ownerActor();
    const criteria = ['The venue is booked', 'The deposit is paid', 'The invitations are sent'];
    const { steps } = await service.createDraft(actor, {
      agent_id: AGENT_ID,
      title: 'Hall booking',
      outcome: 'The hall is booked and paid for.',
      success_criteria: criteria,
      target_at: null,
      timezone: 'UTC',
      selected_sources: [],
      steps: [],
    });
    expect(coveredCriteria(criteria, steps)).toEqual(criteria);
    expect(steps).toHaveLength(criteria.length);
  });

  it('adds nothing when the given plan already covers every criterion', async () => {
    const service = setup();
    const actor = ownerActor();
    const criteria = ['The venue is booked', 'The deposit is paid'];
    const { steps } = await service.createDraft(actor, {
      agent_id: AGENT_ID,
      title: 'Hall booking',
      outcome: 'The hall is booked and paid for.',
      success_criteria: criteria,
      target_at: null,
      timezone: 'UTC',
      selected_sources: [],
      steps: [
        { description: 'Book the venue', acceptance_criteria: 'The venue is booked', source_refs: [] },
        { description: 'Pay the deposit', acceptance_criteria: 'The deposit is paid', source_refs: [] },
      ],
    });
    expect(steps.map(step => step.description)).toEqual(['Book the venue', 'Pay the deposit']);
  });
});

describe('coverage matching', () => {
  async function draftSteps(
    criteria: readonly string[],
    given: readonly { description: string; acceptance_criteria: string }[],
  ): Promise<readonly { description: string; acceptance_criteria: string }[]> {
    const service = setup();
    const { steps } = await service.createDraft(ownerActor(), {
      agent_id: AGENT_ID,
      title: 'Coverage check',
      outcome: 'The thing is done.',
      success_criteria: criteria,
      target_at: null,
      timezone: 'UTC',
      selected_sources: [],
      steps: given.map(step => ({ ...step, source_refs: [] })),
    });
    return steps;
  }

  // Each pair below was covered by the old half-of-the-words rule, so the
  // criterion got no step of its own and stayed invisible to every check.
  // The step shares a verb, a neighbouring object, or part of the wording,
  // but it does not carry the criterion, so the criterion must be appended.
  const SWALLOWED: readonly { criterion: string; step: string }[] = [
    { criterion: 'The passport is renewed', step: 'Renew the library card' },
    { criterion: 'The license is renewed', step: 'Renew the passport' },
    { criterion: 'The venue is booked', step: 'Pay the venue deposit' },
    { criterion: 'Copies are filed with the office', step: 'File the tax forms at the office' },
    { criterion: 'The hall deposit is refunded in full', step: 'Pay the hall deposit' },
    { criterion: 'No fee is charged', step: 'Charge the fee' },
    { criterion: 'Ana signs the lease', step: 'Ben signs the lease' },
  ];
  for (const { criterion, step } of SWALLOWED) {
    it(`appends "${criterion}" when the only step is "${step}"`, async () => {
      const steps = await draftSteps([criterion], [{ description: step, acceptance_criteria: '' }]);
      expect(steps.map(candidate => candidate.description)).toEqual([step, criterion]);
    });
  }

  // Each pair below shares every fact-carrying word, so a word-membership
  // rule calls the criterion covered. The step states the opposite of the
  // criterion: the parties are swapped, the amount is negated, or the step
  // forbids what the criterion requires. The criterion must stay visible on
  // the plan, so it is appended as its own step.
  const REVERSED: readonly { criterion: string; step: string }[] = [
    { criterion: 'Nora pays Sam 50', step: 'Sam pays Nora 50' },
    { criterion: 'Pay 50', step: 'Pay -50' },
    { criterion: 'The fee is charged', step: 'Do not charge the fee' },
    // The minus sign of an amount survives in every spelling a person or a
    // model writes, not only the spaced one above: before the currency
    // symbol, after it, in brackets, and with a space after the sign. Each
    // step below states the negative of its criterion, so the criterion is
    // appended.
    { criterion: 'Keep the balance at $50', step: 'Keep the balance at -$50' },
    { criterion: 'Keep the balance at $50', step: 'Keep the balance at $-50' },
    { criterion: 'Pay 50', step: 'Pay (-50)' },
    { criterion: 'Pay 50', step: 'Pay - 50' },
    // The marker between the sign and the digits does not matter: a yen or
    // rupee symbol, or a letter code, leaves the sign binding the amount
    // exactly as a dollar sign does. Each step below states the negative of
    // its criterion, so the criterion is appended.
    { criterion: 'Keep the balance at ¥50', step: 'Keep the balance at -¥50' },
    { criterion: 'Pay ₹50', step: 'Pay -₹50' },
    { criterion: 'Pay CHF 50', step: 'Pay -CHF 50' },
  ];
  for (const { criterion, step } of REVERSED) {
    it(`appends "${criterion}" when the only step is "${step}"`, async () => {
      const steps = await draftSteps([criterion], [{ description: step, acceptance_criteria: '' }]);
      expect(steps.map(candidate => candidate.description)).toEqual([step, criterion]);
    });
  }

  // A hyphen inside a range joins two amounts; it is not the sign of the
  // second one, attached or spaced. A step naming a range does not carry a
  // criterion naming the negative of the range's end.
  const NOT_A_SIGN: readonly { criterion: string; step: string }[] = [
    { criterion: 'Pay -60', step: 'Pay 50-60' },
    { criterion: 'Pay -60', step: 'Pay 50 - 60' },
    // A range keeps its reading however many spaces surround its hyphen,
    // and a currency code on the range's end does not turn the hyphen into
    // a sign either.
    { criterion: 'Pay -60', step: 'Pay 50    -60' },
    { criterion: 'Pay -60', step: 'Pay 50 - CHF 60' },
  ];
  for (const { criterion, step } of NOT_A_SIGN) {
    it(`appends "${criterion}" when the only step is "${step}"`, async () => {
      const steps = await draftSteps([criterion], [{ description: step, acceptance_criteria: '' }]);
      expect(steps.map(candidate => candidate.description)).toEqual([step, criterion]);
    });
  }

  // The same negative amount in two different spellings is the same amount:
  // the step restates the criterion, so nothing is appended.
  const SAME_AMOUNT: readonly { criterion: string; step: string }[] = [
    { criterion: 'Keep the balance at -$50', step: 'Keep the balance at $-50' },
    { criterion: 'Pay -50', step: 'Pay - 50' },
    // The marker is part of the spelling, not of the amount: a negative
    // amount written with a letter code or a yen symbol is the same amount
    // as the plainly signed one, so the step carries the criterion.
    { criterion: 'Pay -50', step: 'Pay -CHF 50' },
    { criterion: 'Keep the balance at -¥50', step: 'Keep the balance at ¥-50' },
  ];
  for (const { criterion, step } of SAME_AMOUNT) {
    it(`keeps "${step}" as the carrier of "${criterion}"`, async () => {
      const steps = await draftSteps([criterion], [{ description: step, acceptance_criteria: '' }]);
      expect(steps.map(candidate => candidate.description)).toEqual([step]);
    });
  }

  // An amount is a complete value, not a bare number: its sign, its exact
  // amount and its currency are all part of it. Each step below names the
  // number 50 but states a different amount from its criterion, a negative
  // fifty dollars, fifty dollars and seventy five cents, and fifty euros,
  // so the criterion must be appended.
  const DIFFERENT_AMOUNTS: readonly { criterion: string; step: string }[] = [
    { criterion: 'Pay $50', step: 'Pay minus $50' },
    { criterion: 'Pay $50', step: 'Pay $50.75' },
    { criterion: 'Pay $50', step: 'Pay 50 euros' },
  ];
  for (const { criterion, step } of DIFFERENT_AMOUNTS) {
    it(`appends "${criterion}" when the only step is "${step}"`, async () => {
      const steps = await draftSteps([criterion], [{ description: step, acceptance_criteria: '' }]);
      expect(steps.map(candidate => candidate.description)).toEqual([step, criterion]);
    });
  }

  it('keeps a step of $50 as the carrier of a $50 criterion', async () => {
    const steps = await draftSteps(['Pay $50'], [{ description: 'Pay $50', acceptance_criteria: '' }]);
    expect(steps.map(candidate => candidate.description)).toEqual(['Pay $50']);
  });

  it('appends all three printing criteria when one step prints only the form', async () => {
    const criteria = ['The form is printed', 'The letters are printed', 'The photos are printed'];
    const steps = await draftSteps(criteria, [{ description: 'Print the form', acceptance_criteria: '' }]);
    // The letters and photos are different objects the step never names. The
    // form criterion names the same object and action as the step, but in
    // the opposite order, and word order is part of the match: a step that
    // cannot be read as restating the criterion leaves the criterion
    // appended, where the person can see it on the plan.
    expect(steps.map(step => step.description)).toEqual([
      'Print the form',
      'The form is printed',
      'The letters are printed',
      'The photos are printed',
    ]);
  });

  it('treats fees and fee as the same word, and paid and pay as the same word', async () => {
    const steps = await draftSteps(
      ['The fees are paid'],
      [{ description: 'The fee is paid', acceptance_criteria: '' }],
    );
    expect(steps.map(step => step.description)).toEqual(['The fee is paid']);
  });

  it('treats charged and charge as the same word', async () => {
    const steps = await draftSteps(
      ['The fee is charged'],
      [{ description: 'Fee charge recorded', acceptance_criteria: '' }],
    );
    expect(steps.map(step => step.description)).toEqual(['Fee charge recorded']);
  });

  // The sign of an amount binds in the word spellings too, not only in
  // "minus" with a space after it: the word "negative" states the negative
  // amount, and "minus" glued to the amount states it just as the spaced
  // word does. Each step below states the negative of its criterion, so the
  // criterion is appended.
  const SIGNED_WORDS: readonly { criterion: string; step: string }[] = [
    { criterion: 'Pay $50', step: 'Pay negative $50' },
    { criterion: 'Pay $50', step: 'Pay minus$50' },
  ];
  for (const { criterion, step } of SIGNED_WORDS) {
    it(`appends "${criterion}" when the only step is "${step}"`, async () => {
      const steps = await draftSteps([criterion], [{ description: step, acceptance_criteria: '' }]);
      expect(steps.map(candidate => candidate.description)).toEqual([step, criterion]);
    });
  }

  // A sign written with a non-ASCII dash folds as a sign, as the ASCII
  // hyphen already does: U+2212 MINUS SIGN and U+2013 EN DASH each state
  // the negative of the criterion, so the criterion is appended.
  const SIGNED_DASHES: readonly { criterion: string; step: string }[] = [
    { criterion: 'Pay 50', step: 'Pay −50' },
    { criterion: 'Pay 50', step: 'Pay –50' },
  ];
  for (const { criterion, step } of SIGNED_DASHES) {
    it(`appends "${criterion}" when the only step is "${step}"`, async () => {
      const steps = await draftSteps([criterion], [{ description: step, acceptance_criteria: '' }]);
      expect(steps.map(candidate => candidate.description)).toEqual([step, criterion]);
    });
  }

  // An amount written with no digit before the decimal point is worth its
  // fraction alone: "$.50", "-.50" and "-$.50" are fifty cents, so none of
  // them carries a $50 criterion, and a fifty cent criterion is carried by
  // "$.50" but not by "$50".
  const LEADING_DECIMAL: readonly { criterion: string; step: string }[] = [
    { criterion: 'Pay $50', step: 'Pay $.50' },
    { criterion: 'Pay $50', step: 'Pay -.50' },
    { criterion: 'Pay $50', step: 'Pay -$.50' },
    { criterion: 'Pay $.50', step: 'Pay $50' },
  ];
  for (const { criterion, step } of LEADING_DECIMAL) {
    it(`appends "${criterion}" when the only step is "${step}"`, async () => {
      const steps = await draftSteps([criterion], [{ description: step, acceptance_criteria: '' }]);
      expect(steps.map(candidate => candidate.description)).toEqual([step, criterion]);
    });
  }

  it('keeps a step of $.50 as the carrier of a $.50 criterion', async () => {
    const steps = await draftSteps(['Pay $.50'], [{ description: 'Pay $.50', acceptance_criteria: '' }]);
    expect(steps.map(candidate => candidate.description)).toEqual(['Pay $.50']);
  });

  // A decimal comma makes one amount: "50,75 euros" is fifty euros and
  // seventy five cents, a different amount from both "$50" and "50 euros",
  // so either criterion is appended, while a step restating the amount
  // exactly carries its criterion.
  const DECIMAL_COMMA: readonly { criterion: string; step: string }[] = [
    { criterion: 'Pay $50', step: 'Pay 50,75 euros' },
    { criterion: 'Pay 50 euros', step: 'Pay 50,75 euros' },
  ];
  for (const { criterion, step } of DECIMAL_COMMA) {
    it(`appends "${criterion}" when the only step is "${step}"`, async () => {
      const steps = await draftSteps([criterion], [{ description: step, acceptance_criteria: '' }]);
      expect(steps.map(candidate => candidate.description)).toEqual([step, criterion]);
    });
  }

  it('keeps a step of 50,75 euros as the carrier of a 50,75 euros criterion', async () => {
    const steps = await draftSteps(['Pay 50,75 euros'], [{ description: 'Pay 50,75 euros', acceptance_criteria: '' }]);
    expect(steps.map(candidate => candidate.description)).toEqual(['Pay 50,75 euros']);
  });

  // A qualified dollar currency is its own currency: "50 Canadian dollars"
  // is fifty Canadian dollars, not fifty US dollars, so it does not carry
  // a $50 criterion, while a step restating it exactly carries its own.
  it('appends "Pay $50" when the only step is "Pay 50 Canadian dollars"', async () => {
    const steps = await draftSteps(['Pay $50'], [{ description: 'Pay 50 Canadian dollars', acceptance_criteria: '' }]);
    expect(steps.map(candidate => candidate.description)).toEqual(['Pay 50 Canadian dollars', 'Pay $50']);
  });

  it('keeps a step of 50 Canadian dollars as the carrier of its own criterion', async () => {
    const steps = await draftSteps(
      ['Pay 50 Canadian dollars'],
      [{ description: 'Pay 50 Canadian dollars', acceptance_criteria: '' }],
    );
    expect(steps.map(candidate => candidate.description)).toEqual(['Pay 50 Canadian dollars']);
  });

  // An explicit currency identifier names the currency wherever it sits
  // in the amount spelling, ahead of a generic dollar symbol: a letter
  // code before or after the symbol, and a compound symbol, each state a
  // Canadian dollar amount, not a US dollar one, so none of them carries
  // a US dollar criterion.
  const EXPLICIT_CURRENCY: readonly { criterion: string; step: string }[] = [
    { criterion: 'Pay USD 50', step: 'Pay CAD $50' },
    { criterion: 'Pay USD 50', step: 'Pay $50 CAD' },
    { criterion: 'Pay USD 50', step: 'Pay CA$50' },
  ];
  for (const { criterion, step } of EXPLICIT_CURRENCY) {
    it(`appends "${criterion}" when the only step is "${step}"`, async () => {
      const steps = await draftSteps([criterion], [{ description: step, acceptance_criteria: '' }]);
      expect(steps.map(candidate => candidate.description)).toEqual([step, criterion]);
    });
  }

  // The same explicit identifier restated in another spelling is the same
  // currency: a trailing letter code and a compound symbol each carry the
  // criterion whose currency they name.
  const SAME_EXPLICIT_CURRENCY: readonly { criterion: string; step: string }[] = [
    { criterion: 'Pay CAD $50', step: 'Pay CAD $50' },
    { criterion: 'Pay USD 50', step: 'Pay $50 USD' },
    { criterion: 'Pay CAD 50', step: 'Pay CA$50' },
  ];
  for (const { criterion, step } of SAME_EXPLICIT_CURRENCY) {
    it(`keeps "${step}" as the carrier of "${criterion}"`, async () => {
      const steps = await draftSteps([criterion], [{ description: step, acceptance_criteria: '' }]);
      expect(steps.map(candidate => candidate.description)).toEqual([step]);
    });
  }

  // Two specific currency indications that name different currencies make
  // the amount's currency unsettled, on whichever side of the number they
  // sit and however each is spelled, even when one spelling outranked the
  // other before: a letter code does not discard a specific symbol, a
  // spelled name, or another code that contradicts it. Each step below
  // names two currencies at once, so it carries no cleanly named currency
  // and the criterion is appended.
  const CONFLICTING_CURRENCIES: readonly { criterion: string; step: string }[] = [
    { criterion: 'Pay USD 50', step: 'Pay USD 50 €' },
    { criterion: 'Pay USD 50', step: 'Pay €50 USD' },
    { criterion: 'Pay USD 50', step: 'Pay USD 50 euros' },
    { criterion: 'Pay EUR 50', step: 'Pay £50 EUR' },
    { criterion: 'Pay EUR 50', step: 'Pay EUR 50 pounds' },
    { criterion: 'Pay USD 50', step: 'Pay USD 50 £' },
    { criterion: 'Pay CAD 50', step: 'Pay CAD 50 euros' },
    { criterion: 'Pay USD 50', step: 'Pay CA$50 euros' },
  ];
  for (const { criterion, step } of CONFLICTING_CURRENCIES) {
    it(`appends "${criterion}" when the only step is "${step}"`, async () => {
      const steps = await draftSteps([criterion], [{ description: step, acceptance_criteria: '' }]);
      expect(steps.map(candidate => candidate.description)).toEqual([step, criterion]);
    });
  }

  // A second specific indication after the number still belongs to the
  // amount even when a first trailing marker already sits between it and
  // the number: "50 dollars EUR" names dollars and then a euro code, so
  // its currency is unsettled just like the indications before the number.
  // Each step below carries two different specific indications after the
  // number, in code and spelled forms, so it carries no cleanly named
  // currency and the criterion is appended.
  const SECOND_TRAILING_CONFLICT: readonly { criterion: string; step: string }[] = [
    { criterion: 'Pay USD 50', step: 'Pay 50 dollars EUR' },
    { criterion: 'Pay USD 50', step: 'Pay 50 dollars euros' },
    { criterion: 'Pay CAD 50', step: 'Pay 50 Canadian dollars USD' },
    { criterion: 'Pay EUR 50', step: 'Pay 50 euros USD' },
  ];
  for (const { criterion, step } of SECOND_TRAILING_CONFLICT) {
    it(`appends "${criterion}" when the only step is "${step}"`, async () => {
      const steps = await draftSteps([criterion], [{ description: step, acceptance_criteria: '' }]);
      expect(steps.map(candidate => candidate.description)).toEqual([step, criterion]);
    });
  }

  // A currency marker before the sign still belongs to the amount:
  // "CAD -$50" is a signed Canadian dollar amount, so it does not carry
  // a signed US dollar criterion, while the same signed Canadian amount
  // in another spelling carries its own criterion.
  it('appends "Pay -USD 50" when the only step is "Pay CAD -$50"', async () => {
    const steps = await draftSteps(['Pay -USD 50'], [{ description: 'Pay CAD -$50', acceptance_criteria: '' }]);
    expect(steps.map(candidate => candidate.description)).toEqual(['Pay CAD -$50', 'Pay -USD 50']);
  });

  it('keeps a step of CAD -$50 as the carrier of a -CAD 50 criterion', async () => {
    const steps = await draftSteps(['Pay -CAD 50'], [{ description: 'Pay CAD -$50', acceptance_criteria: '' }]);
    expect(steps.map(candidate => candidate.description)).toEqual(['Pay CAD -$50']);
  });

  // A currency indication beside an amount belongs to the amount even when
  // it sits outside the spellings the amount pattern itself captures: in
  // brackets after the number, or as a third marker on either side. Each
  // step below carries such an indication, and it names a currency that
  // contradicts or qualifies the amount, so the amount's currency is not
  // the criterion's and the criterion is appended.
  const BESIDE_THE_AMOUNT: readonly { criterion: string; step: string }[] = [
    { criterion: 'Pay USD 50', step: 'Pay $50 (CAD)' },
    { criterion: 'Pay USD 50', step: 'Pay 50 USD US$ €' },
    { criterion: 'Pay USD 50', step: 'Pay € US$ USD 50' },
  ];
  for (const { criterion, step } of BESIDE_THE_AMOUNT) {
    it(`appends "${criterion}" when the only step is "${step}"`, async () => {
      const steps = await draftSteps([criterion], [{ description: step, acceptance_criteria: '' }]);
      expect(steps.map(candidate => candidate.description)).toEqual([step, criterion]);
    });
  }

  // The same widening settles an amount whose bracketed indication agrees
  // with the criterion: the step restates the criterion's amount, so
  // nothing is appended.
  const BESIDE_AND_AGREEING: readonly { criterion: string; step: string }[] = [
    { criterion: 'Pay USD 50', step: 'Pay $50 (USD)' },
    { criterion: 'Pay CAD 50', step: 'Pay $50 (CAD)' },
  ];
  for (const { criterion, step } of BESIDE_AND_AGREEING) {
    it(`keeps "${step}" as the carrier of "${criterion}"`, async () => {
      const steps = await draftSteps([criterion], [{ description: step, acceptance_criteria: '' }]);
      expect(steps.map(candidate => candidate.description)).toEqual([step]);
    });
  }
});
