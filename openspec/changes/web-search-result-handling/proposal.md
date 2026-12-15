# Proposal: Web search results that reach the assistant without a permission detour

## Why

A permitted web search succeeded on the owner's instance (2026-12-12), and the
owner still received a permission prompt. The prompt asked to run a Python
heredoc the model had written to read back its own Tavily extract result from
`/workspace/.aman/tool-results/`. Reading back a search result the owner had
already allowed should never need that approval.

Investigation found the chain. A multi-page extract is meant to be trimmed on
the host before the model sees it. A host-added pictures list appended after
the result JSON breaks both the trimmer and the oversized-result summariser.
The untrimmed result spills to a sandbox file with a 100-character preview.
On the slots sandbox the only way back into that file is `exec`, and a Python
heredoc classifies as arbitrary code, so it asks every time. Whether the
owner is asked depends on invisible page content, namely whether a fetched
page contains an image.

A frontier-practice review ran alongside the investigation. Claude Code
spills MCP results at 25,000 tokens and reads them back through a dedicated
read tool that needs no permission. OpenAI's published harness guidance
recommends inline head-and-tail truncation at 10,000 tokens and prefers
dedicated read tools over shell. Aman's spill threshold, preview, and
read-back path all sit below that practice. Aman's JSON-aware trimming for
known tools and its server-side grounding store sit above the generic
frontier pattern and are preserved.

## Outcome

Search and page reads reach the assistant in bounded inline form, with
honest accounting for anything omitted. Host-added annotations never break a
structured result's handling. A result that genuinely cannot be bounded
inline spills intact, with a usable preview, and the assistant reads it back
in bounded parts without a permission card and without executing code. The
owner is asked only where existing rules already ask, including a guard
trip, a composed URL, a non-designated connector, arbitrary code, and the
other existing conditions preserved by reference in WEB-01.

## Authority and decisions

- Foundation: prod-spec (Discover stage) drafted the governing SPEC
  (WEB-01..WEB-08 as renumbered by DEC-35, adopted into `specs/web-search/spec.md`). Record, model
  deviations, and the primary-mode substitution: `reviews/prod-spec.md`.
- Owner direction, 2026-12-12, in session: send the draft to the factory.
  The writer's numeric recommendations were carried as proposals for panel
  disposition and owner ratification at the spec gate. Ratified the same
  day after the panel HOLD: spill preserves the untouched provider result
  for the life of the chat as a named exception to the 30-minute grounding
  retention; the inline cap is 10,000 tokens with the spill trigger and
  page budgets raised together, structured previews up to 2,000 characters,
  and read-back parts capped at the inline cap and exempt from re-spill; a
  page read runs silently only for a URL a search in the same turn returned
  exactly. Recorded as DEC-30 and DEC-31 per GOV-11. Panel record:
  `reviews/panel-2026-12-12.md`. The spill-preservation and retention
  clauses of this ratification were later superseded by DEC-35, which
  deleted that requirement; the read-back clause was corrected by DEC-34.
- Owner direction, 2026-12-12, in session: run the panel review with fresh
  subagents while the GPT reviewer quota is exhausted. Recorded deviation
  from the `scripts/run-panel.py` default model in `reviews/panel-2026-12-12.md`.
- Owner decisions, 2026-12-14 (Phase 2 context D-02, D-04, D-06, D-07):
  render extracts as markdown with a never-append-after-JSON guard and
  strip any residual pictures note at the parse entries (D-02, D-04, in
  `permissions/webSearch.ts` beside the heading constant); add a bounded
  path-confined `read_tool_result` tool that needs no approval, classified
  Tier 1 by one explicit classifier branch with the sensitive-read flag,
  capped at 20,000 returned characters, with slots parity through the
  existing `fs_read` download path and no Go change (D-06, D-07). Recorded
  as DEC-32 and DEC-33 per GOV-11, in the same commit as this
  reconciliation. The WEB-04 and WEB-06 design mechanisms above are
  superseded to the extent named in the Phase 2 reconciliation section.
- Owner decisions, 2026-12-14 (gap closure G-02-2): the WEB-06 delta text
  is amended in draft to the shipped registry-scoped guarantee, and the
  DEC-31 read-back clause is corrected to match. Recorded as DEC-34 per
  GOV-11, in the same commit as the draft. DEC-34 was ratified by the owner
  on 2026-12-14 at the plan 02-04 task 6 checkpoint (option ratify-amendment). It supersedes the
  DEC-33 framing that treated panel confirmation as sufficient. No panel
  verdict, including any panel re-run, amends the approved SPEC, and this
  proposal does not present panel confirmation as an amendment of WEB-06.
  DEC-35 (owner-directed 2026-12-14) then deleted the former
  spill-preservation requirement and renumbered the read-back requirement
  to WEB-06, resolving the panel HZ-01 scope conflict in favor of the
  all-spills registry-scoped read-back in DEC-34.
