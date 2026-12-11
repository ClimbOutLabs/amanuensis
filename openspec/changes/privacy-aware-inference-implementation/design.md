# Design: Privacy-aware inference implementation

Approved SPECs: PRIV-01..09, LP-01..05, CTX-01..06 at baseline `75f2da88e`.
Owner decisions OD-1..OD-5 recorded in the archived proposal. Design review
findings DR-01..DR-09 (independent review of `bfe8ca820`, verdict HOLD) are
dispositioned inline; section 15 lists them. This design does not change
product intent.

## 1. Canonical policy module

One owner for privacy decisions: `packages/trueforge/src/runtime/privacyPolicy.ts`
(pure predicates + store interfaces), used by turn prep, resolvers, memory,
past-chat, nightly, phone, and APIs. No parallel classifiers elsewhere (the
URL-derived `chatPrivacy.ts` logic is replaced, section 10).

Core predicates:

- `classifyModel(providerName, modelId)` → destination fingerprint (provider
  type + `base_url` + model_id) and designation: `private` only when a
  designation row exists whose fingerprint equals the current destination.
  Write-time invalidation (section 2) deletes rows on destination change, so
  A→B→A cannot revive a designation (DR-02).
- `dispatchEligibility({conversationPrivate, designation})` (PRIV-02/03/07).
- `personaContextGate(persona)` → both decisions recorded, else fail (CTX-03).
- `readPlan({actor, decisions, sharing, foregroundDesignation})` → namespaces,
  `includeRaw`, `includeMainHistory`, and per-source fingerprint validity for
  granted dispatch (DR-02): a grant confirmed for one destination fingerprint
  withholds that source when the persona's current model fingerprint differs,
  until re-confirmed. Legacy vault grants (pre-v2 sharing file, no fingerprint)
  remain valid per DEC-14 continuity and are documented as such.
- `rawAccessFor({designation, scopeKind})` — the single raw-delivery decision
  used by recall, past-chat, import tagging, and nightly tidy (DR-04).
- `classifyEntryKind(entry)` — explicit trailer, else legacy rules (section 6).

## 2. Model designation storage (PRIV-01, PRIV-04, PRIV-07, DR-02)

New table `model_privacy_designation(tenant_id, provider_name, model_id,
destination_fingerprint, designated_private, updated_at)`, PK
`(tenant_id, provider_name, model_id)`, `person_timezone` store pattern;
migrations in both DBs. Separate from the manifest so env-managed boot
rebuilds and manifest replace cannot lose or revive designations.

Invalidation at write time: provider PUT (type/base_url/model-set change) and
env boot rebuild delete designation rows whose fingerprint no longer matches
the new manifest, in the same transaction. Classification is then a plain row
lookup (no lazy writes on read paths).

API: `PUT /api/v1/settings/model-providers/{name}/models/{model_id}/privacy`
body `{designated_private, confirmed?}`. Server computes the fingerprint.
Removing a designation, or a provider PUT that would delete designation rows
for models used by personas, requires the PRIV-04 safeguard: without
`confirmed`, respond 409 listing each affected persona and its context access
(General Memory / Learned Profile / shared vaults, with decision states);
confirmed retries apply the change. Declining changes nothing.

Read path: provider list and `GET /models` flatten expose
`privacy_designated_private: boolean` per model.

Token Factory routing (DEC-13, owner fork 1): remove the
`applyTokenFactoryRouting` call from the turn `llm()` resolver. The
fingerprint therefore needs no routing mode (none exists in the turn path).
Provider, metering by provider type, and config remain; routing/cap tests are
updated to the retired behavior.

## 3. Persona context authorization storage (CTX-02, CTX-05, LP-03, DR-02)

New persona column `context_authorization` (TEXT JSON, migration default both
unconfigured). Per-source shape:
`{"general_memory":{"status":"unconfigured|denied|granted","destination_fingerprint":string|null},"learned_profile":{...}}`.
Full chain: schema, domain type, `normalizePersonaContent`, both stores,
wire map, frontend parser, UI types (the mail/calendar drop trap in the trace).

