# Design: Privacy-aware inference implementation

Approved SPECs: PRIV-01..09, LP-01..05, CTX-01..06 at baseline `75f2da88e`.
Owner decisions OD-1..OD-5 recorded in the archived proposal. This design
maps each requirement to code seams (evidence from traces at `75f2da88e`);
it does not change product intent.

## 1. Canonical policy module

One owner for privacy decisions: `packages/trueforge/src/runtime/privacyPolicy.ts`
(pure predicates + store interfaces), used by turn prep, resolvers, memory,
past-chat, and APIs. No parallel classifiers elsewhere (the URL-derived
`chatPrivacy.ts` logic is replaced, see section 10).

Core predicates:

- `classifyModelFqn(fqn)` → destination fingerprint (provider type +
  `base_url` + model_id from the provider manifest) and designation
  (`private` only when a designation row exists and its fingerprint matches
  the current destination; otherwise `external`). Undeclared = external (PRIV-01).
- `isPrivateConversation(session)` → persisted `is_private` (section 4).
- `dispatchEligibility({conversationPrivate, designation, role})`:
  private conversation + external designation → ineligible (chat: refuse;
  compaction/delegation: omit capability before thread build, section 5).
- `personaContextGate(persona)` → both decisions recorded, else fail (CTX-03).
- `memoryReadPlan(scope)` → namespaces + `includeRaw` + `includeMainHistory`
  from persona decisions, sharing file, and foreground designation (CTX-01/06, PRIV-09, OD-5).

## 2. Model designation storage (PRIV-01, PRIV-04, PRIV-07)

New table `model_privacy_designation(tenant_id, provider_name, model_id,
destination_fingerprint, designated_private, updated_at)`, PK
`(tenant_id, provider_name, model_id)`, following the `person_timezone`
dialect-agnostic store pattern; migrations in both DBs.

Why a separate table, not manifest `properties`: env-managed providers are
rebuilt at boot from the catalog, which would lose manifest-stored
designations; a side table survives manifest replace and boot rebuild
(precedent: `last_check` kept apart from manifest). Fingerprint mismatch
(destination changed) makes the designation inert — treated external until
newly designated (PRIV-01), with no migration of rows.

API: `PUT /api/v1/settings/model-providers/{name}/models/{model_id}/privacy`
body `{designated_private, confirmed?}` (snake_case wire). Server computes
fingerprint from the current manifest. Removing a designation (or a provider
PUT that changes type/base_url/model set for designated models) triggers
PRIV-04 safeguards: if personas use affected models, respond 409 listing each
persona and its context access (General Memory / Learned Profile / shared
vaults) unless `confirmed: true`; the UI shows that list and retries with
confirmation. Declining leaves designations unchanged.

Read path: provider list and `GET /models` flatten join designations and
expose `privacy_designated_private: boolean` per model (AvailableModel schema).

Token Factory routing (DEC-13): remove the `applyTokenFactoryRouting` call
from the turn `llm()` resolver (`turns.ts:569-575`). The configured model is
the serving model; PRIV-07 evaluation then applies directly. The
`tokenfactory` provider, budget metering by provider type, config parsing,
and installer remain (full removal is separate work per DEC-13). Existing
routing tests are updated to the retired behavior; metering tests stay.

## 3. Persona context authorization storage (CTX-02, CTX-05, LP-03)

New persona column `context_authorization` (TEXT JSON, default
`{"general_memory":"unconfigured","learned_profile":"unconfigured"}` for
existing rows via migration default). Full chain, per the trace trap:
schema (`schemas/persona.ts`), domain type, `normalizePersonaContent`, both
stores (columns/insert/update/toPersona), wire map, frontend parser, UI types.
Create with the field omitted → both unconfigured.

Write surface: `PATCH /api/v1/personas/{id}/context-authorization`
`{general_memory?, learned_profile?, confirmed?}` — partial, one authoritative
record. Granting a source to a persona whose model is external requires
`confirmed: true` (the UI sets it only after the CTX-04 disclosure dialog);
revoking/denying needs no confirmation (CTX-04 frictionless). The persona
card approves both decisions at once (granted=selected, denied=unselected,
CTX-02); the sharing panel changes one source at a time against the same
record (CTX-05). No other surface writes grants.

