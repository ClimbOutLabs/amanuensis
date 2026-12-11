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
  granted dispatch (DR-02): a grant fingerprint covers destination (type +
  base_url + model_id) **and** classification at confirmation time, and is
  checked **per recipient**: the foreground recipient against its stamp;
  auxiliary recipients may receive granted context only when designated
  private (no aux stamp exists), so an external auxiliary never receives
  granted GM/LP/vault context. A grant withholds its source when the current
  fingerprint (destination + classification) differs, until re-confirmed.
  Legacy v1 sharing-file grants are stamped with current fingerprints at
  first boot on the new binary, so unchanged-grant continuity holds after
  upgrade while later destination changes invalidate (DEC-14 preserved, not
  portable).
- `rawAccessFor({designation, scopeKind, chatSearchEnabled})` — the single
  raw-delivery decision used by recall, past-chat, import tagging, and
  nightly tidy (DR-04). Past-chat delivery additionally requires the search
  switch on at delivery time.
- `classifyEntryKind(entry)` — explicit trailer, else legacy rules (section 6).

## 2. Model designation storage (PRIV-01, PRIV-04, PRIV-07, DR-02)

New table `model_privacy_designation(tenant_id, provider_name, model_id,
destination_fingerprint, designated_private, updated_at)`, PK
`(tenant_id, provider_name, model_id)`, `person_timezone` store pattern;
migrations in both DBs. Separate from the manifest so env-managed boot
rebuilds and manifest replace cannot lose or revive designations.

Invalidation at write time: one reconciliation function
(`reconcileDesignations`) runs on provider PUT, provider DELETE (rows for the
provider are deleted), env boot rebuild, and import upsert: rows whose
fingerprint no longer matches the resulting manifest are deleted in the same
transaction, so delete/recreate cannot revive a designation (DR-02).

API: `PUT /api/v1/settings/model-providers/{name}/models/{model_id}/privacy`
body `{designated_private, confirmed?, safeguard_revision?}`. Removing a
designation, or a provider PUT/DELETE that would delete rows for models used
by personas, requires the PRIV-04 safeguard as an atomic compare-and-commit:
without confirmation the server responds 409 listing each affected persona
and its context access (General Memory / Learned Profile / shared vaults,
with decision states) plus a `safeguard_revision` hash of the exact affected
set, destinations, and classifications; the confirmed retry must present that
revision — any intervening change (model reassignment, destination edit,
another persona affected) makes it stale and returns a fresh 409.
Declining writes nothing.

Commit boundary (DR-02): disclosure-affecting writes — persona decision
PATCH, persona model change, sharing PUT, designation PUT, provider
PUT/DELETE, import writes — serialize through one server-side async write
coordinator. Each writer runs compare-and-commit inside the coordinator:
read current revisions (persona `authorization_revision`, sharing file
revision, safeguard hash), verify the caller's expected revision/disclosure
binding, then commit all stores for that action together (DB rows in one
transaction; sharing file via revision-checked atomic rename while holding
the coordinator). Cross-store atomicity beyond the coordinator's
serialization point is not claimed; concurrent writers cannot interleave
inside a commit.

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
`{general_memory?, learned_profile?, confirmed?, expected_authorization_revision}`
— partial, one record. Persona rows gain `authorization_revision` (integer,
incremented on every decision or model change). Granting to a persona whose
model is external requires `confirmed: true`, the current
`expected_authorization_revision`, and a `disclosure_revision` from the
examples endpoint binding persona, source, destination fingerprint including
classification, decision states, and example set (section 9); the server
stamps `destination_fingerprint` (destination + classification) at commit.
Stale or mismatched → 409, nothing written. Denying/revoking needs no
confirmation (revision CAS still applies). The card approves both at once
(CTX-02); the sharing panel changes one source against the same record (CTX-05).

