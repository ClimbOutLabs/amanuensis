# Panel rounds 10 and 11 consolidation (coordinator record)

Round 10 candidate: `0332b833a`. Round 11 candidate: `6f8d493e5`.
Reviewer: `opencode/subq-savant-1.4-free` at the owner's direction, confined
read-only sessions. Candidate-changed-files was empty after every completed
run. Rounds 1 to 9 are recorded in the sibling consolidation files.

## Round 10 verdicts (candidate 0332b833a)

- Feature: HOLD on F-01 P2 only (rounds 8-9 record absent). No P1.
- Horizontal: PASS bounded. P2-01 wire-direction wording, P2-02
  classification-error conflation, P2-03 pre-existing per-backend record
  degradation referred.
- Vertical: PASS bounded. V10-01 exact-candidate evidence (P2 record),
  V10-02 route descriptions omitting stable codes (P3), V10-03 dialog
  desired-status capture (P3), V10-04 busy fall-through (P3).
  Pre-existing R-01/R-02/R-03 referred to separate changes.

## Round 11 verdicts (candidate 6f8d493e5)

- Feature: PASS bounded. F-01 P2 record correction (this file), F-02 to
  F-04 P3 non-blocking. No P1.
- Horizontal: PASS bounded. No P1 found. H-01 owner-scope row and tests
  (P2 follow-up), H-02 exact-candidate evidence pinning (P2 follow-up),
  H-03 endpoint-absent fall-through (P3), H-04 examples cache header
  (P3, pre-existing), H-05 legacy null-stamp schema wording (P3).
- Vertical: PASS bounded. V11-01 exact-candidate evidence (P2 record),
  V11-02 round 10 record absent (P2, closed by this file), V11-03
  classification-error conflation (P2), V11-04 unclassifiable source model
  move disclosure gap (P2, pre-existing and referred in design).

## Dispositions applied after rounds 10 and 11

- Owner-scope design row plus Jest cross-owner 404 tests for both the
  context-authorization PATCH and the disclosure-examples read (H-01).
- Disclosure-examples response now sends `Cache-Control: private, no-store`
  (H-04).
- Card save falls through to the server write when the disclosure
  endpoint is absent on the host (H-03).
- A thrown classification lookup now refuses new grants with a retryable
  503 `model_unverifiable` instead of the choose-the-model guidance
  (V11-03). Preservation paths are unchanged.
- Unclassifiable source model on persona move recorded as an accepted
  residual row (V11-04, pre-existing).
- Wire-compatibility row now states the direction explicitly. Persistence
  row records per-backend unreadable-record degradation (P2-03, referred).

## Gate state

All three lenses PASS bounded on candidate `6f8d493e5`, whose code tree is
identical to the code commit verified in `verification.md`. This record is
committed on top as documentation only. Remaining items are the P2/P3
follow-ups above, the pre-existing referred privacy-slice defects
(final-send revocation and vault recheck, auxiliary dispatch, import
transaction, cross-process sharing serialization), full-suite and journey
runs, and the blocked UI lens (`ui-reviewer` agent absent on `main`).
Merge remains subject to the factory gate and owner sign-off.
