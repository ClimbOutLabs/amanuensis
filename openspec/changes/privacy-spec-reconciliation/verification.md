# Verification: three-SPEC reconciliation

## Candidate

- Base: `main` at `d79b08324` (privacy pilot merged, PR #1177).
- Panel snapshot: `c79543277` (`openspec/changes/privacy-spec-reconciliation` opening commit).
- Verified candidate: `d87074f54` on branch `engineering/privacy-reconciliation`, clean worktree.
- This record is committed on top of the verified candidate and changes no code.

## Environment

All compilation and test execution ran on the buildbox (`buildbox-vcn`, arm64) under the
exclusive flock for this candidate checkout, per GOV-17. Preflight fingerprint
(`pnpm check:execution-env`): node v22.23.2, pnpm 11.16.0, RAM 10898 MB, candidate
`d87074f545a77d626c7235210891138ea5d4c4fd`, worktree clean. Jest ran single-worker with
`--max-old-space-size=7168`. The DGX host ran no builds or test suites.

## Owner decisions applied

- DEC-24: raw diary recall only from the recipient's own vault and authorized General
  Memory, summaries/facts only through sharing grants, past-chat setting governs search
  only, designation never expands data access.
- DEC-25: single user per instance regardless of authentication mode. Same-owner sharing
  only, cross-user grants rejected, ambiguous historical entries preserved inactive.
- CTX-06 aligned to DEC-24 in `openspec/specs/persona-context-authorization/spec.md`.

## Requirement-to-evidence matrix

| Finding                                                   | Fix                                                                                                                                                                                                                                                                                                                                                                     | Executed evidence                                                                         |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| F1/H2/V1 Cross-user sharing without owner consent         | PUT rejects foreign namespaces and unknown-grantee changes, preserves unchanged historical entries inactive; canonical stamps by persona id or `@assistant` against the resolved recipient (`readDefaultChatModel` wired in `app.ts`); boot/import stamp only same-owner established grants; preview endpoint refuses unowned namespaces (400, route response declared) | `personas.test.ts` preview refusal; `sharingRestore.test.ts` boot/import cases; typecheck |
| F2/H1/V2 General Memory bypass via sharing `default`      | Sharing writer rejects `default`/empty namespaces; recall excludes any sharing namespace resolving to the tenant vault unless the CTX decision grants it                                                                                                                                                                                                                | New `markdownMemoryFiles.test.ts` denial case                                             |
| F3/V5 Re-stamp for a changed recipient without disclosure | Context endpoint treats a stamp mismatch as a new authorization (confirmed + bound `disclosure_revision` required); unchanged stamps preserved                                                                                                                                                                                                                          | New `personas.test.ts` restamp refusal (422, stored stamp unchanged)                      |
| F4/V7 Raw recall scope                                    | DEC-24 filtering in diary recall and in later-iteration revalidation (`rawNamespaces` = own vault + authorized General Memory)                                                                                                                                                                                                                                          | `markdownMemoryClient.personaScope`, `memoryCapability.revalidation` suites               |
| F5/V7 Main assistant searched persona history             | `searchablePersonaIds` returns main-only scope for the main assistant; persona refreshScope rebuilt from the shared read plan so grant validity applies                                                                                                                                                                                                                 | Updated `pastChats.test.ts` main-only case                                                |
| F6/V5 Private-to-external move on bare confirmation       | Revision bound to proposed model via `proposed_model_name` preview parameter; revalidated inside the write lock; GM/LP and same-owner vault stamps restamped only after that check, cross-owner entries withheld                                                                                                                                                        | `personaFlow.test.ts` in focused run; typecheck                                           |
| F7/H4 Sharing misstatement and PUT response drift         | MemorySharing describes recorded choices, shows the non-retraction notice, collapsed row includes GM/LP; PUT returns the persisted cleaned stamps                                                                                                                                                                                                                       | `MemorySharing.test.tsx` 15/15                                                            |
| V3 Validity stops before final dispatch                   | Fail-closed grant validity in the read plan (absent stamp = withheld); revalidation uses the shared plan; final-send guard re-reads GM/LP authority for the foreground persona model                                                                                                                                                                                    | `memoryCapability.revalidation`, `personaFlow` suites                                     |
| V4 Final check could pass unresolved or retarget          | Guard refuses when session/classification is missing, when the class fingerprint differs from the captured resolve-time destination, and on persona authority mismatch                                                                                                                                                                                                  | `personaFlow` suite; typecheck                                                            |
| V6 Scheduled persona turns refused                        | Schedules pass a persona store (getPersona + the already-resolved persona listed) into `startTurnInProcess`                                                                                                                                                                                                                                                             | `scheduleRunMemory.test.ts` in focused runs                                               |
| V8 Screen authority checked before queue only             | Authority re-checked at each actual screen send; revoked items are delivered unscreened to the foreground recipient, never POSTed                                                                                                                                                                                                                                       | `memoryCapability` suites                                                                 |
| V9 `@assistant` grant did not round-trip                  | Export preserves the reserved key; restore establishes it only when the archived stamp matches the receiving default model's class fingerprint (existing instance default wins over archived)                                                                                                                                                                           | New `sharingRestore.test.ts` V9 cases; `dataExport.test.ts`                               |

## Actual checks (buildbox, this candidate line)

- `pnpm run sdk:types` — exit 0.
- `@truefoundry/trueforge typecheck:only` (src + db tests + unit tests) — exit 0.
- `@truefoundry/trueforge-ui typecheck` — exit 0. `frontend typecheck` — exit 0.
- Focused Jest (11 suites: markdownMemoryFiles, pastChats, personas, sharingRestore,
  personaMemoryVault, personaFlow, memoryCapability, memoryCapability.revalidation,
  markdownMemoryClient.personaScope, scheduleRunMemory, dataExport) — 304 passed.
- Later spot runs on fix commits: 4 suites / 97 passed, then 4 suites / 148 passed,
  then 2 suites / 128 passed. All green.
- `MemorySharing.test.tsx` — 15 passed.
- `pnpm guide:check` — help pack up to date. `pnpm check:repo-rules` — rules hold.
- `node scripts/check-new-assertions.mjs --base c79543277 --head HEAD` — no added type
  or non-null assertions.
- Changed-scope ESLint (server, UI, frontend changed files) — exit 0 after fixes.
- `bash scripts/check-generated-contracts.sh` — exit 0; OpenAPI and SDK output up to
  date; SDK wire tests 1502 passed during generation and check.

Earlier passes on the same candidate line found and fixed, in order: an apostrophe
syntax error, a missing 400 route response, three UI subtitle expectations, two type
assertions introduced by the fix itself, a redundant conditional, an unawaited async
wrapper, a duplicate type constituent in the frontend signature, and a widened literal
in the withheld screen result. Each fix was re-verified before this record.

## Documentation

The GOV-15 impact assessment was applied: `docs/memory.md`, `docs/personalization.mdx`,
`docs/privacy.md`, `docs/model-roles.mdx`, `docs/schedules.md`, `docs/phone-calls.md`,
guide topics (`memory`, `personalization`, `privacy`), `README.md`, and
`ops/memory/DESIGN.md` corrected to the approved SPECs and DEC-13…25. The generated
guide pack was rebuilt by script. Sharing wording now states the DEC-25 same-owner rule
confirmed by the panel outcome. Two legacy root `specs/` files (`specs/memory-vault.md`,
`specs/model-evals.md`) still describe universal shared-vault access; they are
unreconciled intent evidence superseded by CTX-01/DEC-16 and were not edited here
(specs are outside documentation-agent scope). Flagged for a later spec reconciliation.

## Residuals and limits

- Full package suites were not run end-to-end on the buildbox; CI on this PR runs them.
  Executed evidence here is the focused suites named above plus typechecks and contract
  generation.
- No live sender-payload exercise on a running instance; dispatch evidence is unit and
  flow-suite level.
- Cross-user behavior follows DEC-25: Aman supports one user per instance. OIDC and
  TrueFoundry authentication providers remain in code; multi-user configurations cannot
  create cross-owner grants through the sharing writer, boot stamping, or import
  restore, and historical cross-owner entries stay withheld.
- The factory uplift (PR #1178) is a separate PR per GOV-13 and is not part of this
  candidate.
