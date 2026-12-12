# Panel rounds 8 and 9 consolidation (coordinator record)

Round 8 candidate: `5399d6777`. Round 9 candidate: `457b5c20d`.
Reviewer: `opencode/subq-savant-1.4-free` at the owner's direction, confined
read-only sessions. Candidate-changed-files was empty after every completed
run. Rounds 1 to 7 are recorded in the sibling consolidation files.

## Round 8 verdicts (candidate 5399d67779999b6a202ddce1a0f7c2d0f604)

- Feature: HOLD on F-01 P2 (desigination-change refetch does not cover
  external-to-external destination changes) and F-02 P2 (rounds 6 and 7
  panel records absent). No P1.
- Horizontal: timed out with no verdict at 2400 seconds.
- Vertical: timed out with no verdict at 3600 seconds.

## Round 9 verdicts (candidate 457b5c20d0ab646e7958e35b9e206ea294a8c682)

- Feature: PASS bounded to the lens. No P1 or P2 intent-fit finding.
- Horizontal: HOLD, no unconditional P1. H-01 P1-if-import-reset-is-not-an
  -owner-decision (import resets context authorization), H-02 P2 becoming
  P1 only if multi-process write serving is supported (single-process
  assumption unsupported), H-03 partial-write row overstatement, H-04
  auxiliary/unattended dispatch row missing (pre-existing P2-5),
  H-05 disclosure revision binding residual not in proposal/design.
- Vertical (run alone): PASS bounded. V8-01 exact-candidate evidence
  currency (P2), V8-02 pattern of overstated design row (P2), V8-03 to
  V8-07 P3s. Pre-existing final-send residuals referred.

## Dispositions applied after rounds 8 and 9

- Owner decisions recorded 2026-12-12: DEC-27 import preserves persona
  context choices and stamps. Implemented in this change: import writes
  the archived authorization after creating the persona, inside the import
  transaction, with a round-trip test. DEC-28 single-process write serving
  is the supported Aman shape, with the cross-process sharing residual
  referred.
- Fingerprint lookup refetches on catalog identity change and window
  focus, covering external-to-external destination changes. Focus refetch
  has an executed Vitest case.
- Dialog desired statuses and included sources are captured when the
  dialog opens. A superseded save fetch falls through to the server
  decision. A fresh matching fingerprint skips the dialog, and a bundled
  changed decision still writes. A `model_unverifiable` refusal closes
  the dialog.
- Stable refusal codes are named in route descriptions. The persona PUT
  422 description now names the disclosure cause.
- Design rows corrected: partial-write property separated (persona
  authorization commits, sharing stamps best-effort), dispatch property
  bounded to chat sends with an auxiliary row referred, wire compatibility
  direction stated, persistence unreadable-record degradation recorded,
  producer and import rows moved into the table with rollback and
  cross-process rows.
- Proposal outcome wording narrowed for the failed-lookup external path,
  and the no-repair rationale is superseded by owner approval DEC-26 with
  DEC-27/28 recorded.

## Gate state

Do not merge on rounds 8 or 9. Round 10 rechecks all three lenses against
the candidate containing this record. The UI lens remains blocked because
the `ui-reviewer` agent does not exist on `main`.