## 4. Conversation privacy storage (PRIV-02, PRIV-08)

New session column `is_private` (PG boolean / SQLite INTEGER 0), default
false; core `SessionRecord.is_private`, store contract suite updated in the
same change (core scoped AGENTS.md). One-way setter `setSessionPrivate` in
`ISessionStore` (false→true only; true→false is a store invariant error),
following the `setPrivateExpiry` precedent.

Binding points (OD-3: binds before first dispatch at private persona
resolution or private model selection):

1. `updateSessionHandler` (`apis/sessions.ts`): selecting a designated
   private model binds; selecting an external model while `is_private`
   refuses with a plain-language 422 directing the user to a new
   conversation. Telegram `setModel` equivalent.
2. Turn prep gate (section 5): private persona resolved → bind before the
   knowledge judge and before resolver spec-rewrite.
3. `llm()` resolver (`turns.ts:563`, role `chat`): if the resolved model is
   designated private and the session is not yet private, bind before
   building the client (covers main-assistant first private dispatch).
4. Session creation with a designated private initial model binds at create.

Eligibility at `llm()`: private conversation + external designation for role
`chat` → throw a visible turn error naming the next step (choose a private
model or start a new conversation). Compaction/delegation never reach
`llm()` ineligible because section 5 omits them first.

Import/export: `is_private` is visible behavior, so it is preserved on
import (not lenient-dropped); older archives without it upgrade to false
with a fixture test (root AGENTS.md import rule). Restored chats keep the
archived value; no conversation becomes private by import alone beyond its
recorded state.

## 5. Turn gate and resolver rewriting (CTX-03, PRIV-02/03/06/07, LP-02)

Gate placement: `resolveTurnInternalSources` is the one function both host
turn paths call after persona resolution and before the relevance judge
(`turns.ts:2062`, `:2879`; Telegram/schedules reach it via
`beginAcceptedTurnExecution`). Extend its deps with persona store, session
store/id, and classification. There, in order:

1. CTX-03 gate: persona active and either decision unconfigured → throw
   HTTPException 422, plain words, naming the card to approve in persona
   settings. No judge, recall, or model call has happened yet.
2. OD-3 binding: persona model designated private → `setSessionPrivate`.
3. Existing judge/recall preparation unchanged.

Persona-active is also threaded to `profileLearningForTurn` (both call sites
already know it): persona turns produce no learning member (LP-02, including
delayed drain processing, which is judged by the turn-start snapshot).

Resolver spec-rewrite (existing `effectiveSpec` seam in
`MemoryTurnResourceResolver`, extended with privacy deps from
`createTurnResolver`): when the conversation is private,

- compaction effective model (explicit role, else chat spec model) not
  designated private → `compaction.enabled=false` for this turn;
- delegation effective model (role, else chat spec model) not designated
  private → `dynamic_sub_agents.enabled=false` for this turn.

PRIV-06 stays as built (persona resolver replaces root model; core
precedence for sub-agents). PRIV-03 "surface each unavailable capability":
the existing deterministic reply post-pass (`finalizeAssistantOutput`) appends
one plain line per omitted capability, e.g. "Compaction was skipped because
no private compaction model is configured. Choose a private compaction model
to turn it back on." Background summarization cascade: each rung is
classification-checked when the conversation is private; ineligible rungs are
skipped (existing fall-through narrowed), and if nothing eligible remains,
nothing is saved (existing nothing-saved behavior) — the post-pass line names
memory saving as unavailable for that turn.

## 6. Memory read plan and raw exclusion (CTX-01, CTX-04, CTX-06, OD-5)

`VaultScope` gains `generalMemoryGranted: boolean` and `includeRaw: boolean`,
computed at memory-client construction (`turns.ts:2907` site and the
past-chat site) from the persona record and foreground designation
(persona model, else chat spec model).

