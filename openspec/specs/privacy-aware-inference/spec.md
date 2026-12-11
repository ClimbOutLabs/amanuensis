# Privacy-Aware Inference

Status: Approved.

## Purpose

Prevent inadvertent disclosure across inference boundaries without restricting informed, intentional disclosure, for private-only, external-only, or mixed inference.

## Requirements

### Requirement: PRIV-01 — Private by declaration

New models SHALL be external by default. Existing models undeclared at adoption SHALL likewise be external until designated. A user MAY designate a model private through an informed configuration decision. A local endpoint SHALL NOT establish private inference, and an undeclared model SHALL NOT be presented as private. Private is the user's declaration, not a verified guarantee. Classification SHALL belong to the model. A material change to its inference destination SHALL invalidate its designation; it SHALL be treated as external until newly designated. Selecting external inference for the main assistant SHALL communicate its access to General Memory and the Learned Profile.

#### Scenario: Destination changed

- **WHEN** a private model's destination materially changes
- **THEN** it is no longer shown or treated as private

#### Scenario: Existing undeclared model

- **WHEN** this capability takes effect and a model has never been designated
- **THEN** it is shown and treated as external

### Requirement: PRIV-02 — Conversation privacy

Private status SHALL be established before the first private request is dispatched, when a private persona is resolved for a turn or a designated private model is selected for the conversation, whichever is first, and SHALL NOT be downgraded thereafter. Before persona identity and persona-context-authorization are resolved, no inference call SHALL receive conversation, persona or granted context; deterministic resolution and local-only processing excepted. A conversation MAY move external to private and SHALL NOT move private to external; Aman SHALL refuse and direct the user to a new conversation.

#### Scenario: Private to external

- **WHEN** an external model is selected in a private conversation
- **THEN** Aman refuses and offers a new conversation

#### Scenario: Private selection before dispatch

- **WHEN** a designated private model is selected for a conversation
- **THEN** private status binds before any further dispatch, including auxiliary calls

### Requirement: PRIV-03 — Auxiliary inference

PRIV-02 SHALL apply to auxiliary inference using private conversation context, including subagent and delegation inference, compaction, background memory processing, noticing and profile learning. An ineligible external auxiliary model SHALL NOT process that context. Aman SHALL preserve primary function where possible, surface each unavailable capability, and SHALL NOT fall back silently.

#### Scenario: External compaction

- **WHEN** compaction for a private conversation is external
- **THEN** compaction does not run, conversation continues, user is told

### Requirement: PRIV-04 — Loss of eligibility and reclassification

When a persona's model becomes external, or a private model is reclassified external, affected private conversations SHALL stop inference until an eligible private model is selected, for existing and new configurations alike. Reclassification SHALL first trigger disclosure safeguards for every affected persona, naming each persona and its context access.

#### Scenario: Model reclassified

- **WHEN** a private model used by two personas is reclassified external
- **THEN** both are named in the safeguard and their private conversations pause

### Requirement: PRIV-05 — Persona reconfiguration

Changing a persona from private to external SHALL warn that the external model may receive its memories, derived facts and knowledge, and any granted General Memory, Learned Profile or shared-vault access, for current and future contents. Aman SHALL display actual recent examples, retrieved and shown locally only, state they are not exhaustive, and require explicit confirmation. After confirmation, retrieval SHALL proceed without repeated approvals. Private conversations keep PRIV-04 protection.

#### Scenario: No confirmation

- **WHEN** the user does not confirm
- **THEN** the persona stays private

### Requirement: PRIV-06 — Persona model exclusivity

A persona's foreground model SHALL be configured only in persona settings and SHALL NOT be overridden by conversation-level selection on any server-side execution path. An unavailable persona model SHALL fail visibly, with no substitution. Auxiliary roles, including subagents, SHALL be distinct selections, SHALL NOT be presented as the persona's model, and SHALL be evaluated under PRIV-03.

#### Scenario: Dropdown changed mid-persona

- **WHEN** the conversation model changes while a persona answers
- **THEN** the persona keeps its configured model

