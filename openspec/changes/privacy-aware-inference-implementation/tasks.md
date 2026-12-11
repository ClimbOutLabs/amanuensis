# Tasks: Privacy-aware inference implementation

Order is dependency order. Each wave ends with its focused tests passing.
Requirement IDs trace to the approved SPECs at `75f2da88e`.

## Wave 0 — Persistence contracts

- [ ] Model designation table + store (both DBs), fingerprint classification, flatten/read-view join. Tests: store contract, fingerprint invalidation. (PRIV-01)
- [ ] Persona `context_authorization` column through schema/domain/normalize/both stores/wire/frontend parser; PATCH endpoint with `confirmed` rule. Tests: persona API + store contracts. (CTX-02, CTX-05, LP-03)
- [ ] Session `is_private` column + core record/store setter + contract suite; import upgrade (preserve archived value, default false) + older-archive fixture test. Tests: store contracts both DBs, migration tests. (PRIV-02, PRIV-08)

## Wave 1 — Policy core and dispatch eligibility

- [ ] `privacyPolicy.ts`: classification, eligibility matrix, gate predicate, read plan. Unit tests.
- [ ] Remove Token Factory routing from turn `llm()`; update routing/cap tests to retired behavior. (DEC-13, PRIV-07)
- [ ] `llm()` binding fallback + private-conversation external-chat refusal; `updateSessionHandler` bind/refuse (+ Telegram setModel). Tests: session update, turn flow. (PRIV-02, PRIV-07)

## Wave 2 — Gate, resolvers, learning, memory, past-chat

- [ ] CTX-03 gate + OD-3 binding in `resolveTurnInternalSources` (HTTP/Telegram/schedule), before judge. Tests: 422 shape, judge not called, scheduled persona blocked. (CTX-03, PRIV-02)
- [ ] Resolver spec-rewrite: compaction/delegation omission under private conversations + post-pass notices; summarization cascade rung eligibility. Tests: resolver + retain cascade. (PRIV-03, PRIV-07)
- [ ] LP: persona-active threaded to `profileLearningForTurn` (no member for persona turns); LP read gating in personalization render. Tests: profile learning + context. (LP-01, LP-02, LP-03)
- [ ] Memory read plan (GM gating in `vaultReadNamespaces`), raw trailer tagging + legacy `User: ` detection, recall/loadPages raw filtering, structured-cache per-iteration revalidation. Tests: scope matrix, raw matrix, mid-turn revocation. (CTX-01, CTX-04, CTX-06, OD-5)
- [ ] Past-chat: mount designation gate, per-call recheck, scope linkage incl. `includeMainAssistant` store filter. Tests: capability + scope matrix. (PRIV-09)
- [ ] `chatPrivacy` designation-based rewrite. Tests: runtime + API. (PRIV-01)

## Wave 3 — Safeguards APIs and UI

- [ ] Disclosure examples endpoint; designation removal/provider-change 409 safeguards; persona PUT private→external confirm enforcement. Tests: APIs. (PRIV-04, PRIV-05, CTX-04)
- [ ] PersonaSettings context card + PRIV-05 dialog; MemorySharing GM/LP toggles + grant dialogs; ModelSettings Private toggle + affected-personas dialog; ModelRoleSettings external warning. Tests: vitest files per component. (CTX-02, CTX-04, CTX-05, PRIV-01, PRIV-04, PRIV-05, LP-04)
- [ ] `openapi:write` + SDK regen attempt; format touched files. (root AGENTS.md)

## Wave 4 — Docs and full verification

