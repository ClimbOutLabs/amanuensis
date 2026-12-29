import { BACKGROUND_NOT_WORK_SENTENCE } from '../../../src/personalization/backgroundFraming';

describe('BACKGROUND_NOT_WORK_SENTENCE', () => {
  it.each([
    'never work to start',
    'not a request',
    'latest message',
    'answers something you asked, take the answer and continue',
    'truly gives you nothing to do',
    'read together with this chat so far',
    'answer as conversation, without inventing work',
  ])('says "%s"', phrase => {
    expect(BACKGROUND_NOT_WORK_SENTENCE).toContain(phrase);
  });

  it('does not tell the assistant to state readiness or wait', () => {
    expect(BACKGROUND_NOT_WORK_SENTENCE).not.toMatch(/ready for/i);
    expect(BACKGROUND_NOT_WORK_SENTENCE).not.toMatch(/\bwait\b/i);
  });

  it('stays within the frozen memory-budget length', () => {
    expect(BACKGROUND_NOT_WORK_SENTENCE.length).toBe(435);
    expect(BACKGROUND_NOT_WORK_SENTENCE.length).toBeLessThanOrEqual(436);
  });

  it('does not name the assistant', () => {
    expect(BACKGROUND_NOT_WORK_SENTENCE).not.toMatch(/aman|mannie/i);
  });
});
