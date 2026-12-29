# Design panel review: round 3 recheck

- Change: `assistant-instruction-layers`
- Candidate: `a7769f0eeee2809b1e9fae12b47c620490060f55`
- Prior candidate: `6ad52d4497a82b892098f2ca192d72ce90972d02`
- Base: `fc575f756ca94dce47f32b1573321d3951c2b2f7`
- Branch: `feat/assistant-prompt-layers`
- Gate: GOV-14 parallel design-revision recheck plus GOV-19 UI/UX lens, at the spec/design gate before implementation.

## Lens verdicts

| Lens       | Verdict                  | Adversarial verdict | Blocking | Should fix | Nit | Pre-existing | Unresolved |
| ---------- | ------------------------ | ------------------- | -------- | ---------- | --- | ------------ | ---------- |
| Feature    | `pass_with_observations` | `safe_to_commit`    | 0        | 1          | 0   | 0            | 0          |
| Horizontal | `pass_with_observations` | `safe_to_commit`    | 0        | 1          | 0   | 0            | 0          |
| Vertical   | `pass_with_observations` | `safe_to_commit`    | 0        | 1          | 0   | 0            | 0          |
| UI/UX      | `pass_with_observations` | `safe_to_commit`    | 0        | 1          | 0   | 0            | 0          |

Consolidated verdict for the candidate: pass with non-blocking observations. No blocking findings remain.

## Verified reviewer model identities

All four Round 3 reviewer sessions were verified from sanitized session exports (`opencode session export <id> --sanitize`, reading only `info.agent` and `info.model`): agent `reviewer`, model `{"id": "gpt-6.3-astra", "providerID": "openai", "variant": "default"}` for the Feature, Horizontal, Vertical and UI/UX sessions. The artifacts were authored on the `opencode-go` provider in this harness, so Round 3 is recorded as `provider_separated=true`.

## Prior findings closure

All Round 1 and Round 2 findings are resolved in the candidate under review, including F-01, F-04 and UX-04 from Round 2. Unresolved prior findings: 0.

## New findings

| ID     | Lens       | Severity | Finding summary                                                                                                                                            | Disposition                                                                                                                                                                                                               |
| ------ | ---------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F3-01  | Feature    | P3       | INSTR-04 consent clause wording ("nothing low-risk precedes the yes") was broader than the intended unsolicited-offer scope.                               | Non-blocking wording folded into the implementation candidate: consent is scoped to acting on an unsolicited low-risk offer, preserving preliminary read-only checks and directly requested actions.                      |
| HZ3-01 | Horizontal | P3       | Same INSTR-04 consent clause wording as F3-01.                                                                                                             | Folded into the implementation candidate with the F3-01 correction.                                                                                                                                                       |
| V3-01  | Vertical   | P3       | Same INSTR-04 consent clause wording as F3-01.                                                                                                             | Folded into the implementation candidate with the F3-01 correction.                                                                                                                                                       |
| UX3-01 | UI/UX      | P3       | Blocked copy-refresh recovery warning copy was not yet required to name the limit, state that the previous identity was retained, and say what to shorten. | Non-blocking wording folded into the implementation candidate: design and tasks require that exact warning content, programmatic association/announcement, and tests asserting content and clearing when refresh resumes. |

## Next step

Implementation against this design gate, followed by the Round 4 implementation panel recheck on the verified candidate.
