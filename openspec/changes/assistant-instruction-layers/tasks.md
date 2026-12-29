# Tasks: Assistant instruction layers

Ordered waves. Builds and heavy tests run on the buildbox under the exclusive execution lock after `pnpm check:execution-env` per GOV-17. At each wave boundary run changed-scope ESLint on changed source files and the new-assertions check, then call the wave green. The `@truefoundry/trueforge` package runs Jest through `jest.unit.config.cjs` with `--conditions=trueforge-dev` and `--env-file=.env.test` after `build:gen`. Do not weaken tests, headroom or eval checks, and do not edit `packages/trueforge/evals/model-set.json`. No runtime prompt files, data-directory prompt storage, prompt status screen or prompt export/import work is authorized.

## Wave 0: Design artifacts and decision record

| Unit | Requirement IDs | Allowed write scope | Depends on | Verification | Stop condition |
| --- | --- | --- | --- | --- | --- |
| 0.1 Finalize proposal, spec, design, tasks, documentation impact and DEC-38 | All | `openspec/changes/assistant-instruction-layers/proposal.md`, `specs/assistant-instruction-layers/spec.md`, `design.md`, `tasks.md`, `documentation-impact.md`, `openspec/DECISIONS.md` (DEC-38 only) | none | `openspec validate assistant-instruction-layers --type change`. Spec word count under 700 (`wc -w`). No em dash. No history of earlier scope wording. DEC-38 updated once, no duplicate, no run or session ids. | Stop if a durable decision is missing from DEC-38 or if any artifact carries scope-history wording. |

## Wave 1: Core identity seam, host prompt layers and core tests

| Unit | Requirement IDs | Allowed write scope | Depends on | Verification | Stop condition |
| --- | --- | --- | --- | --- | --- |
| 1.1 Shared default identity helper and identity seam | INSTR-01, INSTR-05, INSTR-09 | `packages/trueforge-core/src/core/personas/assistantIdentity.ts`, `packages/trueforge-core/src/core/InstructionBuilder.ts`, `packages/trueforge-core/src/core/runtime/AgentThread.ts`, `packages/trueforge-core/scripts/measure-context.ts` | 0.1 | `defaultAssistantIdentity` returns the chief-of-staff identity plus the soft conversation guidance with the display name. `RootAgentNames.assistantIdentity` is optional: `undefined` uses the default for direct callers, `null` omits `<agent-identity>`, a string renders verbatim. Root `<agent-identity>` is CDATA wrapped, persona root omits it, sub-agent keeps `SUB_AGENT_IDENTITY`. Existing `rootAgentIdentity({ assistantName })` still compiles and yields the default. | Stop if the saved identity is wrapped, prefixed or replaced, if the default leaks into the personalization context, or if sub-agent identity changes. |
| 1.2 Host operating rules, non-style policy and clock/source wiring | INSTR-02, INSTR-03, INSTR-04 | `packages/trueforge-core/src/core/runtime/contextUtils.ts`, `packages/trueforge-core/src/core/runtime/AgentThread.ts` | 1.1 | `CONVERSATION_TOOL_POLICY_PROMPT` contains harmless information gathering, suggestions, answer continuation, the consequential block and host-defined low-risk offers, and no greeting, reply-length, closing-question, style or tone rule. `<operating-rules>` stays root-only with both clock branches. `createSourceDiscoveryContract` keeps both host-facts branches and the host-date phrase. `clockToolAvailable: !this.definition.readOnly` gates the literal. Grounding guard uses `isClockQuestion`. The ability-boundaries wording names offered tools plus deferred tools discovered through list_tools and get_tool_info and says plainly when no available tool supports a requested media capability. | Stop if any host policy sentence states style or conversation preference, if a withheld tool is named in a read-only prompt, if the clock exemption widens beyond pure clock or date questions, or if a host rule moves into user-owned text. |
| 1.3 Core tests for identity, layers, policy, grounding, source and budget | INSTR-01 to INSTR-04, INSTR-07, INSTR-08, INSTR-09 | `packages/trueforge-core/tests/core/InstructionBuilder.test.ts`, `packages/trueforge-core/tests/core/runtime/rootIdentity.test.ts`, `packages/trueforge-core/tests/core/runtime/conversationToolPolicy.test.ts`, `packages/trueforge-core/tests/core/runtime/instructionLayers.test.ts`, `packages/trueforge-core/tests/core/runtime/sourceDiscovery.test.ts`, `packages/trueforge-core/tests/core/runtime/promptReport.test.ts`, `packages/trueforge-core/tests/core/runtime/groundingCheck.test.ts`, `packages/trueforge-core/tests/core/runtime/contextUtils.test.ts`, `packages/trueforge-core/tests/core/runtime/abilityBoundaries.test.ts` | 1.1, 1.2 | Targeted core Jest files pass, including default identity text, saved identity verbatim and exactly once, CDATA structure containment, persona root omission, sub-agent scope, host policy non-style, clock branches, read-only no withheld tool literal, grounding clock exemption, source contract and prompt report rows. Then `pnpm test:trueforge-core` at wave end. | Stop if a test must be weakened, if `AgentThreadReadOnly.test.ts` needs editing, or if any unrelated host section changes behavior. |

