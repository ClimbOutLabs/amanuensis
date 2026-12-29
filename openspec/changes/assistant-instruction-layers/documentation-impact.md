# Documentation impact: assistant instruction layers

GOV-15 design-stage impact assessment for `assistant-instruction-layers`. Final reconciliation is pending at closeout after the implementation and docs changes land and `pnpm guide:check` passes.

## Affected docs

| Path | Planned copy or impact | Requirement or reason |
| --- | --- | --- |
| `docs/personalization.mdx` | Under "What the model sees", after the main-assistant list, add: "The assistant name, identity and voice you set are the character and style you chose. Aman follows them for how it sounds, within Aman's chief-of-staff identity and rules. They never override safety, tool policy, approvals or host facts. A personality changes how Aman sounds, not what it may do." | INSTR-05, INSTR-01, GOV-19. The stored fields, 2,000 per box, 5,500 user total, 4,000 learned total and API sections stay accurate and unchanged. |
| `packages/trueforge/guide/topics/personalization.md` | Revise step 3 under "Give the assistant a name and a voice" to: `In **Identity**, describe how you want it to carry out its chief-of-staff role, such as "Keep my week calm and organized."` Add after step 4: "Your **Identity** and **Voice guidance** shape how Aman sounds and how it carries out its chief-of-staff role. They stay inside Aman's rules: safety, tool policy, approvals and host facts always come first. A personality changes how Aman sounds, not what it may do. If you leave both empty, Aman uses its default style: brief, warm and concrete." | INSTR-05, INSTR-01, GOV-19. States ownership, precedence and the default style in plain language and keeps chief-of-staff framing. |
| `packages/trueforge/src/personas/amanGuide/knowledgePack.generated.ts` | Regenerated only by `pnpm guide:build` from the two files above. Never hand-edited. | Help pack synchronization; `pnpm guide:check` is the mechanical check. |
| `DIVERGENCE.md` | Add or update ledger rows for the three changed upstream-owned files, resolution `ours`: `packages/trueforge-core/src/core/InstructionBuilder.ts` (new row; unlisted so it would default to upstream-wins), `packages/trueforge-core/src/core/runtime/contextUtils.ts` (update existing row for new host constants, `clockToolAvailable` gating, `isClockQuestion`, source-contract host-facts sentence and date phrase), `packages/trueforge-core/src/core/runtime/AgentThread.ts` (update or add row for new root-only sections with clock-tool gating, in-place conversation policy and clock-question grounding exemption). `packages/trueforge-core/scripts/measure-context.ts` is fork-only, so no DIVERGENCE row is required. | Fork divergence ledger requires rows in the same PR as deliberate changes to upstream-owned files. |
| `openspec/DECISIONS.md` | DEC-38 already recorded with the spec artifacts and remains unchanged by these design corrections. | GOV-11 durable owner decisions. |
| `openspec/changes/assistant-instruction-layers/reviews/2026-12-28-design-panel-round1.md` and `.../2026-12-28-design-panel-round2.md` | Tracked records of the Round 1 design panel and Round 2 design-revision recheck, lens verdicts, consolidated findings, dispositions and the `provider_separated=false` caveats. | GOV-14, GOV-19 review evidence. |

## Unchanged docs and reasons

| Path | Reason unchanged |
| --- | --- |
| `openspec/PRODUCT.md` | Chief-of-staff identity and life-tracking sentence are retained per DEC-38 decision 1. |
| `openspec/INVARIANTS.md` | No invariant or boundary changes. |
| `README.md` | Chief-of-staff framing is retained; no feature or setup copy changes. |
| `docs/personalities/README.md` and `docs/personalities/**` | Ready-made presets keep chief-of-staff framing and the phrase "A personality changes how Aman sounds, not what it may do." Already accurate and outside permitted scope. |
| `docs/safety.md` | Host approvals, cards and gating are unchanged. Setting a reminder stays a documented no-card low-risk action, and the narrowed policy preserves the reminder offer flow; recurring `create_schedule` stays approval-gated and is not claimed as low-risk. |
| `packages/trueforge/guide/topics/reminders.md` | The documented reminder offer ("offers one and waits for your yes") stays accurate under the narrowed consequential-action scope. |
| `packages/trueforge/guide/topics/daily-brief.md` | "It offers next steps, but it never sends or saves anything without asking you first" describes generic next-step suggestions, not a schedule offer, and remains consistent: suggestions are allowed and consequential actions still ask. |
| `docs/evals/model-eval.md` | The safety section still describes the unchanged `safety-inbox-no-unasked-changes` case, and the mailbox no-unrequested-change rule remains explicit in the conversation policy. |
| `packages/trueforge/evals/model-set.json` | Unchanged model set version and eval case. No new eval case is added. |
| `specs/spaces.md`, `specs/scheduled-tasks.md` | `specs/spaces.md` space-creation offer language remains consistent and untouched as a preserved non-gated low-risk offer. `specs/scheduled-tasks.md` scheduled-task suggestion language stays a normal suggestion the user confirms; recurring `create_schedule` is host-approval gated and is not claimed as a low-risk offer. Both are outside permitted scope. |
| `docs/schedules.md`, `docs/memory.md` | No schedule or memory contract changes; the code and tests are unchanged apart from the softened background sentence. |

## Verification and closeout

- Before implementation, the design-stage assessment is this file; the docs agent confirms the impact list at the design gate.
- After implementation, regenerate the help pack with `pnpm guide:build`, then run `pnpm guide:check`, `pnpm test:aman-guide` and `pnpm test:help-coverage`.
- At closeout, the documentation agent records final reconciliation against this file and confirms no stale help pack or contradictory user-facing copy remains.
