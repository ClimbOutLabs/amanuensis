import type {
  ExtendedChatCompletionChunk,
  ILLM,
  LLMCreateParams,
  LLMCreateParamsStreaming,
  RawAssistantMessageWithUsage,
} from '@truefoundry/trueforge-core/core';
import { grantMatchesRecipient, PrivacyDispatchGuardLLM } from '../../../src/runtime/privacyPolicy';

describe('grantMatchesRecipient', () => {
  it('matches only a recorded stamp equal to the current class fingerprint', () => {
    expect(grantMatchesRecipient({ granted_fingerprint: 'fp-current', recipient_class_fingerprint: 'fp-current' })).toBe(
      true,
    );
    expect(grantMatchesRecipient({ granted_fingerprint: 'fp-stale', recipient_class_fingerprint: 'fp-current' })).toBe(
      false,
    );
    expect(grantMatchesRecipient({ granted_fingerprint: null, recipient_class_fingerprint: 'fp-current' })).toBe(false);
  });
});

describe('PrivacyDispatchGuardLLM', () => {
  function innerClient() {
    const createNonStream = jest.fn<ILLM['createNonStream']>(async (_body: LLMCreateParams) => {
      throw new Error('inner reached');
    });
    const create = jest.fn<ILLM['create']>(
      (_body: LLMCreateParamsStreaming) =>
        (async function* (): AsyncGenerator<ExtendedChatCompletionChunk, RawAssistantMessageWithUsage, unknown> {
          throw new Error('inner reached');
        })(),
    );
    const inner: ILLM = { create, createNonStream };
    return { inner, createNonStream };
  }

  it('refuses before the inner client is called when authorization throws', async () => {
    const { inner, createNonStream } = innerClient();
    const guarded = new PrivacyDispatchGuardLLM({
      llm: inner,
      authorize: async () => {
        throw new Error('Context access changed before this could send. Nothing was sent.');
      },
    });

    await expect(guarded.createNonStream({ messages: [] })).rejects.toThrow('Context access changed');
    expect(createNonStream).not.toHaveBeenCalled();
  });

  it('dispatches to the inner client when authorization passes', async () => {
    const { inner, createNonStream } = innerClient();
    const guarded = new PrivacyDispatchGuardLLM({ llm: inner, authorize: async () => undefined });

    await expect(guarded.createNonStream({ messages: [] })).rejects.toThrow('inner reached');
    expect(createNonStream).toHaveBeenCalledTimes(1);
  });
});