- Existing authority preserved by reference: designated-provider permission
  rule, outbound secret guard, loop breaker, exact-URL rule, and grounding
  rules in `specs/web-search.md` and `specs/grounded-finder.md`. INV-02,
  INV-05, INV-08, INV-09, INV-10, and INV-15 apply. WEB-06 is a new INV-15
  standing-authorization designation and binds only on owner approval.
- Existing behavior relied on: ingestion budgets and the large-tool-response
  processor in trueforge-core, the fetched-page grounding store, durable raw
  tool events, and the sandbox tool-results directory.

## Scope

In scope: result sizing and trimming for search and page reads, the
annotation boundary, the fallback ladder before spill, spill preview and
retention for web results, sanctioned read-back of and search within
spilled web results, honest omission accounting, and clean cancellation of
a search or page read.

Out of scope: changes to arbitrary-code classification (a script written to
read a result still asks), provider selection under DEC-08, generalising
spill to every tool, and any change to grounding rules beyond preserving
them under trimming.

## Phase 2 reconciliation (2026-12-14)

Phase 2 shipped a subset of this change. This section is the record of that
subset and of everything deferred. It records how Phase 2
satisfied or deferred each item under owner decisions D-01 to D-10 in the
Phase 2 context record. The WEB-06 delta text in this change is amended in
draft by DEC-34, ratified by the owner on 2026-12-14, and renumbered by
DEC-35 on 2026-12-14.

Shipped in Phase 2:

- Extract results render as markdown like page fetches, with the pictures
  note appended only to rendered text and a hard guard that never appends
  host text after raw JSON. `rawContent` stays unchanged (D-02, D-03).
- A collision-safe strip helper removes a trailing pictures block before
  JSON parsing at the oversized-result parse entries (D-04).
- Oversized rendered extracts stay bounded inline through the existing
  generic fallback at the unchanged 6000 and 10000 token thresholds, with
  the Phase 1 ladder and batch cells as regressions (D-05).
- Spill guidance names the approval-free `read_tool_result` tool first and
  no longer invites scripted extraction (D-07).
- `read_tool_result` reads bounded head, tail, and grep slices of spilled
  files host-side. It is confined to the dump dir on every call and its
  output is capped at 20,000 characters (D-06, D-07).

Recorded mechanism deviations:

- WEB-04 is satisfied in outcome. Its design mechanism (a tolerant
  leading-JSON parse in `OversizedResult.ts` with the annotation preserved
  after the JSON) is superseded by D-02 and D-04. The shipped mechanism
  renders extracts to markdown and strips any residual note at the parse
  entries in `LargeToolResponse.ts`, with the helper owned by
  `permissions/webSearch.ts`. The pinning test that asserted append-after-
  JSON was rewritten per D-03.
- WEB-06 is superseded by D-06 and D-07. The shipped read-back after gap
  closure is a registry-scoped, canonical-path-confined, hash-verified,
  audited, serialized-size capped read of host-registered spills, with a
  dedicated pass-through marker and no tenant, chat, or digest identity
  binding. The operative text is the amended WEB-06 delta, drafted as
  ratified in DEC-34 by the owner on 2026-12-14. Panel confirmation is not
  an amendment of WEB-06 and is nowhere presented as one.

Deferred beyond Phase 2, by name:

- WEB-03 threshold raises. The 6000 and 10000 token thresholds and the
  100-character preview stay unchanged in Phase 2.
- WEB-01 search conditions and WEB-02 exact-URL page reads. No classifier
  search-path changes shipped.
- The WEB-05 remainder beyond the existing budgets and fallback ladder.
- The former spill-preservation requirement (canonical spill copy
  machinery: durable-event copy, digest-bound preservation, structured
  2,000-character preview, owner notice and delete, retention,
  export, and rollback), deleted by DEC-35 and superseded by the new
  WEB-06 scope. The dump message keeps its current preview.
- WEB-07 honest accounting line and owner UI.
- WEB-08 credential exclusion at the preservation seam. Phase 2 notes only
  that read-back serves bytes already inside the sandbox dump file.

## Risk route

Critical. The change touches permission authorization (a new INV-15
designation), sandbox file retention, and untrusted external content
handling. Full panel review applies: Feature, Horizontal, Vertical, and
UI/UX, because permission cards and spill messages are user-visible.

## Stage

Spec gate PASSED on the SubQ panel under DEC-30 (all four lenses PASS
after targeted rechecks). A subsequent Lightning panel graded
implementation conformance at this spec-only candidate. Its findings are
recorded in the panel record as design and build obligations and do not
reopen the spec gate. Design gate PASSED on the Lightning design review
panel after one correction round (see `reviews/design-review-2026-12-12.md`).
Implementation waves in `tasks.md` are next.

Superseded-history annotation (2026-12-14): the gate claims directly above
are history pinned to their original revisions (`dd73f18c6` for the spec
gate candidate). They are not present-tense PASS claims for the Phase 2
candidate at `7a454b6` or for any later candidate. The Phase 2 candidate
was reviewed in `reviews/panel-phase02-e.md` with verdict HOLD from all
three lenses, and closure runs through plan 02-04 and its panel re-run.
