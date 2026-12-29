# Tasks: Assistant instruction layers

Ordered waves. Builds and heavy tests run on the buildbox under the exclusive execution lock after `pnpm check:execution-env` per GOV-17. At each wave boundary run changed-scope ESLint on changed source files and the new-assertions check, then call the wave green. The `@truefoundry/trueforge` package runs Jest through `jest.unit.config.cjs` with `--conditions=trueforge-dev` and `--env-file=.env.test` after `build:gen`. Do not weaken tests or edit `packages/trueforge/evals/model-set.json`.

## Wave 1: Core prompt layers and tests

| Unit | Requirement IDs | Allowed write scope | Depends on | Verification | Stop condition |
| --- | --- | --- | --- | --- | --- |
| 1.1 Host layer constants and wiring | INSTR-01, INSTR-02, INSTR-03, INSTR-04, INSTR-05 (default style), INSTR-08 (prefix) | `packages/trueforge-core/src/core/InstructionBuilder.ts`, `packages/trueforge-core/src/core/runtime/contextUtils.ts`, `packages/trueforge-core/src/core/runtime/AgentThread.ts`, `packages/trueforge-core/scripts/measure-context.ts` | none | Typecheck package. Rendered prompt has new sections and order. | Stop if wiring needs a host enforcement, schema or message-order change, or a sub-agent rule change beyond the in-place policy replacement. |
| 1.2 Source-discovery date phrase fix | INSTR-02 (prompt accuracy) | `packages/trueforge-core/src/core/runtime/contextUtils.ts`, `packages/trueforge-core/tests/core/runtime/sourceDiscovery.test.ts` | 1.1 | Source discovery test. Existing URL, evidence and shell assertions unchanged. | Stop and defer to `assistant-time-awareness` if date delivery order or reply date semantics must change. |
| 1.3 Core prompt tests | INSTR-01 to INSTR-08 | `packages/trueforge-core/tests/core/InstructionBuilder.test.ts`, `packages/trueforge-core/tests/core/runtime/rootIdentity.test.ts`, `packages/trueforge-core/tests/core/runtime/conversationToolPolicy.test.ts` (replaces `noTaskNoTools.test.ts`), `packages/trueforge-core/tests/core/runtime/instructionLayers.test.ts`, `packages/trueforge-core/tests/core/runtime/sourceDiscovery.test.ts`, `packages/trueforge-core/tests/core/runtime/promptReport.test.ts` | 1.1, 1.2 | Targeted core Jest files and `pnpm test:trueforge-core` at wave end. | Stop if any test must be weakened or an existing host rule section's behavior changes. |

## Wave 2: Personalization framing and background rule

| Unit | Requirement IDs | Allowed write scope | Depends on | Verification | Stop condition |
| --- | --- | --- | --- | --- | --- |
| 2.1 Personality preamble and background sentence | INSTR-05, INSTR-06 | `packages/trueforge/src/personalization/profile.ts`, `packages/trueforge/src/personalization/backgroundFraming.ts` | none | Existing context tests plus new text assertions. No schema, version, digest or sanitizer change. | Stop if a profile shape, digest, version, wrapper or escaping change seems needed. |
| 2.2 Personalization, persona, memory and API tests | INSTR-05, INSTR-06, INSTR-07 | `packages/trueforge/tests/unit/personalization/context.test.ts`, `packages/trueforge/tests/unit/personalization/backgroundFraming.test.ts`, `packages/trueforge/tests/unit/runtime/PersonaTurnResourceResolver.test.ts`, `packages/trueforge/tests/unit/runtime/memory/memoryCapability.test.ts`, `packages/trueforge/tests/unit/apis/personalization.test.ts`, `packages/trueforge/tests/unit/apis/personaFlow.test.ts` | 2.1 | Targeted `trueforge` Jest files, then `pnpm test:trueforge` at wave end. | Stop if persona projection, learned-profile grant, sub-agent or memory budget behavior changes beyond intended wording. |

## Wave 3: Prompt report baseline, docs, guide and help pack

| Unit | Requirement IDs | Allowed write scope | Depends on | Verification | Stop condition |
| --- | --- | --- | --- | --- | --- |
| 3.1 Prompt report baseline | INSTR-08 | `packages/trueforge/tests/unit/runtime/promptReport/personalInstance.test.ts` | 1.1, 2.1 | Run the prompt report tests. All five baselines updated for renamed and new rows. Total within 5% headroom or baseline updated with a rationale comment. | Stop if growth exceeds headroom and cannot be trimmed inside the intended wording. Never widen the headroom. |
| 3.2 Docs, guide topic, help pack and divergence ledger | INSTR-01, INSTR-02, INSTR-05 | `docs/personalization.mdx`, `packages/trueforge/guide/topics/personalization.md`, `packages/trueforge/src/personas/amanGuide/knowledgePack.generated.ts` (generated only), `DIVERGENCE.md` | 1.1, 2.1 | `pnpm guide:build` then `pnpm guide:check`, `pnpm test:aman-guide`, `pnpm test:help-coverage`, `pnpm check:repo-rules`. Documentation agent impact assessment and reconciliation (GOV-15). | Stop if docs would require rewriting chief-of-staff framing, `PRODUCT.md`, presets, README or UI copy beyond agreed text. No hand edit of generated files. |

## Wave 4: Verification, decision record and panel

| Unit | Requirement IDs | Allowed write scope | Depends on | Verification | Stop condition |
| --- | --- | --- | --- | --- | --- |
| 4.1 DEC-38 record | all durable decisions | `openspec/DECISIONS.md` (append DEC-38 after DEC-37) | owner decisions | Entry format matches the file, no em dash, no ephemeral run or session id. | Stop if number format or tail differs from DEC-38. |
| 4.2 Buildbox verification and `verification.md` | INSTR-01 to INSTR-08 | `openspec/changes/assistant-instruction-layers/verification.md` | waves 1 to 3 | Full buildbox sequence under lock after `pnpm check:execution-env`: package tests, typechecks, guide checks, repo rules, changed lint, new-assertions, OpenSpec validation. Record limitations and non-runs. | Stop if buildbox is unavailable, a required check fails, or a check cannot run. Do not run heavy suites locally. |
| 4.3 Panel review | all | `openspec/changes/assistant-instruction-layers/reviews/` | 4.2 candidate pinned | GOV-14 Feature, Horizontal, Vertical plus GOV-19 UI/UX lens. Fresh sessions, different provider from author, identity verified from session export. Findings disposed, dissent preserved. | Stop on unresolved P1, unverifiable provider separation or reviewer write access not read-only. |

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
- Panel disposition from GOV-14 with GOV-19 lens recorded before merge.
- Documentation agent final reconciliation (GOV-15) recorded.
- DEC-38 in the same commit stream as the implementing code (GOV-11).
- No pull request opened from the execution tasks.
