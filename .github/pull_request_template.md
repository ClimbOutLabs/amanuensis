## Spec

<!-- Nontrivial changes require a spec. Native OpenSpec work links its approved openspec change/spec; legacy work links its specs/ file; scaffolding links its owner directive (see specs/README.md). No linked canonical record, no merge. -->

- Spec:
- [ ] This change is trivial (typo, formatting, or other change too small for a spec)

## Description

<!-- What changed, why, and what the user-facing impact is. -->

## Docs

<!-- A change to features, install or run paths, or architecture updates the affected docs in this PR (README, docs/, installer/STATE.md, guides). -->

- [ ] Docs updated for this change, or this change needs no doc update

## Review and evidence

<!-- Independent review under GOV-09 for material changes. Record the real run identity, not the prompt claim.
G3 sanitization: no private troubleshooting content (logs, transcripts, terminal or tool output, local file contents) may appear in the diff, body, commits, or evidence. Use a self-contained sanitized abstraction and cite any local-only reference under .opencode/runs/<slug>/ only as a path.
G4 reviewer checklist: no private troubleshooting content appears in the diff, body, commits, or evidence, and all deciding lines are sanitized per G2. -->

- Base / candidate revision:
- Author agent, provider, and model (authorized):
- Reviewer agent, provider, and model (verify from session export):
- Local-only reference rule: raw logs, transcripts, terminal or tool output, and local file contents stay under `.opencode/runs/<slug>/` and are never committed or pasted here. The description carries a self-contained sanitized summary and cites any local-only record only by its `.opencode/runs/<slug>/` path.
- Sanitized identity and evidence record (local-only pointer or sanitized placeholder for the session reference, never a raw session id, verdict location, and self-contained sanitized summary):
- Author-local provenance (raw session exports, transcripts, and session ids) stays local-only under `.opencode/runs/<slug>/` and is not published:
- Review execution environment (one-off process direction, when relevant):
- Findings and dispositions:
- Reserved owner decision under GOV-02, if triggered (owner, decision reference, and revision):
- Evidence limits, failed or blocked checks:
- [ ] Reviewer checklist (G4): no private troubleshooting content appears in the diff, body, commits, or evidence, and all deciding lines are sanitized per G2.

## Testing

<!-- What you ran and the results. State synthetic fixtures where used; never use real user data. -->

- [ ] `pnpm typecheck` passes
- [ ] `pnpm test` passes (or note which suites were run)
- [ ] Manual verification steps (if applicable):