## Wave 2: Personalization identity, resolver and Settings default

| Unit | Requirement IDs | Allowed write scope | Depends on | Verification | Stop condition |
| --- | --- | --- | --- | --- | --- |
| 2.1 Effective identity from profile and personalization context | INSTR-01, INSTR-05, INSTR-07, INSTR-08, INSTR-09 | `packages/trueforge/src/personalization/profile.ts`, `packages/trueforge/src/personalization/backgroundFraming.ts`, `packages/trueforge/src/runtime/PersonalizationTurnResourceResolver.ts` | 1.1 | `rootIdentityNames(profile, speaker)` returns the saved identity verbatim or the default text for the default speaker and `null` for a persona speaker. Resolver passes `this.#speaker`. `buildPersonalizationContext` renders the new preamble, drops `<assistant-identity>`, keeps all other tags and order, wrapper version `personalization-context/v1` and CDATA. Background sentence stays 435 characters. Max-valid profile stays within 6,000. | Stop if wrapper shape, version, digest, schema or user limits change, or if a saved identity is overridden or stored as the default. |
| 2.2 Personalization, persona, memory and API tests | INSTR-01, INSTR-05, INSTR-06, INSTR-07, INSTR-08, INSTR-09 | `packages/trueforge/tests/unit/personalization/context.test.ts`, `packages/trueforge/tests/unit/personalization/backgroundFraming.test.ts`, `packages/trueforge/tests/unit/runtime/PersonaTurnResourceResolver.test.ts`, `packages/trueforge/tests/unit/runtime/memory/memoryCapability.test.ts`, `packages/trueforge/tests/unit/apis/personalization.test.ts`, `packages/trueforge/tests/unit/apis/personaFlow.test.ts` | 2.1 | Targeted `trueforge` Jest files pass. Continuity: saved identity renders verbatim through resolver and prompt, default absent. Persona turn omits default identity, name and voice and `<agent-identity>`. Max profile at 5,500 user characters renders at most 6,000 with and without a 4,000-character learned profile. Context API keeps schema and version and omits `<assistant-identity>`. Then `pnpm test:trueforge` at wave end. | Stop if persona projection, learned-profile grant, digest, context API schema or memory budget behavior changes beyond intended wording, or if any schema-valid profile can throw. |
| 2.3 Settings Identity default display and edit | INSTR-05, INSTR-06, INSTR-09 | `packages/trueforge-ui/src/components/PersonalizationPanel.tsx`, `packages/trueforge-ui/test/components/PersonalizationPanel.test.tsx` | 1.1, 2.1 | Panel shows the read-only default identity from the shared core helper for the current draft name, plus helper copy and `Start from the default`. Rendering causes no save. Saving with an empty field sends `assistant_identity: null`. A saved identity shows in the field and clearing then saving sends null. `Start from the default` copies text into the draft only. Change Name updates the default preview. Targeted `pnpm --filter @truefoundry/trueforge-ui test` and UI typecheck pass. | Stop if the panel needs a new API, wire or schema field, if the default is pre-filled as a stored value, or if default display causes any save call. |

## Wave 3: Baseline, docs, guide, help pack and divergence ledger

