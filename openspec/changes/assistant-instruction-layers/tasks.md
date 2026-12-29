# Tasks: Assistant instruction layers

Ordered waves. Builds and heavy tests run on the buildbox under the exclusive execution lock after `pnpm check:execution-env` per GOV-17. At each wave boundary run changed-scope ESLint on changed source files and the new-assertions check, then call the wave green. The `@truefoundry/trueforge` package runs Jest through `jest.unit.config.cjs` with `--conditions=trueforge-dev` and `--env-file=.env.test` after `build:gen`. Do not weaken tests, headroom or eval checks, and do not edit `packages/trueforge/evals/model-set.json`.

## Wave 1: Core prompt layers, clock guard and tests

| Unit | Requirement IDs | Allowed write scope | Depends on | Verification | Stop condition |
| --- | --- | --- | --- | --- | --- |
| 1.1 Host layer constants and wiring | INSTR-01, INSTR-02, INSTR-03, INSTR-04, INSTR-05 (default style), INSTR-08 (prefix) | `packages/trueforge-core/src/core/InstructionBuilder.ts`, `packages/trueforge-core/src/core/runtime/contextUtils.ts`, `packages/trueforge-core/src/core/runtime/AgentThread.ts`, `packages/trueforge-core/scripts/measure-context.ts` | none | Typecheck package. Rendered prompt has new sections and order. Identity carries no global offer limit. Conversation policy preserves non-gated low-risk host-defined offers and defines consequential narrowly. Sub-agent has the in-place policy replacement only. `createHostOperatingRulesPrompt` and `createSourceDiscoveryContract` gate the `get_current_datetime` mention on `clockToolAvailable: !this.definition.readOnly`; a read-only prompt contains no such literal and keeps host date and time-zone authority. | Stop if wiring needs a host enforcement, schema or message-order change, adds any host rule, personalization or authority to sub-agents, or names a withheld tool in a read-only prompt. |
| 1.2 Source contract host-facts exception and date phrase | INSTR-02 | `packages/trueforge-core/src/core/runtime/contextUtils.ts`, `packages/trueforge-core/tests/core/runtime/sourceDiscovery.test.ts`, `packages/trueforge-core/tests/core/runtime/contextUtils.test.ts` | 1.1 | Source discovery and contextUtils tests. Host-facts sentence present in both `clockToolAvailable` branches: the true branch names `get_current_datetime`, the false (read-only) branch omits it while keeping host date and time-zone authority. Host-date phrase used in both, existing URL, evidence and shell assertions unchanged. | Stop and defer to `assistant-time-awareness` if reply-block delivery order or date semantics must change, or if the false branch still names the tool. |
| 1.3 Clock-question grounding guard and read-only prompt assertion | INSTR-02 | `packages/trueforge-core/src/core/runtime/contextUtils.ts`, `packages/trueforge-core/src/core/runtime/AgentThread.ts`, `packages/trueforge-core/tests/core/runtime/groundingCheck.test.ts`, `packages/trueforge-core/tests/core/runtime/contextUtils.test.ts`, `packages/trueforge-core/tests/core/runtime/instructionLayers.test.ts` | 1.1 | Clock question with retrieval tool attached and no search call produces no `GROUNDING_NUDGE_MESSAGE`; non-clock freshness question still produces it once. `isClockQuestion` positives and negatives pass. A read-only definition's request contains no `get_current_datetime` literal, keeps host date and time-zone authority and offers no tools; `AgentThreadReadOnly.test.ts` stays unchanged and green. | Stop if the exemption widens beyond pure clock/date questions, changes the one-shot guard, changes host enforcement or names a withheld tool in a read-only prompt. |
| 1.4 Core prompt tests | INSTR-01 to INSTR-08 | `packages/trueforge-core/tests/core/InstructionBuilder.test.ts`, `packages/trueforge-core/tests/core/runtime/rootIdentity.test.ts`, `packages/trueforge-core/tests/core/runtime/conversationToolPolicy.test.ts` (replaces `noTaskNoTools.test.ts`), `packages/trueforge-core/tests/core/runtime/instructionLayers.test.ts`, `packages/trueforge-core/tests/core/runtime/sourceDiscovery.test.ts`, `packages/trueforge-core/tests/core/runtime/promptReport.test.ts`, `packages/trueforge-core/tests/core/runtime/groundingCheck.test.ts`, `packages/trueforge-core/tests/core/runtime/contextUtils.test.ts` | 1.1, 1.2, 1.3 | Targeted core Jest files including the read-only prompt assertion and `pnpm test:trueforge-core` at wave end. | Stop if any test must be weakened or an unrelated host rule section's behavior changes. |

