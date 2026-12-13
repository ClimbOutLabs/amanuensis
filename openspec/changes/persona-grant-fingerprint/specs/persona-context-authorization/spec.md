# Persona Context Authorization

## MODIFIED Requirements

### Requirement: CTX-02 — Two independent decisions

Every persona SHALL carry an explicit user decision for General Memory access and for Learned Profile access, independently of whether its model is private or external. Each decision SHALL be unconfigured, denied, or granted. Existing personas SHALL initially display both options unchecked, with both decisions unconfigured. New persona creation MAY preselect both options, but preselection SHALL NOT constitute authorization. Rendering or dismissing the card SHALL NOT record a decision in either case. Approving the card SHALL record a grant for each selected source and an explicit denial for each unselected source, except that a save newly granting a source on a model that cannot be classified is refused whole under CTX-07 and records neither decision.

#### Scenario: Card dismissed

- **WHEN** a user views and dismisses the card for an existing persona
- **THEN** both decisions remain unconfigured

#### Scenario: Card approved, nothing selected

- **WHEN** a user approves the card with both options unchecked
- **THEN** both sources are recorded denied and the persona may infer

#### Scenario: Card approved with a new grant on an unverifiable model

- **WHEN** a user approves the card selecting a source whose model cannot
  be classified
- **THEN** the whole save is refused, neither decision is recorded, and the
  stored decisions stay as they were

## ADDED Requirements

### Requirement: CTX-07 — Grant stamping integrity

A granted General Memory or Learned Profile decision SHALL be recorded only
with the destination and classification fingerprint of the persona model
established when the save is evaluated. A save that newly grants a source
whose model cannot be classified SHALL be refused and the stored decisions
SHALL remain unchanged. An unchanged grant on an unclassifiable model SHALL
keep its recorded stamp, so revoking the other source remains possible.

#### Scenario: Grant for a model that left the catalog

- **WHEN** a persona's model is no longer in the provider catalog and the
  owner saves a newly granted choice on the context card
- **THEN** the save is refused with guidance to choose the model again, and
  the stored decisions stay unconfigured or as they were

#### Scenario: Revoke one source on an unclassifiable model

- **WHEN** both sources are granted, the model can no longer be classified,
  and the owner revokes one source while keeping the other
- **THEN** the revocation is recorded and the kept grant retains its stamp

### Requirement: CTX-08 — Stale grant re-confirmation

When a recorded grant's fingerprint no longer matches the persona model's
current destination fingerprint, the context card SHALL identify the grant
as needing fresh confirmation and SHALL offer a one-save re-confirmation
for the current model. For an external model the re-confirmation SHALL run
the same disclosure safeguard as a new grant.

#### Scenario: Destination changed after grant

- **WHEN** a model's destination or private marking changes after a grant
  was recorded
- **THEN** persona inference fails closed at dispatch, the card shows that
  the destination or marking changed since the owner allowed it, and one
  save re-confirms the grant for the current model

#### Scenario: Fingerprint lookup unavailable

- **WHEN** the card cannot load the current fingerprint for a recorded grant
- **THEN** Save remains available instead of presenting the grant as current

#### Scenario: External model re-confirmation safeguard

- **WHEN** a recorded grant on an external model is stale and the owner saves
  to re-confirm it
- **THEN** actual examples are shown and the write happens only after
  confirmation presenting the reviewed disclosure revision

#### Scenario: Model cannot be classified

- **WHEN** the disclosure response reports a null class fingerprint and a
  grant is recorded
- **THEN** the card directs the owner to choose the model again, and revoking
  one source remains possible without re-confirming the other