Vault sharing file v2: `{version:2, revision:n, shares, grant_fingerprints}`.
GET returns the revision (and fingerprints). PUT requires
`expected_revision` and, for any newly added grant to an external persona,
`confirmed: true` plus matching disclosure revisions; the server stamps the
grantee's current fingerprint (destination + classification) per namespace.
Writes are atomic tmp-file-plus-rename under the revision check, replacing
the plain file replacement (DR-02). First boot on the new binary stamps
legacy v1 grants with current fingerprints (section 1). Every writer goes
through the server endpoint.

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
6. Phone (DR-07, owner decision A): call sessions bind the same way in the
   answerer path — designated-private default model binds on first answer;
   private session + external default model refuses to answer, and the
   refusal is preserved as an actionable failure (call log/activity), not
   collapsed to a generic answer. The actual answerer model is reclassified
   on every reply through the same send-time guard. Delivery-derived input
   is guarded at prompt **construction**, covering every model-bound copy
   (opening prompt and seeded history alike): reminder delivery carries the
   originating schedule's persona binding in its payload; the call composer
   includes linked text/links only when the schedule is not persona-bound or
   the call model is designated private, and fails closed (withholds) when
   the binding is missing or unresolvable. Otherwise the call still answers
   (owner-approved guard). Phone otherwise keeps main-assistant scope: no
   persona, memory, or LP context enters the call path (asserted by
   construction test).

Import/export (DR-08, owner decisions B and D): `is_private` preserved on
import (visible behavior); older archives without it upgrade to false
(fixture test). Designation rows export/import with model providers,
reconciled through the same write-time function (section 2): imported only
when the fingerprint matches the imported destination (same-destination
round trip); changed destinations start external. The importer's silent
fallback remap for persona models is removed (owner decision B): persona
model names import verbatim; an unavailable archived model refuses visibly
(PRIV-06) until explicit safeguarded reassignment in settings — no
substitute recipient ever receives persona-owned data by import. Persona
decisions and grants import as recorded; fingerprint mismatches withhold
granted dispatch until re-confirmed (section 1). Recovery completion
(DR-08): an import writes a `privacy_restore_state` row (`incomplete` at
start, `complete` only after DB rows **and** vault files are written and
counts verified against the archive manifest). While state is `incomplete`
(or an enforcement-flagged half-restore is detected), protected inference
refuses visibly — persona turns fail at the gate with a restore message,
main-assistant GM/LP reads are withheld — until completion or an explicit
operator rollback to the pre-import backup. Overlapping restore into a live
instance keeps today's refusal; the supported recovery path is restore into
a fresh instance (documented). Rollback (owner decision D): binary-only
rollback over upgraded data is prohibited — rollback is forward-fix, or
restore the pre-upgrade backup and re-import newer data through the
protected importer into a fresh instance; verification records the runbook.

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

Send-time guard (DR-01/DR-03): every client returned by the host `llm()`
resolver is wrapped in a privacy guard (outside the usage recorder). The
guard's contract at **every** dispatch (after any slot wait, on retry):
re-read (a) sticky session privacy, (b) the current actor (persona for this
thread, from turn_custom) and its gate state, (c) the exact resolved client
model's current destination fingerprint + classification, and (d) the
assembly token: preLLM processors stamp the read-plan revision, LP holder
revision, and grant-fingerprint set used to assemble this request into a
thread-local dispatch token; the guard compares it with current revisions.
Any mismatch or ineligibility → refuse that dispatch with a visible error
(chat/delegation: turn/tool failure naming the next step; compaction: typed
skip signal converted to its skipped event). Eligibility changes therefore
apply **before the next send** even though the client object is not
replaced — no client hot-swap, no substitution. One-shot helpers get the
same final check: `askModelOnce` invokes a caller-supplied
`authorizeDispatch` callback immediately before constructing/calling the
client, with the same actor/gate/recipient inputs (judge: persona model +
sticky state; cascade: source-turn authority snapshot re-read, below;
noticing: construction-boundary assertion, no callback). Barrier tests
reclassify/reassign/revoke between assembly and send for judge, foreground,
delegation, and compaction, including a second worker and resumed turns.

Unavailable-capability surfacing: deterministic post-pass lines (one per
omitted capability; plain words + next step), including memory saving when
no eligible summarization rung remains.

Delayed/background work carries its originating authority (DR-05):

- The summarization cascade (retain, notes, title, standalone profile
  learning) takes an authority snapshot from the source turn:
  `{sessionId, sourceTurnId, actorPersonaId, conversationPrivate,
  decisionsRevision, grantFingerprints}`. At each rung's actual send,
  `authorizeDispatch` re-reads the session's current sticky state and the
  actor persona's current decisions/fingerprints; private source → private
  rungs only; mismatched authority → rung skipped. Persona turns create no
  learning member at all (LP-02), so delayed drain processing cannot relabel
  persona input as main-assistant learning.
