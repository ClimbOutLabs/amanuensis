# Panel rounds 6 and 7 consolidation (coordinator record)

Round 6 candidate: `d63cc8488`. Round 7 candidate: `ac6ef8e6d`.
Reviewer: `opencode/subq-savant-1.4-free` at the owner's direction, confined
read-only sessions. Candidate-changed-files was empty after every completed
run. Rounds 1 to 5 are recorded in the sibling consolidation files.

## Round 6 verdicts (candidate d63cc8488)

- Feature: PASS bounded to the lens. F-01 P2 record currency, F-02 P3 dialog
  sections recomputed live, F-03 P3 whole-save refusal friction accepted
  under DEC-26.
- Horizontal: no verdict. The lens timed out at 2400 seconds.
- Vertical: HOLD. V6-01 record pinning, V6-02 persona private-to-external
  move and dialog recovery untested, V6-03 to V6-05 P3s. Pre-existing
  final-send residuals R-01/R-02 referred, not introduced.

Dispositions applied after round 6:

- Dialog sections and payload now use sources captured when the dialog
  opens.
- Fingerprint fetches are generation-guarded.
- A null fingerprint from the refusal-triggered fetch surfaces the server
  refusal message.
- Persona PUT reloads on failure, closes its dialog on a stale revision,
  and opens the disclosure dialog when the server refusal arrives.
- Jest confirmed private-to-external move test and Vitest move recovery
  tests added.

## Round 7 verdicts (candidate ac6ef8e6d)

- Feature: HOLD solely on F-01 P2: CTX-08 lacked an external-safeguard
  scenario. Implementation and tests existed.
- Horizontal: PASS bounded to static review. H-01 to H-06 P2 record and
  contract corrections, H-07 to H-09 P3s. H-03 (single-process assumption)
  becomes P1 only if multi-process write serving is supported.
- Vertical: PASS bounded. V6-01 P2 code-branch tests missing, V6-02 and
  V6-03 pre-existing residuals referred, V6-04 to V6-06 P3s.

Dispositions applied after round 7:

- CTX-08 external scenario added to the spec delta.
- Stable-code assertions added on server and frontend, plus a UI case
  branching on `code` without the prose match.
- Dialog opens are generation-gated, a fresh matching fingerprint skips
  the dialog, and a null result always surfaces guidance.
- Design matrix gained producer, import-continuity, cross-process, and
  rollback rows, moved into the table. The sharing-panel row now states
  the unclassifiable-refusal degradation.
- Fingerprint lookup refetches on catalog identity change and window
  focus, covering external-to-external destination changes that do not
  flip the private flag.

## Gate state

Do not merge on rounds 6 or 7. The round 8 recheck runs against the
candidate containing this record. The UI lens remains blocked because the
`ui-reviewer` agent does not exist on `main`.
