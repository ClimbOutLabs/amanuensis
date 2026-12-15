# Design: Web search result handling

Candidate: spec gate PASS at `dd73f18c6` (SubQ panel, DEC-30 deviation).
Base code: `f89c57418` plus unrelated voice-confirmation commits on this
branch. Authority: `specs/web-search/spec.md` WEB-01..WEB-08 (renumbered by DEC-35), DEC-31, DEC-34, DEC-35.
Risk route: Critical (new INV-15 standing authorization, sandbox
persistence, untrusted content).

Status of cited code: the waves below are not yet implemented at this
candidate. Findings that current code lacks a mechanism the waves build
are acceptance criteria for those waves, recorded in `tasks.md`, not
evidence against the choices.

## Phase 2 reconciliation (2026-12-14)

Phase 2 (owner decisions D-01 to D-10) shipped a subset of this design at
the pinned revision `ff6d93dbe`. This section records where the shipped
mechanisms supersede the choices below. Superseded text stays in place as
the record of the ratified design. It is not Phase 2 acceptance criteria.

Shipped subset:

- Extract rendering with the never-append-after-JSON guard (D-02). The
  pinning test that asserted append-after-JSON was rewritten (D-03).
- `stripPagePicturesNote` at the three `LargeToolResponse.ts` parse
  entries: `budgetExtractPages`, `summarizeMcpResult`, and
  `jsonStructuralSummary`. It is deliberately not applied in
  `buildResultsWithInfo`, so spill bytes and preview provenance keep their
  original meaning (D-04).
- Bounded inline delivery through the existing generic fallback at the
  unchanged thresholds, with the Phase 1 ladder and batch cells as
  regressions (D-05).
- Dump guidance that names `read_tool_result` first (D-07).
- The path-confined `read_tool_result` host tool with a 20,000-character
  output cap and slots parity through the existing `fs_read` download
  path, with no Go change (D-06, Option A).

Gap-closure corrections (2026-12-14, plan 02-04):

- No canonical preserved copy ships in Phase 2. The served bytes are the
  sandbox working-copy spill file registered by the host, and the durable
  `tool.response.v2` event re-embeds parsed result JSON, so the byte-exact
  and digest-verifiable claims in choice 3 and the boundary table below are
  withdrawn (V-01). No canonical-copy machinery is built by plan 02-04.
- WEB-08 credential exclusion is not applied at any preservation seam in
  the shipped subset. Read-back serves files already inside the sandbox
  dump, the durable event can carry unexcluded content, and previews and
  summaries derive from that same content. This is a named residual risk,
  not a shipped guarantee (V-02).
- The batch exemption keys on the dedicated `outputPassThrough` marker
  stamped by host tool provenance, not on the `outputTransform` truncated
  value shared with sandbox-output budgeting and failure truncation (V-04).
- The aggregate ceiling text is corrected to per step, matching the
  ratified SPEC sentence. No per-turn ceiling state exists in the shipped
  code (V-05).
- The shipped read-back authority is: Tier 1 classification by tool name,
  authorisation enforced host-side in the Sandbox handler through the
  spill registry (owned by `Sandbox.ts`, populated only by
  `LargeToolResponse`), canonical-path registry match, hash verification
  at read time, a classification-time audit row naming the requested
  basename, and the sha256 in the handler log line when a read is served.
  This names
  the registry owner the identity design left as an unnamed resolver (V-07).

Deferred risks recorded by name, not dropped: V-08 lifecycle and
durable-state ordering for spills; V-09 replay single-copy idempotence;
V-11 read-back of spills larger than the download path serves; V-12
search-within positions and part marking beyond the shipped slice counts;
V-13 sandbox read confinement on the slots tree walk; V-14 WEB-01 clean
cancellation wording. None of these is a shipped Phase 2 guarantee.

Deviation: WEB-04 (design choice 1 superseded by D-02 and D-04).

Choice 1 chose a tolerant leading-JSON parse in `OversizedResult.ts` that
preserves the annotation after the JSON. The shipped mechanism is
different. Extracts render to markdown in `WebSearchRendering.ts`, so the
note lands on text. The strip helper lives in `permissions/webSearch.ts`
beside `PAGE_PICTURES_HEADING`, not in `OversizedResult.ts`, and is applied
at the parse entries in `LargeToolResponse.ts`. The `OversizedResult.ts`
fallback needs no change because rendered markdown reaches it as text. The
WEB-04 outcome (host annotations never break a result) is satisfied by
this mechanism. The pinned append-after-JSON test was rewritten per D-03.