- Nightly tidy runs per vault with the vault owner's scope and model gate
  (owner decision F): for a persona vault, tidy is unattended persona-bound
  work (OD-2) bound to the persona's configured model, or a
  designated-private rung — the external summaries-only rung is removed for
  persona vaults. `includeRaw` follows the chosen rung's designation.
  No eligible rung → vault skipped visibly (audit + nightly report +
  activity line), deterministic work elsewhere continues. General
  Memory/LP are not tidy inputs. Shared-vault tidy keeps main-assistant
  scope and its existing rung order. Manual tidy takes the same path.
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

Final-send revalidation (CTX-04, DR-03, owner decision C): the memory
capability caches structured items (namespace + kind per item, pages with
vault identity). `processPreLLM` re-reads decisions, fingerprints, and the
sharing file every iteration and filters/reformats when the allowed set
shrank; the synchronous ephemeral hook splices the current block. LP uses
the same pattern: a host preLLM guard refreshes a mutable visibility holder
from the persona record each iteration (decision + fingerprint), and the
personalization instruction builder reads the holder at request build.
Build task verifies builders run per request; if they do not, the guard
refuses the turn visibly when LP was revoked mid-turn rather than sending
it (fail visible, never fail silent). The send-time guard (section 5) is the
last check for every dispatch. History boundary (adopted, owner decision C):
host-added gated context (memory block, LP section, tracked-items block) is
removable at final send; conversation history already exchanged in the
thread — including tool results and replies from earlier turns — is not
host-added context and stays governed by PRIV-02 recipient binding and the
shared-history product rule, consistent with DEC-17's rejection of
provenance-based filtering. Revocation never deletes stored copies and
never rewrites exchanged history.

Screen sidecar (DR-06, INV-05, owner decision E): the screen has its own
authorization check immediately before each POST, not just foreground
eligibility. The operator-configured screen URL is authorized **only** for
summary-class payloads whose source authority is current: memory items
after raw/namespace filtering, carrying the recall eligibility token
(allowed item ids + read-plan revision, revalidated at POST; mismatch →
skip screening, send nothing) **and** an origin check — the item's origin
session (session marker) must be known and not private; unknown origin
(curated/imported/legacy without marker) is not screened. Raw-flagged and
ambiguous-legacy items are never sent. **Private information and raw
transcripts are never transmitted to the screen**: private-conversation
payloads are excluded entirely, and origin-private summaries are excluded
by the origin check. Tool-output screening applies only to non-memory tool
outputs in non-private conversations, under the same token rule;
memory-tool outputs are covered by recall screening. Pages/drafting lines
are derived facts (summary class) and follow the memory-item rule with
their vault in the token. Redirects are errors (`redirect: 'error'`),
never followed with payload. Purpose, destination (operator-configured
URL), payload classes, and authorization (operator configuration for
summary-class only) are documented in `docs/privacy.md`.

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
Hit metadata is scoped too (DR-04): chat titles are returned only to the
main-assistant actor. Persona recipients never receive a title — the
chat-wide title's origin cannot be established from the matched message
alone, so it fails closed for every persona hit — and the UI shows
date/snippet only. Snippets themselves are per-message scoped (section 8
scope rules) and rechecked per call. Sidebar path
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

Dialogs display the affected scope from the server 409 payloads
(designation removal, stale revision), and every grant dialog shows the exact
model/destination being confirmed (DR-02). Ripple text uses section 10 wording.

## 12. Migration and rollback

Both-dialect migrations (section 4/12 of the change record): designation
table; persona `context_authorization` + `authorization_revision` columns;
session `is_private`; enforcement flag row. Designation deletion is part of
provider/boot/import writes (section 2); sharing file v1→v2 upgrade stamps
legacy grants at first boot. Rollback per owner decision D (section 4): no
binary-only rollback over upgraded data.

## 13. Verification (DR-09)

Tasks.md carries an explicit observable-case matrix: zero-call/zero-byte and
unchanged-state assertions on every denial, positive controls beside each
negative, A→B→A designation, stale-confirmation replay, two-persona
reclassification pause, actor-switch delayed learning, nightly external-rung
raw exclusion, screen mock-destination capture, phone guard, import
round-trips (same/changed destination, older archive), store contracts on
all three backends, and both production DB migration suites (required, or
recorded BLOCKED — never silently skipped).

