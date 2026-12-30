# Design panel review: round 1

- Change: `assistant-instruction-layers`
- Candidate: `75deb71f527146eb556ea757bec16f91155c453b`
- Base: `fc575f756ca94dce47f32b1573321d3951c2b2f7`
- Branch: `feat/assistant-prompt-layers`
- Gate: GOV-14 parallel design panel plus GOV-19 UI/UX lens, at the spec/design gate before implementation.

## Lens verdicts

| Lens       | Verdict                  | Blocking | Should fix | Nit | Pre-existing |
| ---------- | ------------------------ | -------- | ---------- | --- | ------------ |
| Feature    | `needs_changes`          | 3        | 1          | 0   | 0            |
| Horizontal | `needs_changes`          | 1        | 4          | 2   | 0            |
| Vertical   | `needs_changes`          | 2        | 3          | 1   | 0            |
| UI/UX      | `pass_with_observations` | 0        | 4          | 2   | 0            |

Consolidated verdict for the candidate: `needs_changes`.

## Provider separation caveat

Round 1 reviewers ran on the default `opencode-go/deepseek-v4.1-flash` in this harness. Recorded as `provider_separated=false` (advisory round); this is not a provider-separated review. The Round 2 recheck will run on `openai/gpt-6.3-astra`.

## Consolidated findings

Blocking:

- F-01 (Feature): spec fidelity gaps against DEC-38.
- F-02 (Feature) / V-01 (Vertical): design current-state drift from base.
- F-03 (Feature) / HZ-01 (Horizontal) / V-02 (Vertical): `noTaskNoTools.test.ts` missing from permitted scope and tasks.
- HZ-06 (Horizontal, nit): seam and preamble arithmetic drift.

Should fix:

- F-04 (Feature): unobservable scenarios in the spec.
- HZ-02 (Horizontal): divergence-ledger plan.
- HZ-03 (Horizontal): background sentence edit not made explicit from base.
- HZ-04 (Horizontal): `isClockQuestion` matcher too broad.
- HZ-05 (Horizontal): agent-identity precedence over a saved identity.
- V-03 (Vertical): prompt-report baseline and ledger plan.
- V-04 (Vertical): docs-impact rows and preamble math.
- V-05 (Vertical): saved-identity provenance after identity leaves `<personalization-context>`.
- UX-01 (UI/UX): Identity placeholder wording.
- UX-02 (UI/UX): copied default versus Name edits and label synchronization.
- UX-03 (UI/UX): documentation-impact rows against actual base docs.
- UX-04 (UI/UX): copied default over the field or total cap.

Nits:

- HZ-07 (Horizontal): documentation-impact detail.
- V-06 (Vertical): sub-agent wording in the spec.
- UX-05 (UI/UX): default block presentation without pushing Save below the fold.
- UX-06 (UI/UX): accessibility of helper, default block and Start control.

## Disposition

Corrected in the iteration 2 candidate; Round 2 recheck pending. No approval is claimed from Round 1.
