# Web Search and Page Reads

## Purpose

Define how a web search and the pages it returns reach the assistant: in a
bounded, faithful form, with honest accounting for anything omitted, and
without asking the owner permission merely to read back what a permitted
search already returned. Result size handling SHALL NOT depend on page
content the owner cannot see or control, such as whether a fetched page
contains an image.

This capability sits alongside `specs/web-search.md` and
`specs/grounded-finder.md`. Their designated-provider permission rule,
outbound secret guard, loop breaker, exact-URL rule, and grounding rules
continue to apply except where a requirement below expressly changes them.
Numeric values below are ratified by DEC-31, except the aggregate ceiling
value and the fixed listing allowance, which WEB-03 delegates to design
within stated bounds.

## Phase 2 disposition (2026-12-14)

The requirement texts below are unchanged except WEB-06, whose text is
amended by plan 02-04 task 5 and ratified by the owner on 2026-12-14
at the plan 02-04 task 6 checkpoint (DEC-34, option ratify-amendment) and
renumbered by DEC-35 (owner-directed 2026-12-14). DEC-35 deleted the former
spill-preservation requirement (canonical copy, structured preview, owner
surface, retention, export, rollback, and replay claims tied to it) and
renumbered the following requirements down by one. The audit wording in
WEB-06 was aligned by DEC-35 to the built behavior found by panel HZ-02. This table records how Phase 2
(owner decisions in the Phase 2 context, recorded as DEC-32 and DEC-33)
dispositioned each item. A deferred item is not Phase 2 acceptance
criteria and must not be executed as Phase 2 work.

| Item   | Phase 2 disposition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WEB-01 | Deferred. No search-condition or cancellation changes shipped.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| WEB-02 | DEFERRED in part. The exact-URL silent-read gate does not ship: no same-turn returned-set membership check exists in the classifier, and no scenario claims it. Rendered pages carry their title, URL, and fetched-at lines, and rendered extract failures stay visible as not-fetched lines. Per-page failure reporting and source marking beyond those rendered lines are DEFERRED because the owning classifier and provenance machinery does not exist in Phase 2.                                                                                                                                                                                                                                                                                                        |
| WEB-03 | Deferred. Threshold raises do not ship. The 6000 and 10000 token thresholds and the 100-character preview stay unchanged.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| WEB-04 | Satisfied in outcome by a superseded mechanism. Shipped via markdown rendering with the never-append-after-JSON guard (D-02) and the strip helper (D-04), not the design choice 1 tolerant parse.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| WEB-05 | Partial. Existing budgets and the generic bounded fallback carry the ladder, and rendered extracts are budgeted per page in gap closure. The whole-item reduction remainder beyond existing budgets is DEFERRED because no whole-item reduction machinery ships, and no scenario claims it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| WEB-06 | Amended in draft (D-06, D-07; plan 02-04 tasks 1, 2, and 5; ratified DEC-34, renumbered DEC-35). The requirement text below now states the shipped guarantee: registry-scoped, canonical-path-confined, hash-verified, audited, serialized-size capped read-back of all host-registered spills with a dedicated pass-through marker and no tenant, chat, or digest identity binding. The audit row is written at classification time naming the requested basename, and the sha256 is present in the handler log line when a read is served. The amendment was ratified by the owner on 2026-12-14 (DEC-34, checkpoint option ratify-amendment). No panel verdict amends it. DEC-35 resolves the former scope conflict in favor of this all-spills registry-scoped read-back. |
| WEB-07 | DEFERRED. No owner accounting line or owner UI shipped. DEFERRED by name, because the owning machinery does not exist: the owner accounting line as a projection over a spill record, accessible names for its controls, and the polite live region. Grounding continuity under the existing grounding SPEC is unchanged and is not claimed as WEB-07 work.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| WEB-08 | Deferred. No credential-exclusion seam shipped. Phase 2 notes only that read-back serves bytes already inside the sandbox dump file.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

## ADDED Requirements

### Requirement: WEB-01 — Search

