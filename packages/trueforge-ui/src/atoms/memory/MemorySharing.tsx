'use client';

import { MAIN_ASSISTANT_SHARING_KEY } from '@truefoundry/trueforge-core/core/memory/vaultSharing';
import { AMAN_GUIDE_NAME } from '@truefoundry/trueforge-core/core/personas/guide';
import { useEffect, useRef, useState } from 'react';

import { displayModelLabel } from '@/atoms/draft/DraftModelCatalogPanel.js';
import type { PersonaContextAuthorization, PersonaDisclosureExamples } from '@/components/PersonaContext.js';
import { PersonaDisclosureDialog, type DisclosureExampleSection } from '@/components/PersonaDisclosureDialog.js';
import {
  personaVaultNamespace,
  type MemoryVaultSharing,
  type UpdateMemoryVaultSharing,
} from '@/plugins/trueforge-agent-server-adapter/catalogs/memoryVaultCatalog.js';

/** One persona reader: identity plus the context record the toggles below edit (CTX-05). */
export type MemorySharingPersona = {
  id: string;
  displayName: string;
  modelName?: string | undefined;
  contextAuthorization?: PersonaContextAuthorization | undefined;
  authorizationRevision?: number | undefined;
  /** True only when the persona's model is designated private for its current destination. */
  modelDesignatedPrivate?: boolean | undefined;
};

/** One reader: the main assistant or a persona, and the key its grants are saved under. */
type SharingRow = { key: string; label: string; main: boolean; persona: MemorySharingPersona | null };

/** One set of notes a reader can be granted. A persona's set knows its persona's key, so a reader is
 * never offered its own notes. */
type SharingChoice = { value: string; label: string; personaKey: string | null };

type ContextSource = 'general_memory' | 'learned_profile';

/** A grant waiting on the disclosure dialog (CTX-04): nothing is written until the user confirms. */
type PendingGrant =
  | {
      kind: 'vault';
      row: SharingRow;
      choice: SharingChoice;
      nextShares: Record<string, string[]>;
      examples: PersonaDisclosureExamples;
    }
  | { kind: 'context'; row: SharingRow; source: ContextSource; examples: PersonaDisclosureExamples };

const SAVE_FAILED_LINE = 'That change was not saved. Check your connection, then try again.';

/** The shares with one grant turned on or off; a row with nothing granted is left out. */
function withGrant({
  shares,
  key,
  namespace,
  on,
}: {
  shares: Record<string, string[]>;
  key: string;
  namespace: string;
  on: boolean;
}): Record<string, string[]> {
  const current = shares[key] ?? [];
  const next = on ? Array.from(new Set([...current, namespace])) : current.filter(item => item !== namespace);
  const copy = { ...shares };
  if (next.length === 0) delete copy[key];
  else copy[key] = next;
  return copy;
}

/** "Ada", "Ada and Ben", "Ada, Ben and Cy", then "Ada, Ben and 3 more": a line that stays short. */
function namesInWords(names: readonly string[]): string {
  const [first = '', second = '', third = ''] = names;
  if (names.length <= 1) return first;
  if (names.length === 2) return `${first} and ${second}`;
  if (names.length === 3) return `${first}, ${second} and ${third}`;
  return `${first}, ${second} and ${String(names.length - 2)} more`;
}

/**
 * Which other personas' notes each persona can read, and whether each persona may use
 * General Memory and the Learned Profile. Each persona keeps its own notes. What a
 * persona may read beyond them comes only from the choices made here and on the
 * persona card. Each reader is one row that says what it reads in words; its boxes
 * open on request, so the screen stays short however many personas there are. Each
 * change saves as it is made. A new grant to an external persona first shows the
 * disclosure dialog with actual examples; cancelling writes nothing.
 */
