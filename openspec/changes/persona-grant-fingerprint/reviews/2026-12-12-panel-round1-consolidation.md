# Panel round 1 consolidation (coordinator record)

Candidate reviewed: code commit `5c8f9e77f756421704d180a54f0358a837609353` on
`fix/persona-grant-fingerprint` (base `main` 25a5bd459).
Author: opencode provider, `muse-ember-1.1-free`.

Reviewer attempts before this round, all BLOCKED with no review text:
`openai/gpt-6.2-sol` (ChatGPT usage limit reached), then on owner-approved
substitution `muse/muse-profile-tbh-model-muse-wonder-1.0` and
`muse/muse-profile-tbh-model-muse-ember-1.1` (model unavailable in the
confined runner). See
`privacy-aware-inference-implementation/reviews/2026-12-12-persona-grant-fingerprint-panel.md`
for that record.

Round 1 ran on `opencode/subq-savant-1.4-free`, the reviewer model the owner
directed in this session ("SubQ is available here"). Identity verified by the
coordinator from the runner session export: the three completed lenses ran
as agent `spec-reviewer`, providerID `opencode`, model
`subq-savant-1.4-free`. Provider separation note: the author model also uses
the opencode provider ID. The models are different families, and the owner
directed this reviewer. The overlap is recorded here rather than resolved by
assertion; a stricter different-provider pass remains possible before merge.

Candidate integrity: `candidate-changed-files=[]` after the run. The snapshot
carries no `.git`, so reviewers could not verify the SHA from inside the
tree. This change record now pins the code commits in `verification.md` so
the SHA literal is present in the tree.

## Verdicts

- Feature: BLOCKED. The named change directory did not exist in the
  candidate, so there was no proposal, design, or task list to judge.
- Horizontal: BLOCKED. Same absent change record; no design findings could
  be recorded against invented intent.
- Vertical: BLOCKED for the named change. For the equivalent implemented
  slice traced instead, the lens verdict would be HOLD on P1-2 to P1-6
  (pre-existing defects listed below).
- UI: did not run. Exit 1, "Agent not found: ui-reviewer". The `ui-reviewer`
  agent definition is not on `main`, so the confined runner cannot start
  that lens against a main-based candidate. Recorded as blocked, not passed.

## Dispositions

In scope for this change:

- F-01 / B1 / P1-1 (absent change record): corrected by this change
  directory.
- F-02 (candidate identity in tree): corrected by pinning code commits in
  `verification.md`.
- F-07 / P2-3 (card suppresses stale detection when the examples fetch
  fails, leaving Save disabled): corrected in code commit `c5186aac4`. An
  unknown fingerprint now counts as potentially stale, Save stays available,
  and a Vitest case covers the failed-lookup flow.

Adjacent pre-existing findings, preserved without dilution and explicitly
out of scope for this change (see Non-goals in `proposal.md`):

- Feature F-03 (DEC-19..25 citations in the earlier privacy change record),
  F-04 (CTX scenario coverage), F-05 (`rawAccessFor` single-owner claim),
  F-06 (knowledge examples in the private-to-external dialog), F-08
  (MemorySharing disclosure decision from a possibly stale catalog flag).
- Vertical P1-2 (final-send guard does not refuse a since-denied General
  Memory source), P1-3 (vault stamps not checked at final send), P1-4
  (authorization PATCH validates outside the write lock), P1-5 (import
  writes the sharing file inside its database transaction), P1-6 (boot
  legacy stamping skips the main-assistant grantee and its failure log
  contradicts the read path), P2-1 (no re-confirmation path for an already
  shared vault grant), P2-2 (reference-agent foreground model unresolved on
  first iteration), P2-4 (corrupt sharing file reads as empty), P2-5
  (auxiliary-recipient guard is chat-role only).

These were found by tracing the surrounding privacy slice. Several are
material and should become their own change. None is introduced or worsened
by this diff: the diff does not touch the dispatch guard, vault sharing
stamps, import, boot stamping, or the sharing PUT. P1-4 interacts with the
new refusal only in the fail-safe direction already described in
`design.md` (a raced stamp is withheld at dispatch).

## Accepted trade-offs noted by reviewers

- Stale or unverifiable grants are withheld, not sent (fail closed).
- Private status is the user's declaration, not a verified guarantee
  (PRIV-01).
- Revocation stops future use and cannot retract past disclosures (CTX-04).
- Cross-store atomicity beyond the disclosure lock serialization point is
  not claimed by the earlier design.

## Gate state

Round 1 is BLOCKED for this candidate. The recheck runs against the new
candidate containing this record and the F-07 correction, on the affected
lenses (feature, horizontal, vertical). The UI lens remains blocked until
the `ui-reviewer` agent exists on `main` or the owner directs an
alternative. Do not merge on round 1.
