# Persona grant fingerprint stamping fix

## Problem

A persona turn can fail at final send with "Context access changed before this
could send. Nothing was sent. Review the persona context card, then try
again." and keep failing after the owner reviews the card. Live evidence from
the sidd-nextgen instance on 2026-12-12:

- Nine personas were stored as granted for General Memory and the Learned
  Profile with a null destination fingerprint. The dispatch guard compares the
  recorded fingerprint with the model destination fingerprint at send time, so
  a null stamp can never match.
- One persona (Vishwa) was stamped for the model destination while its
  classification was external. The owner then designated that model private,
  which changed the class fingerprint and made the stamp stale.
- The context card compared only granted/denied status. A stale or null stamp
  looked unchanged, Save stayed disabled, and the only recovery was to
  unselect and reselect a checkbox and save twice. The owner confirmed this
  workaround repaired Cole at 12:02 UTC, after which its fingerprint matched
  the current private class fingerprint and the turn passed.

Root causes, in order along the request path:

1. The context-authorization save stamped a null fingerprint when the
   persona's model could not be classified (for example after the model left
   the catalog), and still reported success.
2. A persona model change restamped grants only on a private-to-external
   move. Other destination or classification changes left the old stamp in
   place with no recovery path in the edit flow.
3. The context card could not detect a stale grant and disabled Save when the
   visible choices were unchanged.

## Outcome

- A new grant can only be recorded for a model whose current destination
  and classification fingerprint can be established. Otherwise the save is
  refused and the stored decisions are unchanged. An unchanged grant on an
  unclassifiable model keeps its recorded stamp, so the other source can
  still be revoked (CTX-04).
- The disclosure-examples response carries the persona model's current class
  fingerprint. The context card compares it with each recorded grant, enables
  Save for a stale grant without requiring a toggle, shows the disclosure
  dialog for external models, and keeps Save available when the fingerprint
  lookup fails. Private saves then restamp server-side. External saves need
  the examples fetch for the dialog, so a failed fetch shows an error
  instead of reaching the server.

## Non-goals

- Changing the fingerprint inputs, the dispatch guard rules, or which
  classification transitions require disclosure. Stale grants still fail
  closed at dispatch (PRIV-07).
- Pre-existing privacy-slice defects found by the panel while tracing
  adjacent code (final-send revocation recheck for General Memory and vault
  stamps, disclosure validation outside the write lock, import writing the
  sharing file inside its transaction, boot legacy stamping of the main
  assistant grantee, vault-grant re-confirmation, reference-agent foreground
  resolution, corrupt sharing file handling, and knowledge examples in the
  private-to-external dialog). Those belong to separate changes; see
  `reviews/2026-12-12-panel-round1-consolidation.md`.
- Stale-grant indication and re-confirmation on the Memory Sharing panel.
  The persona context card is the re-confirmation surface for stale or null
  stamps. The sharing panel keeps its existing toggle behavior and generic
  failure line.
- Binding the proposed grant set into the disclosure revision, and deriving
  persona-move dialog sections from current server state instead of the
  list snapshot. Both are pre-existing residuals recorded in the design.
- Repairing already-stamped live records automatically. Existing stale or
  null stamps stay fail-closed until the owner re-confirms them on the card,
  which this change makes possible in one save. No data migration runs.

## Authority and owner decisions

- Approved specs: `openspec/specs/persona-context-authorization/spec.md`
  (CTX-02, CTX-03, CTX-04) and
  `openspec/specs/privacy-aware-inference/spec.md` (PRIV-05, PRIV-07).
- Decisions: DEC-15 (privacy-aware inference as specified), DEC-16 (explicit
  persona context authorization is the one authoritative state), DEC-17
  (vault sharing safeguards), DEC-19 (import never substitutes a persona
  model; reassignment on the importing instance is an explicit safeguarded
  act), DEC-24 and DEC-25 (raw recall scope and same-owner sharing, adjacent
  boundaries only).
- Owner, in the reporting session on 2026-12-12: reported the failure, then
  confirmed that unselecting and reselecting the two checkboxes repaired the
  persona. The owner also directed that the panel reviewer model `SubQ`
  (`opencode/subq-savant-1.4-free`) is available here, after the GPT reviewer
  hit its usage limit and muse reviewer models were unavailable in the
  confined runner. SubQ shares the opencode provider ID with the author model
  (`muse-ember-1.1-free`) but is a different model family. The substitution
  and provider overlap are recorded in the review record, not hidden.
- Owner approval recorded 2026-12-12 (panel round 4 F-01): the owner
  approved this change as designed, including CTX-07, CTX-08, the MODIFIED
  CTX-02 exception, the `disclosure_required` and `model_unverifiable`
  refusal codes, and the additive `class_fingerprint` wire field. Existing
  null or stale stamps are not auto-repaired and no migration runs, because
  automatic restamping would extend a recorded grant to a destination the
  owner did not confirm for that record (PRIV-07, DEC-16). Recovery is the
  owner's one-save re-confirmation on the card (or the toggle sequence on
  older builds). Recorded as DEC-26 in `openspec/DECISIONS.md`.
- Owner decisions recorded 2026-12-12 (panel round 9 H-01/H-02): import
  preserves persona context choices and stamps (DEC-27, implemented in
  this change), and single-process write serving is the supported Aman
  deployment shape (DEC-28).

## Risk route

Critical (privacy authorization, persistent authorization state, public wire
contract). Standard controls apply: boundary analysis in `design.md`,
targeted tests, panel review including the UI lens where the agent exists.

## Affected contracts

- `GET /api/v1/personas/{persona_id}/context-disclosure-examples` response
  gains `class_fingerprint` (string or null). The SDK and OpenAPI copies are
  generated by CI and are not hand-edited.
- `PATCH /api/v1/personas/{persona_id}/context-authorization` can now return
  422 when a newly granted source's model cannot be classified. Previously it
  returned 200 with a null fingerprint.
- Route descriptions now name the 422 causes accurately, and the persona PUT
  409 description names the pre-existing disclosure-stale cause alongside
  the name-conflict cause.
