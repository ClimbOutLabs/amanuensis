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
- [ ] Run focused suites: trueforge unit (touched areas), store sqlite contracts, trueforge-ui touched tests; then `test:trueforge` + `test:trueforge-ui` if time/environment allow, recording actual results.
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

## Stop conditions

- Any wave needing a product-intent change, invariant change, or approved
  trade-off reversal → stop, record, consult owner.
- Generated-contract regen unavailable → record gap in verification.md; do
  not hand-edit generated files.
