'use client';

import { useEffect, useRef, useState, type FC, type FormEvent } from 'react';

import { useDraftCatalog } from '@/atoms/draft/DraftCatalogProvider.js';
import { displayModelLabel } from '@/atoms/draft/DraftModelCatalogPanel.js';
import { auiSettingsInputClass } from '@/atoms/lib/inputClasses.js';
import { Button } from '@/atoms/primitives/Button.js';
import {
  EMPTY_PERSONA_DRAFT,
  usePersonas,
  type Persona,
  type PersonaApi,
  type PersonaContextAuthorization,
  type PersonaDisclosureExamples,
  type PersonaDraft,
} from '@/components/PersonaContext.js';
import { PersonaDisclosureDialog, type DisclosureExampleSection } from '@/components/PersonaDisclosureDialog.js';
import { Icon } from '@/icons/Icon.js';
import { getErrorMessage } from '@/utils/getErrorMessage.js';
import { isModelDesignatedPrivate } from '@/utils/modelPrivacy.js';
import { PersonaKnowledgeSection } from './PersonaKnowledge.js';

function toDraft(persona: Persona): PersonaDraft {
  return {
    display_name: persona.display_name,
    aliases: persona.aliases,
    instructions: persona.instructions,
    model_name: persona.model_name,
    mail_accounts: persona.mail_accounts,
    calendar_accounts: persona.calendar_accounts,
  };
}

/** Aliases are edited as one comma-separated line; the server owns uniqueness. */
function parseAliases(value: string): string[] {
  return value
    .split(',')
    .map(alias => alias.trim())
    .filter(alias => alias.length > 0);
}

/** Account limits are edited as one comma-separated line of addresses; an empty line means no limit. */
function parseAccountLimit(value: string): string[] | undefined {
  const accounts = parseAliases(value);
  return accounts.length === 0 ? undefined : accounts;
}

type PersonaFormProps = {
  draft: PersonaDraft;
  aliasesText: string;
  mailAccountsText: string;
  calendarAccountsText: string;
  busy: boolean;
  submitLabel: string;
  models: { name: string }[];
  onChange: (draft: PersonaDraft) => void;
  onAliasesTextChange: (value: string) => void;
  onMailAccountsTextChange: (value: string) => void;
  onCalendarAccountsTextChange: (value: string) => void;
  onSubmit: (event: FormEvent) => void;
  onCancel: () => void;
};

