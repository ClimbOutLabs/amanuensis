'use client';

import { useEffect, useRef, useState, type FC, type FormEvent } from 'react';

import { defaultAssistantIdentity } from '@truefoundry/trueforge-core/core/personas/assistantIdentity';
import { auiSettingsInputClass } from '../atoms/lib/inputClasses.js';
import { MemoryTabs } from '../atoms/memory/MemoryTabs.js';
import { Button } from '../atoms/primitives/Button.js';

import { assistantDisplayName } from '../utils/assistantName.js';
import {
  EMPTY_PERSONALIZATION_PROFILE,
  PersonalizationProvider,
  useAssistantDisplayName,
  usePersonalization,
  type PersonalizationApi,
  type PersonalizationProfile,
} from './PersonalizationContext.js';

type PersonalizationTab = 'yours' | 'assistant';

const PERSONALIZATION_TABS: ReadonlyArray<{ id: PersonalizationTab; label: string }> = [
  { id: 'yours', label: 'Your profile' },
  { id: 'assistant', label: 'Assistant profile' },
];

const IDENTITY_FIELD_LIMIT = 2_000;
const IDENTITY_TOTAL_LIMIT = 5_500;
const IDENTITY_FIELD_WARNING =
  'Identity still uses the previous name. Shorten Name to keep the default identity within 2,000 characters.';
const IDENTITY_TOTAL_WARNING =
  'Identity was not updated. Shorten Name or other profile text to stay within 5,500 characters.';

function trimmedLength(value: string | null | undefined): number {
  return value?.trim().length ?? 0;
}

function userAuthoredTotalExcludingIdentity(draft: PersonalizationProfile): number {
  return (
    trimmedLength(draft.assistant_name) +
    trimmedLength(draft.voice_guidance) +
    trimmedLength(draft.user_name) +
    trimmedLength(draft.address_as) +
    trimmedLength(draft.user_profile) +
    draft.pinned_preferences
      .map(preference => preference.trim())
      .filter(Boolean)
      .reduce((sum, preference) => sum + preference.length, 0)
  );
}

function reconciledCopy(
  draft: PersonalizationProfile,
  copiedDefault: string | null,
): { draft: PersonalizationProfile; copiedDefault: string | null; warning: string | null } {
  if (copiedDefault === null || draft.assistant_identity !== copiedDefault) {
    return { draft, copiedDefault: null, warning: null };
  }
  const nextDefault = defaultAssistantIdentity(draft.assistant_name);
  const fieldExceeded = nextDefault.length > IDENTITY_FIELD_LIMIT;
  const totalExceeded = userAuthoredTotalExcludingIdentity(draft) + nextDefault.length > IDENTITY_TOTAL_LIMIT;
  if (!fieldExceeded && !totalExceeded) {
    return {
      draft: draft.assistant_identity === nextDefault ? draft : { ...draft, assistant_identity: nextDefault },
      copiedDefault: nextDefault,
      warning: null,
    };
  }
  return {
    draft,
    copiedDefault,
    warning: fieldExceeded ? IDENTITY_FIELD_WARNING : IDENTITY_TOTAL_WARNING,
  };
}

export type PersonalizationPanelProps = {
  /** Optional for standalone use; Settings inherits the host provider. */
  api?: PersonalizationApi;
  onProfileChange?: (profile: PersonalizationProfile | null) => void;
};

