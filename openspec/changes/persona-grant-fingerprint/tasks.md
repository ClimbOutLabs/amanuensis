# Tasks

- [x] Refuse context-authorization grants whose model cannot be classified,
  instead of stamping a null fingerprint (CTX-02, PRIV-07).
- [x] Refuse a persona model change to an unclassifiable destination while
  any source is granted, before saving.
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
- [ ] Panel recheck on the exact merge candidate (affected lenses). The UI
  lens agent does not exist on `main`, so it can only run once that agent
  lands or the owner directs an alternative.
- [ ] Merge through the factory gate, then release. No live data repair is
  part of this change; existing stale stamps are re-confirmed by the owner
  on the card.
