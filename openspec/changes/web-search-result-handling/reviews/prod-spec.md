# Prod-spec foundation record

Discover stage (WORKFLOW lifecycle), completed before spec approval.

- Agent: `prod-spec` (`.opencode/agents/prod-spec.md`). The agent is
  primary-mode and the harness refused to run it as a subagent, so a general
  subagent ran under its instructions verbatim. Session:
  `ses_d933e3808ffe3AYNBpfGUwpJDc`. Provider, model, and agent identity were
  not verified from a session export in this run. Recorded as a deviation.
- Documents consulted: `openspec/PRODUCT.md`, `INVARIANTS.md`,
  `DECISIONS.md`, `config.yaml`, `openspec/examples/email-spec.md` (structure
  only), and the privacy-aware-inference SPEC. `openspec list --specs --json`
  returns only email, learned-profile-sharing, persona-context-authorization,
  and privacy-aware-inference. No reconciled SPEC governs web search. Legacy
  intent evidence read: `specs/web-search.md`, `specs/grounded-finder.md`,
  `specs/permissions-rethink.md`, `specs/model-request-size.md`,
  `specs/sandbox-commands-by-walls.md`, `specs/privacy-safe-mcp.md`, and
  `specs/README.md`.
- Investigation evidence supplied to the writer: the Tavily spill incident
  chain (pictures annotation breaking JSON parsing in the budget trimmer and
  oversized summariser, panic-path sandbox dump, Python heredoc read-back,
  per-command permission prompt) and the frontier-provider comparison
  (Anthropic/Claude Code spill caps and sanctioned read-back, OpenAI
  head-and-tail truncation guidance and server-side compaction).

## Outcome

Proposed SPEC WEB-01..WEB-09, adopted into `specs/web-search/spec.md` as a
delta alongside the legacy web-search and grounded-finder specs. No conflict
with INVARIANTS.md was found. INV-15 care point: WEB-07 is a new
standing-authorization designation and binds only on owner approval.

## Owner decisions required at the spec gate

1. Inline cap: retain 6,000 tokens, adopt the recommended 10,000, or adopt
   25,000. Tension with `specs/model-request-size.md` noted by the writer.
2. Spill preview size: up to 2,000 characters recommended.
3. Read-back chunk size: aligned to the inline cap recommended.
4. Spill scope and retention: web search and page reads first, copies
   visible to the owner and deleted with the chat, recommended.

## Owner direction recorded

- 2026-12-12: send the draft to the factory. The numeric recommendations
  travel as proposals for panel disposition and owner ratification, not as
  settled numbers. Recorded as DEC-30 per GOV-11.
- 2026-12-12: run the panel review with fresh subagents while the GPT
  reviewer quota is exhausted. Deviation recorded in
  `reviews/panel-2026-12-12.md`.

## Owner ratification (2026-12-12, DEC-31)

Retention: untouched provider result preserved for the life of the chat,
as a named exception to the 30-minute grounding retention. Inline cap:
10,000 tokens with trigger and budgets raised together. Preview:
structured, up to 2,000 characters. Read-back parts: capped at the inline
cap, exempt from re-spill. Page reads: silent only for a URL a search in
the same turn returned exactly. The writer's four recommendations were
ratified as amended by the panel corrections in
`reviews/panel-2026-12-12.md`.
