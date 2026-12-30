import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CARDS,
  HOME_TOPIC_IDS,
  homeSlotsFor,
  type TourCard,
} from '../../../trueforge-ui/src/components/tourPrompts.ts';

test('Home offers every catalog card except the six outside its visible slots', () => {
  const offered = new Set<TourCard>();
  for (const topic of [null, ...HOME_TOPIC_IDS]) {
    for (const email of [true, false]) {
      for (const calendar of [true, false]) {
        for (const sandbox of [true, false]) {
          for (const briefRun of [true, false]) {
            // The installed Home always has Maps.
            for (const slot of homeSlotsFor({
              topic,
              capabilities: { email, calendar, sandbox, maps: true },
              briefRun,
            })) {
              if (slot.kind === 'prompt') {
                offered.add(slot.card);
              }
            }
          }
        }
      }
    }
  }
  const absent = Object.entries(CARDS)
    .filter(([, card]) => !offered.has(card))
    .map(([key]) => key)
    .sort();
  assert.deepEqual(absent, ['company', 'explain', 'locals_know', 'neighborhood', 'steps', 'thanks']);
});
