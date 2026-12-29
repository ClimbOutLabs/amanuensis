import { recordPersonText, type AgentCapability, type WebSearchTurnState } from '@truefoundry/trueforge-core/core';
import type { PersonalizationContext } from '../personalization/profile';

/** Root-only capability: subagent definitions deliberately receive no personal profile. */
export function personalizationContextCapability(input: {
  context: PersonalizationContext | (() => PersonalizationContext | undefined);
  /** The turn's lookup state: the profile is the person's own, so a link or address in it is theirs to use. */
  webSearch: WebSearchTurnState;
  /**
   * Person-authored profile fields recorded as person text. Excludes the model-generated
   * learned profile, whose content must not acquire trusted provenance.
   */
  personText?: string | null | undefined;
  /** A non-blank saved assistant identity from the default speaker, recorded as person text. */
  savedIdentityText?: string | null | undefined;
  /** DR-03: re-reads LP visibility before every iteration; the builder then re-renders from the getter. */
  refreshContext?: (() => Promise<void>) | undefined;
}): AgentCapability {
  const read = (): PersonalizationContext | undefined =>
    typeof input.context === 'function' ? input.context() : input.context;
  const personText = input.personText?.trim();
  if (personText) {
    recordPersonText({ provenance: input.webSearch.provenance, text: personText });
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
