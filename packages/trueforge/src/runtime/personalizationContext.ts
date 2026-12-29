import { recordPersonText, type AgentCapability, type WebSearchTurnState } from '@truefoundry/trueforge-core/core';
import type { PersonalizationContext } from '../personalization/profile';

/** Root-only capability: subagent definitions deliberately receive no personal profile. */
export function personalizationContextCapability(input: {
  context: PersonalizationContext | (() => PersonalizationContext | undefined);
  /** The turn's lookup state: the profile is the person's own, so a link or address in it is theirs to use. */
  webSearch: WebSearchTurnState;
  /** A non-blank saved assistant identity from the default speaker, recorded as person text. */
  savedIdentityText?: string | null | undefined;
  /** DR-03: re-reads LP visibility before every iteration; the builder then re-renders from the getter. */
  refreshContext?: (() => Promise<void>) | undefined;
}): AgentCapability {
  const read = (): PersonalizationContext | undefined =>
    typeof input.context === 'function' ? input.context() : input.context;
  const initial = read();
  if (initial !== undefined) {
    recordPersonText({ provenance: input.webSearch.provenance, text: initial.injected_context });
  }
  const savedIdentity = input.savedIdentityText?.trim();
  if (savedIdentity) {
    recordPersonText({ provenance: input.webSearch.provenance, text: savedIdentity });
  }
  return {
    instructionBuilders: [
      builder => {
        const context = read();
        if (context !== undefined) {
          builder.addSection('personalization-context', context.injected_context, true);
        }
      },
    ],
    ...(input.refreshContext === undefined
      ? {}
      : {
          preLLMProcessors: [
            {
              async *processPreLLM() {
                await input.refreshContext?.();
                yield* [];
              },
            },
          ],
        }),
  };
}
