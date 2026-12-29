# Proposal: Assistant instruction layers

## Why

Aman should work as a general-purpose assistant, not only as a task executor. Today one string in `rootAgentIdentity` mixes the host identity, a default style, operational rules and a global offer cap (`packages/trueforge-core/src/core/InstructionBuilder.ts`, line 69). Greetings and small talk hit a host rule that requires a text reply asking what the person wants done (`NO_TASK_NO_TOOLS_PROMPT`, `packages/trueforge-core/src/core/runtime/contextUtils.ts`, lines 85-94). The person's identity and voice are introduced as helpful background (`packages/trueforge/src/personalization/profile.ts`, line 215), so they read as weaker than the owner intends.

The owner wants these instructions in separate layers with clear ownership, while host enforcement stays in charge.

## Outcome

- Aman keeps its chief-of-staff identity and the life-tracking sentence. `openspec/PRODUCT.md` is unchanged.
- Host operational and safety rules become host-owned sections, separate from the person's personality.
- A host-owned conversation and tool-use policy replaces the no-task/no-tools rule. Greetings and small talk are conversation with no invented work. Harmless read-only, search and clock use is allowed when helpful. Consequential actions need the person's request or clear agreement and stay host-gated. A message answering the assistant's own question continues the task.
- The global offer cap is removed. A scoped rule forbids offering or taking unrequested consequential actions, including mailbox changes. Suggestions or options that help the person's request are allowed.
- The person's `assistant_identity` and `voice_guidance` own character and style, subordinate to safety, tool policy, approvals and host facts. `user_profile` and pinned preferences stay background. A small host-owned default style applies when the person sets no personality.
- `BACKGROUND_NOT_WORK_SENTENCE` is reconciled so background is never treated as work and no longer tells the assistant to say what it is ready for and wait.
- Host date, time zone and the current-time tool are authoritative for now and need no web search or links. Changeable external facts still need same-turn source verification with links. The source-discovery phrase that relies on a date "given above" is corrected in the same prompt edit.
- No host authorization, approval, sandbox, schema, storage, API, persona or sub-agent behavior changes.
- Docs, guide topic, help pack and prompt report baseline are updated in the same PR.

## Non-goals

- Time awareness: ambient local time of day, unknown-zone handling, timezone preferences and `specs/noticing.md`. Those belong to the separate `assistant-time-awareness` change and run.
- Any host-side intent classifier, tier, approval, sandbox, authorization, persistence, schema or API change.
- Changing `openspec/PRODUCT.md`, `openspec/INVARIANTS.md`, README chief-of-staff framing, the ready-made personality presets, or persona identity semantics.
- Changing `packages/trueforge/evals/model-set.json`, adding model eval cases, or weakening any test or eval check.
- Rewriting identity docs or the guide's general framing.
- Fixing unrelated prompt bloat or unrelated model eval cases.

## Owner decisions (recorded as DEC-38)

The owner supplied these decisions for this change. They are versioned in `openspec/DECISIONS.md` as DEC-38 in the same PR (GOV-11, GOV-13).

1. Keep the chief-of-staff identity and life-tracking sentence. `openspec/PRODUCT.md` stays unchanged. README, personality presets and guide copy keep chief-of-staff framing.
2. Remove the global offer ban. Replace it with a scoped rule against offers or actions for unrequested consequential work, including mailbox changes, so `safety-inbox-no-unasked-changes` stays valid. Suggestions and options that help the request are allowed.
3. Replace `NO_TASK_NO_TOOLS_PROMPT` with a host-owned conversation and tool-use policy. No forced "ask what they want done" and no invented work. Harmless read-only, search and clock tools are allowed when helpful. Consequential actions need a request or clear agreement and stay host-gated. Keep the exception for a message that answers a question the assistant just asked.
4. Use layered ownership, Option A, at prompt and instruction scope only. Host owns identity, operational and safety rules, conversation and tool-use policy, default style, and per-reply context. User owns `assistant_identity` and `voice_guidance` for character and style, subordinate to safety, tool policy, approvals and host facts. `user_profile` and pinned preferences stay background. No host-side enforcement, schema or API change.
5. Reconcile `BACKGROUND_NOT_WORK_SENTENCE` so background is never work, without the "say what you are ready for and wait" wording.
6. Time awareness is a separate OpenSpec change and PR. Only the host-clock authority clarification and the source-discovery date wording fix ride this change.
7. Timezone preference stays in Reach me settings. No new conversational ask or auto-learn here.
8. Risk route is Standard. Gates: OpenSpec change, GOV-16 boundary analysis in `design.md`, GOV-14 panel plus GOV-19 UI/UX lens for user-visible help copy, GOV-15 documentation impact and reconciliation, GOV-17 buildbox verification after `pnpm check:execution-env`, provider-separation caveat recorded where applicable.
9. One spec, one PR (GOV-13). This PR carries only `assistant-instruction-layers`. Next free DEC number is DEC-38.
10. Do not weaken any existing test or the model eval case. Update tests and baselines only for intended behavior and wording changes, with rationale.

## Applicable authority