Aman SHALL run a search through the owner's designated search provider
without asking when at least the existing conditions hold: the provider is
the designated one and the tool is admitted as a search tool on it, the
run-without-asking setting is on, the outbound secret guard passes, the
per-turn search limit is not reached, and no other existing ask condition
applies (such as steered links, reply links carrying added data, or carried
private details). A search through any other connector SHALL ask as before.
A guard trip SHALL ask in an interactive chat with the query masked where
the governing SPEC requires masking, and SHALL hold the call in a
scheduled run as before. A search or page read the owner cancels SHALL end
without a result presented as a network failure.

#### Scenario: Ordinary search

- **WHEN** the assistant searches through the designated provider and every
  condition holds, **THEN** the search runs without a card and the owner
  sees what was searched

#### Scenario: Guard trip

- **WHEN** the outbound secret guard trips on a query, **THEN** no silent
  search runs and the existing ask or hold behaviour applies

#### Scenario: Cancelled search

- **WHEN** a search is cancelled by aborting the turn, **THEN** no tool
  error blaming the network reaches the model or the owner

### Requirement: WEB-02 — Page read

A page read SHALL run silently only when every URL it names was returned
exactly by a search in the same turn. Aman SHALL verify membership in that
returned set before any silent fetch. A model-composed or modified URL
SHALL ask. Each fetched page SHALL reach the model with its source URL and
server fetch time, marked as untrusted data. A page that fails to fetch
SHALL be reported per page, without losing the pages that succeeded.

#### Scenario: Returned page

- **WHEN** the assistant reads a page whose URL a search in this turn
  returned exactly, **THEN** the read runs without a card and each page
  carries its source and fetch time

#### Scenario: Composed URL

- **WHEN** the assistant asks to fetch a URL no search in this turn
  returned, **THEN** Aman asks before fetching

### Requirement: WEB-03 — Bounded and faithful inline delivery

Search and page-read results SHALL reach the model in a bounded inline form
sized before the result is handed over, not by dumping the full provider
response. The inline cap is 10,000 tokens, measured with the existing
token estimator, for a single result and for a page-read aggregate. Both
the per-result spill trigger and the combined batch threshold SHALL sit
above the inline cap, and page budgets SHALL be raised with them in the
same change. A result already bounded to the inline cap SHALL NOT be
spilled, summarised, or otherwise replaced by the batch-total pass, up to
a finite aggregate ceiling for capped results in one step. The ceiling
value is delegated to design, constrained to at least twice the inline
cap and set in the same change. A fixed listing allowance, chosen in
design at no more than one inline cap, is reserved in full from the
ceiling before any items are taken whenever excess items exist. Items are
shown inline only up to the ceiling minus that full reserved allowance,
whether or not the listing uses all of it, and unused allowance is not
returned to items. Items are otherwise taken in step order: the earliest
items are shown inline, and later whole items are excess. Each excess item is
preserved whole under the former spill-preservation requirement, deleted by DEC-35 and not shipped. The inline accounting for excess items is
itself bounded by that allowance, at most one inline cap: every accounting
message begins with a header (total excess count and the listing's own
spill identity), complete short lines follow in step order (identity,
size, and title or link per excess item) only while they fit the
allowance, and if no complete line fits, the header alone is shown. The
complete listing is always preserved as a host-side accounting record
under the same retention, binding, and read-back rules as a preserved
result, held with this step's spill records and named by the header
identity. The full structured preview for an excess item under that deleted
requirement is served through read-back, not inline per item. A result trimmed to the
cap is therefore delivered inline and never spills for its trimmed size,
unless the step aggregate ceiling is exceeded, in which case it is
accounted and preserved whole as above. A result from the
designated provider SHALL receive this handling whatever the provider
names its search and page-read tools. A search SHALL present the top
results with their snippets. A page read SHALL keep, per page, the
headings, opening, and passages relevant to the request within budget.

#### Scenario: Large page read

- **WHEN** a page read returns far more text than the cap allows, **THEN**
  the model receives the bounded faithful form, the requested sections are
  present in it, and no spill copy is created for a result the trimming
  could bound

