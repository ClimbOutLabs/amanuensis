# Learned Profile Sharing

Status: Approved.

## Purpose

Define the Learned Profile as the main assistant's accumulated understanding of the user, shared asymmetrically: only the main assistant maintains it, and personas read it only by explicit grant.

## Requirements

### Requirement: LP-01 — Main assistant

The main assistant SHALL always have access to the Learned Profile, regardless of its model's classification, and SHALL be its only maintainer.

#### Scenario: External main assistant

- **WHEN** the main assistant runs externally
- **THEN** it still reads and maintains the Learned Profile, as PRIV-01 communicates

### Requirement: LP-02 — No persona contribution

Personas SHALL NOT contribute to or modify the Learned Profile. This SHALL apply prospectively from adoption. Contribution is judged by the acting persona: inputs derived from a persona turn SHALL NOT update the Learned Profile, even when any learning or memory processing runs later or in the background.

#### Scenario: Persona turn, learning on

- **WHEN** a persona answers
- **THEN** no Learned Profile line is added or changed

#### Scenario: Delayed processing of persona input

- **WHEN** a background job later processes input derived from a persona turn
- **THEN** no Learned Profile line is added or changed from that input

### Requirement: LP-03 — Access decision

Persona access to the Learned Profile SHALL be granted, denied or unconfigured solely under the persona-context-authorization capability. It SHALL be read-only and SHALL be independent of private or external inference. The same authoritative authorization state governs every surface; no surface records a separate Learned Profile grant.

#### Scenario: Granted persona

- **WHEN** a persona holds a granted Learned Profile decision
- **THEN** it receives the Learned Profile read-only on its turns

### Requirement: LP-04 — Friction

Enabling or re-enabling Learned Profile access for an external persona, and including the Learned Profile in a private-to-external change, SHALL follow the disclosure requirements of the persona-context-authorization capability and PRIV-05.

#### Scenario: Re-enable for external persona

- **WHEN** a user re-enables Learned Profile access for an external persona
- **THEN** actual Learned Profile examples and the current-and-future notice are shown before the grant records

### Requirement: LP-05 — Continuity reconciled

Historical Learned Profile contents and all data SHALL be preserved. Previously implicit persona access to the Learned Profile SHALL NOT be preserved; the persona-context-authorization capability SHALL replace it under DEC-16. No Learned Profile content SHALL be deleted or reclassified by adoption of this capability. Aman SHALL NOT introduce per-entry privacy classifications, sensitivity classifiers, periodic consent renewals or repeated inference approvals for the Learned Profile.

#### Scenario: Existing persona at adoption

- **WHEN** this capability takes effect for an existing persona
- **THEN** its Learned Profile content is unchanged and its access decision is unconfigured

## Constraints

Invariants inherited by reference: INV-01, INV-02, INV-05, INV-09, INV-10, INV-14, INV-15. Grants under this SPEC are designated scoped and revocable standing authorizations under INV-15. This SPEC does not claim implementation compliance.