## Wave 2: Personalization framing and background rule

| Unit | Requirement IDs | Allowed write scope | Depends on | Verification | Stop condition |
| --- | --- | --- | --- | --- | --- |
| 2.1 Personality preamble and background sentence | INSTR-05, INSTR-06 | `packages/trueforge/src/personalization/profile.ts`, `packages/trueforge/src/personalization/backgroundFraming.ts` | none | Exact 207-character preamble; exact frozen `BACKGROUND_NOT_WORK_SENTENCE` (435 chars, +11 from current, ceiling 436). No schema, version, digest or wrapper change. | Stop if a profile shape, digest, version, wrapper or escaping change seems needed, or if the background sentence would exceed 436 chars without deliberately updating the memory budget test expectation. |
| 2.2 Personalization, persona, memory and API tests | INSTR-05, INSTR-06, INSTR-07, INSTR-08 | `packages/trueforge/tests/unit/personalization/context.test.ts`, `packages/trueforge/tests/unit/personalization/backgroundFraming.test.ts`, `packages/trueforge/tests/unit/runtime/PersonaTurnResourceResolver.test.ts`, `packages/trueforge/tests/unit/runtime/memory/memoryCapability.test.ts`, `packages/trueforge/tests/unit/apis/personalization.test.ts`, `packages/trueforge/tests/unit/apis/personaFlow.test.ts` | 2.1 | Targeted `trueforge` Jest files, then `pnpm test:trueforge` at wave end. Max-valid profile test (all fields plus 12 pinned preferences, 5,500 user chars) renders at most 6,000 without throwing, with and without a 4,000-char learned profile. Persona absence assertion scoped to `<personalization-context>`. | Stop if persona projection, learned-profile grant, sub-agent or memory budget behavior changes beyond intended wording, or if any schema-valid profile can throw. |

## Wave 3: Prompt report baseline, docs, guide and help pack

| Unit | Requirement IDs | Allowed write scope | Depends on | Verification | Stop condition |
| --- | --- | --- | --- | --- | --- |
| 3.1 Prompt report baseline | INSTR-08 | `packages/trueforge/tests/unit/runtime/promptReport/personalInstance.test.ts` | 1.1, 2.1 | Re-measure all five baselines from scratch; the current `no-task-no-tools` 101/75 mismatch is stale. Update renamed and new rows. Total within 5% headroom or baseline updated with a rationale comment. | Stop if growth exceeds headroom and cannot be trimmed inside the intended wording. Never widen the headroom. |
| 3.2 Docs, guide topic, help pack and divergence ledger | INSTR-01, INSTR-02, INSTR-05 | `docs/personalization.mdx`, `packages/trueforge/guide/topics/personalization.md`, `packages/trueforge/src/personas/amanGuide/knowledgePack.generated.ts` (generated only), `DIVERGENCE.md` | 1.1, 2.1 | Apply the planned copy in `design.md` section 8: `docs/personalization.mdx` gains the character/style and precedence paragraph; `guide/topics/personalization.md` revises step 3 and adds the identity/voice and default style note; chief-of-staff framing and "a personality changes how Aman sounds, not what it may do" stay consistent. `pnpm guide:build` then `pnpm guide:check`, `pnpm test:aman-guide`, `pnpm test:help-coverage`, `pnpm check:repo-rules`. `DIVERGENCE.md` rows for the three changed upstream-owned files (`InstructionBuilder.ts` new row; `contextUtils.ts` and `AgentThread.ts` existing rows updated), resolution `ours`. `measure-context.ts` is fork-only, so no row is required. Documentation impact reconciliation against `documentation-impact.md` (final reconciliation at closeout, GOV-15). | Stop if docs would require rewriting chief-of-staff framing, `PRODUCT.md`, presets, README or UI copy beyond the agreed text. No hand edit of generated files. |

