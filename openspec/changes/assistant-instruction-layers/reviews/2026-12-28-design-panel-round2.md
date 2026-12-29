# Design panel review: round 2 recheck

- Change: `assistant-instruction-layers`
- Candidate: `562cc676bf47582f3dd0c56a47f570a6017bbce3`
- Prior candidate: `f96724a87df57d4d9e4cae168af4c831be1ced71`
- Base: `fc575f756ca94dce47f32b1573321d3951c2b2f7`
- Branch: `feat/assistant-instruction-layers`
- Gate: GOV-14 parallel design-revision recheck plus GOV-19 UI/UX lens, at the spec/design gate before implementation.

## Lens verdicts

| Lens | Verdict | Adversarial verdict | Blocking | Should fix | Nit | Pre-existing | Unresolved |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Feature | `pass_with_observations` | `safe_to_commit` | 0 | 2 | 2 | 0 | 0 |
| Horizontal | `needs_changes` | `not_safe_to_commit` | 1 | 0 | 2 | 0 | 0 |
| Vertical | `pass_with_observations` | `safe_to_commit` | 0 | 0 | 1 | 0 | 0 |
| UI/UX | `pass` | `safe_to_commit` | 0 | 0 | 0 | 0 | 0 |

Consolidated verdict for the candidate: `needs_changes` because of the blocking read-only prompt finding HZ2-01. No approval is claimed from Round 2.

## Provider separation caveat

Round 2 authors and reviewers ran on the same configured provider in this harness. Recorded as `provider_separated=false`. This is not a provider-separated review and must not be cited as one.

## Round 1 findings closure

All Round 1 findings are resolved in the candidate under review: F-01, F-02, F-03, F-04, HZ-01, HZ-02, HZ-03, HZ-04, HZ-05, HZ-06, V-01, V-02, V-03, V-04, V-05, V-06, UX-01, UX-02, UX-03, UX-04. Unresolved Round 1 findings: 0.

## New findings and dispositions

All findings below are corrected in this revision; Round 3 recheck is pending.

| ID | Lens | Severity | Status | Requirement | Candidate file/line | Finding summary | Disposition in this revision |
| --- | --- | --- | --- | --- | --- | --- | --- |
| HZ2-01 | Horizontal | P2 | Blocking | INSTR-02, INV-02 | `design.md` wording plan; `AgentThread.ts` read-only path; `AgentThreadReadOnly.test.ts:125,159` | New prompt texts name `get_current_datetime`; read-only definitions still render root host sections and `<source-discovery>` via `addBundleGuidance`, while the clock tool is withheld, so the serialized request would contain the literal and break two unchanged read-only tests and the no-tools prompt guarantee. | Corrected in this revision: `createHostOperatingRulesPrompt({ clockToolAvailable })` and `createSourceDiscoveryContract({ shellCanFetch, clockToolAvailable })` omit the tool name when `clockToolAvailable` is false (`!this.definition.readOnly`), keep host date and time-zone authority and the date phrase, add a read-only prompt assertion in `instructionLayers.test.ts`, leave `AgentThreadReadOnly.test.ts` unchanged, and add a GOV-16 read-only boundary row. Round 3 recheck pending. |
| F2-01 | Feature | P3 | Non-blocking | DEC-38, INSTR-02 | `proposal.md` non-goals; `DECISIONS.md` DEC-38; `design.md` owner decisions and risk | Non-goal and DEC-38 "no host-side intent classifier" wording did not acknowledge the narrow pure-clock `isClockQuestion` predicate. | Corrected in this revision: proposal non-goal, DEC-38 and design state that the only host-side question predicate is the narrow pure-clock grounding-guard exemption required by INSTR-02 and that it does not classify intent, choose tools or authorize actions. Round 3 recheck pending. |
| F2-02 | Feature | P3 | Non-blocking | INSTR-03, INSTR-04 | `design.md` wording plan, boundary row and test plan; `specs/scheduled-tasks.md:15`; `scheduleCapability.ts:364,408`; `docs/safety.md:73` | "Scheduled-task suggestions" were listed as preserved low-risk offers even though recurring `create_schedule` is host-approval gated; only `set_reminder` has the explicit no-approval offer path. | Corrected in this revision: preserved non-gated low-risk offers are reminder, connection and space-creation offers; scheduled-task suggestion copy stays a normal suggestion the user confirms; approval-gated recurring `create_schedule` is not claimed as low-risk; daily-brief copy is described as generic next-step suggestions. Proposal, design, boundary row and docs impact aligned. Round 3 recheck pending. |
| F2-03 | Feature | P3 | Nit | INSTR-08 | `design.md:124` | Historical preamble slack arithmetic was off. | Corrected in this revision: for the three-field example the 417-char preamble renders 6,026 chars (26 over cap) and the 349-char variant 5,958 (42 under); at-most-214 limit and 207-char choice with 5,993 worst case kept. Round 3 recheck pending. |
| F2-04 | Feature | P3 | Nit | GOV-05, GOV-15 | `reviews/2026-12-28-design-panel-round1.md:33,45,48` | Round 1 record referenced a nonexistent verification file and a removed no-personality scenario. | Corrected in this revision: F-04 and V-06 dispositions cite the measured 674-word `wc -w` count and future closeout verification record; UX-03 cites the INSTR-05 requirement sentence at `spec.md:51`. Round 3 recheck pending. |
| HZ2-02 | Horizontal | P3 | Nit | GOV-16, DIVERGENCE ledger | `design.md` affected contracts; `documentation-impact.md`; `tasks.md` Wave 3.2 | `measure-context.ts` was listed for a DIVERGENCE row though it is fork-only (absent upstream and imports fork-only `NO_TASK_NO_TOOLS_PROMPT`). | Corrected in this revision: ledger coverage names only the three upstream-owned changed files (`InstructionBuilder.ts` new row; `contextUtils.ts` and `AgentThread.ts` existing rows updated), resolution `ours`; `measure-context.ts` explicitly needs no row. Round 3 recheck pending. |
| HZ2-03 | Horizontal | P3 | Nit | INSTR-08 | `design.md:124` | Same historical preamble arithmetic slip as F2-03. | Corrected in this revision with the F2-03 fix. Round 3 recheck pending. |
| V2-01 | Vertical | P3 | Nit | process | `tasks.md:34` | Unit 4.3 called the post-implementation panel "Round 2 recheck" while Round 2 was the design-revision recheck. | Corrected in this revision: Unit 4.3 now says panel recheck of the implementation candidate (Round 3 if the design-revision Round 2 recheck is recorded); design and proposal references aligned to Round 2 design recheck and Round 3 next. Round 3 recheck pending. |

UI/UX raised no new findings and confirmed the 207-character preamble, planned docs copy and `documentation-impact.md` remain clear and consistent.

## Next step

Round 3 recheck of the affected lenses against the committed revision after these corrections.
