# Phase 02 GOV-14 panel record (panel-phase02-e)

Candidate: `7a454b6cede8a93359dc0de9d35f76cc712b87a9`
Base: `ff6d93dbed3c770f54223c6d25a9b18bff20b4ed`
Change: `web-search-result-handling`
Lenses: feature, horizontal, vertical
Reviewer model: `opencode/subq-savant-1.4-free` for all three lenses
Author model: `opencode/muse-ember-1.1-free`
provider_separated false. The author and all three reviewers shared the
opencode provider, so this panel is not provider-separated. That caveat is
part of the record and the panel must not be described as provider-separated.
Gate exit code: 2 (review did not pass)
Verdicts: HOLD (feature), HOLD (horizontal), HOLD (vertical)
Candidate unchanged during the panel: true

This record summarizes `/tmp/panel-phase02-e/summary.json` and the three lens
texts from that run. It invents no findings. The gap definitions G-02-1 to
G-02-5 in `02-UAT.md` carry the closure mapping for these findings.

## Finding IDs and severities

Feature lens:

- FEAT-01, P1: WEB-07, DEC-31, INV-15. Silent read-back scope and the
  unamended identity-bound SPEC text.
- FEAT-02, P2: WEB-03, WEB-05. Rendering before budgeting disables the
  extract page budget.
- FEAT-03, P2: serialized-size cap and batch-pass shortage of read-backs.
- FEAT-04, P2: WEB-04 second sentence. The pictures note counts in budget
  and preview accounting.
- FEAT-05, P2: GOV-11. Cited review records absent at the candidate.
- FEAT-06, P2: unexercised SHALLs without scenarios or deferral marks.

Horizontal lens:

- H-01, P1: silent read-back serves every dump-dir file, not only spills.
- H-02, P1: path confinement defeatable by aliasing or TOCTOU on the
  agent-writable dump root.
- H-03, P2: the 20,000-character text cap does not bound the serialized
  result, and parts can be shortened by later passes.
- H-04, P2: rendering before budgeting disables the extract page budget.
- H-05, P2: spill retention, deletion, export, and rollback lifecycle.
- H-06, P2: most silent reads leave no audit trace, and no row names the file.
- H-07, P3: concurrency, rollback, and contract hygiene.

Vertical lens:

- V-01, P1: design claims a byte-exact canonical copy that does not ship.
- V-02, P1: design claims credential exclusion at a seam that does not exist.
- V-03, P2: serialized cap and pass-through exemption gaps.
- V-04, P2: batch exemption keyed on the shared truncated transform value.
- V-05, P2: aggregate ceiling stated per turn against the per-step SPEC.
- V-06, P2: rendered extracts never reach the page budget.
- V-07, P2: read-back authority has no named resolver for the identity design.
- V-08, P2: WEB-06 lifecycle and durable-state ordering.
- V-09, P2: replay single-copy guarantee.
- V-10, P2: silent read-back scope exceeds web spills.
- V-11, P2: read-back of large spills.
- V-12, P2: search-within and part marking.
- V-13, P3: sandbox read confinement on slots.
- V-14, P3: WEB-01 clean cancellation.

## Disposition entering gap closure

The HOLD verdicts stand. Plan `02-04-PLAN.md` in `.planning/phases/`
`02-fix-redundant-web-search-approval/` maps these findings to gaps G-02-1
to G-02-5. Tasks 1 to 3 fix the code findings. Task 4 makes this record and
the cited records verifiable at the candidate and corrects the design text.
Task 5 drafts the WEB-07 amendment as PROPOSED text. Task 6 is the blocking
owner ratification checkpoint for that amendment. Task 7 re-runs the panel
on the final candidate. No verdict in this record amends the approved SPEC.