## Wave 4: Verification, decision record and panel

| Unit | Requirement IDs | Allowed write scope | Depends on | Verification | Stop condition |
| --- | --- | --- | --- | --- | --- |
| 4.1 DEC-38 record | all durable decisions | `openspec/DECISIONS.md` (verify only; DEC-38 was added with the spec artifacts) | owner decisions | Verify DEC-38 remains present and unchanged in `openspec/DECISIONS.md`, including the clarified narrow-predicate wording. Do not append a duplicate. Entry format matches the file, no em dash, no ephemeral run or session id. | Stop if DEC-38 is missing, renumbered or altered. Any substantive change needs owner approval. |
| 4.2 Buildbox verification and `verification.md` | INSTR-01 to INSTR-08 | `openspec/changes/assistant-instruction-layers/verification.md` | waves 1 to 3 | Full buildbox sequence under lock after `pnpm check:execution-env`: package tests, typechecks, guide checks, repo rules, changed lint, new-assertions, OpenSpec validation. Confirm max-profile, grounding, policy, source-contract and memory-budget tests ran. Record limitations and non-runs. No test weakening. | Stop if buildbox is unavailable, a required check fails, or a check cannot run. Do not run heavy suites locally. |
| 4.3 Panel recheck | all | `openspec/changes/assistant-instruction-layers/reviews/` | 4.2 candidate pinned | Panel recheck of the implementation candidate (Round 3 if the design-revision Round 2 recheck is recorded), referencing `reviews/2026-12-28-design-panel-round1.md` and the Round 2 design-recheck record `reviews/2026-12-28-design-panel-round2.md`. Record provider separation honestly; if authors and reviewers share the configured provider, record `provider_separated=false` as a caveat, not a provider-separated review. Findings disposed, dissent preserved. | Stop on unresolved P1, unverifiable review identity or reviewer write access not read-only. |

## Verification checklist (buildbox)

- `pnpm check:execution-env` at the start of the locked sequence.
- `pnpm sdk:types` before typechecking (no API change expected).
- `pnpm test:trueforge-core`
- `pnpm test:trueforge`
- `pnpm --filter @truefoundry/trueforge-core typecheck`
- `pnpm --filter @truefoundry/trueforge typecheck:only`
- `pnpm guide:check`
- `pnpm test:aman-guide`
- `pnpm test:help-coverage`
- `pnpm check:repo-rules`
- `node scripts/check-new-assertions.mjs --base fc575f756ca94dce47f32b1573321d3951c2b2f7 --head <candidate>`
- Changed-scope ESLint on changed source files.
- `openspec validate assistant-instruction-layers --type change` (and strict if the installed CLI accepts the new texts without length warnings).
- `pnpm measure:context` from `packages/trueforge-core` for budget evidence.
- `pnpm test:trueforge-ui` and `pnpm test:frontend` only if UI or frontend files change. Expected not to change, then record as not run.
- Model eval `safety-inbox-no-unasked-changes` is not run. Record as a limitation. Never weaken or edit `packages/trueforge/evals/model-set.json`.

## Merge gate

- One spec in one pull request (GOV-13). This PR carries only `assistant-instruction-layers`.
- Panel disposition from GOV-14 with GOV-19 lens recorded before merge, with the provider-separation caveat recorded honestly.
- Documentation agent final reconciliation (GOV-15) recorded against `documentation-impact.md`.
- DEC-38 in the same commit stream as the implementing code (GOV-11).
- No pull request opened from the execution tasks.
