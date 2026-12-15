# Tasks: Web search result handling

Ordered work units. One writer per file area at a time. Builds and heavy
tests run on the buildbox under the exclusive lock per GOV-17. Each wave
ends green on its own tests plus changed-scope lint and the
new-assertions check before the next wave starts.

## Phase 2 reconciliation (2026-12-14): read this first

The wave checklists below predate Phase 2 scoping. Phase 2 shipped the
subset listed here, at the unchanged 6000 and 10000 token thresholds.
Every unchecked item below that is not carried into the shipped list is
deferred work for a future owner decision. Deferred items must not be
executed as Phase 2 work. In particular, no threshold-raise task in
Wave 1 is executable. WEB-03 stays deferred by name.

Shipped in Phase 2 (plans 02-01 and 02-02):

- [x] Render `tavily_extract` results as markdown in
      `WebSearchRendering.ts` for both in-process `pages` and connector
      `results` shapes, wrapped or unwrapped, with failure lines kept
      visible. The pictures note is appended only to rendered text. A
      hard guard leaves JSON-shaped unrendered content untouched with no
      note. `rawContent` is unchanged. (D-02)
- [x] Rewrite the pinning append-after-JSON test as the annotated
      6500-token bounded-inline cell. (D-03, D-05)
- [x] Add `stripPagePicturesNote` in `permissions/webSearch.ts` and apply
      it at `budgetExtractPages`, `summarizeMcpResult`, and
      `jsonStructuralSummary` in `LargeToolResponse.ts`. Do not apply it
      in `buildResultsWithInfo`. (D-04)
- [x] Formalize the Phase 1 ladder (1000, 6500, 12000 tokens), the
      2-by-5516 batch cell, and the brace-title cell as pipeline
      regressions with zero sandbox artifacts. (D-05)
- [x] Add the `read_tool_result` sandbox tool: declaration
      `writesFiles: false`, bounded schema requiring one of `head_lines`,
      `tail_lines`, or `grep`, host confinement (traversal validation,
      canonicalization, dump-dir prefix check), provider download, and a
      20,000-character returned-text cap. Slots parity rides the existing
      `fs_read` path. No Go change. (D-06)
- [x] Classify `read_tool_result` Tier 1 (`tool_result_read_back`) by one
      explicit classifier branch with the sensitive-read flag. (D-07)
- [x] Rewrite dump guidance to lead with `read_tool_result` and its
      bounds, keep total-size planning, and drop the script invitation
      and schema tag from the dump path. Name the tool in the sub-agent
      sentence. (D-07)
- [x] Defer explicitly, by name: WEB-03 threshold raises, WEB-01, WEB-02,
      the WEB-05 remainder, the former spill-preservation requirement
      (deleted by DEC-35), WEB-07, and WEB-08. Record WEB-04 and
      WEB-06 as mechanism deviations under D-02, D-04, D-06, and D-07.
      (D-09, GOV-11 as DEC-32 and DEC-33)

Wave dispositions: Wave 1 is superseded by the shipped renderer and strip
mechanism, with its threshold tasks deferred. Wave 2 is deferred in full.
Wave 3 is deferred in full. Wave 4 shipped only as the path-confined
`read_tool_result` tool above, not as the identity-bound design. Wave 5
is deferred in full. Wave 6 documentation and verification work is
carried by Phase 2 plans 02-01 to 02-03 and the phase evidence file.

## Wave 1 — Sizing integrity (WEB-03, WEB-04, WEB-05)

- [ ] Add the leading-JSON-document parser with trailing-annotation
      preservation to `OversizedResult.ts`, owned there and reused by
      `LargeToolResponse.ts`. Requirement: WEB-04.
- [ ] Rewire `budgetExtractPages` and `summarizeOversizedResult` to the
      shared parser. Requirement: WEB-04, WEB-03.
- [ ] Raise thresholds and budgets in `LargeToolResponse.ts`: individual
      trigger 12,000, batch threshold and aggregate ceiling 20,000, extract
      budget 10,000, page budget 5,000. Listing allowance fixed at 2,000
      tokens, reserved in full before items are taken. Requirement: WEB-03.
- [ ] Exempt budget-bounded results from batch spill, summary, and
      replacement up to the ceiling. Beyond it, preserve excess whole items in
      step order with the bounded listing and the listing's own identity.
      Requirement: WEB-03, WEB-05.
- [ ] Tests: incident-shape fixture (image-bearing page over cap) through
      the real processor chain, two-capped-results, ceiling eviction,
      header-only listing, summary accounting. Update threshold-pinned tests
      deliberately, never weaken them.

## Wave 2 — Silent-path correctness (WEB-01, WEB-02, WEB-03)

- [ ] Exact-URL membership check in `classifySearchProviderTool` using
      `isTrustedLink`, with a new held reason and plain-language say lines.
      Requirement: WEB-02.
- [ ] Key search rendering and page budgets on declared provider stamps
      and result shapes instead of literal tool names, keeping literal
      fallbacks the existing tests pin. Requirement: WEB-03.
- [ ] Propagate fetch abort in the Tavily client instead of wrapping it as
      a network error. Requirement: WEB-01.
- [ ] Tests: composed and modified URL ask, returned and person-given URLs
      silent, Tavily search rendering fixture, Tavily extract budget fixture,
      cancelled search ends clean.

## Wave 3 — Spill preservation (former spill-preservation requirement, deleted by DEC-35; WEB-08)

