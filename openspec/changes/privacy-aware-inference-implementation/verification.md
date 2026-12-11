# Verification: privacy-aware inference implementation

Candidate: `ee080d17d` (plus verification-only commits after it; code changes after the
reviewed snapshot `1aa1ca288` are the P2 import fix and lint/test-contract fixes, each
listed below). Baseline: `75f2da88e` (approved SPECs promoted at `9c13aab35`).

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

- `pnpm run test:trueforge` (full unit suite): 662 of 667 suites passed; 9,211 of 9,223
  tests passed, 6 failed, 6 skipped. The 6 failures are the baseline-environmental set
  below, verified identical on the clean baseline `75f2da88e` in a separate worktree.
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

Implementation review record: `reviews/2026-12-11-implementation-review.md`
(ollama/qwen3.6:35b-a3b-q8_0, spec-reviewer, session `ses_d9a73290effelRVVH2z51RZXII`,
verified from the session export; OpenAI quota was exhausted). Its one P2 — import
persona-model fallback remap contradicting owner decision B — was fixed in `ee080d17d`.
Design recheck round 5 (ollama/gpt-oss:20b, `/tmp/phase16-recheck-output.txt` at the time)
returned a shallow HOLD with every item partly closed; the coordinator disposition is that
the design text closes the round-4 corrections and the implementation review above traced
them to code. The formal design gate therefore has no PASS verdict from a qualified
different-provider model; this is recorded as a governance residual below, not relabeled.

## Residuals and gaps

- Pre-existing environment failures on the clean baseline in this environment (verified at
  `75f2da88e`): two browser login-proxy tests and two sandbox "run without asking" tests;
  one `host.docker.internal` address-check case in modelProviders/sessionResources
  (DNS-dependent). None are caused by this change.
- One SQLite goal-store ULID ordering flake observed once; passes on rerun.
- Postgres store run: 1 suite skipped (2 tests) — the redis-dependent client suite probe.
- Formal design-gate PASS absent (see Independent review). GPT-6.2-sol quota exhausted;
  SubQ Savant free quota exhausted earlier. Rerun the qualified design recheck when quota returns.
- Rollback: no binary-only rollback over upgraded data (owner decision D). Recovery is
  forward-fix, or fresh-instance restore from a pre-upgrade backup + protected re-import
  (owner decision G when newer data exists). See design section 12.

## Readiness

**Ready to ship on implementation evidence**, with the residuals above named for owner
ratification. No P1 defects remain open: classification, the CTX-03 gate, the send-time
dispatch guard, per-iteration memory/LP revalidation, past-chat restriction, screen
boundary, designation/sharing/persona safeguards, and import contracts all have passing
automated evidence on SQLite, Postgres, and in-memory stores where applicable. The one
P2 from independent review (import persona-model remap) is fixed and retested.

The open governance residual is the formal design gate: four GPT-6.2-sol rounds ended
HOLD, later rounds were quota-blocked, and the design text was never given a PASS by a
qualified different-provider reviewer. The implementation review traced the round-4
corrections to code and found them closed in design and implementation. Recommend
re-running the qualified design recheck when OpenAI quota returns, and ratifying or
waiving the gate explicitly rather than treating silence as a pass.
