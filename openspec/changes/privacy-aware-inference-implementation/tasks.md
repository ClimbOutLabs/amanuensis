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

## Stop conditions

- Any wave needing a product-intent change, invariant change, or approved
  trade-off reversal → stop, record, consult owner.
- Generated-contract regen unavailable → record gap in verification.md; do
  not hand-edit generated files.
