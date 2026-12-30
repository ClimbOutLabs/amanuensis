# Working on Aman

Aman is a local-first personal assistant. Start with the outcome the owner should see. Trace one real request through the code that decides, acts and records the result. For a bug, find the first place that path goes wrong and fix it there.

## Find the right code

Read the `AGENTS.md` files along each path you edit, even when starting at the root. The more specific guide governs its directory.

- **Turns and tools.** [Core](packages/trueforge-core/AGENTS.md) owns execution. Read the [runtime rules](packages/trueforge-core/src/core/runtime/AGENTS.md) before changing event order and the [store contract](packages/trueforge-core/src/agent-session/store/AGENTS.md) before changing persistence.
- **Server and storage.** [Server rules](packages/trueforge/AGENTS.md) cover transactions and routes. Follow the guides for [schemas](packages/trueforge/src/schemas/AGENTS.md), [SQLite](packages/trueforge/src/db/sqlite/AGENTS.md) and [Postgres](packages/trueforge/src/db/postgres/AGENTS.md) where applicable.
- **Screens.** Follow the request from `packages/frontend` through its API adapter to the components in `packages/trueforge-ui`. Check what the owner sees after a reload.

## Design the change

- Give every decision, type, schema, helper and contract one canonical owner. Carry the decision through execution. A card that offered to save a draft must still save only a draft after a restart.
- Keep dependencies one-way. Check new runtime imports for cycles, especially a component importing the registry that assembles it. Extract a decision when it has distinct inputs, an outcome and tests of its own. Name the caller of any new abstraction.
- Remove code, exports, files and documentation made obsolete by the change in the same PR. Never hide ownership behind forwarding shims.
- For work added to every turn, measure the extra reads, model calls and prompt tokens.

## Protect the owner and their data

- Treat model output and connector content as untrusted input. Validate it where it enters Aman. Check owner scope at reads and writes. Keep credentials out of model input, logs and errors. Use invented data in fixtures.
- Recheck permission and preconditions at dispatch, including after an upgrade. Stop if permission was revoked or ownership changed. A changed action, payload or destination requires fresh approval. If an older record cannot establish what was approved, ask again.
- Preserve the distinction between absent, partial and unreadable data. When wrapping an error, pass `{ cause: caught }`. For retries or competing workers, check what happens if the effect succeeds but the acknowledgment is lost. Prevent duplicate effects.
- When an operator must act, log what failed with the cause chain intact even if recovery succeeds.
- Keep older backups restorable when internal fields change. Read internal enrichment, telemetry, lifecycle events, metrics and runtime state through `packages/trueforge/src/dataImport/lenient.ts`. Validate messages, visible chat events and final output strictly. When persisted user data or a visible event changes shape, include an upgrade step and an older-format fixture in the same PR.

## Keep contracts consistent

- Update every affected layer together, including core, frontend, server and `patches`. Check how older readers handle new values. Use `snake_case` for HTTP fields, path and query parameters, and database identifiers including stored JSON keys.
- Derive named runtime types with `z.infer<typeof Schema>`. Use `z.discriminatedUnion` whenever members share a literal discriminator. Never duplicate schemas in handwritten types or indirect utility-type chains.
- Use guards and sound types. Never use casts or non-null assertions, including in tests. Use one options object for repeated parameter types. Use static `import` and `import type`. Do not use `require()`, `require.resolve()` or lint suppressions to bypass import checks.
- Define server ports (including `AgentChatServer`, `AgentBuilderServer` and catalog ports), session and turn DTOs, and stream events only in `@truefoundry/assistant-ui-runtime` under `src/server/types.ts` and `events.ts`. Re-export them through `packages/trueforge-ui/src/server/types.ts` as pass-through aliases only.
- CI generates `packages/trueforge-sdk` and the identical OpenAPI copies in `.github/fern/openapi/openapi.json` and `docs/openapi.json`. Never edit them by hand.

## Prove the result

All rules apply in review, and `pnpm check:repo-rules` is the authority on which rules the repository layout check enforces mechanically.

