# Proposal: Assistant instruction layers

## Why

Aman should work as a general-purpose assistant, not only as a task executor. Today one string in `rootAgentIdentity` mixes the host identity, a default style, operational rules and a global offer cap (`packages/trueforge-core/src/core/InstructionBuilder.ts`, line 69). Greetings and small talk hit a host rule that requires a text reply asking what the person wants done (`NO_TASK_NO_TOOLS_PROMPT`, `packages/trueforge-core/src/core/runtime/contextUtils.ts`, lines 85-94). The person's identity and voice are introduced as helpful background (`packages/trueforge/src/personalization/profile.ts`, line 215), so they read as weaker than the owner intends.

The owner wants these instructions in separate layers with clear ownership, while host enforcement stays in charge.

## Outcome

- Aman keeps its chief-of-staff identity and the life-tracking sentence. `openspec/PRODUCT.md` is unchanged.
- Host operational and safety rules become host-owned sections, separate from the person's personality. Host date, time zone and, when the clock tool is offered, `get_current_datetime` are authoritative host facts for now that need no source contents, web search or links; host grounding does not demand a web search for a pure clock or date question. Changeable external facts still need same-turn source verification with links, and non-clock freshness questions keep the grounding check. Read-only definitions never see the clock tool named in the prompt while keeping host date and time-zone authority.
- A host-owned conversation and tool-use policy replaces the no-task/no-tools rule. Greetings and small talk are conversation with no invented work. Harmless read-only, search and clock use is allowed when helpful. Consequential actions, meaning actions that reach someone else or need host approval, need the person's request or clear agreement and stay host-gated. Low-risk offer flows defined by host guidance, such as offering a reminder or a connection and waiting for a yes, remain allowed. A message answering the assistant's own question continues the task. On sub-agent threads the same section replacement applies in the same position and scope, adding no host rule, personalization or authority.
- The global offer cap is removed. A scoped rule forbids offering or taking unrequested consequential actions, including mailbox changes. Suggestions or options that help the person's request are allowed.
- The person's `assistant_identity` and `voice_guidance` own character, tone and style. The host chief-of-staff identity and host rules outrank the person's role text, and the person's identity and voice shape how that role is expressed. They are subordinate to safety, tool policy, approvals and host facts. `user_profile` and pinned preferences stay background. When the person sets no identity or voice guidance, the host default style is "brief, warm and concrete".
- `BACKGROUND_NOT_WORK_SENTENCE` is reconciled so background is never treated as work and no longer tells the assistant to say what it is ready for and wait.
- Host date, time zone and the current-time tool are authoritative for now and need no web search or links. Changeable external facts still need same-turn source verification with links. The source-discovery contract states the host clock exception and the phrase that relies on a date "given above" is corrected in the same prompt edit.
- No host authorization, approval, sandbox, schema, storage, API or persona behavior changes. The sub-agent behavior change is limited to the in-place conversation-policy text replacement described above.
- Docs, guide topic, help pack, documentation impact assessment, review record, DEC-38 record and prompt report baseline are updated in the same PR.

## Non-goals

- Time awareness: ambient local time of day, unknown-zone handling, timezone preferences and `specs/noticing.md`. Those belong to the separate `assistant-time-awareness` change and run.
- Any host-side conversational-intent or tool-policy classifier, tier, approval, sandbox, authorization, persistence, schema or API change. The only host-side question predicate added is the narrow pure-clock grounding-guard exemption required by INSTR-02; it does not classify intent, choose tools or authorize actions.
- Changing the documented non-gated low-risk offer flows for reminders, connections or space creation. Recurring `create_schedule` remains host-approval gated and is not claimed as a preserved low-risk offer, and generic daily-brief next-step suggestions stay suggestions.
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
- `openspec/DECISIONS.md`: DEC-38 (this change), DEC-14 (continuity), DEC-15 and DEC-16 (persona context boundaries, preserved), LP-02 and LP-03 (learned-profile sharing, preserved), CTX-02, CTX-03 and CTX-05 (persona context authorization gates, preserved).
- `openspec/config.yaml`, `openspec/examples/email-spec.md`, `engineering/WORKFLOW.md` sections 2, 3, 5, 6 and 7.
- Governance: GOV-11, GOV-13, GOV-14, GOV-15, GOV-16, GOV-17, GOV-19.
- Requirement delta: `openspec/changes/assistant-instruction-layers/specs/assistant-instruction-layers/spec.md` (INSTR-01 to INSTR-08).

