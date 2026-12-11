'use client';

import type { FC } from 'react';

import { Button } from '@/atoms/primitives/Button.js';
import { CenteredModal } from '@/atoms/primitives/CenteredModal.js';

export type DisclosureExampleSection = {
  heading: string;
  examples: readonly string[];
};

type PersonaDisclosureDialogProps = {
  open: boolean;
  title: string;
  /** The exact model the confirmed grant would send context to. */
  modelLabel: string;
  /** True when that model is designated private; the dialog then needs no external warning. */
  modelDesignatedPrivate: boolean;
  sections: readonly DisclosureExampleSection[];
  confirmLabel: string;
  busy?: boolean | undefined;
  onConfirm: () => void;
  onCancel: () => void;
};

/**
 * The CTX-04 / PRIV-05 grant dialog: actual recent examples, shown on this screen
 * only, plus the current-and-future and not-exhaustive statements. Cancelling
 * writes nothing; confirming is the caller's one write.
 */
export const PersonaDisclosureDialog: FC<PersonaDisclosureDialogProps> = ({
  open,
  title,
  modelLabel,
  modelDesignatedPrivate,
  sections,
  confirmLabel,
  busy = false,
  onConfirm,
  onCancel,
}) => (
  <CenteredModal
    open={open}
    onOpenChange={nextOpen => {
      if (!nextOpen) onCancel();
    }}
    title={title}
    contentSized
    className="md:max-w-md"
  >
    <div className="px-5 py-5">
      <p className="text-sm text-text-secondary">
        {modelDesignatedPrivate
          ? `${modelLabel} is marked private by you. It is not a verified guarantee.`
          : `${modelLabel} is an external model. It is not marked private. It can receive what you share with it.`}
      </p>
      {sections.map(section => (
        <div key={section.heading} className="mt-4">
          <h4 className="text-sm font-medium text-text-primary">{section.heading}</h4>
          {section.examples.length === 0 ? (
            <p className="mt-1 text-sm text-text-secondary">Nothing recent to show from here yet.</p>
          ) : (
            <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-text-secondary">
              {section.examples.map((example, index) => (
                <li key={`${section.heading}-${String(index)}`}>{example}</li>
              ))}
            </ul>
          )}
        </div>
      ))}
      <p className="mt-4 text-sm text-text-secondary">
        These examples are shown only on this screen. They are not the full list. Allowing this covers what is here now
        and anything added later.
      </p>
      <p className="mt-2 text-sm text-text-secondary">
        Turning access off later stops future use. It cannot take back what was already shared.
      </p>
    </div>
    <footer className="flex justify-end gap-2 border-t border-border px-5 py-4">
      <Button variant="ghost" type="button" onClick={onCancel} disabled={busy}>
        Cancel
      </Button>
      <Button type="button" onClick={onConfirm} disabled={busy}>
        {confirmLabel}
      </Button>
    </footer>
  </CenteredModal>
);