export function MemorySharing(props: {
  personas: MemorySharingPersona[];
  /** The main assistant's display name; it reads the shared notes and keeps none of its own. */
  assistant: string;
  /** Display names of the personas that have notes of their own. */
  personasWithNotes: ReadonlySet<string>;
  /** Topic collections, offered to every reader after the personas. */
  namespaces: Array<{ value: string; label: string }>;
  sharing: MemoryVaultSharing;
  onSave: (sharing: UpdateMemoryVaultSharing) => Promise<MemoryVaultSharing | void>;
  /** Records one General Memory / Learned Profile decision against the persona's single record. */
  onSaveContextDecision?: (input: {
    personaId: string;
    source: ContextSource;
    granted: boolean;
    confirmed?: boolean | undefined;
    disclosureRevision?: string | undefined;
  }) => Promise<void>;
  /** Recent actual examples for grant dialogs, loaded for local display only. */
  loadDisclosureExamples?: (personaId: string, vaultNamespace?: string) => Promise<PersonaDisclosureExamples>;
}) {
  const [shares, setShares] = useState<Record<string, string[]>>(() => ({ ...props.sharing.shares }));
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  /** The reader whose boxes are open; one at a time keeps the list short. */
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [pendingGrant, setPendingGrant] = useState<PendingGrant | null>(null);
  /** Optimistic GM/LP choices stamped with the record revision they were made against. */
  const [contextOverrides, setContextOverrides] = useState<
    Record<string, { revision: number; generalOn?: boolean | undefined; learnedOn?: boolean | undefined }>
  >({});
  const confirmed = useRef<Record<string, string[]>>({ ...props.sharing.shares });
  // Saves run one after another, so a quick second change never lands before the first.
  const queue = useRef<Promise<void>>(Promise.resolve());
  // Latest sharing revision: bumped by every successful save, read when a queued save runs.
  const revisionRef = useRef(props.sharing.revision ?? 0);

  useEffect(() => {
    revisionRef.current = props.sharing.revision ?? revisionRef.current;
  }, [props.sharing.revision]);

  // The Help persona is listed only when it keeps notes of its own, and then by what it is for.
  const listed = props.personas
    .filter(persona => persona.displayName !== AMAN_GUIDE_NAME || props.personasWithNotes.has(AMAN_GUIDE_NAME))
    .map(persona => ({
      key: persona.id,
      label: persona.displayName === AMAN_GUIDE_NAME ? 'Help' : persona.displayName,
      namespace: personaVaultNamespace(persona.displayName),
      persona,
    }));
  const rows: SharingRow[] = [
    { key: MAIN_ASSISTANT_SHARING_KEY, label: props.assistant, main: true, persona: null },
    ...listed.map(persona => ({ key: persona.key, label: persona.label, main: false, persona: persona.persona })),
  ];

  // The main assistant keeps no notes of its own, so it reads but is never offered.
  const personaChoices: SharingChoice[] = listed.map(persona => ({
    value: persona.namespace,
    label: persona.label,
    personaKey: persona.key,
  }));
  const topicChoices: SharingChoice[] = props.namespaces.map(namespace => ({
    value: namespace.value,
    label: namespace.label,
    personaKey: null,
  }));

  function enqueueVaultSave(nextShares: Record<string, string[]>, confirmation?: { disclosureRevision?: string }) {
    setStatus('saving');
    queue.current = queue.current.then(async () => {
      try {
        const saved = await props.onSave({
          shares: nextShares,
          expectedRevision: revisionRef.current,
          ...(confirmation === undefined
            ? {}
            : {
                confirmed: true,
                ...(confirmation.disclosureRevision === undefined
                  ? {}
                  : { disclosureRevision: confirmation.disclosureRevision }),
              }),
        });
        if (saved !== undefined && saved.revision !== undefined) {
          revisionRef.current = saved.revision;
        } else {
          revisionRef.current += 1;
        }
        confirmed.current = nextShares;
        setStatus('saved');
      } catch {
        // Show what is really saved, and say what to do.
        setShares(confirmed.current);
        setStatus('failed');
      }
    });
  }

  /** True when a new grant to this reader needs the disclosure dialog first. */
  function needsDisclosure(row: SharingRow): boolean {
    return (
      !row.main &&
      row.persona !== null &&
      row.persona.modelDesignatedPrivate !== true &&
      props.loadDisclosureExamples !== undefined
    );
  }

  function toggle({ row, choice, on }: { row: SharingRow; choice: SharingChoice; on: boolean }) {
    const next = withGrant({ shares, key: row.key, namespace: choice.value, on });
    if (on && needsDisclosure(row) && row.persona !== null && props.loadDisclosureExamples !== undefined) {
      const loadDisclosureExamples = props.loadDisclosureExamples;
      setStatus('saving');
      void loadDisclosureExamples(row.persona.id, choice.value)
        .then(examples => setPendingGrant({ kind: 'vault', row, choice, nextShares: next, examples }))
        .catch(() => setStatus('failed'));
      return;
    }
    setShares(next);
    enqueueVaultSave(next);
  }

  function contextState(persona: MemorySharingPersona): { generalOn: boolean; learnedOn: boolean; undecided: boolean } {
    const recorded = persona.contextAuthorization;
    const override = contextOverrides[persona.id];
    const fresh = override !== undefined && override.revision === (persona.authorizationRevision ?? 0);
    return {
      generalOn:
        fresh && override.generalOn !== undefined ? override.generalOn : recorded?.general_memory.status === 'granted',
      learnedOn:
        fresh && override.learnedOn !== undefined ? override.learnedOn : recorded?.learned_profile.status === 'granted',
      undecided:
        recorded === undefined ||
        recorded.general_memory.status === 'unconfigured' ||
        recorded.learned_profile.status === 'unconfigured',
    };
  }

  function toggleContext({ row, source, on }: { row: SharingRow; source: ContextSource; on: boolean }) {
    const persona = row.persona;
    if (persona === null || props.onSaveContextDecision === undefined) {
      return;
    }
    const saveContextDecision = props.onSaveContextDecision;
    const revision = persona.authorizationRevision ?? 0;
    const applyOverride = () =>
      setContextOverrides(previous => ({
        ...previous,
        [persona.id]: {
          ...(previous[persona.id]?.revision === revision ? previous[persona.id] : {}),
          revision,
          ...(source === 'general_memory' ? { generalOn: on } : { learnedOn: on }),
        },
      }));
    const write = (confirmedDialog?: { disclosureRevision: string }) => {
      applyOverride();
      setStatus('saving');
      queue.current = queue.current.then(async () => {
        try {
          await saveContextDecision({
            personaId: persona.id,
            source,
            granted: on,
            ...(confirmedDialog === undefined
              ? {}
              : { confirmed: true, disclosureRevision: confirmedDialog.disclosureRevision }),
          });
          setStatus('saved');
        } catch {
          setContextOverrides(previous => {
            const copy = { ...previous };
            delete copy[persona.id];
            return copy;
          });
          setStatus('failed');
        }
      });
    };
    if (on && needsDisclosure(row) && props.loadDisclosureExamples !== undefined) {
      const loadDisclosureExamples = props.loadDisclosureExamples;
      setStatus('saving');
      void loadDisclosureExamples(persona.id)
        .then(examples => setPendingGrant({ kind: 'context', row, source, examples }))
        .catch(() => setStatus('failed'));
      return;
    }
    write();
  }

  function confirmPendingGrant() {
    if (pendingGrant === null) {
      return;
    }
    if (pendingGrant.kind === 'vault') {
      const { nextShares, examples } = pendingGrant;
      setPendingGrant(null);
      setShares(nextShares);
      enqueueVaultSave(nextShares, {
        disclosureRevision: examples.vault_grant_revision ?? undefined,
      });
      return;
    }
    const { row, source, examples } = pendingGrant;
    setPendingGrant(null);
    const persona = row.persona;
    if (persona === null || props.onSaveContextDecision === undefined) {
      return;
    }
    setContextOverrides(previous => ({
      ...previous,
      [persona.id]: {
        revision: persona.authorizationRevision ?? 0,
        ...(source === 'general_memory' ? { generalOn: true } : { learnedOn: true }),
      },
    }));
    const saveContextDecision = props.onSaveContextDecision;
    setStatus('saving');
    queue.current = queue.current.then(async () => {
      try {
        await saveContextDecision({
          personaId: persona.id,
          source,
          granted: true,
          confirmed: true,
          disclosureRevision: examples.disclosure_revision,
        });
        setStatus('saved');
      } catch {
        setContextOverrides(previous => {
          const copy = { ...previous };
          delete copy[persona.id];
          return copy;
        });
        setStatus('failed');
      }
    });
  }

  const pendingSections: DisclosureExampleSection[] =
    pendingGrant === null
      ? []
      : pendingGrant.kind === 'vault'
        ? [
            {
              heading: `Notes from ${pendingGrant.choice.label}`,
              examples:
                pendingGrant.examples.shared_vaults.find(vault => vault.namespace === pendingGrant.choice.value)
                  ?.examples ?? [],
            },
          ]
        : [
            {
              heading:
                pendingGrant.source === 'general_memory'
                  ? 'General Memory — your shared notes'
                  : 'Learned Profile — what Aman has learned about you',
              examples:
                pendingGrant.source === 'general_memory'
                  ? pendingGrant.examples.general_memory
                  : pendingGrant.examples.learned_profile,
            },
          ];

  if (listed.length === 0) {
    return (
      <p className="text-[0.875rem] text-text-secondary">
        No personas keep notes of their own yet, so there is nothing to share.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4 font-sans">
      <p className="m-0 text-[0.875rem] text-text-secondary">
        Each persona keeps its own notes. A persona can read General Memory, the Learned Profile, and other personas’
        notes only where you allow it below. Choose what each persona can read. Turning a choice off stops future
        reading. It cannot take back anything a model already read.
      </p>
      <ul
        aria-label="Which notes each persona can read"
        className="m-0 list-none divide-y divide-border rounded-[0.75rem] border border-border bg-card-bg p-0 text-[0.875rem] text-text-primary"
      >
        {rows.map(row => {
          const granted = shares[row.key] ?? [];
          const offered = [...personaChoices, ...topicChoices].filter(choice => choice.personaKey !== row.key);
          const reading = offered.filter(choice => granted.includes(choice.value)).map(choice => choice.label);
          const open = openKey === row.key;
          const boxes = (choices: SharingChoice[]) =>
            choices
              .filter(choice => choice.personaKey !== row.key)
              .map(choice => {
                const on = granted.includes(choice.value);
                return (
                  <label
                    key={choice.value}
                    className={`flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 ${
                      on ? 'border-text-primary bg-secondary-bg' : 'border-border'
                    }`}
                  >
                    <input
                      type="checkbox"
                      aria-label={choice.label}
                      className="aui-sharing-box size-4 cursor-pointer accent-primary-button-bg"
                      checked={on}
                      onChange={event => toggle({ row, choice, on: event.target.checked })}
                    />
                    <span aria-hidden="true">{choice.label}</span>
                  </label>
                );
              });
          const showContextToggles =
            !row.main &&
            row.persona !== null &&
            row.persona.contextAuthorization !== undefined &&
            props.onSaveContextDecision !== undefined;
          const context = row.persona === null ? null : contextState(row.persona);
          return (
            <li key={row.key} aria-label={row.label} className="px-4 py-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <span className="block font-medium">{row.label}</span>
                  {(() => {
                    const grantedRecord = row.persona?.contextAuthorization;
                    const extras = row.main
                      ? []
                      : [
                          ...(grantedRecord?.general_memory.status === 'granted' ? ['General Memory'] : []),
                          ...(grantedRecord?.learned_profile.status === 'granted' ? ['Learned Profile'] : []),
                        ];
                    const parts = [
                      ...(extras.length > 0 ? [namesInWords(extras)] : []),
                      ...(reading.length > 0 ? [`notes from ${namesInWords(reading)}`] : []),
                    ];
                    return parts.length === 0 ? (
                      <span className="block text-text-muted">
                        {row.main ? 'Only the shared notes' : 'Only its own notes'}
                      </span>
                    ) : (
                      <span className="block text-text-secondary">Also reads {parts.join(' and ')}</span>
                    );
                  })()}
                </div>
                <button
                  type="button"
                  aria-expanded={open}
                  aria-label={open ? `Close the choices for ${row.label}` : `Select what ${row.label} can read`}
                  className="shrink-0 cursor-pointer rounded-full border border-border bg-transparent px-3 py-1.5 text-[0.8125rem] text-text-primary hover:bg-ghost-button-hover"
                  onClick={() => setOpenKey(open ? null : row.key)}
                >
                  {open ? 'Done' : 'Select'}
                </button>
              </div>
              {open ? (
                <div className="mt-3 flex flex-col gap-3">
                  <fieldset className="m-0 flex flex-wrap gap-2 border-0 p-0">
                    <legend className="mb-2 p-0 text-[0.8125rem] text-text-secondary">Can also read notes from</legend>
                    {boxes(personaChoices)}
                  </fieldset>
                  {topicChoices.length > 0 ? (
                    <fieldset className="m-0 flex flex-wrap gap-2 border-0 p-0">
                      <legend className="mb-2 p-0 text-[0.8125rem] text-text-secondary">Topics</legend>
                      {boxes(topicChoices)}
                    </fieldset>
                  ) : null}
                  {showContextToggles && context !== null && row.persona !== null ? (
                    <fieldset className="m-0 border-0 p-0">
                      <legend className="mb-2 p-0 text-[0.8125rem] text-text-secondary">Can also use</legend>
                      <div className="flex flex-col gap-2">
                        <label className="flex cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            aria-label={`Let ${row.label} read General Memory`}
                            className="size-4 cursor-pointer accent-primary-button-bg"
                            checked={context.generalOn}
                            onChange={event =>
                              toggleContext({ row, source: 'general_memory', on: event.target.checked })
                            }
                          />
                          <span>General Memory — your shared notes</span>
                        </label>
                        <label className="flex cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            aria-label={`Let ${row.label} use the Learned Profile`}
                            className="size-4 cursor-pointer accent-primary-button-bg"
                            checked={context.learnedOn}
                            onChange={event =>
                              toggleContext({ row, source: 'learned_profile', on: event.target.checked })
                            }
                          />
                          <span>Learned Profile — what Aman has learned about you</span>
                        </label>
                        {context.undecided ? (
                          <p className="m-0 text-[0.8125rem] text-text-secondary">
                            Not decided yet. {row.label} cannot answer until both choices are saved on the persona card.
                          </p>
                        ) : null}
                      </div>
                    </fieldset>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      <p role="status" aria-live="polite" className="m-0 min-h-[1.25rem] text-[0.8125rem] text-text-secondary">
        {status === 'saved' ? 'Saved' : status === 'saving' ? 'Saving…' : ''}
      </p>
      {status === 'failed' ? (
        <p role="alert" className="m-0 text-[0.8125rem] text-error-text">
          {SAVE_FAILED_LINE}
        </p>
      ) : null}
      <PersonaDisclosureDialog
        open={pendingGrant !== null}
        title={pendingGrant === null ? '' : `Let ${pendingGrant.row.label} read this?`}
        modelLabel={
          pendingGrant?.row.persona?.modelName === undefined
            ? ''
            : displayModelLabel(pendingGrant.row.persona.modelName)
        }
        modelDesignatedPrivate={pendingGrant?.row.persona?.modelDesignatedPrivate === true}
        sections={pendingSections}
        confirmLabel="Allow and save"
        onConfirm={confirmPendingGrant}
        onCancel={() => {
          setPendingGrant(null);
          setStatus('idle');
        }}
      />
    </div>
  );
}
