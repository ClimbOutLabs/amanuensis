# Persona Context Authorization

## ADDED Requirements

### Requirement: CTX-07 — Grant stamping integrity

A granted General Memory or Learned Profile decision SHALL be recorded only
with the destination and classification fingerprint of the persona model
established at the time of the save. A save that grants a source whose model
cannot be classified SHALL be refused and the stored decisions SHALL remain
unchanged. A persona model change to a destination that cannot be classified
SHALL be refused before saving while any source is granted.

#### Scenario: Grant for a model that left the catalog

- **WHEN** a persona's model is no longer in the provider catalog and the
  owner saves a granted choice on the context card
- **THEN** the save is refused with guidance to choose the model again, and
  the stored decisions stay unconfigured or as they were

#### Scenario: Model change to an unverifiable destination

- **WHEN** a persona with a granted source is moved to a model that cannot
  be classified
- **THEN** the change is refused before anything is saved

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