Deviation: WEB-06 (design choice 5 superseded by D-06 and D-07; renumbered by DEC-35).

Choice 5 chose identity-bound read-back: tenant, chat, and digest
verification against spill records rebuilt from durable events, audit
rows per served read, and a pass-through exemption from re-processing passes.
The shipped mechanism is weaker and different. `read_tool_result`
reads a sandbox dump file by confined path. Every call validates
traversal, canonicalizes through the sandbox, prefix-checks the canonical
path against the provider dump dir, and downloads through the provider
(slots parity through the existing `fs_read` walk). Tier 1 comes from one
explicit classifier branch (`tool_result_read_back`) with the
`containsSecretPath` sensitive-read flag, mirroring the document-read
branch. Gap closure (plan 02-04, tasks 1 and 2) strengthened the shipped
subset: silent reads serve only files the host itself registered when
`LargeToolResponse` spilled them (the Sandbox spill registry, populated
only in that spill path), the handler re-canonicalizes and matches the
registry immediately before opening through the canonical path, verifies
the downloaded bytes against the sha256 recorded at spill time, a
classification-time audit row naming the requested basename (with the
sha256 in the handler log line when a read is served), caps
the serialized result at 20,000 characters, and exempts stamped read-back
results from ingestion budgets and both large-response passes through the
dedicated `outputPassThrough` marker. The weaker guarantee (registry
scope and same-session sandbox confinement instead of tenant, chat, and
digest identity binding) is the text carried into the WEB-06 amendment
drafted in task 5 of plan 02-04. The operative guarantee is the amended
WEB-06 text in `specs/web-search/spec.md` of this change. The amendment is
recorded as DEC-34 and ratified by the owner on 2026-12-14 at the plan
02-04 task 6 checkpoint (option ratify-amendment), and renumbered (with the
former spill-preservation requirement deleted) by DEC-35 on 2026-12-14,
which also aligned the audit wording to the built classification-time row
and handler-log sha256. No panel verdict, including the task 7 panel
re-run, amends it.

Thresholds unchanged (design choice 2 deferred).

Choice 2 raised thresholds to a 10,000-token cap, a 12,000-token trigger,
and a 20,000-token ceiling. Phase 2 does not ship those raises. The
6000-token individual threshold, the 10000-token combined threshold, and
the 100-character preview stay unchanged. WEB-03 is deferred beyond
Phase 2 by owner scope (D-05 acceptance uses the existing thresholds).

Deferred beyond Phase 2: WEB-01 and WEB-02 search-path scope, the WEB-05
remainder beyond existing budgets, the former spill-preservation
requirement (canonical spill copy machinery, choice 3 and the choice 8
owner notice, plus retention, export, and rollback claims tied to it),
deleted by DEC-35 and superseded by the new WEB-06 read-back scope,
WEB-07 accounting line and UI, and WEB-08 credential exclusion at the
preservation seam. Boundary table
rows for those items describe the ratified design, not shipped Phase 2
behaviour. Choice 6 (exact-URL enforcement) and choice 7 (provider-name
independence) also did not ship in Phase 2.

## Boundary analysis (GOV-16)

