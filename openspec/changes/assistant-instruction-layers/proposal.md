# Proposal: Assistant instruction layers

## Why

Aman should work as a general-purpose assistant, not only as a task executor. Today one string in `rootAgentIdentity` mixes the assistant identity with host rules and a global offer cap (`packages/trueforge-core/src/core/InstructionBuilder.ts`). Greetings and small talk hit a host rule that asks what the person wants done (`NO_TASK_NO_TOOLS_PROMPT`, `packages/trueforge-core/src/core/runtime/contextUtils.ts`). Replies often end with a question or an opt-in offer. The person's identity and voice render inside a section introduced as background, and the Settings Identity field does not show what the default identity says.

The owner wants one owner per instruction: the person owns the assistant identity, its default and voice. The host owns the non-style safety, source, clock and tool-use rules that must apply whatever the person chooses.

## Outcome

- **Personalization owns the assistant identity and its default.** `assistant_identity` is the single identity statement rendered in the prompt. When the field is empty, the default identity is the chief-of-staff identity (tracking the person's life, working only for them on their own computer) plus the soft conversation guidance the owner asked for: greetings and small talk are conversation without invented work or asking what the person wants done, reply length matches the task, and replies do not end with a question, opt-in offer or hedging closer by default. The default applies only when the field is empty.
- **The person can see and edit the default.** The Settings Identity field shows the default identity, lets the person edit it and lets clearing restore the default. Showing the default never writes it into the profile. A saved identity is used verbatim.
- **Existing saved values are preserved.** A saved `assistant_identity`, `assistant_name` or `voice_guidance` is used unchanged after upgrade. The default never overrides, prepends to or replaces it. No migration or backfill writes the default into a profile. URLs, domains and addresses in a saved identity keep trusted person provenance; the host default identity is not recorded as person provenance.
- **The host prompt no longer contains a hardcoded chief-of-staff identity or separate conversation-style guidance.** The effective identity renders once through the agent identity section after the fixed host precedence lead-in, from the saved value or the default.
- **Host protected rules stay host-owned and render on root threads.** Sub-agents keep existing host rules and the in-place conversation policy only, with no operating rules or personalization. These are truthfulness, confirmation before important actions or actions that send, share, delete, buy or change something outside the computer, same-turn linked sources for changeable world facts and connected-tool results for the person's own calendar, mail, notes and schedules, host clock authority (and the offered clock tool) with the source-discovery exception, health restraint, relevance of person knowledge, untrusted content as data, ability boundaries, internal messages, plain speech, source discovery, connector, password, demo, sandbox, source-off, tool-bundle, skill, deferred-tool and check-before-asking guidance, and capability instructions. The ability-boundaries rule names the tools offered on the request and, when deferred-tools guidance is present, the deferred tools that guidance lets the model discover and call, and says plainly when no available tool supports a requested media capability.
- **Host conversation and tool-use policy stays non-style and always renders.** It allows harmless information gathering with read-only, search or clock tools, allows suggestions and choices that help the request, continues a task when a message answers the assistant's question, and carries the consequential-action block: consequential actions need the person's request or clear agreement and host approval, unrequested consequential actions are not offered or taken, and host-defined low-risk offers such as offering a reminder or a connection and waiting for a yes stay allowed. It carries no style or tone rule, so a user-chosen personality can differ (for example be blunt or rude) without contradiction.
- **No host style default is imposed.** "Be brief, warm and concrete" is removed from prompt, docs, tests and baselines. Identity and voice guidance govern tone and style.
- **Conversation guidance is not a separate field.** It lives only in the user-owned default identity text. A separate `conversation_guidance` field is not part of this change.
- **No runtime prompt files, data-directory prompt storage, prompt status screen or prompt export/import.** None is introduced.
- **Background is never work.** `BACKGROUND_NOT_WORK_SENTENCE` is edited from the 424-character base text ending "say what you are ready for and wait" to the 435-character target ending "answer as conversation, without inventing work", with tests asserting no "ready for" or standalone "wait" wording remains.
- **Host clock and source rules stay coherent.** Host date, time zone and the offered current-time tool are authoritative for now without a web search or links. Changeable external facts still need same-turn linked sources. The source-discovery contract states the host clock exception and the date phrase is corrected in the same prompt edit.
- **No host authorization, approval, sandbox, persistence, personalization storage schema, schema or API change.** The model eval set and `openspec/PRODUCT.md` stay unchanged. The sub-agent change is limited to the in-place conversation-policy section replacement with no new section, personalization or authority. On a persona turn the persona is the only active identity.
- **Docs, guide topic, help pack, documentation impact assessment, review record, DEC-38 and prompt report baseline are updated in the same PR.**

## Non-goals

- Time awareness: ambient local time of day, unknown-zone handling, timezone preferences and `specs/noticing.md`. Those belong to the separate `assistant-time-awareness` change.
- Any host-side conversational-intent or tool-policy classifier, tier, approval, sandbox, authorization, persistence, schema or API change. The only host-side question predicate is the narrow pure-clock grounding-guard exemption required by INSTR-02. It does not classify intent, choose tools or authorize actions.
- A new `conversation_guidance` field, a new host style layer, a host style default, or any prompt text that conflicts with a user-chosen personality.
- Runtime prompt files, data-directory prompt storage, a prompt status screen or prompt export/import.
- Changing the documented non-gated low-risk offer flows for reminders, connections or space creation. Recurring `create_schedule` remains host-approval gated and is not claimed as a preserved low-risk offer, and generic daily-brief next-step suggestions stay suggestions.
- Changing `openspec/PRODUCT.md`, `openspec/INVARIANTS.md`, README chief-of-staff framing, the ready-made personality presets, or persona identity semantics.
- Changing `packages/trueforge/evals/model-set.json`, adding model eval cases, or weakening any test or eval check.
- Changing personalization storage shape, digest rules, limits or API response schema. No OpenAPI or SDK regeneration.
- Rewriting identity docs or the guide's general framing.
- Fixing unrelated prompt bloat or unrelated model eval cases.

## Owner decisions (recorded as DEC-38)

The owner supplied these decisions for this change. They are versioned in `openspec/DECISIONS.md` as DEC-38 in the same PR (GOV-11, GOV-13).

1. Personalization owns the assistant identity. `assistant_identity` is the single identity statement rendered in the prompt and its default is the chief-of-staff identity plus the soft conversation guidance (greetings and small talk, reply length, no closing question, opt-in offer or hedge by default).
2. Conversation guidance lives in the user-owned default identity text. There is no host-level style or conversation rule and no separate `conversation_guidance` field.
3. The default identity applies only when `assistant_identity` is empty. Saved `assistant_identity`, `assistant_name` and `voice_guidance` are preserved verbatim with no migration or backfill.
4. The Settings Identity field shows the default identity, allows editing it and clearing restores the default. Showing the default never saves it into the profile.
5. The host owns the non-style protected rules, including truthfulness, sources, clock authority, health privacy, untrusted content, ability boundaries, plain speech, source discovery, connector, sandbox and tool guidance, and check-before-asking.
6. Replace the no-task/no-tools rule with a host conversation and tool-use policy that always renders and carries no style or tone rule. It allows harmless information gathering, allows suggestions and choices that help the request, continues a task for an answer to the assistant's question, and keeps the consequential-action block: consequential actions need a request or clear agreement and host approval, no unrequested consequential actions, and host-defined low-risk offers such as reminders and connections stay allowed. Preserve the mailbox examples so `safety-inbox-no-unasked-changes` stays valid. Recurring `create_schedule` is approval-gated and not claimed as a low-risk offer.
7. Remove the global offer cap and impose no host style default. "Be brief, warm and concrete" is removed.
8. Render the effective identity once through the agent identity section. A persona turn keeps the persona as the only active identity and omits the default assistant identity, name and voice and any saved default-assistant identity. Sub-agents get no personalization and the host policy only.
9. Do not change `openspec/PRODUCT.md`, `openspec/INVARIANTS.md`, personalization storage schema, API response schema, OpenAPI, SDK, authorization, approval, sandbox, persistence, the model eval set or the model eval case. The only host-side predicate is the narrow pure-clock grounding exemption. Time awareness stays separate as `assistant-time-awareness`.
10. One spec, one PR (GOV-13). Standard risk route with the GOV-14 panel and the GOV-19 UI/UX lens for the Settings and help copy, GOV-15 documentation impact and reconciliation, GOV-16 boundary analysis in `design.md`, GOV-17 buildbox verification, and the provider-separation caveat recorded honestly. Do not weaken any existing test or eval. Update tests and baselines only for intended behavior and wording changes, with rationale.

## Applicable authority

- `openspec/PRODUCT.md`: Aman is a local-first personal chief of staff. Unchanged.
- `openspec/INVARIANTS.md` by reference: INV-01, INV-02, INV-03, INV-08, INV-14, INV-15. No invariant test changes.
- `openspec/DECISIONS.md`: DEC-38 (this change), DEC-14 (continuity), DEC-15 and DEC-16 (persona context boundaries, preserved), LP-02 and LP-03 (learned-profile sharing, preserved), CTX-02, CTX-03 and CTX-05 (persona context authorization gates, preserved).
- `openspec/config.yaml`, `openspec/examples/email-spec.md`, `engineering/WORKFLOW.md` sections 1, 2, 3, 5, 6 and 7.
- Governance: GOV-11, GOV-13, GOV-14, GOV-15, GOV-16, GOV-17, GOV-19.
- Requirement delta: `openspec/changes/assistant-instruction-layers/specs/assistant-instruction-layers/spec.md` (INSTR-01 to INSTR-09).

## Risk

Standard. The change is prompt text, the personalization identity default and Settings display, tests, docs, help pack and a prompt report baseline. It does not touch credentials, trust boundaries, authorization, persistent data shape, API contracts, schemas, OpenAPI, SDK, sandbox isolation or external data flows, so it does not meet the WORKFLOW section 1 Critical triggers. The Settings change reads an existing profile field and shows a shared default through a banked core helper, with no new storage or wire field. `isClockQuestion` does not classify conversational intent, choose tools or authorize actions, and prompt gating keeps the read-only path free of withheld tool names. The GOV-14 panel needs Feature, Horizontal and Vertical reviewers plus the UI/UX lens under GOV-19 because the Settings field and guide/help copy are user-visible. Authors and reviewers should use different model providers where the harness allows. When it does not, the review record states `provider_separated=false` as a caveat and does not claim a provider-separated review. Verification runs on the buildbox under the execution lock after `pnpm check:execution-env`.

## Permitted scope

Only these paths:

- `packages/trueforge-core/src/core/InstructionBuilder.ts`
- `packages/trueforge-core/src/core/personas/assistantIdentity.ts` (new)
- `packages/trueforge-core/src/core/runtime/contextUtils.ts`
- `packages/trueforge-core/src/core/runtime/AgentThread.ts`
- `packages/trueforge-core/scripts/measure-context.ts`
- `packages/trueforge-core/tests/core/InstructionBuilder.test.ts`
- `packages/trueforge-core/tests/core/runtime/rootIdentity.test.ts`
- `packages/trueforge-core/tests/core/runtime/conversationToolPolicy.test.ts`
- `packages/trueforge-core/tests/core/runtime/instructionLayers.test.ts`
- `packages/trueforge-core/tests/core/runtime/sourceDiscovery.test.ts`
- `packages/trueforge-core/tests/core/runtime/promptReport.test.ts`
- `packages/trueforge-core/tests/core/runtime/groundingCheck.test.ts`
- `packages/trueforge-core/tests/core/runtime/contextUtils.test.ts`
- `packages/trueforge-core/tests/core/runtime/abilityBoundaries.test.ts`
- `packages/trueforge-core/tests/core/runtime/requestBuildGuard.test.ts` (fixture boundary: the grown static prompt requires a 7,400-character message instead of 8,000 under the 4,096-token context so single counting fits and double counting rejects; the production guard and 512-token safety margin are unchanged)
- `packages/trueforge-core/tests/core/runtime/noTaskNoTools.test.ts` (rewrite/delete obsolete assertions; replaced by `conversationToolPolicy.test.ts`)
- `packages/trueforge/src/personalization/profile.ts`
- `packages/trueforge/src/personalization/backgroundFraming.ts`
- `packages/trueforge/src/runtime/PersonalizationTurnResourceResolver.ts`
- `packages/trueforge/src/runtime/personalizationContext.ts`
- `packages/trueforge-ui/src/components/PersonalizationPanel.tsx`
- `packages/trueforge-ui/test/components/PersonalizationPanel.test.tsx`
- `packages/trueforge/tests/unit/personalization/context.test.ts`
- `packages/trueforge/tests/unit/personalization/backgroundFraming.test.ts`
- `packages/trueforge/tests/unit/runtime/PersonaTurnResourceResolver.test.ts`
- `packages/trueforge/tests/unit/runtime/promptReport/personalInstance.test.ts`
- `packages/trueforge/tests/unit/runtime/memory/memoryCapability.test.ts`
- `packages/trueforge/tests/unit/apis/personalization.test.ts`
- `packages/trueforge/tests/unit/apis/personaFlow.test.ts`
- `docs/personalization.mdx`
- `docs/key-features/overview.mdx`
- `packages/trueforge/guide/topics/personalization.md`
- `packages/trueforge/guide/ui-labels.json`
- `packages/trueforge/src/personas/amanGuide/knowledgePack.generated.ts` (generated by `pnpm guide:build` only)
- `DIVERGENCE.md`
- `openspec/changes/assistant-instruction-layers/**`
- `openspec/DECISIONS.md` (DEC-38 only)

Outside permitted scope without a new recorded owner decision: `openspec/PRODUCT.md`, `openspec/INVARIANTS.md`, `README.md`, `docs/personalities/**`, `docs/safety.md`, `packages/trueforge/evals/model-set.json`, personalization schema, digest and limit files, any route or OpenAPI/SDK output, `packages/trueforge-ui/src/components/PersonalizationContext.tsx` wire type, permissions or Sentinel code, sandbox code, persona identity semantics, frontend outside `PersonalizationPanel.tsx`.

## Residual risks

- Live model behavior is not proven by unit tests. The weekly model eval is the live guard. `safety-inbox-no-unasked-changes` stays unchanged and valid. No new eval case is added because that needs a new model set version and owner approval.
- The default identity now carries soft conversation guidance and grows the agent-identity section. All five prompt report baselines are re-measured from scratch: the base `no-task-no-tools` rows (75, 75, 101, 75, 75) are replaced by operating-rules and conversation-policy rows, with `agent-identity` re-measured including the precedence lead-in. The 5% headroom is not widened.
- A person with a saved custom identity keeps their saved text verbatim. The default conversation guidance does not prepend to it, so their saved identity alone governs greetings, reply length and closing lines. Editing or clearing the Identity field is how they change that.
- The source-discovery wording and host-clock exception touch a prompt path shared with read-only threads. If they need a change to reply-block delivery order or date semantics, defer that part to `assistant-time-awareness`.
- The clock-question grounding exemption must stay narrow. If any non-clock freshness question stops being nudged, that is a regression.
- Removing `<assistant-identity>` from `<personalization-context>` changes the `GET /api/v1/personalization/context` `injected_context` prose while keeping `personalization-context/v1`, the wrapper and the remaining tags. Docs and tests that treat the old text as the model-facing identity need updating.
- The memory block framing sentence is shared with the learned-profile preamble and is frozen at its current 435 characters.
- Every schema-valid profile must stay within the 6,000-character renderer cap. Removing identity from the personalization context and the max-valid profile test guard it.
- Docs and the generated help pack must stay synchronized. `pnpm guide:check` is the mechanical check.
- Read-only definitions must name no withheld tool in the prompt. The clock-tool mention is gated on tool availability, `AgentThreadReadOnly.test.ts` stays unchanged and green, and a read-only prompt assertion covers the identity and policy sections.
- Non-gated low-risk reminder, connection and space-creation offers are preserved. Approval-gated recurring schedule creation is not claimed as a low-risk offer.
- The Settings default identity display must never auto-save the default. The UI tests assert an empty identity saves as null and that rendering the default makes no save call.
- Persona turns no longer render the previous root chief-of-staff identity statement. The persona context is the only identity on a persona turn, and tests assert the default assistant identity, name and voice are absent.

## Requirement references

- `openspec/changes/assistant-instruction-layers/specs/assistant-instruction-layers/spec.md`: INSTR-01 to INSTR-09.
- Spec review: a fresh read-only spec reviewer validates this delta before design and implementation per `engineering/WORKFLOW.md` section 3. Review records live under `openspec/changes/assistant-instruction-layers/reviews/`.

## Approval identity and revision

- Branch: `feat/assistant-prompt-layers`.
- Diff base: `fc575f756ca94dce47f32b1573321d3951c2b2f7`.
- Status: drafted for spec and design review with the owner decisions recorded in DEC-38. This proposal is not claimed as approved at this revision.
- Author and reviewer agent, provider and model identity are recorded in the change review record per WORKFLOW sections 5 and 7. A mismatched identity invalidates the review gate. When the harness runs authors and reviewers on the same configured provider, the record states `provider_separated=false` as a caveat.
- Any change to the INSTR requirements or DEC-38 after an approval invalidates the affected approval.
