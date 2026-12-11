import { TurnResourceResolver } from '@truefoundry/trueforge-core/agent-session';
import type { AgentCapability } from '@truefoundry/trueforge-core/core';
import type { WebSearchTurnState } from '@truefoundry/trueforge-core/core/permissions/webSearch';
import type { TurnCustom } from '../db/sessionCustom';
import {
  buildPersonalizationContext,
  rootIdentityNames,
  type PersonalizationContext,
  type PersonalizationProfile,
  type PersonalizationSpeaker,
} from '../personalization/profile';
import { personalizationContextCapability } from './personalizationContext';

export function personalizationCapabilitiesForTurn(input: {
  context: PersonalizationContext | undefined;
  isSubAgent: boolean;
  webSearch: WebSearchTurnState;
}): AgentCapability[] {
  const { context, webSearch } = input;
  if (!context || input.isSubAgent) {
    return [];
  }
  return [personalizationContextCapability({ context, webSearch })];
}

/**
 * Adds one immutable per-turn profile context to root agents only.
 *
 * The speaker is a resolved constructor value, decided once where both inputs
 * are known (a subclass that owns persona state passes `persona`; the base is
 * the default assistant). There is no projection hook to override, so a future
 * subclass cannot silently inherit a wrong speaker.
 */
export class PersonalizationTurnResourceResolver extends TurnResourceResolver<TurnCustom> {
  readonly #profile: PersonalizationProfile | undefined;
  readonly #speaker: PersonalizationSpeaker;
  readonly #includeLearnedProfile: boolean;
  #context: PersonalizationContext | undefined;
  #contextRendered = false;

  constructor(
    deps: ConstructorParameters<typeof TurnResourceResolver<TurnCustom>>[0],
    profile: PersonalizationProfile | undefined,
    options: { speaker: PersonalizationSpeaker; includeLearnedProfile?: boolean | undefined },
  ) {
    super(deps);
    this.#profile = profile;
    this.#speaker = options.speaker;
    this.#includeLearnedProfile = options.includeLearnedProfile ?? true;
  }

  /**
   * Renders the profile for this turn; undefined when no profile is configured.
   * Memoized: the profile is immutable for the turn, so repeated resolutions
   * (root plus any delegated turns) render it at most once.
   */
  protected personalizationContext(): PersonalizationContext | undefined {
    if (!this.#contextRendered) {
      this.#contextRendered = true;
      this.#context =
        this.#profile === undefined
          ? undefined
          : buildPersonalizationContext(this.#profile, {
              speaker: this.#speaker,
              includeLearnedProfile: this.#includeLearnedProfile,
            });
    }
    return this.#context;
  }

  override async resolveAgentDefinition(input: Parameters<TurnResourceResolver['resolveAgentDefinition']>[0]) {
    const resolved = await super.resolveAgentDefinition(input);
    // Sub-agent threads get no personalization at all, so skip the render:
    // resolving a delegation thread must not pay for a context it discards.
    if (input.agent_info !== undefined) {
      return resolved;
    }
    // Every root thread gets its identity, even with no profile yet; the names come from the profile.
    // Sub-agent threads are handled above, so the render here always serves the root thread.
    const personalizationCapabilities = personalizationCapabilitiesForTurn({
      context: this.personalizationContext(),
      isSubAgent: false,
      webSearch: this.webSearchTurn,
    });
    return {
      ...resolved,
      definition: { ...resolved.definition, identity: rootIdentityNames(this.#profile) },
      extraCapabilities: [...(resolved.extraCapabilities ?? []), ...personalizationCapabilities],
    };
  }
}