| Boundary / guarantee                                                                                                    | Property                                                                                                                                                                                                                                                                            | Check                                                                                                                                         | Evidence                                                                                                            |
| ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Structured result integrity (WEB-04)                                                                                    | A host annotation appended after a JSON result never prevents trimming, reduction, or summarisation of that result                                                                                                                                                                  | Oversized Tavily extract whose page contains an https image delivers trimmed inline, with the pictures note still present after the JSON      | New fixture through the real processor chain (rendering, budgets, large-response) in LargeToolResponseBudgets tests |
| Inline cap arithmetic (WEB-03)                                                                                          | A result trimmed to 10,000 tokens never spills, summarises, or is replaced for its trimmed size, individually or by batch total, under the aggregate ceiling                                                                                                                        | Two capped results in one step survive intact; a third beyond the ceiling is accounted whole and preserved, never severed                     | Processor unit tests with fixture sizes at cap, ceiling, and ceiling-plus-one                                       |
| Aggregate and listing bounds (WEB-03)                                                                                   | Inline delivery plus listing tokens never exceed the ceiling. Selection is deterministic. The listing is bounded and itself reachable                                                                                                                                               | Excess-count fixture larger than the listing allowance shows header-only inline and the complete listing through read-back by its identity    | Unit tests for header-only, partial-line, and full-listing cases                                                    |
| Canonical spill copy (former spill-preservation requirement, deleted by DEC-35)                                         | The preserved copy is the untouched provider result (rawContent), minus only recorded credential exclusions, digest-bound and identical on every sandbox provider                                                                                                                   | Byte-compare preserved copy against fixture rawContent; tamper the sandbox working copy and verify digest refusal                             | Core tests plus a slots sandbox test with a swapped working file                                                    |
| Spill identity and read-back authority (WEB-06, INV-15)                                                                 | Silent read-back serves only the current chat's spill, verified by tenant, chat, and digest before each part. Mismatch, absence, deletion, copied files, and other chats' spills are never silent                                                                                   | Negative tests: other-chat identity, copied file, altered bytes, deleted spill, unknown identity all fall back to normal permission rules     | Classifier tests and read-back tool tests with synthetic identities                                                 |
| Read-back integrity (WEB-06)                                                                                            | A served part reaches the model whole as capped, with untrusted marking, position, and more-remains state. No later pass shortens it                                                                                                                                                | Part at exactly cap tokens arrives untruncated; hostile page instructions inside a part confer no authority                                   | Tool tests plus classifier pass-through tests                                                                       |
| Exact-URL enforcement (WEB-02, INV-09)                                                                                  | A silent page read names only URLs a same-turn search returned exactly, verified before fetch                                                                                                                                                                                       | Composed and modified URLs ask. Search-returned URLs and person-given URLs stay silent. Guard, loop, and private-detail behaviour unchanged   | Classifier tests beside the existing search-provider suite                                                          |
| Provider naming independence (WEB-03)                                                                                   | Tavily search and extract receive snippet rendering and page budgets through the declared provider record, not literal tool names                                                                                                                                                   | Tavily search fixture renders top results with snippets; Tavily extract fixture trims per page                                                | WebSearchRendering and budget tests keyed on declared names                                                         |
| Grounding continuity (WEB-07)                                                                                           | Trimming or spilling never weakens place grounding. The full fetched source stays in the grounding store for its 30-minute life, independent of spill retention                                                                                                                     | Place whose mentioning paragraph the trimmer drops still grounds from the recorded page; field absent from full source still dropped          | Existing LargeToolResponseBudgets grounding test extended to the spill case                                         |
| Honest accounting (WEB-07)                                                                                              | Counts and sizes told to the model and the owner line match items actually dropped, omitted, or spilled                                                                                                                                                                             | Fixtures with known page counts and sizes at every ladder rung                                                                                | Processor and UI projection tests                                                                                   |
| Credential boundary (WEB-08)                                                                                            | Credentials Aman holds never enter a result, spill copy, log, or audit row. Exclusion wins over exactness, is recorded, and the digest binds the copy as preserved                                                                                                                  | Synthetic held secret planted in provider page text is absent from model view, spill copy, preview, and accounting except a recorded omission | New screen test at the preservation seam (see Risks)                                                                |
| Lifecycle: replay, resume, deletion, export, rollback (WEB-06; former spill-preservation requirement deleted by DEC-35) | No canonical-copy, retention, export, or rollback guarantee ships. The spill registry is in-memory and is lost on server restart within the same chat, accepted as a recorded residual by DEC-35; authorization does not survive restart via durable records in the shipped subset. | Restart-loss behavior is the accepted residual; replay, deletion, and export checks for the deleted requirement do not ship                   | Named deferred and accepted residuals in the Phase 2 reconciliation above                                           |
| Failure states (WEB-01; former spill-preservation requirement deleted by DEC-35)                                        | Host preservation failure yields a bounded structural summary and an honest not-saved statement to model and owner. A cancelled fetch ends the turn with no network-blame error                                                                                                     | Failing writeArtifact fixture. AbortSignal fixture on the Tavily client                                                                       | Processor and TavilySource tests                                                                                    |
| Owner surface (WEB-07; former spill notice under the deleted spill-preservation requirement, superseded by DEC-35)      | The owner sees the spill notice with size and open/delete actions, delete asks first, and one updating accounting line with accessible names and a polite live region                                                                                                               | UI tests for notice states (saved, nothing-saved, deleted, rollback), confirmation, and live-region line                                      | trueforge-ui tests plus journey coverage at verify                                                                  |