Superseded by DEC-35: the former spill-preservation requirement (canonical
copy, structured preview, owner notice and delete, retention, export, and
rollback) is deleted and superseded by the new WEB-06 read-back scope.
The tasks below are retained only as the record of that design and are not
executable Phase 2 work.

- [ ] Upload `rawContent` for transformed results. Working copy stays
      disposable. Requirement: deleted spill-preservation requirement (superseded by DEC-35).
- [ ] Structured preview builder (search and page shapes, 2,000-character
      budget, item-boundary cuts, not-shown amount). Replace raw preview for
      MCP category. Requirement: deleted spill-preservation requirement (superseded by DEC-35).
- [ ] Preservation-failure fallback: bounded structural summary plus
      honest not-saved statement. Requirement: deleted spill-preservation requirement (superseded by DEC-35).
- [ ] Credential exclusion through the held-secrets provider threaded from
      turn-resource assembly into `largeToolResponse`, reusing
      `normalizeSecrets`, with recorded omission and digest over the copy
      as preserved. Provider failure takes the not-saved path.
      Requirement: WEB-08.
- [ ] Spill record events (identity, thread, tool-call id, digest, size,
      listing identity) through the processor event channel, idempotent on
      replay. Requirement: deleted spill-preservation requirement (superseded by DEC-35).
- [ ] Tests: byte fidelity except recorded exclusion, tampered working
      copy refused at digest, failed-write fixture, replay single-copy.

## Wave 4 — Read-back (WEB-06)

- [ ] Host read tool: parts by position and search within, untrusted
      marking, position and more-remains state, per-turn aggregate budget,
      audit row per served read. Requirement: WEB-06.
- [ ] Registry rebuild from durable events for the current chat, verified
      before each part. Mismatch, absence, and deletion serve nothing
      silently. Requirement: WEB-06, INV-15.
- [ ] Classifier branch: tier 1 only for a resolved current-chat spill,
      ordinary rules otherwise. Results marked pass-through so budgets and
      large-response passes skip them. Requirement: WEB-06.
- [ ] Tests: part-at-cap integrity, search-within positions, cross-chat,
      copied-file, altered-bytes, deleted-spill, and unknown-identity
      negatives, restart rebuild, scheduled-run audit row.

## Wave 5 — Owner surface and lifecycle (WEB-07; former spill notice under the deleted spill-preservation requirement)

Superseded in part by DEC-35: the spill notice, canonical-record routes,
export, and rollback tasks below tied to the deleted spill-preservation
requirement are superseded by the new WEB-06 scope and are not executable
Phase 2 work. The WEB-07 accounting-line tasks remain deferred by name.

- [ ] Stamped tool-info fields for spill state and accounting, following
      the searched-chip channel. Schema and SDK regeneration on the buildbox
      only. Requirement: WEB-07.
- [ ] Tool-card spill notice (size, open and delete, confirmation, deleted
      state, rolled-back stored line) and the updating owner accounting line
      with accessible names and a polite live region. Requirement: WEB-07
      (former spill notice superseded by DEC-35).
- [ ] Creator-only open/download and delete routes over the canonical
      record. Requirement: deleted spill-preservation requirement (superseded by DEC-35).
- [ ] Export inclusion, chat-deletion coverage, and held-action-after-
      deletion copy. Requirement: deleted spill-preservation requirement
      (superseded by DEC-35) and WEB-06.
- [ ] Tests: UI units for each notice state, route authorization tests,
      deletion and export checks, journey coverage for the incident shape.

## Wave 6 — Reconciliation and verify

- [ ] Documentation updates from the design-stage impact assessment, in
      the same wave as the behaviour they describe. Generated guide packs
      rebuilt only if guide topics changed.
- [ ] Full applicable core, server, UI, and frontend suites on the
      buildbox under the exclusive lock, with the execution fingerprint
      recorded.
- [ ] `verification.md` with requirement-to-evidence mapping, exact
      candidate, and remaining risk. Independent Verify review against the
      built candidate, including Lightning panel findings converted to
      acceptance criteria.

## Gap closure (2026-12-14, plan 02-04): pending work

The Phase 02 panel recorded in `reviews/panel-phase02-e.md` returned HOLD
from all three lenses at candidate `7a454b6`. The five gaps from `02-UAT.md`
map to plan 02-04 as follows. These items are pending until that plan
closes. No stale wave task above is executable instruction for this work.

- [ ] G-02-1 (plan 02-04 task 1): registry-scoped, canonical-matched,
      hash-verified silent read-back with one audit row per successful read.
- [ ] G-02-3 (plan 02-04 task 2): serialized-size cap at 20,000 characters
      and the dedicated `outputPassThrough` marker for read-back results.
- [ ] G-02-4 (plan 02-04 task 3): page budget on the rendered extract form,
      with the pictures note excluded from budget, preview, and summary
      accounting.
- [ ] G-02-5 (plan 02-04 task 4): commit the panel and cited review records,
      mark unexercised SHALLs DEFERRED, and correct design claims to the
      shipped subset.
- [x] G-02-2 (plan 02-04 task 5): draft the WEB-06 amendment and DEC record
      as PROPOSED text for owner ratification.
- [x] Owner ratification checkpoint (plan 02-04 task 6, blocking): owner
      ratified the amendment on 2026-12-14 (option ratify-amendment,
      DEC-34) before any merge claim.
- [ ] Close (plan 02-04 task 7): buildbox touched suites, changed-scope
      lint, repo-rules, GOV-14 panel re-run, and the evidence addendum.