Write surface: `PATCH /api/v1/personas/{id}/context-authorization`
`{general_memory?, learned_profile?, confirmed?}` — partial, one record.
Granting to a persona whose model is external requires `confirmed: true` and
stamps `destination_fingerprint` with the persona model's current
fingerprint; the UI sets `confirmed` only after the CTX-04 disclosure dialog,
which is bound to the examples response (section 9): the examples endpoint
returns a short-lived `disclosure_revision` (hash of persona decisions +
destination fingerprint + example set); a grant PATCH whose
`disclosure_revision` is stale or mismatched is rejected 409. Denying/revoking
needs no confirmation. The card approves both at once (CTX-02); the sharing
panel changes one source against the same record (CTX-05).

Vault sharing file v2: `{version:2, revision:n, shares, grant_fingerprints}`.
GET returns the revision. PUT requires `expected_revision` (stale → 409) and,
for any newly added grant to an external persona, `confirmed: true` plus the
disclosure revision for that persona/vault; the server stamps the grantee's
current fingerprint per namespace. Legacy v1 grants keep validity with no
fingerprint (DEC-14). Every writer goes through the server endpoint — there is
no direct-file writer in product code besides this API.

## 4. Conversation privacy storage (PRIV-02, PRIV-08, DR-08)

New session column `is_private` (PG boolean / SQLite INTEGER 0), default
false; core `SessionRecord.is_private`; store contract suite updated for all
three stores (PG, SQLite, InMemory — DR-09). One-way setter
`setSessionPrivate` (false→true only), `setPrivateExpiry` precedent.

Binding (OD-3, DR-01): sticky privacy is established at the trigger even if
the turn then refuses — binding runs before the CTX-03 eligibility refusal.

1. Persona private resolved at turn prep → bind before judge and resolver.
2. Main-assistant turn prep computes the foreground designation (spec model)
   and binds before resolver creation (both prep sites), so auxiliary
   rewriting sees bound state in the same turn.
3. `updateSessionHandler` and Telegram `setModel` share one helper:
   selecting a designated private model binds; selecting external while
   private refuses (plain 422, new-conversation direction). One canonical
   helper, two call sites (DR-07).
4. `llm()` backstop: role `chat` + designated private → bind before build;
   private conversation + external designation → visible refusal.
5. Session creation with designated private initial model binds at create.
6. Phone (DR-07): call sessions bind the same way in the answerer path —
   designated-private default model binds on first answer; private session +
   external default model refuses to answer. Phone keeps main-assistant
   scope: no persona, memory, or LP context enters the call path (asserted by
   construction test). The feature is preserved with guarded dispatch; no
   silent exception is carved out.

Import/export (DR-08): `is_private` preserved on import (visible behavior);
older archives without it upgrade to false (fixture test). Designation rows
export/import with model providers: imported only when the fingerprint
matches the imported destination (same-destination round trip); changed
destinations start external. Persona decisions and grants import as recorded;
fingerprint mismatches after importer model remapping withhold granted
dispatch until re-confirmed (section 1), and an unavailable persona model
still refuses visibly with no substitution (PRIV-06) — the importer's
existing fallback remap, where it applies, therefore cannot silently widen a
grant. Binary-only rollback across these columns is prohibited: verification
records the runbook (restore the pre-upgrade backup, or remain on the new
binary); an enforcement flag row set by migration lets the new binary detect
a half-restored database.

## 5. Turn gate, resolvers, delayed work (CTX-03, PRIV-02/03/06/07, LP-02, DR-01/05/07)

Gate order in `resolveTurnInternalSources` (both host paths, before judge):

1. Bind sticky privacy if the trigger fired (section 4).
2. Eligibility: already-private session + judge/foreground recipient not
   designated private → refuse before any transmission. This covers a
   persona whose model was reclassified after the conversation bound.
3. CTX-03 gate: persona active + either decision unconfigured → 422 plain
   words naming the card. Success path with both denied proceeds (CTX-03).
4. Judge and preparation as today.

Schedules go through the same function via `beginAcceptedTurnExecution`;
their memory-scope construction is centralized into the same helper the HTTP
site uses (DR-07), so scheduled persona runs inherit gate and read plan.
Voice rides the HTTP route; the 422 message is preserved through the voice
error path instead of a generic failure (task in Wave 2).

Resolver spec-rewrite (`effectiveSpec` seam, privacy deps from
`createTurnResolver`): private conversation → compaction/delegation omitted
when their effective models (role else chat spec model) are external.
Delegation spawns re-enter resolution, so `llm()` eligibility rechecks at
spawn. Compaction additionally rechecks per iteration: the core compaction
processor gains a host-supplied eligibility callback consulted in
`processPreLLM`; ineligible → skip this iteration with the existing skipped
event (DR-01/DR-03). PRIV-06 is exercised by new tests per entry path
(conflicting session selection, unavailable persona model, Telegram,
schedule, phone).

