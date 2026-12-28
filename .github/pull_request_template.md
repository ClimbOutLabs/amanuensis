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
G3 sanitization: no private troubleshooting content (logs, transcripts, terminal or tool output, local file contents) may appear in the body, commits, or evidence. Use a sanitized abstraction or a local-only reference under .opencode/runs/<slug>/ only.
G4 reviewer checklist: the reviewer confirms no private troubleshooting content appears in the diff, body, or evidence and that deciding lines are sanitized per G2. -->

- Base / candidate revision:
- Author agent, provider, and model (authorized):
- Reviewer agent, provider, and model (verify from session export):
- Local-only reference rule: raw logs, transcripts, and other private troubleshooting content stay under `.opencode/runs/<slug>/` and are never committed or pasted here.
- Sanitized identity and evidence record (session reference and verdict location; no raw transcript; cite local-only records by their `.opencode/runs/<slug>/` path):
- Findings and dispositions:
- Reserved owner decision under GOV-02, if triggered (owner, decision reference, and revision):
- Evidence limits, failed or blocked checks:
- [ ] No private troubleshooting content appears in the body, commits, or evidence. All deciding lines are sanitized per G2.
- [ ] Reviewer checklist (G4): confirmed no private troubleshooting content in the diff, body, or evidence and deciding lines are sanitized per G2.

## Testing

<!-- What you ran and the results. State synthetic fixtures where used; never use real user data. -->

- [ ] `pnpm typecheck` passes
- [ ] `pnpm test` passes (or note which suites were run)
- [ ] Manual verification steps (if applicable):