const PersonaForm: FC<PersonaFormProps> = ({
  draft,
  aliasesText,
  mailAccountsText,
  calendarAccountsText,
  busy,
  submitLabel,
  models,
  onChange,
  onAliasesTextChange,
  onMailAccountsTextChange,
  onCalendarAccountsTextChange,
  onSubmit,
  onCancel,
}) => {
  const modelNames =
    draft.model_name && !models.some(model => model.name === draft.model_name)
      ? [...models.map(model => model.name), draft.model_name]
      : models.map(model => model.name);

  return (
    <form className="space-y-3 border-t border-border p-3" onSubmit={onSubmit}>
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <label htmlFor="persona-display-name" className="mb-1.5 block text-sm font-medium text-text-primary">
            Name
          </label>
          <input
            id="persona-display-name"
            className={auiSettingsInputClass()}
            value={draft.display_name}
            placeholder="Zara"
            onChange={event => onChange({ ...draft, display_name: event.target.value })}
          />
          <p className="mt-1 text-xs text-text-secondary">Type “Zara, …” to talk to them for the rest of the chat.</p>
        </div>
        <div>
          <label htmlFor="persona-aliases" className="mb-1.5 block text-sm font-medium text-text-primary">
            Also answers to
          </label>
          <input
            id="persona-aliases"
            className={auiSettingsInputClass()}
            value={aliasesText}
            placeholder="Z, Zara Quinn"
            onChange={event => onAliasesTextChange(event.target.value)}
          />
          <p className="mt-1 text-xs text-text-secondary">Comma-separated. Each name must be unique.</p>
        </div>
      </div>

      <div>
        <label htmlFor="persona-model" className="mb-1.5 block text-sm font-medium text-text-primary">
          Model
        </label>
        <select
          id="persona-model"
          className={auiSettingsInputClass()}
          value={draft.model_name}
          onChange={event => onChange({ ...draft, model_name: event.target.value })}
        >
          <option value="">Select a model</option>
          {modelNames.map(name => (
            <option key={name} value={name}>
              {displayModelLabel(name)}
              {models.some(model => model.name === name) ? '' : ' (unavailable)'}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="persona-instructions" className="mb-1.5 block text-sm font-medium text-text-primary">
          Role
        </label>
        <textarea
          id="persona-instructions"
          className={auiSettingsInputClass()}
          rows={4}
          value={draft.instructions}
          placeholder="How this persona should answer."
          onChange={event => onChange({ ...draft, instructions: event.target.value })}
        />
        <p className="mt-1 text-xs text-text-secondary">
          Shapes how this persona answers. It cannot change your tools, approvals, or safety rules.
        </p>
      </div>

      <div>
        <label htmlFor="persona-mail-accounts" className="mb-1.5 block text-sm font-medium text-text-primary">
          Email accounts
        </label>
        <input
          id="persona-mail-accounts"
          className={auiSettingsInputClass()}
          value={mailAccountsText}
          placeholder="Every connected account"
          onChange={event => onMailAccountsTextChange(event.target.value)}
        />
        <p className="mt-1 text-xs text-text-secondary">
          Comma-separated addresses. This persona can only read and send from these accounts. Leave empty for every
          connected account.
        </p>
      </div>

      <div>
        <label htmlFor="persona-calendar-accounts" className="mb-1.5 block text-sm font-medium text-text-primary">
          Calendar accounts
        </label>
        <input
          id="persona-calendar-accounts"
          className={auiSettingsInputClass()}
          value={calendarAccountsText}
          placeholder="Every connected account"
          onChange={event => onCalendarAccountsTextChange(event.target.value)}
        />
        <p className="mt-1 text-xs text-text-secondary">
          Comma-separated addresses. This persona can only read and change these calendar accounts. Leave empty for
          every connected account.
        </p>
      </div>

      <div className="flex gap-2">
        <Button type="submit" disabled={busy || draft.model_name === ''}>
          {submitLabel}
        </Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
};

/** Both decisions unconfigured when the host does not carry them yet. */
function recordedAuthorization(persona: Persona): PersonaContextAuthorization {
  return (
    persona.context_authorization ?? {
      general_memory: { status: 'unconfigured', destination_fingerprint: null },
      learned_profile: { status: 'unconfigured', destination_fingerprint: null },
    }
  );
}

/** True when the catalog row for this model name is designated private (absent means external). */
function modelIsDesignatedPrivate(models: readonly object[], modelName: string): boolean {
  return models.some(model => 'name' in model && model.name === modelName && isModelDesignatedPrivate(model));
}

/**
 * The CTX-02 context-access card: two independent choices for one persona, saved
 * in one write against the same record the memory-sharing panel edits (CTX-05).
 * Viewing or leaving without saving writes nothing. Granting a source to an
 * external model first shows the disclosure dialog with actual examples.
 */
const PersonaContextCard: FC<{
  persona: Persona;
  models: readonly object[];
  getDisclosureExamples: PersonaContextCardDeps['getDisclosureExamples'];
  updateContextAuthorization: PersonaContextCardDeps['updateContextAuthorization'];
}> = ({ persona, models, getDisclosureExamples, updateContextAuthorization }) => {
  const recorded = recordedAuthorization(persona);
  const revision = persona.authorization_revision ?? 0;
  const [generalOn, setGeneralOn] = useState(recorded.general_memory.status === 'granted');
  const [learnedOn, setLearnedOn] = useState(recorded.learned_profile.status === 'granted');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialogExamples, setDialogExamples] = useState<PersonaDisclosureExamples | null>(null);
  // The model's current destination fingerprint, learned from the disclosure
  // examples. Undefined until loaded (or unsupported); null means the model
  // cannot be classified, so no recorded grant can match it.
  const [currentFingerprint, setCurrentFingerprint] = useState<string | null | undefined>(undefined);
  // Set when the server refused a save as external while the catalog flag
  // said private: the dialog opened from that refusal must use the server's
  // classification, never the catalog's.
  const [dialogServerExternal, setDialogServerExternal] = useState(false);
  // Which sources the open dialog is about, captured when it opens so a
  // fresher fingerprint arriving with the dialog fetch cannot empty it.
  const [dialogSectionFlags, setDialogSectionFlags] = useState<{ general: boolean; learned: boolean } | null>(null);
  const [dialogIncludeFlags, setDialogIncludeFlags] = useState<{
    general: boolean;
    learned: boolean;
    desiredGeneral: 'granted' | 'denied';
    desiredLearned: 'granted' | 'denied';
  } | null>(null);
  const fingerprintGeneration = useRef(0);

  // A saved write bumps the revision; the card then shows the recorded choices again.
  useEffect(() => {
    setGeneralOn(recorded.general_memory.status === 'granted');
    setLearnedOn(recorded.learned_profile.status === 'granted');
  }, [revision, recorded.general_memory.status, recorded.learned_profile.status]);

  // A grant confirmed for an earlier destination or classification is stale: the
  // choices look unchanged, but saving again re-confirms them for the current
  // model. Load the current fingerprint to tell the two apart.
  const anyRecordedGrant =
    recorded.general_memory.status === 'granted' || recorded.learned_profile.status === 'granted';
  const designatedPrivate = modelIsDesignatedPrivate(models, persona.model_name);
  const [focusEpoch, setFocusEpoch] = useState(0);
  useEffect(() => {
    const onFocus = () => setFocusEpoch(epoch => epoch + 1);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);
  useEffect(() => {
    if (!anyRecordedGrant || getDisclosureExamples === undefined) {
      return;
    }
    // A designation or destination change does not bump the persona revision,
    // so catalog changes and window refocus must retrigger the lookup; reset
    // first so the previous fingerprint never reads as current for the new
    // destination.
    setCurrentFingerprint(undefined);
    fingerprintGeneration.current += 1;
    const generation = fingerprintGeneration.current;
    let cancelled = false;
    void getDisclosureExamples(persona.id)
      .then(examples => {
        if (!cancelled && generation === fingerprintGeneration.current) {
          // Absent stays undefined (older host or failed lookup); only an
          // explicit null means the model cannot be classified.
          setCurrentFingerprint(examples.class_fingerprint);
        }
      })
      .catch(() => {
        if (!cancelled && generation === fingerprintGeneration.current) {
          setCurrentFingerprint(undefined);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [
    persona.id,
    persona.model_name,
    revision,
    anyRecordedGrant,
    getDisclosureExamples,
    designatedPrivate,
    models,
    focusEpoch,
  ]);

  const bothDecided =
    recorded.general_memory.status !== 'unconfigured' && recorded.learned_profile.status !== 'unconfigured';
  const desiredGeneral = generalOn ? 'granted' : 'denied';
  const desiredLearned = learnedOn ? 'granted' : 'denied';
  const staleGeneral =
    desiredGeneral === 'granted' &&
    recorded.general_memory.status === 'granted' &&
    typeof currentFingerprint === 'string' &&
    recorded.general_memory.destination_fingerprint !== currentFingerprint;
  const staleLearned =
    desiredLearned === 'granted' &&
    recorded.learned_profile.status === 'granted' &&
    typeof currentFingerprint === 'string' &&
    recorded.learned_profile.destination_fingerprint !== currentFingerprint;
  const modelUnverifiable =
    currentFingerprint === null && (anyRecordedGrant || desiredGeneral === 'granted' || desiredLearned === 'granted');
  // An unknown current fingerprint (the examples fetch failed or the host does
  // not carry it) must not read as fresh. A recorded grant might be stale, so
  // saving stays available and the server decides what confirmation is needed.
  const unknownStaleGeneral =
    desiredGeneral === 'granted' && recorded.general_memory.status === 'granted' && currentFingerprint === undefined;
  const unknownStaleLearned =
    desiredLearned === 'granted' && recorded.learned_profile.status === 'granted' && currentFingerprint === undefined;
  const unchanged =
    bothDecided &&
    desiredGeneral === recorded.general_memory.status &&
    desiredLearned === recorded.learned_profile.status &&
    !staleGeneral &&
    !staleLearned &&
    !unknownStaleGeneral &&
    !unknownStaleLearned;
  // A save sends only what it is about: decisions the owner changed, plus
  // unchanged stale grants when the save is not a pure revocation. A pure
  // revocation therefore never waits on the other source's disclosure
  // (CTX-04), while a first decision for the other source re-confirms a
  // stale grant in the same save instead of leaving the symptom for later.
  const changedGeneral = desiredGeneral !== recorded.general_memory.status;
  const changedLearned = desiredLearned !== recorded.learned_profile.status;
  const anyStatusChanged = changedGeneral || changedLearned;
  const allChangesAreRevocations =
    anyStatusChanged &&
    (!changedGeneral || (recorded.general_memory.status === 'granted' && desiredGeneral === 'denied')) &&
    (!changedLearned || (recorded.learned_profile.status === 'granted' && desiredLearned === 'denied'));
  const includeGeneral =
    changedGeneral ||
    (!allChangesAreRevocations && desiredGeneral === 'granted' && (staleGeneral || unknownStaleGeneral));
  const includeLearned =
    changedLearned ||
    (!allChangesAreRevocations && desiredLearned === 'granted' && (staleLearned || unknownStaleLearned));
  const includedNeedsDisclosure =
    (includeGeneral &&
      desiredGeneral === 'granted' &&
      (recorded.general_memory.status !== 'granted' || staleGeneral || unknownStaleGeneral)) ||
    (includeLearned &&
      desiredLearned === 'granted' &&
      (recorded.learned_profile.status !== 'granted' || staleLearned || unknownStaleLearned));
  // A known-unclassifiable model cannot be confirmed into a grant, so no
  // disclosure dialog opens for it; the save is refused with guidance instead.
  const newExternalGrant = !designatedPrivate && currentFingerprint !== null && includedNeedsDisclosure;

  const openDisclosureDialog = (examples: PersonaDisclosureExamples, serverExternal: boolean) => {
    setDialogIncludeFlags({
      general: includeGeneral,
      learned: includeLearned,
      desiredGeneral,
      desiredLearned,
    });
    setDialogSectionFlags({
      general:
        includeGeneral &&
        desiredGeneral === 'granted' &&
        (recorded.general_memory.status !== 'granted' || staleGeneral || unknownStaleGeneral),
      learned:
        includeLearned &&
        desiredLearned === 'granted' &&
        (recorded.learned_profile.status !== 'granted' || staleLearned || unknownStaleLearned),
    });
    setDialogServerExternal(serverExternal);
    setDialogExamples(examples);
  };
  const closeDisclosureDialog = () => {
    setDialogServerExternal(false);
    setDialogSectionFlags(null);
    setDialogIncludeFlags(null);
    setDialogExamples(null);
  };

  const writeDecisions = (confirmed: boolean, disclosureRevision?: string) => {
    if (updateContextAuthorization === undefined) {
      setError('This server does not support persona context choices. Update Aman, then try again.');
      return;
    }
    setBusy(true);
    setError(null);
    const includeGeneralForWrite =
      confirmed && dialogIncludeFlags !== null ? dialogIncludeFlags.general : includeGeneral;
    const includeLearnedForWrite =
      confirmed && dialogIncludeFlags !== null ? dialogIncludeFlags.learned : includeLearned;
    const desiredGeneralForWrite =
      confirmed && dialogIncludeFlags !== null ? dialogIncludeFlags.desiredGeneral : desiredGeneral;
    const desiredLearnedForWrite =
      confirmed && dialogIncludeFlags !== null ? dialogIncludeFlags.desiredLearned : desiredLearned;
    return updateContextAuthorization(persona.id, {
      ...(includeGeneralForWrite ? { general_memory: desiredGeneralForWrite } : {}),
      ...(includeLearnedForWrite ? { learned_profile: desiredLearnedForWrite } : {}),
      ...(confirmed ? { confirmed: true } : {}),
      ...(disclosureRevision === undefined ? {} : { disclosure_revision: disclosureRevision }),
      expected_authorization_revision: revision,
    })
      .then(() => closeDisclosureDialog())
      .catch((caught: unknown) => {
        const message = getErrorMessage(caught, 'Could not save these choices. Review the card, then save again.');
        // The server classified the model differently than the catalog flag
        // this card reads. Its refusal names the disclosure review, so load
        // the examples and open the dialog instead of dead-ending on the error.
        const disclosureRequired =
          (typeof caught === 'object' &&
            caught !== null &&
            'code' in caught &&
            Reflect.get(caught, 'code') === 'disclosure_required') ||
          message.includes('review the examples on the context access card');
        if (!confirmed && getDisclosureExamples !== undefined && disclosureRequired) {
          fingerprintGeneration.current += 1;
          const generation = fingerprintGeneration.current;
          void getDisclosureExamples(persona.id)
            .then(examples => {
              if (generation === fingerprintGeneration.current) {
                setCurrentFingerprint(examples.class_fingerprint);
                if (examples.class_fingerprint === null) {
                  setError(message);
                  return;
                }
                openDisclosureDialog(examples, true);
              }
            })
            .catch(() => setError(message));
          return;
        }
        if (message.includes('changed since they were shown')) {
          // A conflict: the provider reloads the persona, so close the dialog
          // (its examples and revision are stale) and show the reason here.
          closeDisclosureDialog();
        }
        if (
          typeof caught === 'object' &&
          caught !== null &&
          'code' in caught &&
          Reflect.get(caught, 'code') === 'model_unverifiable'
        ) {
          // The model cannot be verified, so this dialog cannot succeed.
          // Close it and show the reason on the card.
          closeDisclosureDialog();
        }
        setError(message);
      })
      .finally(() => setBusy(false));
  };

  const save = () => {
    if (!newExternalGrant) {
      writeDecisions(false);
      return;
    }
    if (getDisclosureExamples === undefined) {
      // No disclosure endpoint on this host. Let the server decide the
      // write (private restamps and revocations still work; an external
      // grant is refused there with its reason shown).
      writeDecisions(false);
      return;
    }
    setBusy(true);
    setError(null);
    fingerprintGeneration.current += 1;
    const generation = fingerprintGeneration.current;
    void getDisclosureExamples(persona.id)
      .then(async examples => {
        if (generation !== fingerprintGeneration.current) {
          // A newer lookup superseded this click. Let the server decide the
          // write instead of silently dropping the save.
          await writeDecisions(false);
          return;
        }
        setCurrentFingerprint(examples.class_fingerprint);
        if (examples.class_fingerprint === null) {
          setError('The model for this persona could not be verified. Choose the model again with Edit.');
          return;
        }
        // The fresh fingerprint already matches every included grant, so
        // there is nothing to confirm.
        const freshFingerprint = examples.class_fingerprint;
        if (
          freshFingerprint !== undefined &&
          (!includeGeneral ||
            desiredGeneral !== 'granted' ||
            (recorded.general_memory.status === 'granted' &&
              recorded.general_memory.destination_fingerprint === freshFingerprint)) &&
          (!includeLearned ||
            desiredLearned !== 'granted' ||
            (recorded.learned_profile.status === 'granted' &&
              recorded.learned_profile.destination_fingerprint === freshFingerprint)) &&
          (!includeGeneral || desiredGeneral !== 'granted' || recorded.general_memory.status === 'granted') &&
          (!includeLearned || desiredLearned !== 'granted' || recorded.learned_profile.status === 'granted')
        ) {
          // Nothing needs re-confirmation. A bundled changed decision (for
          // example a revocation) still writes; the server decides the rest.
          if (anyStatusChanged) {
            await writeDecisions(false);
          }
          return;
        }
        openDisclosureDialog(examples, false);
      })
      .catch((caught: unknown) =>
        setError(getErrorMessage(caught, 'The examples for this choice could not be loaded. Try again.')),
      )
      .finally(() => setBusy(false));
  };

  const showGeneralSection =
    dialogSectionFlags !== null
      ? dialogSectionFlags.general
      : includeGeneral &&
        desiredGeneral === 'granted' &&
        (recorded.general_memory.status !== 'granted' || staleGeneral || unknownStaleGeneral);
  const showLearnedSection =
    dialogSectionFlags !== null
      ? dialogSectionFlags.learned
      : includeLearned &&
        desiredLearned === 'granted' &&
        (recorded.learned_profile.status !== 'granted' || staleLearned || unknownStaleLearned);
  const dialogSections: DisclosureExampleSection[] =
    dialogExamples === null
      ? []
      : [
          ...(showGeneralSection
            ? [{ heading: 'General Memory — your shared notes', examples: dialogExamples.general_memory }]
            : []),
          ...(showLearnedSection
            ? [
                {
                  heading: 'Learned Profile — what Aman has learned about you',
                  examples: dialogExamples.learned_profile,
                },
              ]
            : []),
        ];

  return (
    <div className="rounded-lg border border-border bg-secondary-bg/30 p-3">
      <h6 className="text-sm font-medium text-text-primary">What {persona.display_name} can read</h6>
      <p className="mt-0.5 text-sm text-text-secondary">
        {designatedPrivate
          ? `${displayModelLabel(persona.model_name)} is marked private by you. It is not a verified guarantee.`
          : `${displayModelLabel(persona.model_name)} is an external model. It is not marked private. It can receive what you share with it.`}
      </p>
      {!bothDecided ? (
        <p className="mt-2 text-sm text-text-secondary">
          Not decided yet. {persona.display_name} cannot answer until you save a choice for both sources. Saving with
          both boxes off records “no” for both.
        </p>
      ) : null}
      {staleGeneral || staleLearned ? (
        <p className="mt-2 text-sm text-text-secondary">
          The model destination or its private marking changed since you allowed this. Save again to confirm it for the
          current model.
        </p>
      ) : null}
      {modelUnverifiable ? (
        <p className="mt-2 text-sm text-text-secondary">
          The model for {persona.display_name} could not be verified. Choose the model again with Edit. You can still
          turn a choice off and save.
        </p>
      ) : null}
      <div className="mt-3 space-y-2">
        <label className="flex cursor-pointer items-start gap-2 text-sm text-text-primary">
          <input
            type="checkbox"
            className="mt-0.5 size-4 shrink-0 cursor-pointer accent-primary-button-bg"
            checked={generalOn}
            disabled={busy}
            onChange={event => setGeneralOn(event.target.checked)}
            aria-label={`Let ${persona.display_name} read General Memory`}
          />
          <span>
            General Memory
            <span className="block text-text-secondary">Your shared notes with Aman.</span>
          </span>
        </label>
        <label className="flex cursor-pointer items-start gap-2 text-sm text-text-primary">
          <input
            type="checkbox"
            className="mt-0.5 size-4 shrink-0 cursor-pointer accent-primary-button-bg"
            checked={learnedOn}
            disabled={busy}
            onChange={event => setLearnedOn(event.target.checked)}
            aria-label={`Let ${persona.display_name} use the Learned Profile`}
          />
          <span>
            Learned Profile
            <span className="block text-text-secondary">What Aman has learned about you.</span>
          </span>
        </label>
      </div>
      <p className="mt-2 text-xs text-text-secondary">
        Turning a source off stops future use. It cannot take back what was already shared.
      </p>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-failure-bg">
          {error}
        </p>
      ) : null}
      <div className="mt-3 flex justify-end">
        <Button type="button" variant="secondary" size="small" disabled={busy || unchanged} onClick={save}>
          Save choices
        </Button>
      </div>
      <PersonaDisclosureDialog
        open={dialogExamples !== null}
        title={`Let ${persona.display_name} use this?`}
        modelLabel={displayModelLabel(persona.model_name)}
        modelDesignatedPrivate={dialogServerExternal ? false : designatedPrivate}
        sections={dialogSections}
        confirmLabel="Allow and save"
        busy={busy}
        onConfirm={() => {
          if (dialogExamples !== null) {
            writeDecisions(true, dialogExamples.disclosure_revision);
          }
        }}
        onCancel={() => closeDisclosureDialog()}
      />
    </div>
  );
};

type PersonaContextCardDeps = {
  getDisclosureExamples: PersonaApi['getPersonaDisclosureExamples'];
  updateContextAuthorization: PersonaApi['updatePersonaContextAuthorization'];
};

/**
 * Personas are edited here rather than written into prompt text, so the model
 * a persona answers on is a real, inspectable assignment and not something
 * buried in an instruction.
 */
const PersonaSettings = () => {
  const {
    personas,
    loading,
    loadError,
    createPersona,
    updatePersona,
    deletePersona,
    getPersonaDisclosureExamples,
    updatePersonaContextAuthorization,
  } = usePersonas();
  const { models, ensureLoaded } = useDraftCatalog();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<PersonaDraft>(EMPTY_PERSONA_DRAFT);
  const [aliasesText, setAliasesText] = useState('');
  const [mailAccountsText, setMailAccountsText] = useState('');
  const [calendarAccountsText, setCalendarAccountsText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [knowledgeOpenId, setKnowledgeOpenId] = useState<string | null>(null);
  const putRecoveryGeneration = useRef(0);
  // PRIV-05: a private-to-external model change waits here until the user confirms the dialog.
  const [pendingExternalMove, setPendingExternalMove] = useState<{
    persona: Persona;
    payload: PersonaDraft;
    examples: PersonaDisclosureExamples;
  } | null>(null);

  useEffect(() => {
    ensureLoaded();
  }, [ensureLoaded]);

  const closeForm = () => {
    setAdding(false);
    setEditingId(null);
    setDraft(EMPTY_PERSONA_DRAFT);
    setAliasesText('');
    setMailAccountsText('');
    setCalendarAccountsText('');
    setError(null);
  };

  const openAdd = () => {
    setEditingId(null);
    setAdding(true);
    setDraft({ ...EMPTY_PERSONA_DRAFT, model_name: models[0]?.name ?? '' });
    setAliasesText('');
    setMailAccountsText('');
    setCalendarAccountsText('');
    setError(null);
  };

  useEffect(() => {
    const firstModel = models[0];
    if (!adding || draft.model_name !== '' || firstModel === undefined) {
      return;
    }
    setDraft(current => (current.model_name === '' ? { ...current, model_name: firstModel.name } : current));
  }, [adding, draft.model_name, models]);

  const openEdit = (persona: Persona) => {
    setAdding(false);
    setEditingId(persona.id);
    setDraft(toDraft(persona));
    setAliasesText(persona.aliases.join(', '));
    setMailAccountsText((persona.mail_accounts ?? []).join(', '));
    setCalendarAccountsText((persona.calendar_accounts ?? []).join(', '));
    setError(null);
  };

  const doSubmit = (payload: PersonaDraft, confirmContextDisclosure: boolean, contextDisclosureRevision?: string) => {
    setBusy(true);
    setError(null);
    void (
      editingId === null
        ? createPersona(payload)
        : confirmContextDisclosure
          ? updatePersona(editingId, payload, {
              confirmContextDisclosure: true,
              ...(contextDisclosureRevision === undefined ? {} : { contextDisclosureRevision }),
            })
          : updatePersona(editingId, payload)
    )
      .then(() => {
        setPendingExternalMove(null);
        closeForm();
      })
      .catch((caught: unknown) => {
        const message = getErrorMessage(caught, 'Could not save persona.');
        if (message.includes('changed since they were shown')) {
          // The reviewed examples are stale: close the dialog so the next
          // attempt refetches them instead of repeating the same revision.
          setPendingExternalMove(null);
          setError(message);
          return;
        }
        if (
          message.includes('moving from a private model to an external one') &&
          editingId !== null &&
          getPersonaDisclosureExamples !== undefined
        ) {
          // The server classified the move private-to-external even though
          // the catalog flag did not predict it. Load the examples for the
          // proposed model and open the disclosure dialog now.
          const editing = personas.find(persona => persona.id === editingId);
          if (editing !== undefined) {
            putRecoveryGeneration.current += 1;
            const generation = putRecoveryGeneration.current;
            void getPersonaDisclosureExamples(editing.id, undefined, payload.model_name)
              .then(examples => {
                if (generation === putRecoveryGeneration.current) {
                  setPendingExternalMove({ persona: editing, payload, examples });
                }
              })
              .catch(() => setError(message))
              .finally(() => setBusy(false));
            return;
          }
        }
        setError(message);
      })
      .finally(() => setBusy(false));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const payload: PersonaDraft = {
      ...draft,
      aliases: parseAliases(aliasesText),
      mail_accounts: parseAccountLimit(mailAccountsText),
      calendar_accounts: parseAccountLimit(calendarAccountsText),
    };
    const editing = editingId === null ? undefined : personas.find(persona => persona.id === editingId);
    const privateToExternal =
      editing !== undefined &&
      payload.model_name !== editing.model_name &&
      modelIsDesignatedPrivate(models, editing.model_name) &&
      !modelIsDesignatedPrivate(models, payload.model_name);
    if (!privateToExternal || editing === undefined) {
      doSubmit(payload, false);
      return;
    }
    if (getPersonaDisclosureExamples === undefined) {
      setError('The examples for this change could not be loaded. Check your connection, then try again.');
      return;
    }
    setBusy(true);
    setError(null);
    void getPersonaDisclosureExamples(editing.id, undefined, payload.model_name)
      .then(examples => setPendingExternalMove({ persona: editing, payload, examples }))
      .catch((caught: unknown) =>
        setError(getErrorMessage(caught, 'The examples for this change could not be loaded. Try again.')),
      )
      .finally(() => setBusy(false));
  };

  const remove = (persona: Persona) => {
    setBusy(true);
    setError(null);
    void deletePersona(persona.id)
      .catch((caught: unknown) => setError(getErrorMessage(caught, 'Could not delete persona.')))
      .finally(() => setBusy(false));
  };

  return (
    <section aria-labelledby="personas-heading">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div id="personas-heading" className="text-[0.8125rem] font-semibold uppercase text-text-secondary">
          Personas
        </div>
        <Button type="button" variant="secondary" size="small" disabled={busy || adding} onClick={openAdd}>
          <Icon name="plus" size="1rem" className="mr-1" />
          Add persona
        </Button>
      </div>
      <p className="mb-2 text-sm text-text-secondary">
        Mention a persona by name (“Zara, …”) and the rest of that chat answers as Zara, on Zara’s model, with the same
        history. Using the name in ordinary prose does not switch.
      </p>

      {(loadError ?? error) ? (
        <p
          className="mb-2 rounded-md border border-failure-bg/30 bg-failure-bg/10 px-3 py-2 text-sm text-failure-bg"
          role="alert"
        >
          {loadError ?? error}
        </p>
      ) : null}

      <div className="overflow-hidden rounded-xl border border-border bg-card-bg">
        {loading ? <p className="p-3 text-sm text-text-secondary">Loading personas…</p> : null}

        {!loading && personas.length === 0 && !adding ? (
          <p className="p-3 text-sm text-text-secondary">No personas yet.</p>
        ) : null}

        {personas.map(persona => {
          const known = models.some(model => model.name === persona.model_name);
          return (
            <article key={persona.id} className="border-b border-border last:border-b-0">
              <div className="flex flex-col gap-3 p-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1">
                  <h5 className="text-sm font-medium text-text-primary">{persona.display_name}</h5>
                  <p className="mt-0.5 text-sm text-text-secondary">
                    {persona.aliases.length > 0 ? `Also: ${persona.aliases.join(', ')} · ` : ''}
                    <span className={known ? undefined : 'text-failure-bg'}>
                      {displayModelLabel(persona.model_name)}
                      {known ? '' : ' — not in the current model catalog'}
                    </span>
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="small"
                    disabled={busy}
                    onClick={() => setKnowledgeOpenId(current => (current === persona.id ? null : persona.id))}
                    aria-expanded={knowledgeOpenId === persona.id}
                    aria-label={`Knowledge library for ${persona.display_name}`}
                  >
                    Knowledge
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="small"
                    disabled={busy}
                    onClick={() => openEdit(persona)}
                    aria-label={`Edit ${persona.display_name}`}
                  >
                    Edit
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="small"
                    disabled={busy}
                    onClick={() => remove(persona)}
                    aria-label={`Delete ${persona.display_name}`}
                  >
                    Delete
                  </Button>
                </div>
              </div>
              <div className="px-3 pb-3">
                <PersonaContextCard
                  persona={persona}
                  models={models}
                  getDisclosureExamples={getPersonaDisclosureExamples}
                  updateContextAuthorization={updatePersonaContextAuthorization}
                />
              </div>
              {knowledgeOpenId === persona.id ? (
                <div className="px-3 pb-3">
                  <PersonaKnowledgeSection personaId={persona.id} personaName={persona.display_name} />
                </div>
              ) : null}
              {editingId === persona.id ? (
                <PersonaForm
                  draft={draft}
                  aliasesText={aliasesText}
                  mailAccountsText={mailAccountsText}
                  calendarAccountsText={calendarAccountsText}
                  busy={busy}
                  submitLabel="Save persona"
                  models={models}
                  onChange={setDraft}
                  onAliasesTextChange={setAliasesText}
                  onMailAccountsTextChange={setMailAccountsText}
                  onCalendarAccountsTextChange={setCalendarAccountsText}
                  onSubmit={submit}
                  onCancel={closeForm}
                />
              ) : null}
            </article>
          );
        })}

        {adding ? (
          <PersonaForm
            draft={draft}
            aliasesText={aliasesText}
            mailAccountsText={mailAccountsText}
            calendarAccountsText={calendarAccountsText}
            busy={busy}
            submitLabel="Create persona"
            models={models}
            onChange={setDraft}
            onAliasesTextChange={setAliasesText}
            onMailAccountsTextChange={setMailAccountsText}
            onCalendarAccountsTextChange={setCalendarAccountsText}
            onSubmit={submit}
            onCancel={closeForm}
          />
        ) : null}
      </div>

      <PersonaDisclosureDialog
        open={pendingExternalMove !== null}
        title={
          pendingExternalMove === null ? '' : `Move ${pendingExternalMove.persona.display_name} to an external model?`
        }
        modelLabel={pendingExternalMove === null ? '' : displayModelLabel(pendingExternalMove.payload.model_name)}
        modelDesignatedPrivate={false}
        sections={
          pendingExternalMove === null
            ? []
            : [
                {
                  heading: `${pendingExternalMove.persona.display_name}'s own notes and knowledge`,
                  examples: pendingExternalMove.examples.own_memories,
                },
                ...(recordedAuthorization(pendingExternalMove.persona).general_memory.status === 'granted'
                  ? [
                      {
                        heading: 'General Memory — your shared notes',
                        examples: pendingExternalMove.examples.general_memory,
                      },
                    ]
                  : []),
                ...(recordedAuthorization(pendingExternalMove.persona).learned_profile.status === 'granted'
                  ? [
                      {
                        heading: 'Learned Profile — what Aman has learned about you',
                        examples: pendingExternalMove.examples.learned_profile,
                      },
                    ]
                  : []),
                ...pendingExternalMove.examples.shared_vaults.map(vault => ({
                  heading: `Shared notes from ${vault.namespace}`,
                  examples: vault.examples,
                })),
              ]
        }
        confirmLabel="Move to the external model"
        busy={busy}
        onConfirm={() => {
          if (pendingExternalMove !== null) {
            doSubmit(pendingExternalMove.payload, true, pendingExternalMove.examples.disclosure_revision);
          }
        }}
        onCancel={() => setPendingExternalMove(null)}
      />
    </section>
  );
};

export default PersonaSettings;