### Requirement: PRIV-07 — Effective destination

Privacy evaluation SHALL apply to the destination that actually serves a request, after any routing or fallback. Aman SHALL NOT dispatch private context to an ineligible destination and SHALL NOT fall back silently. Persona-owned context SHALL be dispatched only to the persona's foreground model and its distinct auxiliary roles, each evaluated at its effective destination; granted context SHALL be dispatched only under a recorded grant whose safeguards match that destination. A material destination change — provider, endpoint, model identity, routing or fallback mode, or classification — SHALL invalidate a prior external confirmation for the changed destination. Unattended persona-bound execution SHALL inherit the persona gate and model; unattended roles without a persona SHALL act within main-assistant scope and SHALL NOT receive persona-owned or granted context.

#### Scenario: External fallback

- **WHEN** a fallback would serve a private conversation externally
- **THEN** the request is not sent and the user is told

#### Scenario: Confirmation stale after routing change

- **WHEN** routing changes the serving destination after an external confirmation
- **THEN** the disclosure safeguards run again before granted context is dispatched to the new destination

### Requirement: PRIV-08 — Continuity

Existing models, personas, roles, conversations, memories, data and explicit sharing grants SHALL retain established functionality, status and access, with no reconfirmation for unchanged settings and nothing retrospectively deleted, reclassified or restricted. Two exceptions apply: previously implicit General Memory and Learned Profile access is governed by persona-context-authorization under DEC-16, and past-chat access is governed by PRIV-09 as an explicit exception to continuity. At adoption, no existing conversation is retroactively private. New defaults and warnings SHALL apply to new configurations and relevant changes: a model's own provider, endpoint or designation change, or an assignment change. An assignment change SHALL evaluate the model's existing classification and SHALL NOT alter it for other assignments. Continuity SHALL NOT exempt a private conversation from PRIV-02, PRIV-03 or PRIV-04.

#### Scenario: Assignment only

- **WHEN** an existing private model is assigned to a new persona
- **THEN** it remains private for every other assignment

### Requirement: PRIV-09 — Past-chat retrieval restricted to private inference

Assistant-initiated past-chat search SHALL be available only to private inference, subject to context authorization and past-chat settings. External inference SHALL NOT access it, including its own historical conversations, across the main assistant, personas, subagents, auxiliary inference and unattended execution. The restriction SHALL be enforced server-side against the effective destination; hiding the tool SHALL NOT suffice. General Memory and vault-sharing grants SHALL NOT override it. The main assistant SHALL search only main-assistant history. A private persona SHALL search only its own turns, turns of personas whose vaults are granted to it, and main-assistant history only under a General Memory grant. Scope SHALL apply per message, and eligibility SHALL NOT itself grant access. Existing conversations, indexes and memory contents SHALL be preserved. Users MAY intentionally provide historical content to external models. The authenticated user's sidebar search SHALL be unaffected. This is an explicit privacy exception to DEC-14 continuity.

#### Scenario: External search barred

- **WHEN** external inference searches past chats, or invokes search outside the visible tool list
- **THEN** the server refuses and returns no conversation content

#### Scenario: Private search within scope

- **WHEN** a private persona searches within its approved context-sharing scope
- **THEN** matching content is returned to that private recipient only, subject to past-chat settings

#### Scenario: Persona without General Memory grant

- **WHEN** a private persona without a General Memory grant searches past chats
- **THEN** no main-assistant conversation content is returned to it

#### Scenario: Indirect external delivery

- **WHEN** a private helper obtains a past-chat result while acting for an external recipient
- **THEN** no past-chat content is returned onward to the external recipient

#### Scenario: Sidebar search

- **WHEN** the authenticated user searches their own chat list
- **THEN** search behaves as before, unaffected

## Constraints

Invariants inherited by reference: INV-01, INV-02, INV-05, INV-09, INV-10, INV-14, INV-15. Authorization grants under this SPEC and its companion SPECs are designated scoped and revocable standing authorizations under INV-15. This SPEC does not claim implementation compliance.
