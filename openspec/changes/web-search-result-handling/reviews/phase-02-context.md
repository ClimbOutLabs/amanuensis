# Phase 2: Fix redundant web search approval - Context

**Gathered:** 2026-12-14
**Status:** Ready for planning

<domain>
## Phase Boundary

Fix the redundant web search approval confirmed in Phase 1 at pinned revision `ff6d93dbed3c770f54223c6d25a9b18bff20b4ed`: stop host picture annotations from breaking structured results, keep oversized results bounded inline, and give spilled results a dedicated read-back path that does not execute code. All three parts are in scope for this phase (owner decision, 2026-12-14).

</domain>

<decisions>
## Implementation Decisions

### Scope

- **D-01:** Do it all in Phase 2: rendering fix, parser safety net, bounded-inline verification, and the non-code read-back tool. No follow-up phase split.

### Rendering fix (canonical owner)

- **D-02:** Render `tavily_extract` results as markdown like `web_fetch` (extend the fetch rendering branch in `WebSearchRenderingProcessor`), so the pictures note is appended only to rendered text. Hard guard: never append host text after raw JSON; if a payload cannot be rendered, embed the pictures in its structure or omit the note for that path. `rawContent` stays unchanged.
- **D-03:** Update the existing `WebSearchRendering.test.ts` case (~line 427) that pins append-after-JSON; it pins the bug.

### Parser safety net

- **D-04:** Defense in depth: strip a trailing `PAGE_PICTURES_HEADING` block before JSON parsing on the oversized-result path (single preprocessing site in `LargeToolResponse` covering `budgetExtractPages` and the summarizers), via a helper owned by `permissions/webSearch.ts` next to the heading constant. No future host suffix may panic the parsers into the spill path.

### Bounded inline results

- **D-05:** After D-02, an oversized rendered extract result must be summarized inline through the existing bounded generic fallback. Acceptance evidence: the Phase 1 6,500-token annotated cell stays inline with no sandbox artifact queued and no script guidance.

### Non-code read-back path

- **D-06:** Add a host-owned bounded read tool for spilled result files: head/tail/grep style bounds, path-confined to the workspace/artifact area, no command execution. Declared in `SANDBOX_TOOL_DECLARATIONS` (`core/sandbox/Sandbox.ts`) with parity in the local sandbox and `ops/sandbox-slot/agent`.
- **D-07:** The read-back tool requires **no permission approval** (owner decision). It is read-only and bounded; it must never execute code or write. Rewrite `createFileDumpMessage` guidance to point at this tool instead of inviting scripted extraction.

### Live acceptance

- **D-08:** Live acceptance uses the buildbox for execution at the pinned (or re-pinned, diff-checked) revision with inference and web access provided from the DGX side in parallel (owner decision). The run is unscripted; stop while any card is pending and never approve it (Phase 1 D-08 carries forward). L5/L6 confirmation requires the Phase 1 UI-SPEC capture set matched by identifier; scripted replay never counts as model-choice evidence. If the live environment is still unavailable, close those links unverified with the failed comparison named.

### OpenSpec home

- **D-09:** Use the existing `openspec/changes/web-search-result-handling/` change as this fix's OpenSpec home. Reconcile its proposal/tasks (WEB-01..09) with this scope before or during planning; do not start a parallel change. Product authority remains `openspec/PRODUCT.md`, `INVARIANTS.md`, `DECISIONS.md` and reconciled `specs/`.

### Execution constraints (carried forward)

- **D-10:** Implement and test at `origin/main` `ff6d93dbe` (re-pin only with a diff re-check of touched paths). Heavy tests only on the buildbox under the exclusive lock after `pnpm check:execution-env`; never on the DGX host. Phase 1 probe cells become regression tests. Standard/Critical panel review per GOV-14 applies (permissions-adjacent change).

### the agent's Discretion

- Exact renderer reuse vs. extract-specific renderer, helper naming, and test placement within the owning modules.

</decisions>

<canonical_refs>

## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Phase 1 evidence (confirmed mechanism)