Unavailable-capability surfacing: deterministic post-pass lines (one per
omitted capability; plain words + next step), including memory saving when
no eligible summarization rung remains.

Delayed/background work carries its originating authority (DR-05):

- The summarization cascade (retain, notes, title, standalone profile
  learning) takes `{conversationPrivate, actorPersonaId?}` from the source
  turn snapshot; each rung is classification-checked for private sources.
  Persona turns create no learning member at all (LP-02), so delayed drain
  processing cannot relabel persona input as main-assistant learning.
- Nightly tidy runs per vault with the vault owner's scope: for a persona
  vault the read plan uses that persona's decisions (own vault always serves
  tidy; General Memory/LP are not tidy inputs), and `includeRaw` follows the
  actually chosen rung's designation — an external rung tidies summaries
  only, with an audit line when raw entries were excluded. Shared-vault tidy
  uses main-assistant scope.
- Noticing: boundary documented and tested — judge inputs are watcher event
  facts only (no conversation, memory, or profile text by construction);
  no behavior change.

## 6. Memory read plan, raw kinds, final-send revalidation (CTX-01/04/06, OD-5, DR-03/04/06)

`VaultScope` gains `generalMemoryGranted`, `includeRaw`, computed centrally
(HTTP and schedule construction sites). `vaultReadNamespaces`: own always;
shared only for main scope or granted GM; granted namespaces per sharing
file, with fingerprint validity per section 1.

Entry kinds: every new retain/export/import write carries
`<!-- memory_kind: raw|summary -->`; classification (`classifyEntryKind`):

- trailer → that kind;
- no trailer + note marker → ambiguous: withheld from non-private
  recipients, allowed for private recipients within scope;
- no trailer + body starts `User: ` → raw;
- no trailer otherwise → summary.

Export carries `memory_kind` on the wire entry and import re-emits the
trailer, so kind survives round trips (DR-04); legacy exports without it fall
through the same classification. Recall filtering happens at scan time,
before ranking and before the screen sidecar.

Final-send revalidation (CTX-04, DR-03): the memory capability caches
structured items (namespace + kind per item, pages with vault identity).
`processPreLLM` re-reads decisions, fingerprints, and the sharing file every
iteration and filters/reformats when the allowed set shrank; the synchronous
ephemeral hook splices the current block. LP uses the same pattern: a
host preLLM guard refreshes a mutable visibility holder from the persona
record each iteration (decision + fingerprint), and the personalization
instruction builder reads the holder at request build. Build task verifies
builders run per request; if they do not, the guard refuses the turn visibly
when LP was revoked mid-turn rather than sending it (fail visible, never
fail silent). Conversation history already exchanged in the thread is not
host-added context: it stays governed by PRIV-02 recipient binding and the
shared-history product rule, while all host-added gated context (memory
block, LP section, tracked-items block) is removable at final send. This
boundary is stated for recheck rather than assumed.

Screen sidecar (DR-06, INV-05): screening runs only on payloads already
eligible for the recipient — memory items after raw/namespace filtering;
tool outputs only when the conversation is not private. Private-conversation
payloads are never sent to the screen. Redirects are errors
(`redirect: 'error'`), never followed with payload. Purpose, destination
(operator-configured URL), and authorization (operator configuration) are
documented in `docs/privacy.md`.

## 7. Learned Profile (LP-01..05)

Read: builder holder per section 6; main assistant always includes LP
(LP-01, including with an external model — tested). Write: section 5.
Fingerprint mismatch withholds LP for that persona until re-confirmed
(DR-02). LP overflow lines moved into memory are tagged `summary` (derived
facts, CTX-06) — and, per DR-03, vault recall of an overflow line still
requires the vault grant/fingerprint validity like any granted fact; the
overflow copy carries no independent LP authority.

## 8. Past-chat search (PRIV-09, OD-4/OD-5, DR-04)

Mount gate adds recipient designation (persona model else spec model);
handler re-reads the search switch and rechecks designation and scope on
every call. Scope per read plan (own, vault-granted, main only under GM
grant or main actor), per message. Store filter gains `includeMainAssistant`
(core input + PG/SQLite/InMemory queries, contract cases for all three).
Hit metadata is scoped too: `title` is returned only when the matched
message's persona is within the recipient's scope (or actor is main);
otherwise title is null and the UI shows date/snippet only. Sidebar path
unchanged and regression-tested. Sub-agents have no tool; delegation under a
private conversation is omitted unless eligible (section 5), closing the
private-helper relay path together with the per-call recheck.

