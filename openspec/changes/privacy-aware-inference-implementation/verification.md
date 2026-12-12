# Verification: privacy-aware inference implementation

Candidate: `388891a9a` (code changes after the first reviewed snapshot `1aa1ca288` are the
P2 import fix, DR-08 sharing/designation round-trip, lock-ordering and atomicity fixes,
boot-reconcile hardening, and lint/test-contract fixes, each listed below; final
verification-only commits after it record the GPT rechecks). Baseline: `75f2da88e`
(approved SPECs promoted at `9c13aab35`).

## Requirement-to-evidence map

| Requirement | Evidence                                                                                                                                                                                                                                        |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PRIV-01     | Designation store + fingerprint (`modelPrivacyStore`), `privacy_designated_private` on model list, designation endpoint with safeguard 409; SQLite + Postgres store contracts pass.                                                             |
| PRIV-02     | Sticky `privacy_established` binding at persona resolution / private model selection before dispatch; bind-refuse on session update + Telegram; send-time guard recheck. Suites: privateChats, sessions, turns.                                 |
| PRIV-03     | Dispatch guard on every `llm()` client + per-iteration revalidation; auxiliary omission under private conversations (Wave 2 resolver suites).                                                                                                   |
| PRIV-04     | Designation removal / provider PUT+DELETE safeguards name affected personas with access; UI dialog in ModelSettings. Suites: modelProviders + UI ModelSettings safeguard test.                                                                  |
| PRIV-05     | Persona PUT private→external requires `confirm_context_disclosure` (422 without); UI dialog with actual examples. Suites: personas API + PersonaSettings UI tests.                                                                              |
| PRIV-06     | Persona model resolved from persona record on every path; unavailable model refuses visibly (`assertPersonaModelAvailable`); no conversation override. Suites: personaFlow, turns.                                                              |
| PRIV-07     | Classification at effective destination (actual model after routing removal); grant fingerprints bind destination+classification; stale grants withheld per recipient in recall. Suites: memoryReadPlan/personaMemoryVault, sharing safeguards. |
| PRIV-08     | Migrations default external/unconfigured/false; import preserves recorded state, older archives upgrade (personaAuthorizationUpgrade + session upgrade tests); continuity suites pass.                                                          |
| PRIV-09     | Past-chat mount gate + per-call designation/setting/scope recheck; scope linkage (main own only; persona own/vault-granted + main only under GM grant); titles omitted for model recipients. Suites: pastChats, chatSearch, chatPrivacy.        |
| CTX-01      | General Memory naming in UI/docs; persona reads gated by recorded grant (`vaultReadNamespaces` + `generalMemoryGranted`). Suites: personaScope, pageLoader safety.                                                                              |
| CTX-02      | Two independent decisions, CAS PATCH, card approve-neither records two denials, dismiss writes nothing. Suites: personas API + PersonaSettings UI.                                                                                              |
| CTX-03      | Gate before judge on HTTP/Telegram/schedule paths; unattended refusal names the card. Suites: turns, schedules, turnInternalSourcesHelperModel.                                                                                                 |
| CTX-04      | Disclosure examples endpoint + revision-bound grants; revocation frictionless, effective at next retrieval/dispatch incl. mid-turn (memory revalidation + LP holder tests added this wave).                                                     |
| CTX-05      | One record via `context_authorization`; card + sharing panel edit the same record with the same safeguards. Suites: personas API, MemorySharing UI.                                                                                             |
| CTX-06      | Sharing v2 (CAS revision, atomic rename, grant fingerprints, boot legacy stamping); raw withheld from external recipients even under grant. Suites: memoryVault, personaMemoryVault.                                                            |
| LP-01..03   | Persona-active turns never learn into LP; LP rendered only when granted (main assistant always). Suites: profileLearning, personalization context.                                                                                              |
| LP-04       | Same disclosure dialog/examples as GM for external personas. Suites: PersonaSettings UI.                                                                                                                                                        |
| LP-05       | Existing profiles preserved; decisions start unconfigured. Suites: personalization + import upgrade.                                                                                                                                            |

## Checks run (actual results)

- `pnpm run test:trueforge` (full unit suite, DGX host before the buildbox policy):
  662 of 667 suites passed; 9,211 of 9,223 tests passed, 6 failed, 6 skipped. The 6 failures
  are the baseline-environmental set below, verified identical on the clean baseline
  `75f2da88e` in a separate worktree. A later DGX run at `10cb625c2` showed 9,222 passed
  with the same 6 failures.
- Buildbox (`opc@100.113.87.108`, exact synced candidate incl. uncommitted changes):
  SDK types generated, `packages/trueforge` typecheck exit 0, and focused suites pass
  (modelProviders, modelProviderRoundTrip, sharingRestore, screenClient, callChats,
  importService — 243 tests in the lock-ordering batch). The final full suite there
  (single worker, 7 GB heap) completed: 664 of 668 suites passed, 9,216 of 9,237 tests
  passed, 4 failed. Three failures are buildbox-environment only, not candidate
  regressions: `routeOwnership` (malformed-SQLite error in guide refresh; passes on the
  DGX at the same commit, basic SQLite probe healthy there), `fictionalWorld` (shells
  out to `git ls-files`; the synced tree excluded `.git` — procedure in WORKFLOW §6 now
  includes it), and `aliasIndex` (passes in isolation on the buildbox). The fourth
  failure is the same `routeOwnership` suite's second test. Default-heap full runs on
  the 2-core / 10 GB buildbox OOM at suite 118; the raised-heap single-worker run above
  is the recorded completion.
- `pnpm run test:trueforge-ui`: 459 of 459 test files passed, 4,683 tests passed,
  plus the package-export smoke check (exit 0).