const PersonalizationPanelContent: FC<Pick<PersonalizationPanelProps, 'onProfileChange'>> = ({ onProfileChange }) => {
  const assistant = useAssistantDisplayName();
  const { profile, loading, loadError, updateProfile, deleteProfile } = usePersonalization();
  const [draftState, setDraftState] = useState<{
    draft: PersonalizationProfile;
    copiedDefault: string | null;
    copyWarning: string | null;
  }>(() => ({
    draft: profile ?? EMPTY_PERSONALIZATION_PROFILE,
    copiedDefault: null,
    copyWarning: null,
  }));
  const { draft, copyWarning } = draftState;
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState<PersonalizationTab>('yours');
  const [feedback, setFeedback] = useState<{ tone: 'error' | 'success'; message: string } | null>(null);

  // Pinned preferences are plain strings on the wire, with no id of their own. React needs a key
  // that stays put while a row's text changes, so each row gets one here, assigned by position
  // and never derived from the text or the index — a text-derived key changes on every keystroke,
  // which remounts the row's <input> (a fresh DOM node) and drops focus mid-word.
  const nextPreferenceId = useRef(0);
  const [preferenceIds, setPreferenceIds] = useState<number[]>(() =>
    (profile ?? EMPTY_PERSONALIZATION_PROFILE).pinned_preferences.map(() => nextPreferenceId.current++),
  );

  // `onProfileChange` is a public prop and commonly supplied as an inline handler, which gets a
  // fresh identity on every render of the parent. Reading it through a ref kept current here
  // (rather than depending on it directly below) means the resync effect only re-runs when
  // `profile` itself changes — a callback-identity-only render must not regenerate the row ids
  // and remount every preference input mid-edit.
  const onProfileChangeRef = useRef(onProfileChange);
  onProfileChangeRef.current = onProfileChange;

  useEffect(() => {
    const nextProfile = profile ?? EMPTY_PERSONALIZATION_PROFILE;
    setDraftState({ draft: nextProfile, copiedDefault: null, copyWarning: null });
    setPreferenceIds(nextProfile.pinned_preferences.map(() => nextPreferenceId.current++));
    onProfileChangeRef.current?.(profile);
  }, [profile]);

  const applyDraft = (update: (current: PersonalizationProfile) => PersonalizationProfile) => {
    setDraftState(current => {
      const reconciled = reconciledCopy(update(current.draft), current.copiedDefault);
      return {
        draft: reconciled.draft,
        copiedDefault: reconciled.copiedDefault,
        copyWarning: reconciled.warning,
      };
    });
  };

  const updateDraft = (
    field: keyof Omit<PersonalizationProfile, 'pinned_preferences' | 'help_areas' | 'learning_enabled'>,
    value: string,
  ) => {
    applyDraft(current => ({ ...current, [field]: value.trim() === '' ? null : value }));
  };

  const defaultIdentity = defaultAssistantIdentity(draft.assistant_name);
  const defaultExceedsField = defaultIdentity.length > IDENTITY_FIELD_LIMIT;
  const defaultExceedsTotal = userAuthoredTotalExcludingIdentity(draft) + defaultIdentity.length > IDENTITY_TOTAL_LIMIT;
  const copyDisabled = defaultExceedsField || defaultExceedsTotal;

  const handleIdentityChange = (value: string) => {
    setDraftState(current => {
      const droppedCopy = current.copiedDefault !== null && value !== current.copiedDefault;
      return {
        draft: { ...current.draft, assistant_identity: value.trim() === '' ? null : value },
        copiedDefault: droppedCopy ? null : current.copiedDefault,
        copyWarning: droppedCopy ? null : current.copyWarning,
      };
    });
  };

  const copyDefaultIdentity = () => {
    if (copyDisabled) {
      return;
    }
    setDraftState(current => ({
      draft: { ...current.draft, assistant_identity: defaultIdentity },
      copiedDefault: defaultIdentity,
      copyWarning: null,
    }));
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const next = await updateProfile({
        ...draft,
        pinned_preferences: draft.pinned_preferences.map(item => item.trim()).filter(Boolean),
        learned_profile:
          draft.learned_profile !== null && draft.learned_profile.trim() !== '' ? draft.learned_profile : null,
      });
      setDraftState(current => ({ ...current, draft: next }));
      setFeedback({ tone: 'success', message: 'Personalization saved.' });
    } catch (error) {
      setFeedback({
        tone: 'error',
        message: error instanceof Error ? error.message : 'Could not save personalization.',
      });
    } finally {
      setSaving(false);
    }
  };

  // Clear all empties what this page shows. The learned profile and its switch live on
  // Settings > Memory > Learned profile, and the help areas come from the Tour; none of them is
  // visible here, so clearing this page keeps them. Only when nothing would be left is the whole
  // profile deleted (the host refuses an empty PUT; DELETE is how a profile goes away).
  const clear = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const kept: PersonalizationProfile = {
        ...EMPTY_PERSONALIZATION_PROFILE,
        help_areas: profile?.help_areas ?? [],
        learned_profile: profile?.learned_profile ?? null,
        ...(profile?.learning_enabled === undefined ? {} : { learning_enabled: profile.learning_enabled }),
      };
      let nextDraft: PersonalizationProfile;
      if (kept.help_areas.length > 0 || kept.learned_profile !== null || kept.learning_enabled === true) {
        nextDraft = await updateProfile(kept);
      } else {
        await deleteProfile();
        nextDraft = EMPTY_PERSONALIZATION_PROFILE;
      }
      setDraftState({ draft: nextDraft, copiedDefault: null, copyWarning: null });
      setFeedback({ tone: 'success', message: 'Personalization cleared.' });
    } catch (error) {
      setFeedback({
        tone: 'error',
        message: error instanceof Error ? error.message : 'Could not clear personalization.',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <h3 className="text-xl font-semibold tracking-tight text-text-primary">Personalization</h3>
      <p className="mt-1 text-sm text-text-secondary">
        Tell {assistant} who you are and how it should speak with you. Start with your name.
      </p>

      {loadError ? (
        <p
          className="mt-3 rounded-md border border-failure-bg/30 bg-failure-bg/10 px-3 py-2 text-sm text-failure-bg"
          role="alert"
        >
          {loadError}
        </p>
      ) : null}

      {/* The tab strip stays put above the scrolling form, as on the other Settings pages with sub-tabs. */}
      <div className="mt-4">
        <MemoryTabs
          ariaLabel="Personalization sections"
          tabs={PERSONALIZATION_TABS}
          activeTab={tab}
          onTabChange={setTab}
        />
      </div>

      <div className="mt-4 flex min-h-0 flex-1 flex-col">
        {loading ? (
          <p className="text-sm text-text-secondary" role="status">
            Loading personalization…
          </p>
        ) : (
          <form className="flex min-h-0 flex-1 flex-col" onSubmit={save}>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pb-4">
              {tab === 'yours' ? (
                <section
                  className="rounded-xl border border-border bg-card-bg p-4"
                  aria-labelledby="user-context-heading"
                >
                  <h4 id="user-context-heading" className="text-sm font-semibold text-text-primary">
                    About you
                  </h4>
                  <p className="mt-1 text-sm text-text-secondary">
                    {assistant} greets you by name and addresses you the way you ask. Everything here stays on this
                    computer.
                  </p>

                  <div className="mt-4 grid gap-4 md:grid-cols-2">
                    <div>
                      <label
                        htmlFor="personalization-user-name"
                        className="mb-1.5 block text-sm font-medium text-text-primary"
                      >
                        Your name
                      </label>
                      <input
                        id="personalization-user-name"
                        className={auiSettingsInputClass()}
                        autoComplete="name"
                        value={draft.user_name ?? ''}
                        onChange={event => updateDraft('user_name', event.target.value)}
                        placeholder="For example, Sam Rivera"
                      />
                      <p className="mt-1.5 text-xs leading-snug text-text-secondary">
                        The name {assistant} knows you by.
                      </p>
                    </div>
                    <div>
                      <label
                        htmlFor="personalization-address-as"
                        className="mb-1.5 block text-sm font-medium text-text-primary"
                      >
                        How {assistant} should address you
                      </label>
                      <input
                        id="personalization-address-as"
                        className={auiSettingsInputClass()}
                        value={draft.address_as ?? ''}
                        onChange={event => updateDraft('address_as', event.target.value)}
                        placeholder="For example, Sam, or Dr. Rivera"
                      />
                      <p className="mt-1.5 text-xs leading-snug text-text-secondary">
                        A first name, a title, or your pronouns. Leave it empty to be called by your name.
                      </p>
                    </div>
                  </div>

                  <div className="mt-4">
                    <label
                      htmlFor="personalization-user-profile"
                      className="mb-1.5 block text-sm font-medium text-text-primary"
                    >
                      More about you
                    </label>
                    <textarea
                      id="personalization-user-profile"
                      className={auiSettingsInputClass('min-h-24 resize-y')}
                      value={draft.user_profile ?? ''}
                      onChange={event => updateDraft('user_profile', event.target.value)}
                      placeholder="Where you live, what you work on, what you care about"
                    />
                  </div>

                  <fieldset className="mt-4 min-w-0 border-0 p-0">
                    <legend className="text-sm font-medium text-text-primary">Pinned preferences</legend>
                    <p className="mt-1 text-sm text-text-secondary">Key preferences, kept visible and easy to edit.</p>
                    <div className="mt-3 space-y-2">
                      {draft.pinned_preferences.map((preference, index) => (
                        <div className="flex flex-col gap-2 sm:flex-row" key={preferenceIds[index] ?? index}>
                          <input
                            className={auiSettingsInputClass()}
                            aria-label={`Pinned preference ${index + 1}`}
                            value={preference}
                            onChange={event => {
                              const nextValue = event.target.value;
                              applyDraft(current => ({
                                ...current,
                                pinned_preferences: current.pinned_preferences.map((item, itemIndex) =>
                                  itemIndex === index ? nextValue : item,
                                ),
                              }));
                            }}
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            className="sm:self-center"
                            aria-label={`Remove pinned preference ${index + 1}`}
                            onClick={() => {
                              applyDraft(current => ({
                                ...current,
                                pinned_preferences: current.pinned_preferences.filter(
                                  (_, itemIndex) => itemIndex !== index,
                                ),
                              }));
                              setPreferenceIds(current => current.filter((_, itemIndex) => itemIndex !== index));
                            }}
                          >
                            Remove
                          </Button>
                        </div>
                      ))}
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="small"
                      className="mt-3"
                      disabled={draft.pinned_preferences.length >= 12}
                      onClick={() => {
                        applyDraft(current => ({
                          ...current,
                          pinned_preferences: [...current.pinned_preferences, ''],
                        }));
                        setPreferenceIds(current => [...current, nextPreferenceId.current++]);
                      }}
                    >
                      + Add preference
                    </Button>
                  </fieldset>
                </section>
              ) : null}

              {tab === 'assistant' ? (
                <section
                  className="rounded-xl border border-border bg-card-bg p-4"
                  aria-labelledby="assistant-profile-heading"
                >
                  <h4 id="assistant-profile-heading" className="text-sm font-semibold text-text-primary">
                    Assistant profile
                  </h4>
                  <p className="mt-1 text-sm text-text-secondary">
                    Choose how {assistant} sees itself and speaks with you.
                  </p>

                  <div className="mt-4 grid gap-4 md:grid-cols-2">
                    <div>
                      <label
                        htmlFor="personalization-assistant-name"
                        className="mb-1.5 block text-sm font-medium text-text-primary"
                      >
                        Name
                      </label>
                      <input
                        id="personalization-assistant-name"
                        className={auiSettingsInputClass()}
                        value={draft.assistant_name ?? ''}
                        onChange={event => updateDraft('assistant_name', event.target.value)}
                        placeholder={assistantDisplayName(null)}
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="personalization-voice"
                        className="mb-1.5 block text-sm font-medium text-text-primary"
                      >
                        Voice guidance
                      </label>
                      <input
                        id="personalization-voice"
                        className={auiSettingsInputClass()}
                        value={draft.voice_guidance ?? ''}
                        onChange={event => updateDraft('voice_guidance', event.target.value)}
                        placeholder="Warm, direct, concise…"
                      />
                    </div>
                  </div>

                  <div className="mt-4">
                    <label
                      htmlFor="personalization-identity"
                      className="mb-1.5 block text-sm font-medium text-text-primary"
                    >
                      Identity
                    </label>
                    <textarea
                      id="personalization-identity"
                      className={auiSettingsInputClass('min-h-24 resize-y')}
                      value={draft.assistant_identity ?? ''}
                      onChange={event => handleIdentityChange(event.target.value)}
                      placeholder="How should the assistant act and sound?"
                      aria-describedby={
                        copyWarning
                          ? 'personalization-identity-help personalization-identity-warning'
                          : 'personalization-identity-help'
                      }
                    />
                    <p id="personalization-identity-help" className="mt-1 text-sm text-text-secondary">
                      {defaultExceedsField
                        ? 'The default identity exceeds the 2,000-character limit, so it cannot be copied.'
                        : defaultExceedsTotal
                          ? 'The default identity would exceed the 5,500-character total, so it cannot be copied.'
                          : 'Leave this empty to use the default identity.'}
                    </p>
                    {copyWarning ? (
                      <p
                        id="personalization-identity-warning"
                        role="status"
                        aria-live="polite"
                        className="mt-1 text-sm text-failure-bg"
                      >
                        {copyWarning}
                      </p>
                    ) : null}
                    <div className="mt-3" role="group" aria-labelledby="personalization-default-identity-label">
                      <p id="personalization-default-identity-label" className="text-sm font-medium text-text-primary">
                        Default identity
                      </p>
                      <div
                        role="region"
                        aria-labelledby="personalization-default-identity-label"
                        tabIndex={0}
                        className="mt-1 block max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-card-bg p-3 text-sm text-text-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring/50"
                      >
                        {defaultIdentity}
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="small"
                      className="mt-3"
                      disabled={copyDisabled}
                      onClick={copyDefaultIdentity}
                    >
                      Start from the default
                    </Button>
                  </div>
                </section>
              ) : null}
            </div>

            <div className="shrink-0 space-y-2 border-t border-border pt-3">
              {feedback ? (
                <p
                  className={feedback.tone === 'error' ? 'text-sm text-failure-bg' : 'text-sm text-success-bg'}
                  role="status"
                >
                  {feedback.message}
                </p>
              ) : null}

              <div
                className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"
                role="group"
                aria-label="Personalization actions"
              >
                <Button type="button" variant="ghost" onClick={() => void clear()} disabled={saving}>
                  Clear all
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving ? 'Saving…' : 'Save personalization'}
                </Button>
              </div>
            </div>
          </form>
        )}
      </div>
    </>
  );
};

/** Settings-native editor for the host-provided personalization profile. */
export const PersonalizationPanel: FC<PersonalizationPanelProps> = ({ api, onProfileChange }) => {
  if (api) {
    return (
      <PersonalizationProvider api={api}>
        <PersonalizationPanelContent onProfileChange={onProfileChange} />
      </PersonalizationProvider>
    );
  }
  return <PersonalizationPanelContent onProfileChange={onProfileChange} />;
};

export type { PersonalizationApi, PersonalizationProfile } from './PersonalizationContext.js';