Use the Node version in `.nvmrc` and pnpm from `package.json`. See [setup](CONTRIBUTING.md#setup) and [PR checks](CONTRIBUTING.md#pull-requests). Use `package.json` scripts for workspace tasks. Add a script for a missing repeatable workflow.

| Change                     | Start with                                                                                |
| -------------------------- | ----------------------------------------------------------------------------------------- |
| Agent rules                | `pnpm check:repo-rules` and `pnpm test:repo-policy`                                       |
| Turn or server behavior    | `pnpm test:trueforge-core` or `pnpm test:trueforge`                                       |
| Shared store behavior      | `pnpm test:store:local` with [local infrastructure](CONTRIBUTING.md#store-contract-tests) |
| UI or frontend             | `pnpm test:trueforge-ui` or `pnpm test:frontend`                                          |
| Built app sign-in and chat | [Journey prerequisites](CONTRIBUTING.md#the-signed-in-journey), then `pnpm test:journey`  |

- Mirror `src` under each package's top-level `test` or `tests` directory. For regressions, show the failure before the fix and the pass after it. For refactors, run the same behavioral checks before and after.
- Exercise an ordinary entry point. Read back the durable result or check the receiving service. For a refusal, verify that the requested effect never occurred. Use disposable local services for external effects.
- Compare coverage results with the cases selected before execution. Report what ran, what failed and what remains unverified. Never weaken a safety check or assertion to get a pass.

## Workspace and release

- Keep package filters and matrix IDs in `.github/workflows/ci.yml` synchronized with root `test:*` scripts when packages change. Follow the store guide for the `store` filter.
- Preserve host development without `dist`, `pnpm smoke`, and packed CJS and ESM consumers of core and SDK. Use `trueforge-dev` for source loading, never `development`. SDK types must resolve to the declarations emitted by `sdk:types` because generated source fails `exactOptionalPropertyTypes`.
- Keep Postgres and Redis versions, health checks and `env_file` settings aligned in `docker-compose.yml` and `docker-compose.dev.yml`. Make service, path, port and network differences explicit. Override host-local values from `packages/trueforge/.env` for container networking in the smoke stack.
- Read server environment variables through `packages/trueforge/src/config.ts`. Document any required exception. Before configuration loads, setup scripts use only `packages/trueforge/src/cli/env.ts` and the shared helpers in `src/appDataDir.ts`.
- Maintainers own versioning. Omit changeset files.
- Keep recurring cross-package rules here. Put local constraints in the nearest guide and automate mechanical checks in CI. Every nested `AGENTS.md` needs a sibling `CLAUDE.md` containing only `@AGENTS.md`.

## Writing and UI

- Update affected README files, guides, `docs/` and `installer/STATE.md` in the same PR as feature, installation, runtime or architecture changes. Block review on stale documentation.
- Write one idea per sentence in plain language. Explain what the person can do next in every error. Never use em dashes in the repository or semicolons in user-facing prose.
- Use `rem` for UI lengths at 16px per rem. Prefer Tailwind scales. Exceptions are `0px` in `calc()` or `env()` fallbacks, existing media breakpoints and pixel-based canvas or measurement APIs.

## Agentic engineering

- For nontrivial work, follow `engineering/WORKFLOW.md`; identify the approved OpenSpec change or the required investigation before editing.
- Builds, compilation, and resource-intensive tests run on the buildbox (`opc@100.113.87.108`, dedicated key `~/.ssh/buildbox-deploy` on the DGX), never on the DGX host. Sync the exact candidate tree including uncommitted changes, run package scripts there, and bring only results back. The DGX is reserved for inference and agent coordination. Procedure: `engineering/WORKFLOW.md` §6.
- Product authority lives in `openspec/PRODUCT.md`, `INVARIANTS.md`, `DECISIONS.md` and reconciled `specs/` beneath `openspec/`. Discover relevant specs using the installed OpenSpec CLI. Treat unreconciled root `specs/` as intent evidence; surface conflicts.
- Read applicable scoped AGENTS.md before touching their code. Use the impact-review skill for changes crossing trust, persistence, runtime or feature boundaries.
- Authors and independent reviewers use different model providers. Choose the model explicitly per run and verify provider, model, and agent from the session export. Agent permissions and a worktree alone are not a security or read-only boundary.
- Report exact revisions, approved scope, actual checks and limitations. No unapproved scope expansion or false verification claims.
- Record every owner decision automatically in the same session: durable product, governance, and tracked-artifact-meaning decisions go to `openspec/DECISIONS.md` (GOV-11) and the active change's canonical owner-decisions record in the same commit as the work they enable. Ephemeral run-scoped authorizations, waivers, budgets, run and session ids, and autonomy logs stay local-only under `.opencode/runs/<slug>/`, `.opencode/loops/<slug>.*`, and `.opencode/handoffs/` and never enter tracked change records. A durable decision held only in conversation or logs is not recorded. An ephemeral decision recorded only in its designated local-only home is recorded for its class, and neither source counts as a recording failure when used for its designated class.
- One spec, one PR (GOV-13): land each approved SPEC in its own pull request. Split mixed branches before opening the PR; combined landings are a recorded owner exception, never the default.
- Review Standard and Critical changes with the parallel panel (GOV-14): Feature, Horizontal, and Vertical reviewers independently from the outset; you consolidate preserving dissent; rechecks touch only affected lenses. Trivial changes need no panel.
- Dispatch the documentation agent (`.opencode/agents/documentation.md`, GOV-15) for impact assessment and final reconciliation on Standard and Critical changes; intermediate updates follow actual documentation impact.
- Dispatch the release agent (`.opencode/agents/release.md`, GOV-18) for release trains from `main`. It recommends the version, verifies the exact head, publishes images, and merges the machine-generated image-pin pull request when green. The owner approves the tag and signs the release record; the release key never enters CI. `RELEASING.md` is the canonical procedure.
- Front-load boundary analysis in every Standard/Critical `design.md` (GOV-16): applicable boundaries, invariants, and failure modes as property → check → evidence, with depth proportional to risk.
- Run builds and heavy tests only under the exclusive buildbox execution lock after `pnpm check:execution-env` (GOV-17, WORKFLOW §6); run changed-scope lint and the new-assertions check at wave boundaries.
- Own the outcome inside approved boundaries: run routine operations and fixes without owner relay, and continue through authorized stages. Escalate only material product, design, privacy or governance choices, presented starting with the plain-language product question, then current behavior, stakes, alternatives, user-visible consequences, risks and a recommendation, with technical details and invariant references as supporting context (`engineering/WORKFLOW.md`, Ownership and escalation). When you fail, fix the responsible instruction, role, skill or discovery path that already owns the gap before adding new text.

## Code comments

- Explain intent, trade-offs or constraints briefly. Omit restatements, issue IDs, deep links, `{@link …}` and file banners listing implementations, backends or call graphs.
- Keep internal wiring out of public and shared surfaces. Keep route descriptions and `.describe(…)` strings under 50 words and describe only the caller-visible contract.
- TODOs stay to one short line when needed.

## Feature design and verification

- Put each behavior in the module that owns its data or decision. Trace its entry points first. Keep transport, persistence and presentation dependent on that contract. Extract a module when it gives one responsibility an independently testable boundary.
- Before adding a dependency, service, model call or standing prompt, identify the behavior existing code cannot deliver and the runtime cost of the addition.
- Enforce owner scope, authorization and evidence checks where data is read or changed. Exercise the same decision through chat, tools, scheduled work and HTTP wherever the feature is reachable. Treat model output and content read from connectors as untrusted input.
- Every shipped feature needs a weekly journey through a normal product entry point. Verify what the owner can observe, including persisted changes or their absence after refusal. Use disposable local services for external side effects and the configured live model for model-dependent behavior. A skipped prerequisite, a screenshot, a tool request or an unchecked model claim cannot establish an end-to-end pass.
- Register scheduled tests under Weekly CI and keep their individual results inspectable. Run deterministic regressions daily and demonstrate that the regression fails before the correction. Name outstanding coverage gaps in review.
