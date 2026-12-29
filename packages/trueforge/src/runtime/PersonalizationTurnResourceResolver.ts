import { TurnResourceResolver } from '@truefoundry/trueforge-core/agent-session';
import type { AgentCapability } from '@truefoundry/trueforge-core/core';
import type { WebSearchTurnState } from '@truefoundry/trueforge-core/core/permissions/webSearch';
import type { TurnCustom } from '../db/sessionCustom';
import {
  buildPersonalizationContext,
  personalizationPersonText,
  rootIdentityNames,
  type PersonalizationContext,
  type PersonalizationProfile,
  type PersonalizationSpeaker,
} from '../personalization/profile';
import { personalizationContextCapability } from './personalizationContext';

export function personalizationCapabilitiesForTurn(input: {
  context: PersonalizationContext | (() => PersonalizationContext | undefined) | undefined;
  isSubAgent: boolean;
  webSearch: WebSearchTurnState;
  refreshContext?: (() => Promise<void>) | undefined;
  personText?: string | null | undefined;
  savedIdentityText?: string | null | undefined;
}): AgentCapability[] {
  const resolved = typeof input.context === 'function' ? input.context() : input.context;
  if (input.isSubAgent || (resolved === undefined && input.refreshContext === undefined)) {
    return [];
  }
  return [
    personalizationContextCapability({
      context: input.context ?? (() => resolved),
      webSearch: input.webSearch,
      refreshContext: input.refreshContext,
      personText: input.personText,
      savedIdentityText: input.savedIdentityText,
    }),
  ];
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
  #includeLearnedProfile: boolean;
  readonly #refreshLearnedProfile: (() => Promise<boolean>) | undefined;
  readonly #contextByFlag = new Map<boolean, PersonalizationContext | undefined>();

  constructor(
    deps: ConstructorParameters<typeof TurnResourceResolver<TurnCustom>>[0],
    profile: PersonalizationProfile | undefined,
    options: {
      speaker: PersonalizationSpeaker;
      includeLearnedProfile?: boolean | undefined;
      refreshLearnedProfile?: (() => Promise<boolean>) | undefined;
    },
  ) {
    super(deps);
    this.#profile = profile;
    this.#speaker = options.speaker;
    this.#includeLearnedProfile = options.includeLearnedProfile ?? true;
    this.#refreshLearnedProfile = options.refreshLearnedProfile;
  }

  /**
   * Renders the profile for this turn; undefined when no profile is configured.
   * Memoized: the profile is immutable for the turn, so repeated resolutions
   * (root plus any delegated turns) render it at most once.
   */
  protected personalizationContext(): PersonalizationContext | undefined {
    const flag = this.#includeLearnedProfile;
    if (!this.#contextByFlag.has(flag)) {
      this.#contextByFlag.set(
        flag,
        this.#profile === undefined
          ? undefined
          : buildPersonalizationContext(this.#profile, { speaker: this.#speaker, includeLearnedProfile: flag }),
      );
    }
    return this.#contextByFlag.get(flag);
  }

  /** DR-03: re-reads LP visibility for the next iteration's assembled body. */
  async refreshLearnedProfileVisibility(): Promise<void> {
    if (this.#refreshLearnedProfile !== undefined) {
      this.#includeLearnedProfile = await this.#refreshLearnedProfile();
    }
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
    const savedIdentityText = this.#speaker === 'persona' ? null : (this.#profile?.assistant_identity?.trim() ?? null);
    const personText =
      this.#profile === undefined ? null : personalizationPersonText(this.#profile, { speaker: this.#speaker });
    const personalizationCapabilities =
      this.#refreshLearnedProfile === undefined
        ? personalizationCapabilitiesForTurn({
            context: this.personalizationContext(),
            isSubAgent: false,
            webSearch: this.webSearchTurn,
            personText,
            savedIdentityText,
          })
        : personalizationCapabilitiesForTurn({
            context: () => this.personalizationContext(),
            isSubAgent: false,
            webSearch: this.webSearchTurn,
            refreshContext: () => this.refreshLearnedProfileVisibility(),
            personText,
            savedIdentityText,
          });
    return {
      ...resolved,
      definition: { ...resolved.definition, identity: rootIdentityNames(this.#profile, this.#speaker) },
      extraCapabilities: [...(resolved.extraCapabilities ?? []), ...personalizationCapabilities],
    };
  }
}