| Unit | Requirement IDs | Allowed write scope | Depends on | Verification | Stop condition |
| --- | --- | --- | --- | --- | --- |
| 3.1 Prompt report baseline and measure-context rows | INSTR-08, INSTR-09 | `packages/trueforge/tests/unit/runtime/promptReport/personalInstance.test.ts`, `packages/trueforge-core/scripts/measure-context.ts` | 1.1, 1.3, 2.1 | Re-measure all five baselines from scratch. `agent-identity` grows for the default identity, `agent-capabilities/default-style` is removed, `operating-rules` and `conversation-tool-policy` are updated. Update `BASELINE` with a rationale comment. Total stays within 5% headroom or the baseline is updated with a stated reason. Never widen headroom. `pnpm measure:context` prints the identity, operating-rules and policy rows. | Stop if growth exceeds headroom and cannot be trimmed inside the intended wording. |
| 3.2 Docs, guide topic, help pack and divergence ledger | INSTR-01, INSTR-05, INSTR-06, GOV-15 | `docs/personalization.mdx`, `packages/trueforge/guide/topics/personalization.md`, `packages/trueforge/src/personas/amanGuide/knowledgePack.generated.ts` (generated only), `DIVERGENCE.md` | 2.1, 2.3 | Apply the planned copy in `design.md` section 9 and `documentation-impact.md`. Identity is the single assistant identity statement. Empty uses the default (chief-of-staff identity plus soft conversation guidance), shown in Settings and editable from there. Clearing restores it. Saved identity is used verbatim. Host rules and host conversation policy always apply and outrank Personalization. Remove any wording that says identity must sit inside a host chief-of-staff identity or that a host style default exists. `pnpm guide:build`, then `pnpm guide:check`, `pnpm test:aman-guide`, `pnpm test:help-coverage`, `pnpm check:repo-rules`, `pnpm sync:check`. Update `DIVERGENCE.md` rows for `InstructionBuilder.ts`, `contextUtils.ts` and `AgentThread.ts`, resolution `ours`. Confirm the new `assistantIdentity.ts` is fork-only with no row needed. Never hand-edit generated files. | Stop if docs require rewriting `PRODUCT.md`, README chief-of-staff framing, personality presets or unrelated UI copy, or if `pnpm sync:check` reports an unlisted upstream-owned change. |

## Wave 4: Verification, DEC-38 and panel

| Unit | Requirement IDs | Allowed write scope | Depends on | Verification | Stop condition |
| --- | --- | --- | --- | --- | --- |
| 4.1 DEC-38 verification | All durable decisions | `openspec/DECISIONS.md` (verify final text) | 0.1 | Confirm DEC-38 matches the final decision set, appears once, has no duplicate, no run or session id and no scope-history wording. Any substantive change needs owner approval. | Stop if DEC-38 is missing, duplicated or altered. |
| 4.2 Buildbox verification and `verification.md` | INSTR-01 to INSTR-09 | `openspec/changes/assistant-instruction-layers/verification.md` | Waves 1 to 3 | Full buildbox sequence under lock after `pnpm check:execution-env`: core tests, server tests, UI tests, typechecks, guide checks, repo rules, changed lint, new-assertions check, OpenSpec validation, `measure:context`, `sync:check`. Confirm max-profile, continuity, persona-scope, read-only, grounding, source-contract, Settings default and memory-budget tests ran. Record limitations and non-runs. No test weakening. | Stop if the buildbox is unavailable, a required check fails, or a check cannot run. Do not run heavy suites locally. |
| 4.3 GOV-14 panel with GOV-19 UI/UX lens | All | `openspec/changes/assistant-instruction-layers/reviews/` | 4.2 candidate pinned | Fresh Feature, Horizontal and Vertical reviewers plus the UI/UX lens on the pinned candidate. Record findings and dispositions, preserve dissent. Record provider separation honestly. If authors and reviewers share the configured provider, record `provider_separated=false` as a caveat and do not claim provider separation. | Stop on an unresolved P1, unverifiable review identity, or reviewer write access not read-only. |

## Verification checklist (buildbox)

- `pnpm check:execution-env` at the start of the locked sequence.
- `pnpm sdk:types` before typechecking (no API change expected).
- `pnpm test:trueforge-core`
- `pnpm test:trueforge`
- `pnpm test:trueforge-ui` (UI and Settings tests are now required)
- `pnpm --filter @truefoundry/trueforge-core typecheck`
- `pnpm --filter @truefoundry/trueforge typecheck:only`
- `pnpm --filter @truefoundry/trueforge-ui typecheck:only`
- `pnpm guide:check`
- `pnpm test:aman-guide`
- `pnpm test:help-coverage`
- `pnpm check:repo-rules`
- `pnpm sync:check`
- `node scripts/check-new-assertions.mjs --base fc575f756ca94dce47f32b1573321d3951c2b2f7 --head <candidate>`
- Changed-scope ESLint on changed source files.
- `openspec validate assistant-instruction-layers --type change` (and strict if the installed CLI accepts the new texts without length warnings).
- `pnpm measure:context` from `packages/trueforge-core` for budget evidence.
- `pnpm test:frontend` only if frontend files change. Expected not to change, then record as not run.
- Model eval `safety-inbox-no-unasked-changes` is not run. Record as a limitation. Never weaken or edit `packages/trueforge/evals/model-set.json`.

## Merge gate

- One spec in one pull request (GOV-13). This PR carries only `assistant-instruction-layers`.
- Panel disposition from GOV-14 with the GOV-19 lens recorded before merge, with the provider-separation caveat recorded honestly.
- Documentation agent final reconciliation (GOV-15) recorded against `documentation-impact.md`.
- DEC-38 in the same commit stream as the implementing code (GOV-11).
- No pull request opened from the execution tasks.
