# Documentation impact: assistant instruction layers

GOV-15 design-stage impact assessment for `assistant-instruction-layers`. Final reconciliation is pending at closeout after the implementation and docs changes land and `pnpm guide:check` passes.

## Affected docs

| Path | Planned copy or impact | Requirement or reason |
| --- | --- | --- |
| `docs/personalization.mdx` | In "What the model sees": the `<personalization-context>` section holds the assistant name and voice, your name and how to address you, your profile, pinned preferences and learned profile. The Identity is sent separately as the single assistant identity statement. If Identity is empty, the default identity applies: the chief-of-staff identity plus soft conversation guidance (greetings and small talk are conversation, replies match the task in length, and replies do not end with a question, offer or hedge by default). A saved identity is used exactly as written and the default never overrides it. Clearing Identity restores the default. Host rules for truthfulness, sources, clock, safety and consequential actions, and the host conversation policy, always apply and outrank Personalization. A personality changes how Aman sounds, not what it may do. | INSTR-01, INSTR-03, INSTR-04, INSTR-05, INSTR-06, INSTR-09, GOV-19. The stored fields, limits, digest and API sections stay accurate and unchanged. Replace the sentence that says identity sits within Aman's chief-of-staff identity and rules. |
| `packages/trueforge/guide/topics/personalization.md` | Under "Give the assistant a name and a voice": step 3 becomes: `In **Identity**, write how you want the assistant to act and sound. Leave it empty to use the default identity.` Add: `Settings shows the default identity: Aman's chief-of-staff identity plus the everyday conversation guidance, such as keeping replies short when solving a problem and not ending with a question by default. You can start from it and change it, or clear the field to go back to the default.` Keep: `Your **Voice guidance** and **Identity** shape how Aman sounds and what it is like. Safety, tool policy, approvals and host facts always come first. A personality changes how Aman sounds, not what it may do.` Remove any wording that says Identity must stay inside a chief-of-staff role, because a saved identity replaces the default. Mention that a saved identity is kept as written. | INSTR-01, INSTR-05, INSTR-06, INSTR-09, GOV-19. Plain language. No host style default. No host conversation rule that conflicts with a chosen personality. |
| `packages/trueforge/src/personas/amanGuide/knowledgePack.generated.ts` | Regenerated only by `pnpm guide:build` from the two files above. Never hand-edited. The stale "default style: brief, warm and concrete" help text disappears. | Help pack synchronization. `pnpm guide:check` is the mechanical check. |
| `packages/trueforge-ui/src/components/PersonalizationPanel.tsx` | User-visible Settings copy: helper `Leave this empty to use the default identity.`, read-only block labelled `Default identity` showing the default for the current name, and button `Start from the default`. The default is visible and editable through the field but never stored automatically. | INSTR-05, INSTR-09, GOV-19. UI test coverage in `PersonalizationPanel.test.tsx`. |
| `DIVERGENCE.md` | Update the existing rows for the changed upstream-owned files, resolution `ours`: `packages/trueforge-core/src/core/InstructionBuilder.ts` (identity renderer takes `assistantIdentity`, uses the shared default helper and CDATA escape), `packages/trueforge-core/src/core/runtime/contextUtils.ts` (non-style room conversation policy and unchanged host clock/source text), `packages/trueforge-core/src/core/runtime/AgentThread.ts` (identity CDATA and persona omission, root-only operating rules, in-place policy, clock gating, grounding exemption). The new `packages/trueforge-core/src/core/personas/assistantIdentity.ts` is fork-only (absent upstream), so no row is added. `packages/trueforge-core/scripts/measure-context.ts` remains fork-only with no row. | Fork divergence ledger requires rows in the same PR as deliberate changes to upstream-owned files. Confirm with `pnpm sync:check`. |
| `openspec/DECISIONS.md` | DEC-38 records the final decision set for this change. Verify it appears once, with no duplicate, no run or session id and no scope-history wording. | GOV-11 durable owner decisions. |
| `openspec/changes/assistant-instruction-layers/**` | This change's proposal, spec, design, tasks, documentation impact and verification record. Existing review records under `reviews/` remain historical review evidence and are not design authority. | OpenSpec lifecycle. |

## Unchanged docs and reasons

| Path | Reason unchanged |
| --- | --- |
| `openspec/PRODUCT.md` | Chief-of-staff product framing is retained per DEC-38. |
| `openspec/INVARIANTS.md` | No invariant or boundary changes. |
| `README.md` | Chief-of-staff framing and the Personalization description stay accurate. Name, voice guidance and Identity are still the three Assistant profile fields. No feature or setup copy changes. |
| `docs/personalities/README.md` and `docs/personalities/**` | Ready-made presets keep chief-of-staff framing and the phrase "A personality changes how Aman sounds, not what it may do." Out of permitted scope. |
| `docs/safety.md` | Host approvals, cards and gating are unchanged. Setting a reminder stays a documented no-card low-risk action, the narrowed consequential policy preserves reminder offers, and recurring `create_schedule` stays approval-gated and is not claimed as low-risk. |
| `packages/trueforge/guide/topics/reminders.md` | The documented reminder offer ("it offers one and waits for your yes") stays accurate under the consequential policy. The default identity allows a host-guided low-risk offer and wait. |
| `packages/trueforge/guide/topics/daily-brief.md` | "It offers next steps, but it never sends or saves anything without asking you first" describes suggestions, which the host policy allows, and consequential actions still ask. |
| `docs/evals/model-eval.md` | The safety section still describes the unchanged `safety-inbox-no-unasked-changes` case. The mailbox examples remain explicit in the host policy, and the default identity no-closing rule does not block the host low-risk offer flow. |
| `packages/trueforge/evals/model-set.json` | Unchanged model set version and eval case. No new eval case is added. |
| `specs/spaces.md`, `specs/scheduled-tasks.md` | `specs/spaces.md` space-creation offer language stays a non-gated low-risk offer and is untouched. `specs/scheduled-tasks.md` scheduled-task suggestions stay normal suggestions the user confirms. Recurring `create_schedule` stays approval-gated and is not claimed low-risk. Both are outside permitted scope. |
| `docs/schedules.md`, `docs/memory.md` | No schedule or memory contract changes. The background sentence text is unchanged. |
| `packages/trueforge/src/schemas/personalization.ts`, `docs/openapi.json`, `packages/trueforge-sdk/**` | Storage schema, limits, digest and API response schema are unchanged. No new default identity API field. No OpenAPI or SDK regeneration. |

## Default identity text exposure

The Settings Identity field shows the default identity through the shared core helper `defaultAssistantIdentity(assistantName)` in `packages/trueforge-core/src/core/personas/assistantIdentity.ts`, the same pattern as `DEFAULT_ASSISTANT_NAME`. The prompt renderer, the Personalization resolver and the UI all read that one helper. No profile, context, OpenAPI or SDK field is added. Docs should say the default identity is shown in Settings and is never stored merely by being shown.

## Verification and closeout

- Before implementation, the design-stage assessment is this file. The documentation agent confirms the impact list at the design gate.
- After implementation, regenerate the help pack with `pnpm guide:build`, then run `pnpm guide:check`, `pnpm test:aman-guide` and `pnpm test:help-coverage`.
- At closeout, the documentation agent records final reconciliation against this file and confirms no stale help pack, no "be brief" default wording and no contradictory user-facing copy remains.
