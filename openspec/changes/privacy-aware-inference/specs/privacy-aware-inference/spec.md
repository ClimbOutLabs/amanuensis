# Privacy-Aware Inference

## Purpose

Prevent inadvertent disclosure across inference boundaries without restricting informed, intentional disclosure, so Aman remains fully functional for users choosing only private, only external, or mixed inference.

## ADDED Requirements

### Requirement: PRIV-01 — Private by declaration

A newly configured model SHALL be external by default. A user MAY designate a model private through an informed configuration decision. A local endpoint SHALL NOT by itself establish private inference, and Aman SHALL NOT present an undeclared model as private. Private SHALL be shown as the user's declaration, not a verified guarantee. Classification SHALL belong to the model itself. A material change to a model's inference destination SHALL invalidate its previous private designation, and the model SHALL be treated as external until the user makes a new informed designation. Selecting external inference for the main assistant SHALL communicate that the main assistant has access to both General Memory and the Learned Profile.

#### Scenario: Destination changed

- **WHEN** a private model's provider or endpoint materially changes
- **THEN** it is no longer shown or treated as private

### Requirement: PRIV-02 — Conversation privacy

Private status SHALL be established before the first private inference request is dispatched and SHALL NOT be downgraded afterwards. A conversation MAY move from external to private, and SHALL NOT move from private to external. Aman SHALL refuse that move and direct the user to a new conversation.

#### Scenario: Private to external

- **WHEN** an external model is selected in a private conversation
- **THEN** Aman refuses and offers a new conversation

### Requirement: PRIV-03 — Auxiliary inference

PRIV-02 SHALL apply to auxiliary inference using private conversation context, explicitly including subagent and delegation inference, compaction, background memory processing, noticing and profile learning. An ineligible external auxiliary model SHALL NOT process that context. Aman SHALL preserve primary conversation function where possible, SHALL surface each unavailable auxiliary capability, and SHALL NOT fall back silently.

#### Scenario: External compaction

- **WHEN** compaction for a private conversation is external
- **THEN** compaction does not run, the conversation continues, and the user is told

### Requirement: PRIV-04 — Loss of eligibility and reclassification

If a persona's model becomes external, or a private model is reclassified external, affected private conversations SHALL stop inference until an eligible private model is selected. Reclassification SHALL trigger the applicable disclosure safeguards for every affected persona before it takes effect, naming each persona and the context access it holds. This SHALL apply to existing configurations as well as new ones.

#### Scenario: Model reclassified

- **WHEN** a private model used by two personas is reclassified external
- **THEN** both personas are named in the safeguard, and their private conversations pause

### Requirement: PRIV-05 — Persona reconfiguration

Changing a persona from private to external SHALL warn that the external model may receive its own memories, derived facts and knowledge, and any General Memory, Learned Profile or shared-vault access it holds, for current and future contents. Aman SHALL display actual recent examples, retrieved and shown locally only, SHALL state that examples are not exhaustive, and SHALL require explicit confirmation. After confirmation, normal retrieval SHALL proceed without repeated approvals. Existing private conversations SHALL keep PRIV-04 protection.

#### Scenario: No confirmation

- **WHEN** the user does not confirm
- **THEN** the persona stays private

### Requirement: PRIV-06 — Persona model exclusivity

A persona's foreground model SHALL be configured only in persona settings. While a persona is active, conversation-level model selection SHALL NOT override it on any server-side execution path. An unavailable persona model SHALL fail visibly, with no substitution. Auxiliary roles, including the subagent role, SHALL be distinct selections, SHALL NOT be presented as the persona's model, and SHALL each be evaluated under PRIV-03.

#### Scenario: Dropdown changed mid-persona

- **WHEN** the conversation model changes while a persona answers
- **THEN** the persona keeps its configured model

### Requirement: PRIV-07 — Effective destination

Privacy evaluation SHALL apply to the effective inference destination that actually serves a request, after any routing or fallback. Aman SHALL NOT dispatch private context to an ineligible destination and SHALL NOT fall back silently.

#### Scenario: External fallback

- **WHEN** a fallback would serve a private conversation externally
- **THEN** the request is not sent and the user is told

### Requirement: PRIV-08 — Continuity

Existing models, personas, roles, conversations, memories, data and explicit sharing grants SHALL retain their established functionality, status and access. No reconfirmation SHALL be required for unchanged settings, and nothing SHALL be retrospectively deleted, reclassified or restricted. This SHALL NOT preserve previously implicit persona access to General Memory or the Learned Profile, which SPEC persona-context-authorization governs under DEC-16. New defaults and warnings SHALL apply to newly created configurations and subsequent relevant changes: a change to a model's own provider, endpoint or designation, or a change of assignment to a persona or role. Changing an assignment SHALL evaluate the assigned model's existing classification and SHALL NOT alter that classification for any other assignment. Continuity SHALL NOT exempt an established private conversation from PRIV-02, PRIV-03 or PRIV-04.

#### Scenario: Assignment only

- **WHEN** an existing private model is assigned to a new persona
- **THEN** it remains private for every other assignment

### Requirement: PRIV-09 — Past-chat retrieval

Memory access SHALL NOT by itself authorize retrieval of historical conversation content. External inference SHALL NOT retrieve private historical conversation content, including snippets, regardless of memory-sharing permissions, and regardless of whether the conversation was with a persona or with the main assistant. Private inference MAY retrieve private historical conversation content when otherwise authorized under the existing past-chat access rules. Privacy eligibility alone SHALL NOT grant access; both eligibility and access authorization SHALL be required.

#### Scenario: External persona, shared vault

- **WHEN** an external persona with a vault grant searches past chats
- **THEN** no private conversation content is returned