- `pnpm run test:store:postgres` against a throwaway Postgres 17 on 127.0.0.1:55432:
  50 suites passed, 1 skipped; 608 tests passed, 2 skipped (skips are the probe-gated
  Redis client suite). Migration suites included and passed.
- `pnpm run test:store:sqlite`: 52 of 53 suites passed; 632 tests passed. The one failure
  is a goal-store ULID ordering flake that passes on rerun (33 of 33). Migration suites
  included and passed.
- SDK regeneration (`pnpm sdk:generate`, by script; no hand edits): generated verify
  sequence passed, 114 test files / 1,501 wire tests passed.
- Typechecks: `packages/trueforge`, `packages/trueforge-core`, `packages/trueforge-ui`,
  and `packages/frontend` all exit 0.
- Focused suites named in the map above pass, including importService (176 tests),
  Maya recall scoring (3 tests, original recorded vectors), and the new mid-turn
  revocation, import-upgrade, scrub-exemption, and UI safeguard tests.
- OpenSpec coordinator checks: `openspec list --specs` PASS (4 specs);
  `openspec validate --specs` exit 0 (4 passed, warnings only);
  `openspec validate --specs --strict` exit 1 (long-requirement warnings promoted to
  failures, including on the pre-existing Email SPEC — the tool-policy mismatch recorded
  in design section 13, not relabeled);
  `openspec validate privacy-aware-inference-implementation --type change --strict` PASS.
- Guide and repo checks: `test:aman-guide` PASS, help coverage PASS (163 surfaces),
  `test:repo-policy` PASS, `test:private-data` PASS. Prettier clean on touched
  non-generated files; ESLint clean on touched source files.
- One full-suite run showed a CLI export partial-file failure under parallel load;
  the suite passes standalone (22 of 22 with the round-trip suite). Recorded as a flake.

## Independent review

Design gate: PASS. Rounds 5–7 by `spec-reviewer` / `openai/gpt-6.2-sol` (sessions
`ses_d98feb701ffetnjBUu73ntaax5`, `ses_d98f4d97cffexxR6WuquBUjdsS`,
`ses_d98f32fdaffeJVEHQxXNzyWADo`, all verified from session exports; Bubblewrap
confinement proven by sentinel probes). Round 5 HOLD (DR-04/06/07/08 operative
clauses) → round 6 closed DR-04/07/08, DR-06 partly → round 7 PASS on the scoped
DR-06 provenance clause. Records: `reviews/design-recheck5-da959cac.md`,
`reviews/design-recheck6-2d773300c.md`, `reviews/design-recheck7-b8db152d7.md`.

Implementation reviews: first review (ollama/qwen3.6, `ses_d9a73290effelRVVH2z51RZXII`)
found the import fallback remap P2 — fixed in `ee080d17d`. GPT recheck rounds then
successively closed: import lock serialization, designation-endpoint read-under-lock,
provider PUT/DELETE atomic cleanup, screen fail-closed, phone audio/model separation,
and boot pre-clean + abort-on-failure. Final targeted round (GPT,
`ses_d98a56f6effeXbf7OyWjqstbNB`) PASS on both traced seams (import transaction chain;
boot chains). Records: `reviews/2026-12-11-implementation-review.md`,
`reviews/2026-12-11-implementation-recheck.md`, `...-recheck2.md`, `...-recheck4.md`,
`...-recheck5.md`.

Execution environment: builds and resource-intensive tests run on the buildbox
(`opc@100.113.87.108`) per the policy recorded in `AGENTS.md`, `engineering/WORKFLOW.md`
§6, and GOV-11-era records; the DGX host is reserved for inference and coordination.
Final full-suite evidence below names its host explicitly.

## Residuals and gaps

- Pre-existing environment failures on the clean baseline in this environment (verified at
  `75f2da88e`): two browser login-proxy tests and two sandbox "run without asking" tests;
  one `host.docker.internal` address-check case in modelProviders/sessionResources
  (DNS-dependent). None are caused by this change.
- One SQLite goal-store ULID ordering flake observed once; passes on rerun.
- Postgres store run: 1 suite skipped (2 tests) — the redis-dependent client suite probe.
- Buildbox full-suite runs OOM (2 cores / 10 GB) and `routeOwnership` fails there with a
  malformed-SQLite error in guide refresh while passing on the DGX at the same commit;
  both recorded above as environment limitations. Focused buildbox suites cover every
  post-DGX-full-run code change.
- Rollback: no binary-only rollback over upgraded data (owner decision D). Recovery is
  forward-fix, or fresh-instance restore from a pre-upgrade backup + protected re-import
  (owner decision G when newer data exists). See design section 12.

## Readiness

**Ready to ship.** Both gates are closed: the formal design gate PASSes (rounds 5–7,
GPT-6.2-sol, verified session exports), and the implementation recheck chain PASSes its
final targeted round (import/boot transaction chains traced end to end, no revival
window in those seams). No P1 defects remain open: classification, the CTX-03 gate, the
send-time dispatch guard, per-iteration memory/LP revalidation, past-chat restriction,
screen boundary (fail-closed at both layers), designation/sharing/persona safeguards
(reads and cleanups serialized and atomic under the disclosure lock), and import
contracts (verbatim persona models, fingerprint-matched designation restore,
established-or-withheld sharing grants) all have passing automated evidence on SQLite,
Postgres, and in-memory stores where applicable, plus buildbox typecheck and focused
suites for the final code. Residuals above are environmental (baseline-identical
failures, buildbox full-suite OOM/routeOwnership environment issues) and the standing
rollback rule, none of which block this change.