Coordinator check record (DR-10 correction, `reviews/`): on candidate
`4b1ca9578` — `openspec list --specs` exit 0 PASS; `openspec validate --specs`
exit 0 (4 passed); `openspec validate --specs --strict` exit 1 FAIL because
strict mode promotes long-requirement warnings to failures, including on the
pre-existing approved Email SPEC (no privacy-spec errors beyond the same
warnings); `openspec validate privacy-aware-inference-implementation
--type change --strict` exit 0 PASS (`skip_specs` honored). The strict
failure is a tool-policy mismatch with GOV-05 (warning-only above 700 words),
recorded here rather than relabeled; non-strict validation is the recorded
pass evidence.

## Owner design decisions 2026-12-11

- Fork 1 (DEC-13): remove Token Factory routing application from the turn
  path in this change; provider, metering, and config remain for separate
  removal.
- Fork 2 (OD-5 legacy): middle path, fail closed where uncertain — see
  section 6 classification. Existing data is preserved; private access to
  ambiguous legacy notes is preserved; external recipients never receive
  ambiguous legacy entries.
- Fork 3 (CTX-04 mid-turn): memory per-iteration revalidation now; LP
  per-iteration attempt via prefetched state, with a documented deviation
  and follow-up task if the instruction-builder architecture blocks it.
- Fork A (DR-07 phone): guard delivery-derived input — linked
  reminder/schedule text enters a call only when the schedule is not
  persona-bound or the call model is designated private; otherwise withheld,
  call still answers (section 4).
- Fork B (DR-08 import): no silent persona-model fallback remap on import;
  archived model preserved verbatim, unavailable models refuse visibly until
  explicit safeguarded reassignment (section 4).
- Fork C (DR-03 history): host-added gated context is removable at final
  send; already-exchanged history stays governed by PRIV-02 binding,
  consistent with DEC-17 (section 6).
- Fork D (DR-08 rollback): binary-only rollback over upgraded data is
  prohibited; forward-fix or pre-upgrade backup plus protected re-import
  (sections 4, 12).
- Fork E (DR-06 screen, owner-confirmed): the operator-configured screen
  destination is authorized only for the information it should receive —
  summary-class payloads with current authority and known non-private
  origin. Private information and raw transcripts are never transmitted to
  the screen (section 6).
- Fork F (DR-05 nightly): persona-vault tidy binds to the persona's
  configured model (or a designated-private rung), skipping visibly when
  neither is available; the external summaries-only rung is removed for
  persona vaults (section 5).

## 14. Risks and residuals

- LP per-request builder behavior is verified in Wave 2; fallback is a
  visible refusal on mid-turn revocation, never silent sending.
- Legacy ambiguous note entries are withheld from non-private recipients
  (some legacy summarized notes hidden externally); data preserved at rest.
- Eligibility changes apply before the next send via the dispatch guard
  (section 5); the client object itself is never hot-swapped mid-turn.
- Screen origin checks need the item's session marker; entries without one
  are not screened (screening is skipped, items still delivered unscreened
  to the authorized foreground recipient).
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

Round-2 recheck of `4b1ca9578` (HOLD, all PARTLY CLOSED) is dispositioned by
the v3 corrections above: send-time guard + `authorizeDispatch` (DR-01/03),
atomic compare-and-commit with classification-bearing fingerprints and
all-writer reconciliation (DR-02), structured final-send filtering with the
adopted history boundary (DR-03, owner fork C), per-delivery raw decision
with settings input, scoped titles, import kind tagging (DR-04), authority
snapshots rechecked at delayed sends plus nightly gate/visible skip (DR-05),
screen self-authorization with eligibility token (DR-06), phone guard and
entry-point parity (DR-07, owner fork A), verbatim import preservation and
rollback prohibition (DR-08, owner forks B/D), self-contained artifacts with
required-or-blocked DB suites (DR-09), and the corrected check record
(DR-10, section 13).

Round-3 recheck of `94d19ba37` (HOLD; DR-09/DR-10 CLOSED, DR-01..08 PARTLY
CLOSED) is dispositioned by the v4 corrections above: dispatch guard
contract checking actor/gate/role/fingerprints/assembly token at every send
(DR-01/03), serialized commit coordinator including provider DELETE with
per-recipient validity (DR-02), titles omitted for persona recipients and
per-delivery raw rule (DR-04), delayed authority snapshots re-read at send
and nightly bound to the persona's configured model (DR-05, owner fork F),
screen self-authorization with origin check and the private/raw exclusion
(DR-06, owner fork E), phone guard at prompt construction over all copies
(DR-07, owner fork A), recovery completion marker covering DB + files with
fresh-instance restore (DR-08, owner forks B/D).
