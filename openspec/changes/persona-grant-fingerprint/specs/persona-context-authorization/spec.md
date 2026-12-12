# Persona Context Authorization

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