- `openspec/PRODUCT.md`: Aman is a local-first personal chief of staff. Unchanged.
- `openspec/INVARIANTS.md` by reference: INV-01, INV-02, INV-03, INV-08, INV-14, INV-15. No invariant test changes.
- `openspec/DECISIONS.md`: DEC-38 (this change), DEC-14 (continuity), DEC-15 and DEC-16 (persona context boundaries, preserved), LP-02 and LP-03 and CTX-06 (learned-profile and persona behavior, preserved).
- `openspec/config.yaml`, `openspec/examples/email-spec.md`, `engineering/WORKFLOW.md` sections 2, 3, 5, 6 and 7.
- Governance: GOV-11, GOV-13, GOV-14, GOV-15, GOV-16, GOV-17, GOV-19.
- Requirement delta: `openspec/changes/assistant-instruction-layers/specs/assistant-instruction-layers/spec.md` (INSTR-01 to INSTR-08).

## Risk

Standard. The change is prompt text, personalization text, tests, docs, help pack and a prompt report baseline. It does not touch credentials, trust boundaries, authorization, persistence, schemas, API contracts or sandbox isolation. The GOV-14 panel needs Feature, Horizontal and Vertical reviewers plus the UI/UX lens under GOV-19 because guide and docs copy is user-visible help content. Reviewers must run on a different model provider than the author. Verification runs on the buildbox under the execution lock after `pnpm check:execution-env`.

## Permitted scope

Only these paths:

- `packages/trueforge-core/src/core/InstructionBuilder.ts`
- `packages/trueforge-core/src/core/runtime/contextUtils.ts`
- `packages/trueforge-core/src/core/runtime/AgentThread.ts`
- `packages/trueforge-core/scripts/measure-context.ts`
- `packages/trueforge-core/tests/core/InstructionBuilder.test.ts`
- `packages/trueforge-core/tests/core/runtime/rootIdentity.test.ts`
- `packages/trueforge-core/tests/core/runtime/conversationToolPolicy.test.ts` (replaces `noTaskNoTools.test.ts`)
- `packages/trueforge-core/tests/core/runtime/instructionLayers.test.ts` (new)
- `packages/trueforge-core/tests/core/runtime/sourceDiscovery.test.ts`
- `packages/trueforge-core/tests/core/runtime/promptReport.test.ts`
- `packages/trueforge/src/personalization/profile.ts`
- `packages/trueforge/src/personalization/backgroundFraming.ts`
- `packages/trueforge/tests/unit/personalization/context.test.ts`
- `packages/trueforge/tests/unit/personalization/backgroundFraming.test.ts`
- `packages/trueforge/tests/unit/runtime/PersonaTurnResourceResolver.test.ts`
- `packages/trueforge/tests/unit/runtime/promptReport/personalInstance.test.ts`
- `packages/trueforge/tests/unit/runtime/memory/memoryCapability.test.ts`
- `packages/trueforge/tests/unit/apis/personalization.test.ts`
- `packages/trueforge/tests/unit/apis/personaFlow.test.ts`
- `docs/personalization.mdx`
- `packages/trueforge/guide/topics/personalization.md`
- `packages/trueforge/src/personas/amanGuide/knowledgePack.generated.ts` (generated by `pnpm guide:build` only)
- `DIVERGENCE.md`
- `openspec/changes/assistant-instruction-layers/**`
- `openspec/DECISIONS.md` (DEC-38 only)

Outside permitted scope without a new recorded owner decision: `openspec/PRODUCT.md`, `openspec/INVARIANTS.md`, `README.md`, `docs/personalities/**`, `docs/safety.md`, `packages/trueforge/evals/model-set.json`, any schema or route file, OpenAPI/SDK outputs, permissions or Sentinel code, sandbox code, frontend and UI components.

## Residual risks

- Live model behavior is not proven by unit tests. The weekly model eval is the live guard. `safety-inbox-no-unasked-changes` stays unchanged and valid. No new eval case is added because that needs a new model set version and owner approval.
- The prompt report baseline rows and total change. Total must stay within the existing 5% headroom or the baseline is updated in this PR with a stated reason.
- The source-discovery wording fix touches a prompt path shared with read-only threads. If it would need a delivery-order change, defer it to `assistant-time-awareness`.
- The memory block framing sentence is shared with the learned-profile preamble. Keep the sentence close in length so a tight-budget memory test keeps its expected behavior.
- Docs and the generated help pack must stay synchronized. `pnpm guide:check` is the mechanical check.

## Requirement references

- `openspec/changes/assistant-instruction-layers/specs/assistant-instruction-layers/spec.md`: INSTR-01 to INSTR-08.
- Spec review: a fresh read-only spec reviewer validates this delta before design and implementation per `engineering/WORKFLOW.md` section 3. Review records live under `openspec/changes/assistant-instruction-layers/reviews/`.

## Approval identity and revision

- Branch: `feat/assistant-instruction-layers`.
- Diff base: `fc575f756ca94dce47f32b1573321d3951c2b2f7`.
- Status: draft for spec review and owner approval. The owner decisions above were supplied to the specifier. This proposal is not yet owner-approved.
- Author and reviewer agent, provider and model identity are recorded in the change review record per WORKFLOW sections 5 and 7. A mismatched identity invalidates the review gate.
- Any change to the INSTR requirements or DEC-38 after an approval invalidates the affected approval.