- [ ] Update `docs/privacy.md`, `docs/models.mdx`, `docs/model-roles.mdx`, guide topics (personas/memory/privacy/local-model/chats) + coverage if routes added. (root AGENTS.md)
- [ ] Run focused suites: trueforge unit (touched areas), store contracts on all three backends (SQLite required; Postgres required or recorded BLOCKED with reason), both production DB migration suites (required or BLOCKED), trueforge-ui touched tests; then `test:trueforge` + `test:trueforge-ui`, recording actual results either way. Optional wording may not swallow a required check (DR-09).
- [ ] Independent design review (before build) and implementation review (after), fresh qualified sessions, records in `reviews/`.
- [ ] `verification.md`: exact candidate, requirement-to-evidence map, gaps, residuals, readiness verdict.

## Design-review corrections (DR-01 to DR-09, candidate bfe8ca820)

- [ ] Bind-first gate order + judge eligibility + prep-time main binding; compaction per-iteration eligibility callback in core. Tests: paused-before-judge (judge mock zero calls), first private turn with external helpers omitted, mid-turn reclassification barrier cases. (DR-01)
- [ ] Destination-bound confirmations: disclosure revisions, sharing-file v2 revision + grant fingerprints, decision fingerprint stamps, write-time designation deletion, server enforcement on persona PATCH/PUT, sharing PUT, designation endpoint, provider PUT/boot. Tests: stale-confirmation replay, intervening-change 409s, A→B→A stays external, direct-API bypass attempts write nothing. (DR-02)
- [ ] Structured memory cache + LP holder/guard per-iteration filtering; verify instruction builders run per request (fallback: visible refusal). Tests: synthetic markers across tool loop, queued/retry/resume, delegation spawn after revocation. (DR-03)
- [ ] Single rawAccessFor across recall/past-chat/nightly/import; `memory_kind` export/import round trip; scoped hit titles; per-call switch+designation recheck. Tests: settings-off, mixed-persona title null, private-summary positive control, sidebar unchanged. (DR-04)
- [ ] Cascade authority context for retain/title/profile ( incl. standalone learning call); nightly per-vault scope with rung-based raw exclusion + audit line; noticing boundary test. Tests: actor-switch/restart/reclassification delayed cases, eligible main learning still works. (DR-05)
- [ ] Screen policy: private-conversation and raw payloads never sent, redirects error, INV-05 docs entry. Tests: mock screen destination captures zero denied/revoked/private markers; eligible screening still works. (DR-06)
- [ ] Entry points: shared model-selection helper (session + Telegram), centralized memory-scope construction (HTTP + schedules), voice 422 message passthrough, guarded phone dispatch + binding. Tests: outbound-boundary per entry point with permitted controls. (DR-07)
- [ ] Restore contract: designation/decision/grant round trips (same vs changed destination, missing model), older-archive fixtures for all new fields, rollback runbook in verification.md. (DR-08)
- [ ] Banner copy rewrite ("external / not marked private"), InMemory chat-search parity + contract cases on all three stores, explicit zero-call/unchanged-state assertions beside every negative. (DR-09)

## Round-2 recheck corrections (DR-01 to DR-10, candidate 4b1ca9578)

- [ ] Send-time guard wrapper on every `llm()` client (recheck sticky state + actual destination immediately before dispatch, incl. after slot wait/retry) + `authorizeDispatch` inside `askModelOnce`. Barrier tests: reclassify during slot wait for judge/foreground/delegation/compaction. (DR-01, DR-03)
- [ ] Atomic compare-and-commit: `safeguard_revision` on designation/provider safeguards, `authorization_revision` CAS on persona writes, sharing PUT CAS + atomic rename, classification-bearing grant fingerprints, legacy-grant stamping at first boot, `reconcileDesignations` on PUT/DELETE/boot/import. Tests: concurrent writes, delete/recreate, import revival attempts. (DR-02)
- [ ] `rawAccessFor` gains chat-search setting input for past-chat delivery; hit titles only when matched-message persona in scope else null. (DR-04)
- [ ] Delayed-work authority snapshots rechecked at actual send (cascade, nightly gate + visible skip, noticing boundary). (DR-05)
- [ ] Screen self-authorization token immediately before POST; tool-output screening only non-memory outputs in non-private conversations. Mock-capture zero-byte tests. (DR-06)
- [ ] Phone: per-reply reclassification, delivery-input guard (owner fork A), actionable refusal preservation. Import: verbatim persona models, no fallback remap (owner fork B). Rollback runbook prohibition (owner fork D). (DR-07, DR-08)
- [ ] Self-contained design/tasks (no v1 references); explicit cases: card dismissal writes nothing, mixed independent decisions, approve-neither records two denials, unchanged legacy data/grants, local-only examples with current+future and non-retraction notices, assignment-only isolation, read-only sharing enforcement, unchanged sidebar. (DR-09)
- [ ] Record coordinator checks accurately (strict specs FAIL on pre-existing long-requirement warnings incl. Email; non-strict PASS) — already in design section 13. (DR-10)