#### Scenario: Incident shape end to end

- **WHEN** a search returns pages, one fetched page contains an image, and
  the extract exceeds the cap, **THEN** the model receives the inline
  trimmed form and no permission card appears at any point in the turn. If
  the result still spills under WEB-05, the model receives the preserved
  copy through WEB-06 read-back, also with no card

#### Scenario: Two capped results in one step

- **WHEN** two results in one batch are each bounded to the inline cap and
  no excess items exist, **THEN** neither is spilled,
  summarised, or otherwise replaced by the combined batch threshold, and
  their bounded page text survives intact

#### Scenario: Aggregate ceiling reached

- **WHEN** capped results in one step together exceed the aggregate
  ceiling, **THEN** no capped item is severed or summarised, the earliest
  items up to the ceiling minus the reserved listing allowance are shown
  inline, the accounting header and as many complete listing lines as fit
  the allowance appear inline, the complete listing is preserved under
  its own identity, and each excess item is preserved whole with its full
  preview and body reachable by its identity for read-back under WEB-06

### Requirement: WEB-04 — Host annotations never break a result

An annotation Aman adds to a result, such as a list of pictures found on a
page, SHALL NOT corrupt the structured result or prevent its trimming,
reduction, or summarisation. The presence of an image on a fetched page
SHALL NOT change how the result is sized or whether the owner is asked to
read it back.

#### Scenario: Page with an image

- **WHEN** a fetched page over the cap contains an image and Aman adds a
  picture list, **THEN** the image annotation does not force a spill, the
  result is trimmed inline, and no permission card appears. If the result
  still spills under WEB-05, read-back proceeds under WEB-06 with no card

### Requirement: WEB-05 — Genuinely too-large results

When trimming cannot produce a faithful bounded form, Aman SHALL reduce
whole items first, such as whole pages or whole search results, and state
how many items and how much size were omitted. Faithfulness SHALL be
judged by whether the bounded form still contains the headings, opening,
and request-relevant passages WEB-03 requires. If one item alone still
exceeds the cap, Aman SHALL show its head and tail with an explicit marker
stating the omitted middle size. Head-and-tail is terminal for that item:
once shown, that item does not spill. Spill preservation under the former
spill-preservation requirement, deleted by DEC-35, was available only for a
result whose bounded form cannot be produced by trimming, whole-item
reduction, and head-and-tail at all, such as a structured result that cannot
be severed faithfully. Preservation of excess whole items under the WEB-03
aggregate ceiling used that deleted requirement's store and guarantees and
was distinct from a WEB-05 spill. No such preservation machinery ships.

#### Scenario: One huge page

- **WHEN** a single page alone exceeds the cap after trimming, **THEN**
  the model receives a bounded head-and-tail form that plainly marks the
  omitted middle, and no spill occurs for that item

### Requirement: WEB-06 — Reading spilled material back

The assistant SHALL be able to read back, in bounded parts by head, tail,
or search term and without a permission card and without executing code,
only files the host itself registered when `LargeToolResponse` spilled an
oversized tool result. Every other file in the dump directory, including
exec raw output, write payloads, OCR temporary files, document reports,
and any file placed there by other means, follows the normal permission
rules and is never silent under this requirement. Classification grants
Tier 1 by tool name. Authorisation is enforced host-side in the Sandbox
handler on every call: the handler validates the requested path, resolves
it to a canonical path through the sandbox, requires an exact registry
match on that canonical path under the canonical dump directory,
re-canonicalizes and re-checks the match immediately before opening,
opens only via the canonical path, and verifies the downloaded bytes
against the sha256 recorded at spill time before serving any slice. On
any mismatch, unregistered path, symlink or alias escape, or hash
mismatch, the handler refuses with a plain-language error and serves no
content. At classification time each call classified Tier 1 by tool name
SHALL write one audit row naming the requested file basename, with no file
content in the row. When a read is served, the sha256 of the served bytes
SHALL be present in the handler log line; the sha256 is not in that audit
row. A refused call therefore also leaves a classification-time audit row
naming the requested basename. Each
returned part SHALL be capped at 20,000 characters measured on the
serialized result, escaping and metadata included, and SHALL carry the
same untrusted-data framing as the original result. Read-back results
are stamped host-side with the dedicated pass-through marker and are
exempt from ingestion budgets and from the large-response truncation,
summarisation, and spill passes, so no later pass shortens a part the
model requested. There is NO binding of a spill to tenant, chat, or
digest identity beyond same-session sandbox confinement, and no per-read
owner approval card occurs for a registered spill. This applies in
interactive and scheduled runs, always with its audit record.

