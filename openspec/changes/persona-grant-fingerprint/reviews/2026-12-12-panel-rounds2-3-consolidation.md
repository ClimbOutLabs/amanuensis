# Panel rounds 2 and 3 consolidation (coordinator record)

Round 1 is recorded in `2026-12-12-panel-round1-consolidation.md` (BLOCKED:
absent change record, UI agent missing). All rounds ran on
`opencode/subq-savant-1.4-free` at the owner's direction, in confined
read-only sessions. Candidate-changed-files was empty after every run.
Reviewer identity from session exports was verified for round 1; the same
runner and model were used for rounds 2 and 3.

## Round 2 (candidate 296186691)

- Horizontal: PASS bounded to the lens. H-01 to H-06 P2s carried forward.
- Feature: HOLD, no P1. F-1 null-current-equals-null-recorded lockout, F-2
  absent-vs-null conflation, F-3 untested unverifiable-move branch, F-4 route
  descriptions, F-5 revocation blocked on unclassifiable models.
- Vertical: HOLD. V1 revocation blocked, V2 null fingerprint treated as
  matching, V3 overstated evidence claims, V4 candidate SHA not pinned.

Dispositions, corrected in commit 09b0a417e:

- F-5/H-01/V1: server refuses only new grants on unclassifiable models and
  preserves unchanged grants verbatim; Jest case added.
- F-1/F-2/H-02/V2: card distinguishes absent (unknown), null
  (unclassifiable, choose-the-model guidance), and string fingerprints;
  Vitest cases added.
- F-3/H-04/V3: the unreachable unverifiable-move branch was removed; the
  pre-existing availability 422 is the evidenced refusal, with a new Jest
  case. Evidence claims corrected.
- F-4/H-05: route descriptions updated for both new refusal causes.
- F-2 (round 2 numbering) absent-field Vitest case added; F-6 parser string
  and null cases added; F-7 wording aligned; F-8 fetch cost noted as bounded
  local reads on the settings page.

## Round 3 (candidate 09b0a417e)

- Feature: HOLD, no P1. F-01 candidate-identity contradiction in
  verification, F-02 revocation coupled to the other source's disclosure,
  F-03 CTX-07 vs approved CTX-02, F-04 owner decision for no-repair not
  recorded, F-05 CTX-08 null scenario missing.
- Horizontal: HOLD, no P1. H-1 fingerprint not refetched on designation
  change, H-2 revocation/disclosure coupling, H-3 missing concurrency and
  partial-write matrix rows, H-4 required wire field compatibility, H-5
  owner decision, H-6/H-7 P3s.
- Vertical: HOLD with V-01 P1 (dialog copy claimed private while the server
  had refused as external).

Dispositions, corrected in the round 4 candidate:

- V-01: the dialog opened from a server refusal now uses the server's
  external classification; test asserts dialog copy.
- F-02/H-2/V-04: card sends only changed decisions, plus stale grants except
  on pure revocations; composed-state Vitest cases added.
- H-1/V-02: fingerprint refetches when the catalog designation changes and
  resets to unknown first.
- V-03: provider reloads personas after a failed write; the context card
  closes its dialog on a stale-revision conflict.
- H-3: concurrency and partial-write rows added to the design matrix,
  marked adjacent where pre-existing.
- H-4: `class_fingerprint` is optional in the wire schema.
- H-6: no dialog opens for a known-unclassifiable model.
- H-7: classification errors read as unclassifiable (fail closed) instead
  of 500.
- F-01: verification commit list corrected and ordered.
- F-03: CTX-02 reconciled by a MODIFIED delta stating the CTX-07 exception.
- F-04/H-5: delegated no-auto-repair rationale recorded in the proposal
  (owner approval of CTX-07/CTX-08 and the no-repair scope remains F-01 in
  round 4 and is escalated to the owner, not assumed).
- F-05: CTX-08 null scenario added.
- Vertical G-01/G-02: dispatch guard unit tests added; stale external
  server re-confirmation remains analytically covered and is recorded as a
  gap in verification, not overstated.

## Accepted residuals recorded at round 4

- Memory Sharing panel (CTX-05 second surface): the persona card is the
  re-confirmation surface for stale grants. The sharing panel keeps its
  existing toggle behavior and generic failure line; stale indication there
  is deferred to a separate change.
- Disclosure revision binding (round 4 H-05): `safeguardRevision` binds the
  recorded state, destination, and examples, not the proposed decisions.
  Pre-existing; recorded as accepted risk for this change.
- Persona PUT dialog sections derive from the list snapshot while the
  revision binds current server state; a concurrent change yields a 409
  (fail closed) rather than an undisclosed commit. Accepted residual.