### Gap-closure boundary rows for the shipped mechanism (plan 02-04)

| Boundary / guarantee                       | Property                                                                                                                                                           | Check                                                                                                                         | Evidence                                                                  |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Silent-read scope (G-02-1)                 | Only host-registered spill files are read back silently; every other dump-dir file is refused with no content                                                      | Unregistered fixture refused; registered spill served bounded                                                                 | `Sandbox.readToolResult` tests (refused-unregistered, allowed-registered) |
| Confinement integrity (G-02-1)             | Canonical path is re-matched against the registry immediately before opening via the canonical path, and bytes are sha256-verified before any slice is served      | Symlink-to-outside refused; alias to the registered target serves target bytes; content-swapped file refused on hash mismatch | `Sandbox.readToolResult` tests (symlink, hard-link alias, hash mismatch)  |
| Size accounting (G-02-3)                   | One read-back never exceeds 20,000 characters as serialized JSON, and stamped results bypass ingestion and both large-response passes                              | Dense-escaping fixture serialized length; two maximum read-backs delivered whole; truncated-transform negative stays eligible | `Sandbox.readToolResult` and `LargeToolResponseBudgets` tests             |
| Audit visibility (G-02-1)                  | A classification-time audit row names the requested basename with no content or full path; when a read is served the handler log line carries basename plus sha256 | Exactly one row through `recordClassificationAudit` at classification time; handler log carries basename plus sha256 only     | `classifier` audit test and `Sandbox.readToolResult` log test             |
| Working-copy lifecycle per provider (H-05) | DEFERRED. No shipped guarantee covers retention, deletion, export, or rollback of the sandbox working copy                                                         | None shipped                                                                                                                  | Named deferred risk in the gap-closure corrections above                  |
| Concurrency of dump writes (H-07)          | DEFERRED. No shipped guarantee covers concurrent dump writes or filename collisions beyond the existing timestamped names                                          | None shipped                                                                                                                  | Named deferred risk in the gap-closure corrections above                  |
| Public contracts (G-02-3)                  | `outputPassThrough` is internal only; `ToolOutputTransformSchema` and persisted transforms are unchanged, so older readers are unaffected                          | Schema untouched in the diff; marker never persisted                                                                          | Task 2 diff audit in the plan 02-04 summary                               |

## Design choices

### 1. Annotation tolerance at the parsing seam, not processor reordering

Alternatives considered:

- **Reorder `ingestionBudgets()` before `webSearchRendering()`.** Rejected. The current order is deliberate so `web_fetch` budgeting sees rendered Markdown headings. Reordering changes two tested contracts to fix one seam, and the batch-total pass could still meet JSON plus note later.
- **Tolerant leading-document parse with annotation preservation (chosen).**
  One shared helper in `OversizedResult.ts` parses the first JSON document
  and returns the trailing host annotation separately. `budgetExtractPages`
  trims the parsed value, re-serialises it, and re-appends the annotation
  verbatim. `summarizeOversizedResult` parses the same way and carries the
  annotation into its accounting instead of failing to the panic path.
  Processor order, rendering contracts, and the pinned pictures-append
  test stay intact.

### 2. Raised thresholds, derived from the ratified cap

Chosen constants, all in `LargeToolResponse.ts` one place:

- Per-result spill trigger: 12,000 tokens (above the 10,000 cap).
- Combined batch threshold and aggregate ceiling: 20,000 tokens (at least
  twice the cap, satisfying the WEB-03 delegation bound).
- Extract shared budget: 10,000 tokens.
- Page budget: 5,000 tokens (single-page share), so a one-page extract can
  use the full aggregate cap.

Results the ingestion budgets bounded to at most the cap are marked by the
existing `outputTransform: "truncated"` and are exempt from the batch-total
pass until the aggregate ceiling. Beyond the ceiling, whole items only are
preserved, in step order, with the bounded listing described in WEB-03.
The listing allowance is a fixed design constant of 2,000 tokens, reserved
in full before items are taken when excess items exist. The ceiling is
per chat and per turn. Concurrent chats never share it, and a later turn
starts a fresh ceiling.

