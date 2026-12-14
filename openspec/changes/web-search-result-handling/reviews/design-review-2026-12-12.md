# Design review record: web-search-result-handling

Candidate: `07701caa2`. Panel: fresh Lightning subagents, read-only, no
cross-lens visibility (GPT quota blocked, DEC-30 deviation continues).
Sessions: Feature `ses_d9231a26bffehedNk0fZOoUFuB`, Horizontal
`ses_d9231a268ffeaMTHJn7UCmUNq1`, Vertical
`ses_d9231a267ffezQS7BRiPnqYlF4`, UI/UX
`ses_d9231a259ffef2SEBkbTMC28zv`. Identity not verified from session
exports by the coordinator.

## Verdicts

- Feature: PASS (no findings, full WEB-to-wave trace clean).
- Horizontal: HOLD (3 claimed P1s).
- Vertical: HOLD (3 P1s, 4 P2s, all implementation-conformance graded).
- UI/UX: HOLD (1 P1, 2 P2, 2 P3, all absence-of-wave-5-work graded).

## Coordinator dispositions

Accepted as design corrections:

- **Credential exclusion seam (Horizontal Cred-Exl).** Closed in design
  choice 3: `largeToolResponse` gains a held-secrets provider option bound
  at turn-resource assembly to the same `createOutboundSecretSource`
  provider behind `SentinelServices.outboundSecrets`, applied only at the
  preservation boundary, reusing `normalizeSecrets`. Provider failure
  takes the honest not-saved path. Synthetic-secret acceptance fixture in
  wave 3.
- **Exact tool-info field names (UI F1).** Choice 8 now names
  `spill_identity`, `spill_size`, `spill_shown_count`,
  `spill_omitted_count`, and `spill_state`, rendered through dedicated
  optional props following the `searchedQuery` pattern, not `noticeSlot`
  (UI F2).
- **Cross-turn ceiling scope (Horizontal G4).** Choice 2 now states the
  ceiling is per chat and per turn, with no sharing across concurrent
  chats.

Rejected as design-review blockers, preserved as build obligations:

- Horizontal H-01 and Vertical H-01 (content binding): choice 3 already
  makes the durable event canonical and the sandbox file disposable, and
  choice 5 verifies tenant, chat, and digest against the canonical copy
  before serving each part. The findings grade the pre-change sandbox
  spill path.
- Horizontal V-02 and Vertical V-02/F-03 (post-budget spill copy and cap
  arithmetic): choice 2 raises thresholds and budgets together, and
  choice 3 spills `rawContent`. The findings grade current constants and
  the current upload path.
- Vertical V-01, V-05, V-07, V-08 and UI F1 to F5 as absence findings:
  each names a wave 2, 4, or 5 deliverable. The design header now states
  this status explicitly so rechecks judge the plan, not the unbuilt
  code.
- Vertical F-05 (speculative Tavily approval edge): carried as a design
  investigation item for wave 2 tests, not a design defect.

## Gate

Design review recheck of Horizontal, Vertical, and UI/UX on their findings
as dispositioned above. Feature PASS stands. No implementation starts
until the recheck passes.

## Recheck disposition (2026-12-12, candidate `4fdb962c7`)

Feature PASS (round 1). UI/UX PASS on recheck: F1 to F5 closed on the
design text. Vertical PASS on recheck: V-01, V-02, H-01, F-03, V-05, V-07,
and V-08 closed against choices 2, 3, 5, 6, 7, and 8. Horizontal PASS on
recheck: H-01, V-02, and Cred-Exl closed, including the chosen
held-secrets provider seam and the per-chat per-turn ceiling scope. No new
design defects were introduced by the revision in any lens.

Final design disposition: PASS on all four lenses. The design gate
clears. Implementation waves 1 to 6 in `tasks.md` are authorized next,
under buildbox execution rules, with Verify to follow against the built
candidate.
