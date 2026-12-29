# Design panel review: round 2 recheck

- Change: `assistant-instruction-layers`
- Candidate: `6ad52d4497a82b892098f2ca192d72ce90972d02`
- Prior candidate: `75deb71f527146eb556ea757bec16f91155c453b`
- Base: `fc575f756ca94dce47f32b1573321d3951c2b2f7`
- Branch: `feat/assistant-prompt-layers`
- Gate: GOV-14 parallel design-revision recheck plus GOV-19 UI/UX lens, at the spec/design gate before implementation.

## Lens verdicts

| Lens | Verdict | Adversarial verdict | Blocking | Should fix | Nit | Pre-existing | Unresolved |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Feature | `needs_changes` | `not_safe_to_commit` | 2 | 2 | 0 | 0 | 2 |
| Horizontal | `pass_with_observations` | `safe_to_commit` | 0 | 1 | 1 | 0 | 0 |
| Vertical | `pass_with_observations` | `safe_to_commit` | 0 | 1 | 1 | 0 | 0 |
| UI/UX | `pass_with_observations` | `safe_to_commit` | 0 | 1 | 0 | 0 | 1 |

Consolidated verdict for the candidate: `needs_changes` because of the Feature blocking findings. No approval is claimed from Round 2.

## Verified reviewer model identity

All four Round 2 reviewer sessions were verified from sanitized session exports (`opencode session export <id> --sanitize`, reading only `info.agent` and `info.model`): agent `reviewer`, model `{"id": "gpt-6.3-astra", "providerID": "openai", "variant": "default"}` for the Feature, Horizontal, Vertical and UI/UX sessions. The artifacts in this harness were authored on the `opencode-go` provider, so Round 2 is recorded as `provider_separated=true`. Round 1 remains `provider_separated=false` advisory as recorded in its review record.

## Round 1 findings closure

Resolved: F-02, F-03, HZ-01, HZ-02, HZ-03, HZ-04, HZ-05, HZ-06, HZ-07, V-01, V-02, V-03, V-04, V-05, V-06, UX-01, UX-02, UX-03, UX-05, UX-06. Still open: F-01 (blocking, spec clauses), F-04 (should-fix, scenario triggers), UX-04 (should-fix, copy-refresh cap).

## New and open findings

All findings below are corrected in the iteration 3 candidate; Round 3 recheck is pending.

| ID | Lens | Severity | Status | Finding summary | Disposition in this revision |
| --- | --- | --- | --- | --- | --- |
| F-01 | Feature | P2 | Blocking, still open from Round 1 | Spec dropped DEC-38 guarantees: small talk, no padding, wait-for-yes before acting, saved-identity provenance. | Corrected in the iteration 3 candidate: INSTR-01 restores small talk and no artificial cap or padding with concise/expansive length matching; INSTR-04 restores waiting for the person's yes before acting; INSTR-09 states trusted person provenance for a saved identity and no provenance recording for the host default. Round 3 recheck pending. |
| F-04 | Feature | P3 | Should-fix, still open from Round 1 | INSTR-03 and INSTR-06 scenarios were not concrete observable triggers. | Corrected in the iteration 3 candidate: INSTR-03 uses a saved-identity state with host-policy observation; INSTR-06 uses remembered background with a greeting trigger. INSTR-05 observable prompt-structure scenario kept. Round 3 recheck pending. |
| F2-01 | Feature | P2 | Blocking, new | Tasks Wave 1.1 stop condition forbade prefixed/wrapped saved identity in a way that contradicted the required precedence lead-in and CDATA wrapper. | Corrected in the iteration 3 candidate: the stop condition forbids modifying saved identity text, prefixing it with default identity text, replacing it, or leaving it outside CDATA, and explicitly allows and requires the fixed host lead-in and section CDATA. Design wording states the lead-in is host framing, not default identity text. Round 3 recheck pending. |
| F2-02 | Feature | P3 | Should-fix, new | Copy-refresh eligibility did not cover the normalized draft, cross-tab edits, replacement semantics, learned-content exclusion, or blocked-refresh recovery. | Corrected in the iteration 3 candidate: eligibility uses the normalized current draft including unsaved cross-tab edits, replaces identity, excludes separately bounded learned content, re-evaluates both caps on Name-refresh, keeps the prior copy with an inline limit message when blocked, and resumes refresh once the draft fits again. Tests cover cross-tab edits, both cap crossings, recovery after shortening Name, and over-cap helper text. Round 3 recheck pending. |
| HZ2-01 | Horizontal | P3 | Should-fix, new | Same copy-refresh cap gap as F2-02. | Corrected in the iteration 3 candidate with the F2-02 correction. Round 3 recheck pending. |
| HZ2-02 | Horizontal | P3 | Nit, new | Same stop-condition contradiction as F2-01. | Corrected in the iteration 3 candidate with the F2-01 correction. Round 3 recheck pending. |
| V2-01 | Vertical | P3 | Should-fix, new | Same copy-refresh cap gap as F2-02. | Corrected in the iteration 3 candidate with the F2-02 correction. Round 3 recheck pending. |
| V2-02 | Vertical | P3 | Nit, new | Same stop-condition contradiction as F2-01. | Corrected in the iteration 3 candidate with the F2-01 correction. Round 3 recheck pending. |
| UX-04 | UI/UX | P3 | Should-fix, still open from Round 1 | Copied default could exceed the field or total cap, including after Name edits. | Corrected in the iteration 3 candidate with the F2-02 correction: both caps are checked against the normalized draft on copy and on automatic refresh, with disable/inline limit messages and recovery. Round 3 recheck pending. |

Vertical also noted that existing `AgentThreadReadOnly.test.ts` coverage, including its guide-tool exception assertions, stays unchanged and is supplemented rather than replaced by the new read-only assertions; design and tasks now state this explicitly.

## Next step

Round 3 recheck of the affected lenses against the iteration 3 candidate.
