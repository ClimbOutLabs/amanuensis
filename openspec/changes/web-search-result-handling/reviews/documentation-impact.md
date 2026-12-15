# Documentation impact assessment (design stage, GOV-15)

Assessed by the documentation agent under `.opencode/agents/documentation.md`
(run through a general subagent on Nemotron Lightning, 2026-12-12, session
`ses_d92330886ffeDHp6iP19Ic9CXe`) against candidate `dd73f18c6`. No documents
were edited at this stage. Coordinator corrections to the assessment are noted
where the assessment conflated two distinct thresholds.

## Documents to update in the build waves

- `docs/privacy.md`: add that credentials Aman holds are excluded from spill
  copies, logs, and audit rows, that spill copies do not extend the 30-minute
  grounding retention, and that spill copies are deleted with the chat and
  included in the complete export.
- `docs/safety.md`: add exact-URL enforcement for silent page reads (WEB-02),
  the owner-visible spill notice and accounting line (WEB-06, WEB-08), and
  chat-lifetime spill retention with delete confirmation. Coordinator note:
  the 200 and 1,000 character figures at line 160 describe when a silent call
  asks (outbound guard), not result sizing, and must stay distinct from the
  10,000-token inline cap.
- `docs/AMANUENSIS_ATTRIBUTION.md`: replace the vague "bounded results"
  wording with the specific behaviour (10,000-token inline cap, structured
  2,000-character previews, trimmed results do not spill for their trimmed
  size).
- `docs/CHANGELOG.md`: new entry when the change lands, finalised with the
  release version at reconciliation.
- `packages/trueforge/guide/topics/web.md`: optional short note that the
  inline cap is separate from the 20-lookup limit. If the topic changes,
  the generated guide pack rebuilds in the same wave.

## Checked and unaffected

- `docs/browser.md`: browser navigation rules unchanged.
- `packages/trueforge/guide/topics/approvals.md` and `permissions.md`: ask
  conditions preserved by reference, no change.
- `packages/trueforge/guide/topics/spaces.md` and `places.md`: picture-use
  and provider rules unchanged.
- `docs/mcp-servers.mdx`: verified by the coordinator during the build waves
  for the Tavily result-handling description, which this change alters.
- `installer/STATE.md`: check at build wave whether any installer-facing text
  describes web search behaviour. The assessment's `docs/installer` path does
  not exist; the canonical file is `installer/STATE.md`.
- No architecture or ops document describing the tool-result pipeline was
  found. If the build adds one, it lands in the same wave.

## Wave assignment

Design-stage note: this assessment. Build waves: the privacy, safety,
attribution, and web-guide updates above, each in the wave that lands the
behaviour it describes, never batched to the end. Final reconciliation before
Verify closes, per GOV-15, comparing every listed document against the final
candidate diff.
