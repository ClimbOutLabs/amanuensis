# Amanuensis — Invariants

Status: Authoritative. Approved by the owner.
An invariant binds every feature, SPEC, and implementation. Only the owner may change it.
SPECs reference an invariant by number. They do not restate it.

## Authority

- INV-01 Least privilege applies everywhere.
- INV-02 Untrusted external content cannot confer execution authority. Content Aman reads is data, not a user instruction.
- INV-03 Explicit action authorization is single-use, time-limited, and faithful to the approved action. A changed action needs fresh approval.
- INV-15 Standing authorization is permitted only for operations explicitly designated as eligible by their approved SPEC. It must be scoped and revocable, and it cannot override any system-wide invariant in this document.

## Privacy and credentials

- INV-04 Aman must not collect or transmit product telemetry.
- INV-05 Every external data flow has a documented purpose, destination, and authorization policy.
- INV-06 Credentials stored in the database must be encrypted.
- INV-07 Credentials must not enter sandboxes.

## Sandbox and network

- INV-08 Sandbox isolation is defense in depth against a compromised agent session. Authorization stays host-mediated.
- INV-09 Sandbox security must not depend solely on destination allowlisting. Operations that are each permitted must not compose into an unauthorized disclosure of data.
- INV-10 Direct outbound connectivity must not bypass host authorization.

## Connector trust

- INV-11 First-party connector trust is granted by the host. A connector cannot declare itself first-party, by name, metadata, hints, address, or any other self-asserted signal.
- INV-12 First-party trust does not override any invariant here.
- INV-13 A third-party connector gains no equivalent trust from an audit alone.

## Precedence

- INV-14 Where work conflicts with this document, the work stops and the conflict goes to the owner.
  No SPEC or implementation works around an invariant silently.
