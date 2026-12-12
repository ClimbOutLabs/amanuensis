# Proposal: Privacy-aware inference implementation

## Repository / worktree / base / candidate

- Repository: ClimbOutLabs Amanuensis (`/home/schoure/amanuensis-install`)
- Worktree: main worktree, branch `engineering/openspec-pilot`
- Base: `87a754138` (Email SPEC approval)
- Integrated baseline: `75f2da88e` (scaffolding merge `d91cf557c` + privacy SPEC merge `75f2da88e`)
- Candidate: this change, in progress

## Change ID / stage / risk

- Change ID: `privacy-aware-inference-implementation`
- Stage: Design (build follows design review)
- Risk route: Critical (privacy, authorization, external data flow, persistent data, cross-subsystem contracts)

## Authorized outcome

Implement the approved SPECs at integrated baseline `75f2da88e`:

- `openspec/specs/privacy-aware-inference/spec.md` — PRIV-01 to PRIV-09
- `openspec/specs/learned-profile-sharing/spec.md` — LP-01 to LP-05
- `openspec/specs/persona-context-authorization/spec.md` — CTX-01 to CTX-06

Owner approval identity: owner approved promotion of the SPECs at candidate
`fc0da8151` on 2026-12-11; promotion commit `9c13aab35`; integrated at
`75f2da88e`. Owner decisions OD-1 to OD-5 are recorded in the archived
change proposal (`openspec/changes/archive/2026-12-11-privacy-aware-inference/proposal.md`).

## Governing docs

- `openspec/PRODUCT.md`, `openspec/INVARIANTS.md` (INV-01, INV-02, INV-05,
  INV-09, INV-10, INV-14, INV-15), `openspec/DECISIONS.md` (DEC-13 to
  DEC-18, GOV-01 to GOV-10)
- `engineering/WORKFLOW.md`; root and scoped `AGENTS.md`
- Existing implementation and root `specs/` documents are evidence, not authority.

## Permitted scope

- Server enforcement, persistence, APIs, and UI required by PRIV/LP/CTX.
- Token Factory routing retirement within the turn path (DEC-13); full
  Token Factory removal (provider, metering, installer, docs) remains
  separate reviewed work unless the design shows it is required for PRIV-07.
- Docs updates in the same change (AGENTS.md rule).

## Non-goals

- No implementation compliance claim beyond executed verification.
- No change to `INVARIANTS.md` (GOV-02 reserved to the owner).
- No weakening of existing tests to make them pass; changed behavior gets
  updated tests that state the new requirement.

## Stop and escalate if

- A design choice changes product intent, an invariant outcome, or an
  approved trade-off (record in design.md and consult the owner).
- Two rounds of review without convergence (WORKFLOW section 5).

## Deliverable and next gate

Design + tasks reviewed independently, then build waves with tests at each
checkpoint, then fresh implementation review, then a readiness record in
`verification.md`. Ship decision stays with the owner.
