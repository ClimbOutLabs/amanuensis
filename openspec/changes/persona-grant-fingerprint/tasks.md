# Tasks

- [x] Refuse context-authorization grants whose model cannot be classified,
      instead of stamping a null fingerprint (CTX-02, PRIV-07).
- [x] Import preserves archived persona context authorization and stamps
      (DEC-27), asserted by the export/import round-trip test.
- [x] Persona saves already refuse a model that is not configured, before
      saving (pre-existing availability assertion; evidenced by the departed-model
      update test).
- [x] Expose the current class fingerprint in disclosure examples (wire
      schema, server loader, UI type, frontend parser pass-through).
- [x] Context card: detect stale grants, enable Save, show the changed
      destination guidance, include stale sources in the disclosure dialog, and
      keep Save available when the fingerprint lookup fails or is unsupported.
- [x] Tests: Jest personas API (refusal, current fingerprint, private
      re-stamp), Vitest PersonaSettings (external stale re-confirmation, lookup
      failure), frontend personaApi parser shapes.
- [x] Buildbox verification: targeted suites, typechecks, changed-file lint,
      new-assertions check.
- [x] Panel round 1 on SubQ (owner-directed after GPT quota exhaustion):
      BLOCKED on the absent change record; findings consolidated in
      `reviews/2026-12-12-panel-round1-consolidation.md`.
- [x] Panel round 1 correction: card keeps Save available when the
      fingerprint lookup fails (feature F-07, vertical P2-3).
- [x] Panel rounds 2 and 3 on SubQ; corrections applied each round. Records
      in `reviews/2026-12-12-panel-rounds2-3-consolidation.md`.
- [x] Owner approval of CTX-07/CTX-08 and the no-auto-repair scope recorded
      as DEC-26 (round 4 F-01).
- [x] Generated OpenAPI and SDK outputs regenerated and committed (round 4
      H-01).
- [x] Documentation reconciliation: `docs/model-roles.mdx` updated for stale
      re-confirmation and unverifiable-model refusals. No separate documentation
      agent session was available in this environment, so the coordinator made
      the bounded doc edit and records that limitation here (GOV-15).
- [x] Panel recheck on the exact merge candidate: feature, horizontal, and
      vertical PASS bounded in round 13. The UI lens agent does not exist on
      `main`, so that lens remains blocked and is recorded as such.
- [ ] Merge through the factory gate, then release. No live data repair is
      part of this change; existing stale stamps are re-confirmed by the owner
      on the card.