## Risk

Standard. The change is prompt text, personalization text, one narrow host-grounding exemption for pure clock questions, tests, docs, help pack and a prompt report baseline. The predicate does not classify conversational intent, choose tools or authorize actions, and prompt gating keeps the read-only path free of withheld tool names. It does not touch credentials, trust boundaries, authorization, persistence, schemas, API contracts or sandbox isolation. The GOV-14 panel needs Feature, Horizontal and Vertical reviewers plus the UI/UX lens under GOV-19 because guide and docs copy is user-visible help content. Reviewers should run on a different model provider than the author where the harness allows; when it does not, the review record states `provider_separated=false` as a caveat and does not claim a provider-separated review. Verification runs on the buildbox under the execution lock after `pnpm check:execution-env`.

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
- `packages/trueforge-core/tests/core/runtime/groundingCheck.test.ts`
- `packages/trueforge-core/tests/core/runtime/contextUtils.test.ts`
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
- The prompt report baseline rows and total change. Total must stay within the existing 5% headroom or the baseline is updated in this PR with a stated reason. All five baselines are re-measured from scratch because the current `no-task-no-tools` row is stale.
- The source-discovery wording and host-clock exception touch a prompt path shared with read-only threads. If they need a change to reply-block delivery order or date semantics, defer that part to `assistant-time-awareness`.
- The clock-question grounding exemption must stay narrow. If any non-clock freshness question stops being nudged, that is a regression.
- The memory block framing sentence is shared with the learned-profile preamble. Its exact text stays within +12 characters of the current sentence so a tight-budget memory test keeps its expected behavior.
- Every schema-valid profile must stay within the 6,000-character renderer cap. The shortened preamble and the max-valid profile test guard it.
- Docs and the generated help pack must stay synchronized. `pnpm guide:check` is the mechanical check.
- Read-only definitions must name no withheld tool in the prompt. The clock-tool mention is gated on tool availability, `AgentThreadReadOnly.test.ts` stays unchanged and green, and a read-only prompt assertion is added.
- Non-gated low-risk reminder, connection and space-creation offers are preserved. Approval-gated recurring schedule creation is not claimed as a low-risk offer.

## Requirement references

- `openspec/changes/assistant-instruction-layers/specs/assistant-instruction-layers/spec.md`: INSTR-01 to INSTR-08.
- Spec review: a fresh read-only spec reviewer validates this delta before design and implementation per `engineering/WORKFLOW.md` section 3. Review records live under `openspec/changes/assistant-instruction-layers/reviews/`.

## Approval identity and revision

- Branch: `feat/assistant-instruction-layers`.
- Diff base: `fc575f756ca94dce47f32b1573321d3951c2b2f7`.
- Status: drafted for spec and design review with the owner decisions recorded in DEC-38. The design artifacts were revised after the Round 1 and Round 2 GOV-14 design panels. The post-implementation panel recheck is Round 3 if the design-revision Round 2 recheck is recorded, and is pending. This proposal is not claimed as approved at this revision.
- Author and reviewer agent, provider and model identity are recorded in the change review record per WORKFLOW sections 5 and 7. A mismatched identity invalidates the review gate; when the harness runs authors and reviewers on the same configured provider, the record states `provider_separated=false` as a caveat.
- Any change to the INSTR requirements or DEC-38 after an approval invalidates the affected approval.