### 3. Canonical copy is the durable event, sandbox file is a working copy

Superseded by DEC-35: the former spill-preservation requirement that owned
this choice (canonical copy, retention, export, and rollback claims) is
deleted. This choice is retained only as the record of the ratified design
that did not ship, superseded by the new WEB-06 registry-scoped read-back
scope. It is not acceptance criteria.

The spill uploads `rawContent` instead of the post-budget `message.content`
when a result was transformed. That alone does not make the sandbox file
canonical, because providers differ in retention and the sandbox is
agent-writable.

Chosen ownership: the durable `tool.response.v2` event for the tool call is
the canonical preserved copy. It is already host-side, chat-scoped, and
built from `rawContent`. The sandbox working copy becomes a disposable
convenience for immediate `exec` inspection of non-web results and carries
no guarantee for web spills. A spill record event (identity, thread,
tool-call id, digest, size, filename, listing identity when present)
records the binding and is emitted through the existing processor event
channel, so the registry rebuilds from durable events after restart.
Digest is computed over the copy as preserved, after credential exclusion.

Credential exclusion seam (chosen): `largeToolResponse` gains a
held-secrets provider option, bound at turn-resource assembly to the same
`createOutboundSecretSource` provider that feeds
`SentinelServices.outboundSecrets` (`permissions/context.ts`, built in
`packages/trueforge/src/runtime/outboundSecrets.ts` and `main.ts`). The
provider is called only at the spill preservation boundary, scoped to the
turn tenant and creator. Excluded values reuse the existing
`normalizeSecrets` spelling-variant handling from the outbound guard, so
one owner defines what counts as a held secret. The processor removes
exact secret values from the preserved copy, records the omission count
in the accounting, then digests the copy as preserved. If the provider
throws or is unavailable, preservation fails honestly to the deleted spill-preservation requirement's
not-saved path (superseded by DEC-35) instead of storing an unexcluded copy. An empty secret list
is a correct no-op, because it means this server holds no secrets to
exclude. Acceptance evidence is the synthetic-secret fixture in wave 3.

### 4. Structured preview built from the parsed result, not raw head and tail

`createContentPreview` is replaced for spill messages by a preview builder
over the leading JSON document: search results render top titles, links,
and snippets; extracts render per-page link, title, and opening passage;
other JSON falls back to the existing structural summary. Total preview
budget is 2,000 characters cut on item or line boundaries, plus full size
and not-shown amount. The dump guidance names the sanctioned read-back
tool first and no longer instructs script extraction for web spills.

### 5. Read-back is a host tool with a classifier branch, not sandbox code

A new core host tool reads spill material by identity in bounded parts or
by search term. It resolves the identity against spill records rebuilt
from durable events for the current chat, verifies tenant, chat, and
digest, then serves from the canonical event content. Parts carry the
untrusted marking, position, and more-remains state. The tool's own
results are marked so ingestion budgets and large-response passes skip
them, and its per-turn aggregate uses the WEB-03 ceiling value.

Classification: a new branch for this tool name in the system tools. Tier 1
only when the identity resolves to a spill of the current chat. Unknown,
mismatched, deleted, or other-chat identities return `undefined` from the
branch so ordinary rules apply and the call asks. Every served read writes
its audit row through the existing sentinel audit path. Revocation is
deletion of the spill copy through the owner surface or chat deletion.

### 6. Exact-URL enforcement in the existing search-provider classifier

`classifySearchProviderTool` gains one check after the existing guard,
setting, and loop checks: when the call is a page read (declared page-read
tool on the designated connector) and names URLs, every named URL must
satisfy `isTrustedLink` against the turn provenance. Failure routes to the
existing held-call card path with a new reason and plain-language say
sentence. Search calls naming no fetch URL are untouched. The check uses
the declared tool record, not tool-name literals.

### 7. Provider-name independence through declared stamps

`WebSearchRendering` already receives `search_result_call` and
`page_read_call` stamps. Rendering keys on those stamps plus result shape
(a `results` array for search, a `pages` array for page reads) instead of
literal `web_search` and `web_fetch` names. Ingestion budgets key page
trimming on the page-read stamp plus a `pages` shape and keep today's
`web_fetch` text path. Literal names remain as the undeclared-provider
fallback only where existing tests pin them.