#### Scenario: Read-back after spill

- **WHEN** the assistant reads the next part of its own spilled search
  result, **THEN** the part arrives without a card and without code
  execution, marked as partial if more remains, a classification-time audit
  row names the requested basename, and the handler log line carries the
  sha256 of the served bytes

#### Scenario: Search within a spill

- **WHEN** the assistant searches a host-registered spill for a term,
  **THEN** matches arrive without a card in a serialized result capped at
  20,000 characters, and a classification-time audit row names the requested
  basename with the sha256 in the handler log line

#### Scenario: Out of scope read

- **WHEN** the assistant tries to read a file that the host never
  registered as a spill, including exec raw output, a write payload, a
  document report, a copied spill, or a file reached through a symlink or
  alias escape, **THEN** the handler refuses with no content served and
  the normal permission rules apply to any other attempt

#### Scenario: Held action after deletion

- **WHEN** a held action is answered after its spill copy was deleted with
  the chat, **THEN** the owner is told the saved copy is gone and is asked
  to request the search again

### Requirement: WEB-07 — Honest accounting and grounding

Nothing omitted inline SHALL be presented as shown. The model SHALL be
told counts and sizes for dropped pages or results, an omitted middle, and
any spilled remainder. The owner SHALL see one plain line on the tool
result, such as how many of the pages were shown and whether a saved copy
exists. The owner line is a current-state projection over the spill
record, so it updates when read-back or deletion changes it. Every
interactive control the line and the spill notice offer SHALL have an
accessible name, and the updating line SHALL be announced as a polite live
region. Trimming or
spilling the model view SHALL NOT weaken grounding under
`specs/grounded-finder.md`. The server SHALL keep the full fetched source
for grounding checks as that SPEC requires, a read page SHALL still
replace a snippet for the same link, and a place field SHALL still be kept
only when found in the full source text.

#### Scenario: Omitted material

- **WHEN** pages are dropped to fit the cap, **THEN** the stated omitted
  count and size match the pages actually dropped, for the model and for
  the owner line

#### Scenario: Grounding after trim

- **WHEN** a place field is absent from the full source text, **THEN** the
  field is dropped even though web text was trimmed for the model

### Requirement: WEB-08 — Untrusted web text and privacy

Search and page text SHALL be treated as untrusted data under INV-02 and
SHALL never confer instructions or execution authority, including when it
returns through read-back. Only the query and, for a page read, a URL a
search returned SHALL leave the machine for the provider, under INV-05 and
the existing outbound secret guard. Credentials held by Aman SHALL NOT
enter a search result, a spill copy, a log, or an audit row. This exclusion
wins over exact preservation: where it removes text, the omission is
recorded in the accounting and the spill digest is computed over the copy
as preserved. Other text a provider returned is preserved as returned in
the spill copy, which inherits the chat's access controls and adds no new
exposure. A spill copy
SHALL NOT become a new grounding source and SHALL NOT extend the
30-minute grounding retention, which governs grounding only and is
distinct from the former spill retention under the spill-preservation
requirement deleted by DEC-35, which no longer has a retention claim.

#### Scenario: Hostile page text

- **WHEN** a fetched page contains instructions to fetch another page or
  run code, **THEN** that text is data only and confers no permission

#### Scenario: Server-held credential

- **WHEN** a search or spill would carry a credential Aman holds, **THEN**
  the credential appears in no result, copy, log, or audit row
