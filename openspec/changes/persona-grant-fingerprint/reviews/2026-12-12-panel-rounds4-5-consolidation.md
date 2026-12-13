# Panel rounds 4 and 5 consolidation (coordinator record)

Round 4 candidate: `0a17c1e4a`. Round 5 candidate: `8032098e3`.
Reviewer: `opencode/subq-savant-1.4-free` at the owner's direction, confined
read-only sessions. Candidate-changed-files was empty after every run.

## Round 4 verdicts

- Feature: HOLD. F-01 P1 owner approval of CTX-07/CTX-08 and the no-repair
  scope was not recorded. F-02 mixed stale-plus-changed save, F-03 missing
  round records, F-04 P3 evidence accuracy.
- Horizontal: HOLD. H-01 P1 generated OpenAPI and SDK copies lacked
  `class_fingerprint`. H-02 sharing panel surface, H-03 prose-coupled 422
  branch, H-04 missing round records, H-05 revision binding (pre-existing),
  H-06 documentation.
- Vertical: PASS bounded to the lens. V-1 dialog-fetch null fingerprint
  false confirmation, V-2 persona PUT 409/422 dialog recovery, V-3 context
  type omitting `contextDisclosureRevision`, V-4 PUT dialog snapshot
  sections, V-5 adjacent cross-owner restamp edge. V-5 is pre-existing and
  referred to a separate change.

Dispositions applied after round 4:

- F-01: owner approved the change as designed in this session. Recorded as
  DEC-26 in `openspec/DECISIONS.md` and in the proposal owner section.
- H-01: `pnpm sdk:generate` run on the buildbox. Both OpenAPI copies and
  the SDK now contain `class_fingerprint`; generated wire suite passed.
- H-03: refusals now carry stable `code` values (`disclosure_required`,
  `model_unverifiable`). The frontend parser preserves the code on the
  thrown error and the card branches on it, with the message match as a
  fallback for other hosts.
- V-1: dialog fetches feed the fingerprint back into card state, and a null
  fingerprint shows model guidance instead of opening the dialog.
- V-2: persona PUT reloads on failure in the provider, closes the dialog on
  a stale-revision refusal, and opens the disclosure dialog when the server
  refusal says a private-to-external move needs it.
- V-3: context value type now declares `contextDisclosureRevision`.
- H-06: `docs/model-roles.mdx` updated. No separate documentation agent
  session was available in this environment. The coordinator made the
  bounded doc edit and records that limitation.

## Round 5 verdicts

- Feature: no verdict. The lens timed out at 1500 seconds with no output.
  It is rerun alone against the round 6 candidate.
- Horizontal: HOLD, no P1. HR-01 exact-candidate test currency, HR-02 wire
  behavior-change row missing, HR-03 sharing-panel residual not in
  proposal/design, HR-04 CAS conflict row and test, HR-05 PUT snapshot
  residual rationale corrected, HR-06 sharing-file stamp authority row.
  P3s: absent parser claim, stale task checkboxes, guidance copy.
- Vertical: HOLD. V-01 record contradictions (tasks checkboxes and
  verification tree wording), V-02 external stale server re-confirmation
  untested, V-03 round 4 record missing (this file), V-04 documentation
  reconciliation absent, V-05 refetch and 409 recovery tests missing.
  Pre-existing R-01/R-02 (final-send revocation and vault checks) remain
  referred to separate changes and are not introduced here.

Dispositions applied after round 5:

- V-02: Jest case added for external stale re-confirmation with correct
  and wrong disclosure revisions (409 with record unchanged, then 200 with
  the stamp updated).
- V-05/HR-07: frontend parser absent-shape case added. 409 dialog-close
  Vitest case added. The designation-change refetch has no executed
  composed test; the design claim is corrected to record that gap instead
  of overstating coverage.
- HR-01/V-01: targeted suites rerun on the exact round 6 code tree before
  the recheck, counts updated, and task checkboxes reconciled.
- HR-02/HR-03/HR-04/HR-06: design rows added for the wire behavior change,
  the sharing-panel residual, CAS conflict recovery, and sharing-file
  stamp authority (adjacent, pre-existing).
- HR-05: accepted-residual text corrected. Pre-fetch concurrent changes
  are not covered by the 409 rationale and are recorded as the residual.
- HR-09: unverifiable-model guidance copy corrected to match the disabled
  Save state while keeping revocation available.

## Gate state

Do not merge on rounds 4 or 5. The round 6 recheck (all three lenses,
feature rerun alone if needed) runs against the candidate containing this
record. The UI lens remains blocked because the `ui-reviewer` agent does
not exist on `main`.