`vaultReadNamespaces`: own vault always; shared (General Memory) only for
main-assistant scope or `generalMemoryGranted`; granted namespaces from
`.vault-sharing.json` unchanged. This replaces unconditional shared access
for personas (CTX-01).

Raw tagging (OD-5, owner fork 2 resolution 2026-12-11 — middle path,
fail closed where classification is uncertain): every new retain write
carries a hidden kind trailer `<!-- memory_kind: raw -->` or
`<!-- memory_kind: summary -->` (session/document marker pattern: format,
parse in `splitEntryTrailers`, escape in `escapeEntryStructure`, re-emit
in `withOriginalHiddenMarkers`; edits preserve the trailer). Classification
of an entry for recall:

- explicit kind trailer → that kind;
- no trailer + note marker present (legacy reply/note entries) → ambiguous:
  withheld from every non-private recipient, allowed for private recipients
  within scope (authorized private access preserved);
- no trailer + body starts `User: ` → raw;
- no trailer otherwise (legacy person summaries, curated/imported text) →
  summary, remains shareable.

Recall filtering: when `includeRaw` is false, raw entries are dropped at
scan time in `MarkdownMemoryClient.recall`/`loadPages` — before ranking and
before the screen sidecar — for every vault including own. Derived page
facts and LP overflow lines are summaries/facts and follow grants (CTX-06).
When `includeRaw` is true, raw follows the namespace scope already computed
(own / General Memory / granted vaults), matching PRIV-09 scope.

Per-iteration revocation (CTX-04): `MemoryProcessor` caches structured items
(id encodes namespace, plus raw flag) instead of only the formatted string.
`processPreLLM` (async, every iteration) re-reads persona decisions and the
sharing file; if the allowed namespace set or `includeRaw` shrank since
recall, it filters the cached items/pages and reformats. The synchronous
ephemeral hook then splices the current block. LP instruction-section
revalidation within a turn is Owner fork 3.

## 7. Learned Profile (LP-01..05)

- Read: `buildPersonalizationContext` gains `includeLearnedProfile`;
  `PersonaTurnResourceResolver` passes the persona's recorded LP decision.
  Main assistant always includes it (LP-01).
- Write: section 5 (persona turns never contribute, LP-02).
- Enable/re-enable for external personas and private→external inclusion go
  through the CTX-04 disclosure dialog (LP-04), enforced server-side by the
  `confirmed` requirement in section 3, and by the persona-save check in
  section 9.

## 8. Past-chat search (PRIV-09, OD-4/OD-5 delivery)

- Mount gate (`turns.ts:1118`): tool context built only when the switch is
  on, `personaStore` present, and the effective foreground recipient
  (persona model or chat spec model) is designated private.
- Handler (`pastChatsCapability`): per call, recompute scope and recheck
  recipient designation server-side; external → no content returned.
- Scope (`pastChats.ts`): `searchablePersonaIds` from the new read plan —
  own persona, vault-granted personas, plus main-assistant history only when
  the actor is the main assistant or holds a General Memory grant. Store
  filter gains `includeMainAssistant` (core chat-search input + PG/SQLite
  queries); per-message persona tagging already exists in the index.
- Sidebar search path unchanged (separate authenticated route).
- Sub-agents: root-only mounting unchanged; delegation omission under a
  private conversation (section 5) plus mount gate covers the
  indirect-delivery scenario.

## 9. Disclosure safeguards and examples (CTX-04, PRIV-04, PRIV-05, LP-04)

`GET /api/v1/personas/{id}/context-disclosure-examples` returns recent actual
examples per source (General Memory entries, Learned Profile lines, persona
own memories, granted vault entries), newest first, markers stripped.
Authenticated local API only; the UI shows them in the confirmation dialog
before any grant to an external persona records.

Server enforcement of "safeguards first":

- Persona context PATCH granting to external persona without `confirmed` → 422.
- Persona PUT changing model private→external without
  `confirm_context_disclosure: true` → 422 naming the next step (PRIV-05);
  the PersonaSettings model-change dialog fetches examples and retries
  confirmed. Declining leaves the persona private.