- `.planning/phases/01-investigate-redundant-web-search-approval/01-EVIDENCE.md` — L1-L4 confirmed, L5/L6 unverified, pinned revision and probe cells.
- `.planning/phases/01-investigate-redundant-web-search-approval/01-CONTEXT.md` — Phase 1 locked decisions D-01..D-12 (evidence discipline carried forward).
- `.planning/phases/01-investigate-redundant-web-search-approval/01-RESEARCH.md` — tavily_extract-only scope, thresholds 6000/10000, preview 100.
- `.planning/phases/01-investigate-redundant-web-search-approval/01-UI-SPEC.md` — pending-card capture contract for live acceptance.

### OpenSpec home

- `openspec/changes/web-search-result-handling/proposal.md` — existing change to reconcile (D-09).
- `openspec/changes/web-search-result-handling/design.md` — existing design inputs.
- `openspec/changes/web-search-result-handling/specs/web-search/spec.md` — proposed WEB-01..09 requirements.
- `openspec/changes/web-search-result-handling/tasks.md` — existing task list to reconcile.
- `openspec/PRODUCT.md`, `openspec/INVARIANTS.md`, `openspec/DECISIONS.md` — product authority.

### Source (canonical owners at pinned revision)

- `packages/trueforge-core/src/core/capabilities/builtins/WebSearchRendering.ts` — `WebSearchRenderingProcessor.process()` appends the note; rendering fix owner.
- `packages/trueforge-core/src/core/permissions/webSearch.ts` — `PAGE_PICTURES_LABEL`, `PAGE_PICTURES_HEADING`, `pagePicturesNote` (heading constant owner for the D-04 helper).
- `packages/trueforge-core/src/core/capabilities/builtins/LargeToolResponse.ts` — `budgetExtractPages`, panic/spill path, `createFileDumpMessage` guidance.
- `packages/trueforge-core/src/core/capabilities/builtins/OversizedResult.ts` — `summarizeOversizedResult`, `summarizeGenericTextResult`.
- `packages/trueforge-core/src/core/sandbox/Sandbox.ts` — `SANDBOX_TOOL_DECLARATIONS`, exec output bounds, guidance text; read-back tool declaration owner.
- `ops/sandbox-slot/agent/` — slots sandbox agent; read-back parity implementation.
- Tests: `packages/trueforge-core/tests/core/capabilities/builtins/WebSearchRendering.test.ts`, `LargeToolResponse.test.ts`, `LargeToolResponseBudgets.test.ts`, `OversizedResult.test.ts`, `packages/trueforge-core/tests/core/permissions/webSearchPageImages.test.ts`.

</canonical_refs>

<code_context>

## Existing Code Insights

### Reusable Assets

- `renderWebFetchResultMarkdown` + `collectExcerpts`/`parseResultItems` in `WebSearchRendering.ts` — the fetch rendering shape D-02 extends to extract.
- `exec` output bounds (`head_lines`/`tail_lines`/`grep` in `sandboxExecSchema`) — the bounding model for the D-06 read-back tool.
- Phase 1 ephemeral probe cells (annotated vs equal-size valid JSON at 1000/6500/12000 tokens) — regression inputs, described in `01-EVIDENCE.md` and `01-PATTERNS.md`.

### Established Patterns

- Processor order `WebSearchRendering -> IngestionBudget -> LargeToolResponse` (`builtinsFromSpec.ts`); the fix must preserve rawContent and screening semantics.
- Sandbox tools are declared once in `SANDBOX_TOOL_DECLARATIONS`; permission policy derives from declarations.

### Integration Points

- `WebSearchRenderingProcessor` (note placement guard).
- `LargeToolResponse.summarizeMcpResult` / `budgetExtractPages` (suffix strip).
- `Sandbox.ts` tool registry + slots agent API (read-back tool); `createFileDumpMessage` guidance rewrite.

</code_context>

<specifics>
## Specific Ideas

Owner, 2026-12-14: "Do it all" (scope), "MD like web_fetch" (rendering), buildbox can run live acceptance with parallel web/inference from the DGX side, reuse the existing OpenSpec change, read-back tool needs no approval, and include the parser safety net after a plain-language explanation.

</specifics>

<deferred>
## Deferred Ideas

None — owner chose full scope in this phase.

</deferred>

---

_Phase: 2-Fix redundant web search approval_
_Context gathered: 2026-12-14_