## 9. Disclosure safeguards and examples (CTX-04, PRIV-04, PRIV-05, LP-04, DR-02)

`GET /api/v1/personas/{id}/context-disclosure-examples` returns recent actual
examples per source plus a `disclosure_revision` binding persona, source,
destination fingerprint, decision states, and example set (section 3).
Grant writes (persona PATCH, sharing PUT, persona PUT model change,
designation removal) require the matching revision/confirmation and reject
stale writes with 409. Declining any dialog writes nothing (tested).
Persona private→external PUT without `confirm_context_disclosure` → 422
(PRIV-05); with it, existing grant fingerprints are re-stamped to the new
destination — that confirmation is the disclosure for those sources.

## 10. Banner and communication (PRIV-01, DR-09)

`chatPrivacy` is designation-based. Person-read copy never says "leaves the
machine" as a privacy proof: external copy reads "External model — not
marked private. It can receive what you share with it," and private copy
carries "marked private by you — not a verified guarantee." Wire field
`leaves_machine` keeps its name for compatibility; its meaning becomes
"serving model is not designated private." ModelRoleSettings shows the
PRIV-01 General Memory/Learned Profile notice for external main models.

## 11. UI (CTX-02, CTX-04, CTX-05)

Unchanged from v1, plus: dialogs display the affected scope from the server
409 payloads (designation removal, stale revision), and every grant dialog
shows the exact model/destination being confirmed (DR-02). Ripple text uses
section 10 wording.

## 12. Migration and rollback

As v1, plus: designation deletion is part of provider/boot writes (section 2);
sharing file v1→v2 upgrade on first write (legacy grants keep validity);
rollback runbook per section 4 (no binary-only rollback over protected data).

## 13. Verification (DR-09)

Tasks.md carries an explicit observable-case matrix: zero-call/zero-byte and
unchanged-state assertions on every denial, positive controls beside each
negative, A→B→A designation, stale-confirmation replay, two-persona
reclassification pause, actor-switch delayed learning, nightly external-rung
raw exclusion, screen mock-destination capture, phone guard, import
round-trips (same/changed destination, older archive), store contracts on
all three backends, and both production DB migration suites. Coordinator
checks from the design review are recorded in
`reviews/design-review-coordinator-checks.txt` (strict spec validation fails
only on pre-existing long-requirement warnings, including the approved
Email SPEC; non-strict passes).

## 14. Risks and residuals

- LP per-request builder behavior is verified in Wave 2; fallback is a
  visible refusal on mid-turn revocation, never silent sending.
- Legacy ambiguous note entries are withheld from non-private recipients
  (some legacy summarized notes hidden externally); data preserved at rest.
- Mid-turn destination changes to already-built clients take effect at the
  next thread build / delegation spawn / compaction iteration check;
  foreground client replacement mid-turn does not occur in this architecture.
- Phone conversations receive main-assistant scope only; persona phone
  conversations are out of scope as today (no persona in call path).

## 15. Review dispositions (design review of bfe8ca820, HOLD)

- DR-01 → bind-first gate order, prep-time main binding, judge eligibility,
  compaction per-iteration callback (sections 4–5).
- DR-02 → destination-bound confirmations: disclosure revisions, optimistic
  sharing revision, fingerprint stamps and write-time designation deletion,
  server enforcement on every writer (sections 1–3, 9).
- DR-03 → structured cache + per-iteration filtering for memory and LP,
  compaction callback, stated history boundary (section 6).
- DR-04 → single rawAccessFor decision, kind round-trip, scoped hit titles,
  per-call switch re-read (sections 6, 8).
- DR-05 → authority-carrying cascade, per-vault nightly scope, noticing
  boundary test (section 5).
- DR-06 → screen eligibility boundary, no redirects, INV-05 docs (section 6).
- DR-07 → shared model-selection helper, centralized scope construction,
  voice message passthrough, guarded phone dispatch (sections 4–5).
- DR-08 → restore contract and rollback runbook (sections 4, 12).
- DR-09 → copy rewrite, InMemory parity, explicit observable-case matrix
  (sections 10, 13; tasks.md).