### 8. Owner surface through stamped tool info, existing artifact routes

Spill state rides the same server-stamped tool-info channel as the
searched chip: new optional fields on the tool call info named
`spill_identity`, `spill_size`, `spill_shown_count`, `spill_omitted_count`,
and `spill_state`. The UI projects the owner line and notice from those
fields through dedicated optional props on `ToolCallCard`, following the
existing `searchedQuery` prop pattern, not the generic `noticeSlot`
pass-through. Open and delete use creator-only turn
routes beside the existing artifact routes, backed by the canonical
record, not the sandbox path. Delete asks for confirmation in the UI.
Schema changes flow through the Zod schemas, with SDK and OpenAPI
regeneration on the buildbox only.

## Documentation

Design-stage impact assessment: `reviews/documentation-impact.md`. Updates
land in the wave that lands each behaviour (`docs/privacy.md`,
`docs/safety.md`, `docs/AMANUENSIS_ATTRIBUTION.md`, the web guide topic, and
the changelog at release). Final reconciliation before Verify closes.

## Waves

1. **Sizing integrity.** Tolerant leading-JSON parse, annotation
   preservation, raised thresholds and budgets, batch exemption and
   aggregate ceiling with bounded listing. Tests: budgets, batch, ceiling
   fixtures. No new surface.
2. **Silent-path correctness.** Exact-URL enforcement, provider-name
   independence for rendering and budgets, abort propagation in the Tavily
   client. Tests: classifier, rendering, TavilySource.
3. **Spill preservation.** Raw-copy upload, structured preview builder,
   not-shown accounting, preservation-failure fallback, spill record
   events, credential exclusion at the preservation seam. Tests: spill
   fidelity, tamper refusal at digest level, failure fixtures.
4. **Read-back.** Host read tool, registry rebuild from durable events,
   classifier branch, audit rows, pass-through exemption. Tests: parts,
   search-within, cross-chat and tamper negatives, restart rebuild.
5. **Owner surface and lifecycle.** Stamped tool-info fields, tool-card
   notice and owner line, open and delete routes, export inclusion, chat
   deletion coverage, rollback stored line. Tests: UI units, route tests,
   deletion and export checks.
6. **Reconciliation.** Documentation wave from the impact assessment,
   journey coverage for the incident shape, full applicable suites on the
   buildbox, then Verify.

Wave boundaries run changed-scope lint and the new-assertions check on the
buildbox per GOV-17. Each wave is independently green before the next
starts, and waves 3 to 5 are individually revertible behind the existing
spill behaviour for non-web tools.

## Migration and rollback

Superseded in part by DEC-35: spill record events, durable canonical copies,
export inclusion, and rollback notice claims tied to the deleted
spill-preservation requirement do not ship and are superseded by the new
WEB-06 scope. The paragraph below is retained as the record of that design.
The shipped registry is in-memory; see the Phase 2 reconciliation.

No stored data migration. Spill records are new event types in existing
event storage. Older binaries ignore unknown spill record events and show
the stored rollback line. Chat deletion removes spill records with the
chat through the existing deletion path, and sandbox working copies with
the sandbox. Export includes retained spill content because it derives
from the durable tool events already exported.

## Risks and open seams for design review

- **Credential exclusion provider wiring.** The seam is chosen in design
  choice 3. The residual risk is assembly wiring: the turn resolver must
  pass the same held-secrets provider that feeds the outbound guard, or
  preservation fails honestly to the not-saved path. Wave 3 proves the
  wiring with the synthetic-secret fixture through the full assembly.
- **Canonical read source cost.** Serving read-back from durable events
  loads the raw result per call. Parts are capped, and raw results are
  bounded by the 1 MiB parse ceiling for structured handling. Oversized
  non-JSON raw results need a byte-range path in design detail.
- **Classifier identity resolution.** The classifier branch needs a spill
  resolver for the current chat. It must fail closed to asking when the
  resolver is unavailable, never to silent.
- **Memoized replay.** Processors rerun on replays. Spill idempotence is
  keyed on tool-call identity plus digest so a replay returns the existing
  record and pointer instead of writing a second copy.
