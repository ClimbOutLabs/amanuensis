# Persona Context Authorization

Status: Approved.

## Purpose

Ensure no persona receives General Memory, the Learned Profile, or shared-vault access by implication, by requiring an explicit, recorded user decision per persona under one authoritative authorization state.

## Requirements

### Requirement: CTX-01 — General Memory

The vault formerly called the shared vault SHALL be named General Memory, subject to UX naming. It SHALL remain the main assistant's memory vault. Personas SHALL NOT receive automatic access to it. General Memory SHALL be selectable like any other vault. All existing memory contents SHALL be preserved.

#### Scenario: New persona

- **WHEN** a persona is created
- **THEN** it has no General Memory access until a decision is recorded under CTX-02

### Requirement: CTX-02 — Two independent decisions

Every persona SHALL carry an explicit user decision for General Memory access and for Learned Profile access, independently of whether its model is private or external. Each decision SHALL be unconfigured, denied, or granted. Existing personas SHALL initially display both options unchecked, with both decisions unconfigured. New persona creation MAY preselect both options, but preselection SHALL NOT constitute authorization. Rendering or dismissing the card SHALL NOT record a decision in either case. Approving the card SHALL record a grant for each selected source and an explicit denial for each unselected source.

#### Scenario: Card dismissed

- **WHEN** a user views and dismisses the card for an existing persona
- **THEN** both decisions remain unconfigured

#### Scenario: Card approved, nothing selected

- **WHEN** a user approves the card with both options unchecked
- **THEN** both sources are recorded denied and the persona may infer

### Requirement: CTX-03 — Mandatory gate

If either decision is unconfigured, persona inference SHALL fail before any context is transmitted, on every execution surface including scheduled and unattended execution. Aman SHALL show an actionable error directing the user to review and approve the context-access card in persona settings. Once both decisions are recorded, operation SHALL proceed without repeated confirmation. Declining both sources SHALL be a valid configuration.

#### Scenario: Unattended, unconfigured

- **WHEN** a scheduled run invokes an unconfigured persona
- **THEN** no inference occurs and the failure names the card to approve

### Requirement: CTX-04 — Disclosure and revocation

The card SHALL identify the persona's inference model and its privacy classification. For an external persona, granting either source SHALL first present actual examples of information that may become accessible, retrieved and displayed locally only, and SHALL state that the authorization covers current and future contents and that examples are not exhaustive. Revocation SHALL be frictionless and SHALL require no confirmation, while stating that it prevents future access and cannot retract previous disclosures.

Revocation takes effect for future retrieval and dispatch. Every later retrieval or dispatch SHALL read the current authorization, including prompts not yet sent, queued or assembled work, and context the host injects automatically into later turns. Queued, scheduled, retrying, or resumed work SHALL recheck the current authorization at dispatch; a revoked source SHALL NOT be newly dispatched. Content already sent is not retracted, and stored memories or copies are not deleted by revocation.

#### Scenario: Revoke

- **WHEN** a user revokes a grant
- **THEN** access stops at once for future use, with the non-retraction statement shown and no approval step

#### Scenario: Revoked source already queued

- **WHEN** a task holding a since-revoked source is about to dispatch
- **THEN** the revoked source is withheld at dispatch and the task proceeds without it or fails visibly

#### Scenario: Automatic injection after revocation

- **WHEN** the host would inject a revoked source into a later turn
- **THEN** the source is withheld

### Requirement: CTX-05 — One authoritative authorization

Each persona's General Memory, Learned Profile and shared-vault authorizations SHALL have one authoritative source of truth. Persona configuration cards and memory-sharing settings SHALL display and manage that same state. Every change, from any surface, SHALL be subject to CTX-02, CTX-03 and CTX-04. No surface SHALL independently grant access or bypass required disclosure safeguards.

#### Scenario: Grant via sharing settings

- **WHEN** a grant is made in memory-sharing settings for an external persona
- **THEN** the same disclosure warning and confirmation are required as on the card

### Requirement: CTX-06 — Vault sharing retained

General cross-persona and topic vault sharing SHALL remain supported, and SHALL NOT be retired or designated experimental. Sharing SHALL remain explicit, scoped, read-only and revocable. New or expanded grants to external personas SHALL require contextual disclosure warnings and explicit confirmation, covering current and future memory contents. Memory access SHALL follow established sharing grants irrespective of the originating conversation's inference classification. Existing explicit sharing grants SHALL be preserved. A vault grant SHALL cover summaries and derived facts, not raw retained exchanges; raw retained exchanges SHALL be accessible only under PRIV-09 eligibility and scope, regardless of vault grants. Raw diary recall is limited to the recipient's own vault and explicitly authorized General Memory, and a private designation never expands data access authorization (DEC-24). Aman SHALL NOT introduce per-memory privacy classifications or provenance-based retrieval restrictions.

#### Scenario: Granted vault containing a raw exchange

- **WHEN** an external persona with a vault grant recalls memories and the vault contains a raw retained exchange
- **THEN** the exchange is withheld, while summaries and derived facts follow the grant

#### Scenario: Private origin, granted vault

- **WHEN** a granted external persona recalls memories that originated in a private conversation
- **THEN** recall follows the grant, while PRIV-09 still bars the conversation content itself

## Constraints

Invariants inherited by reference: INV-01, INV-02, INV-05, INV-09, INV-10, INV-14, INV-15. Grants under this SPEC are designated scoped and revocable standing authorizations under INV-15. This SPEC does not claim implementation compliance.
