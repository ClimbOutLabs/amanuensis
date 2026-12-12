import { memoryCapability } from '../../../../src/runtime/memory/memoryCapability';
import { collect, DEFAULT_CONFIG, makeClient, makeExecution, makeLogger } from './memoryCapabilityTestKit';

// Every test starts on the same day, so no expected line depends on the date the suite runs.
beforeEach(() => {
  jest.useFakeTimers({
    now: new Date('2026-11-13T12:00:00.000Z'),
    doNotFake: ['setTimeout', 'clearTimeout', 'setImmediate', 'setInterval'],
  });
});

afterEach(() => {
  jest.useRealTimers();
});

const SHARED_FACT = {
  id: 'md:default:2026-08-14.md#0',
  occurred_start: '2026-08-14T00:00:00Z',
  text: 'The blue folder holds the lease.',
  metadata: { memory_kind: 'summary' },
};
const OWN_FACT = {
  id: 'md:default__persona_Zara:2026-08-14.md#0',
  occurred_start: '2026-08-14T00:00:00Z',
  text: 'Zara keeps the spare key.',
  metadata: { memory_kind: 'summary' },
};
const RAW_FACT = {
  id: 'md:default__persona_Zara:2026-08-15.md#0',
  occurred_start: '2026-08-15T00:00:00Z',
  text: 'Raw exchange text with the door code.',
  metadata: { memory_kind: 'raw' },
};

function makeCapability(plan: () => Promise<{ namespaces: readonly string[]; includeRaw: boolean }>) {
  const recall = jest.fn().mockResolvedValue({ ok: true, results: [SHARED_FACT, OWN_FACT, RAW_FACT] });
  const capability = memoryCapability({
    client: makeClient({ recall }),
    config: DEFAULT_CONFIG,
    logger: makeLogger(),
    sessionId: 's1',
    previousTurnId: null,
    revalidateReadPlan: plan,
  });
  const processor = capability.preLLMProcessors?.[0];
  const ephemeral = capability.preLLMEphemeralProcessors?.[0];
  if (processor === undefined || ephemeral === undefined) {
    throw new Error('expected preLLM and ephemeral processors');
  }
  return { processor, ephemeral };
}

function injectedText(ephemeral: ReturnType<typeof makeCapability>['ephemeral']): string {
  const result = ephemeral.processPreLLMEphemeral([{ role: 'user', content: 'hi' }], { modelSupportsVision: false });
  return result?.map(message => message.content).join('\n') ?? '';
}

describe('mid-turn memory revalidation (DR-03)', () => {
  it('drops a revoked namespace from later sends while keeping still-granted context', async () => {
    let namespaces: readonly string[] = ['default', 'default__persona_Zara'];
    const { processor, ephemeral } = makeCapability(async () => ({ namespaces, includeRaw: true }));
    const execution = makeExecution([{ role: 'user', content: 'what do you know' }]);

    await collect(processor.processPreLLM(execution));
    const before = injectedText(ephemeral);
    expect(before).toContain('The blue folder holds the lease.');
    expect(before).toContain('Zara keeps the spare key.');

    // The grant is revoked between iterations of the same turn.
    namespaces = ['default__persona_Zara'];
    await collect(processor.processPreLLM(execution));

    const after = injectedText(ephemeral);
    expect(after).not.toContain('The blue folder holds the lease.');
    expect(after).toContain('Zara keeps the spare key.');
  });

  it('drops raw exchanges when the destination is reclassified external mid-turn', async () => {
    let includeRaw = true;
    const { processor, ephemeral } = makeCapability(async () => ({
      namespaces: ['default', 'default__persona_Zara'],
      includeRaw,
    }));
    const execution = makeExecution([{ role: 'user', content: 'what do you know' }]);

    await collect(processor.processPreLLM(execution));
    expect(injectedText(ephemeral)).toContain('Raw exchange text with the door code.');

    includeRaw = false;
    await collect(processor.processPreLLM(execution));

    const after = injectedText(ephemeral);
    expect(after).not.toContain('Raw exchange text with the door code.');
    expect(after).toContain('Zara keeps the spare key.');
  });

  it('withholds the whole block when revalidation itself fails', async () => {
    let fail = false;
    const { processor, ephemeral } = makeCapability(async () => {
      if (fail) {
        throw new Error('store unavailable');
      }
      return { namespaces: ['default', 'default__persona_Zara'], includeRaw: true };
    });
    const execution = makeExecution([{ role: 'user', content: 'what do you know' }]);

    await collect(processor.processPreLLM(execution));
    expect(injectedText(ephemeral)).toContain('Zara keeps the spare key.');

    fail = true;
    await collect(processor.processPreLLM(execution));

    expect(injectedText(ephemeral)).toBe('');
  });
});