- Model designation removal / provider destination change: section 2 (409
  with affected personas, then confirmed retry).

## 10. Banner and role settings communication (PRIV-01)

`chatPrivacy.ts` is rewritten on designations: a model "leaves the machine"
unless designated private, regardless of URL locality. May-answer set for a
session = foreground model (persona model if persona active, else spec
model) — Token Factory routing no longer widens it. `hosted_providers` lists
provider names of non-designated may-answer models. Wire shape unchanged.

ModelRoleSettings main-model selector shows, for an external model: "External
model. It can access General Memory and the Learned Profile." (PRIV-01).
PersonaSettings shows the persona model's classification beside the picker.

## 11. UI (CTX-02, CTX-04, CTX-05)

- PersonaSettings context card: model + classification line; two checkboxes
  (General Memory, Learned Profile) preselected-checked only on create,
  unchecked for existing unconfigured personas with "Not chosen yet" text;
  Approve button records via the PATCH endpoint (selected→granted,
  unselected→denied). Dismissing/closing records nothing. Granting to an
  external persona opens the disclosure dialog (examples, current+future,
  not-exhaustive) before the PATCH with `confirmed`.
- PersonaSettings model change private→external: PRIV-05 dialog (section 9).
- MemorySharing: per-persona General/Learned-Profile toggles bound to the
  same PATCH record; new/expanded vault grants to external personas open the
  same disclosure dialog before saving; unchecking saves immediately.
  Existing confirmed shares display checked with no dialog.
- ModelSettings: per-model Private toggle (available for env-managed
  providers too; it writes the designation table, not the manifest) with
  declaration-not-guarantee copy; removal shows the affected-personas dialog
  on 409 and retries confirmed.

All UI text plain words, one idea per sentence, each dialog states the next
step (root AGENTS.md). Lengths in rem (existing styles).

## 12. Migration and rollback

Migrations (both dialects, identically named, FileMigrationProvider picks
them up): designation table; persona `context_authorization` column with
unconfigured default; session `is_private` column default false. All additive
with defaults — rollback is revert + columns ignored by older code; no data
deletion anywhere (DEC-16). Legacy start state per OD-1: designations absent
= external; personas unconfigured (gate blocks persona inference until the
card is approved — visible, actionable); conversations not private.

## 13. Verification (per wave, WORKFLOW section 6)

Negative + positive tests with synthetic markers and mock destinations:
designation fingerprint invalidation; gate-before-judge (judge mock not
called); private conversation external chat refusal; compaction/delegation
omission + notice; summarization cascade rung skipping; memory scope matrix
(main/persona × GM granted/denied/unconfigured × raw present); past-chat
scope matrix + mount/per-call gates; LP read/write gating incl. delayed
processing; mid-turn revocation next-iteration withholding; import of
older archive without `is_private`. Suites: focused jest files in
`packages/trueforge`, store contract suites (sqlite, postgres where CI runs
them), UI vitest files touched, `openapi:write` + SDK regen attempt,
`format:check` on touched files. Generated OpenAPI/SDK are regenerated by
script, never hand-edited; if fern regen is unavailable in this environment,
that gap is recorded in verification.md, not hidden.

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

## 14. Risks and residuals

- Mid-turn LP instruction revalidation may be architecturally blocked
  (Owner fork 3); if so, LP revocation is next-turn-effective within an
  already-built thread and `verification.md` records the deviation from
  CTX-04's strictest reading — full compliance is not claimed.
- Legacy reply/note entries are indistinguishable between verbatim and
  selected-sentence notes; under fork 2 they are withheld from non-private
  recipients (fail closed), which hides some legacy summarized notes from
  external recipients. New tagged notes are unaffected.
- `llm()` eligibility is evaluated once per (role, model) per turn at thread
  build; a destination change mid-turn takes effect next turn. Documented,
  not hidden.
- Phone-call answerer bypasses turn machinery (main-assistant scope, no
  persona/granted context by construction); it does not bind conversation
  privacy. Recorded as a bounded non-goal for this change; PRIV-02 binding
  for phone chats is follow-up work if the owner wants it.