## Round-3 recheck corrections (DR-01 to DR-08, candidate 94d19ba37)

- [ ] Dispatch-guard contract: actor + gate + authorized role + fingerprints + assembly token checked at every send; eligibility applies before next send. Barrier tests incl. reassignment, second worker, resumed turn. (DR-01/03)
- [ ] Serialized disclosure write coordinator (persona/sharing/designation/provider PUT+DELETE/import) with per-store CAS; per-recipient grant validity (aux = private-only for granted context). Tests: concurrent revoke/write, two-persona reclassification, aux destination mismatch. (DR-02)
- [ ] Titles omitted for all persona past-chat recipients; origin-scoped snippets + per-delivery raw rule incl. replay. (DR-04)
- [ ] Delayed snapshots carry session/source identity + authority, re-read at send; nightly persona tidy bound to persona's configured model or private rung, visible skip, no external summaries rung for persona vaults. (DR-05, fork F)
- [ ] Screen: operator-configured destination authorized for summary-class only; eligibility token revalidated pre-POST; origin-session private check; unknown-origin items not screened; private/raw never sent. Mock captures on memory + tool-output paths with allowed controls. (DR-06, fork E)
- [ ] Phone guard at prompt construction over all copies with schedule-persona authority in delivery payload (missing = withhold); per-reply guard. (DR-07, fork A)
- [ ] Recovery completion marker (DB + vault files + counts) gating protected inference; fresh-instance restore path; interrupted/overlapping restore tests. (DR-08)

## Round-4 recheck corrections (DR-02 to DR-08, candidate da7cd6143)

- [ ] Safeguard hashes bind exact mutation + affected actors/scopes + access states + recipients + revisions; boot/import inside coordinator fail closed; aux granted-input omission absent matching stamp. (DR-02)
- [ ] Immutable authority stamps on every rendered host-added block (memory, tracked items, pages, LP); missing/stale → rebuild or visible refusal on retry/resume/delegation/compaction. Captured-body marker assertions. (DR-03)
- [ ] Titles omitted for every model recipient; past-chat tool-result replay rechecked at dispatch (designation + setting + scope); legacy `unknown` kind fail-closed with recognized-summary controls. (DR-04)
- [ ] Guard on `askSummaryModel` seam incl. retry; nightly sort + disagreement consumers re-read live gate/model/rung per send. (DR-05)
- [ ] Single `authorizeScreenPayload` POST boundary (memory/tool-output/staged-file); pages, untyped tool outputs, attachments unscreened; mock captures all paths + eligible control. (DR-06, fork E)
- [ ] Phone: sticky binding before chat row, delivery authority in persisted call record, protected opening never persisted, guard over all copies. (DR-07, fork A)
- [ ] Restore generation + DB/vault/sharing digests; unestablished legacy grants retained-but-withheld; fresh-instance recovery sequence; forward-fix when newer data exists (fork G). (DR-08)

## Stop conditions

- Any wave needing a product-intent change, invariant change, or approved
  trade-off reversal → stop, record, consult owner.
- Generated-contract regen unavailable → record gap in verification.md; do
  not hand-edit generated files.
