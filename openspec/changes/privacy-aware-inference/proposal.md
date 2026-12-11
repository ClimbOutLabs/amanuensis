# Proposal

## Why

Aman lets different personas use different models, including remote
providers. Today a persona automatically reads the main assistant's
memory vault and the Learned Profile, a persona switch carries the
shared conversation history to whatever model answers next, auxiliary
models can process conversation context without any privacy check, and
past-chat search can return private conversation content to an external
persona. Users gain frontier-model intelligence only by accepting
implicit disclosure across inference boundaries.

This change prevents inadvertent disclosure without restricting
informed, intentional disclosure. Local-first is an architectural
capability, not a restriction imposed on the user: Aman remains fully
functional for users who choose exclusively private inference,
exclusively external inference, or a combination. External does not
mean public.

Authoritative context: openspec/PRODUCT.md, openspec/INVARIANTS.md
(INV-01, INV-02, INV-05, INV-09, INV-10, INV-14, INV-15),
openspec/DECISIONS.md (DEC-13, DEC-14, DEC-16, DEC-17 as approved),
and the approved Email SPEC as the structural example. Existing
implementation and historical specs/ documents are evidence, not
authority.

## What Changes

- Introduce model privacy classification by explicit user declaration.
  All models are external by default; a local endpoint does not
  establish private inference.
- Introduce one-way conversation privacy: external to private is
  permitted, private to external inside an existing conversation is
  prohibited, and private status cannot be downgraded.
- Apply privacy enforcement to auxiliary inference, including
  subagent and delegation inference, compaction, background memory
  processing, noticing and profile learning.
- Preserve persona model exclusivity: a persona's model is configured
  only in persona settings and cannot be overridden by conversation
  model selection on any server-side execution path.
- Evaluate the effective inference destination after any routing or
  fallback. No silent external fallback.
- Rename the shared vault to General Memory. It remains the main
  assistant's memory vault. Personas receive no automatic access.
- Require explicit per-persona authorization for General Memory and
  the Learned Profile, with an unconfigured, denied or granted state
  per source and a mandatory gate that fails persona inference before
  any context is transmitted when either decision is unconfigured.
- Retain general cross-persona and topic vault sharing as a supported,
  explicit, scoped, read-only and revocable capability, under the same
  authoritative authorization state as persona configuration cards.
- Reconcile past-chat retrieval with one-way conversation privacy:
  external inference never retrieves private historical conversation
  content, regardless of memory-sharing permissions.

## Capabilities

### New Capabilities

- `privacy-aware-inference`: model classification, conversation
  privacy, auxiliary inference, persona model exclusivity, effective
  destination, continuity and past-chat retrieval.
- `learned-profile-sharing`: asymmetric Learned Profile access. The
  main assistant always has access and is the only maintainer;
  personas never contribute and read only by explicit grant.
- `persona-context-authorization`: explicit per-persona decisions for
  General Memory and Learned Profile access, the mandatory
  configuration gate, one authoritative authorization state, and
  retained vault sharing.

### Modified Capabilities

None. No approved SPEC exists for these capabilities. The approved
Email SPEC is unchanged.

## Proposed governing document amendments

Pending final owner approval. These amendments are proposed here and
are NOT applied to the authoritative documents by this change.

### PRODUCT.md

Replace the Persona bullet and add after Model role:

```markdown
- Persona: a separation of persistent memory and knowledge for one aspect of the user's life.
  Conversation history remains shared when the user switches personas, except that a private conversation never moves to external inference.
- Agent: a model instance that works under defined responsibilities and constraints.
- Model role: the assignment of a model to one system function.
- Private model: a model the user has explicitly designated as private. The designation is the user's declaration, not a verified guarantee. A local endpoint alone does not establish private inference.
- External model: any model not designated private. Information a user intentionally makes available to external inference is not thereby public.
- Private conversation: a conversation whose privacy was established before its first private inference request. It cannot later be downgraded.
- Learned Profile: the main assistant's accumulated understanding of the user. The main assistant maintains it. Personas never contribute to it and receive it only by explicit grant.
- General Memory: the main assistant's memory vault. A persona receives access only by explicit user decision, never automatically.
- Vault sharing: an explicit, scoped, read-only and revocable grant for one persona to read another vault, including topic vaults.
```

### DECISIONS.md

DEC-13 (Token Factory retirement) and DEC-14 (configuration
continuity) are approved. Add DEC-15, DEC-16 and DEC-17:

```markdown
- DEC-15 Privacy-aware inference, Learned Profile sharing and Persona Context Authorization are as specified in their proposed SPECs. Model privacy is by user declaration, conversation privacy is one-way, auxiliary inference including subagents is covered, persona models are exclusive to persona settings, and past-chat retrieval requires both privacy eligibility and access authorization.
- DEC-16 Explicit persona context authorization is a security-related exception to DEC-14. Previously implicit persona access to General Memory and the Learned Profile is not grandfathered, for new or existing personas. Each authorization has one authoritative source of truth. Existing persona configurations, memories and other data are preserved, and no data deletion is authorized.
- DEC-17 General cross-persona and topic vault sharing are retained as supported capabilities. Rationale: preserving valuable functionality and user autonomy through explicit authorization, without introducing unnecessary information-flow tracking. Sharing remains explicit, scoped, read-only and revocable, under one authoritative authorization state, with disclosure safeguards for new or expanded grants to external personas. Memory access follows established grants irrespective of the originating conversation's inference classification. Private historical conversation content remains independently protected. Existing explicit sharing grants are preserved under DEC-14; the DEC-16 exception for General Memory and the Learned Profile is unchanged.
```

No INVARIANTS.md amendment is proposed. SPEC grants should be
designated scoped and revocable under INV-15 on approval.

## Traceability

| Owner decision | Requirements |
|---|---|
| Privacy-aware delegation intent, rounds 1-3 | PRIV-01 to PRIV-09, LP-01 to LP-05, CTX-01 to CTX-06 |
| External by default, private by declaration, local endpoint is not private inference | PRIV-01 |
| One-way conversation privacy, no downgrade, no silent fallback | PRIV-02, PRIV-04, PRIV-07 |
| Auxiliary coverage including subagents | PRIV-03, PRIV-06 |
| Persona model exclusive to persona settings (verified round 4) | PRIV-06 |
| Learned Profile asymmetry | LP-01, LP-02, LP-03 |
| DEC-13 Token Factory retirement | No requirement names it; PRIV-07 covers any routing or fallback generally. Removal is a separate engineering item. |
| DEC-14 Configuration continuity | PRIV-08, LP-05, CTX-06 |
| DEC-16 Context authorization exception | CTX-01 to CTX-05, LP-05, PRIV-08 |
| DEC-17 Vault sharing retained | CTX-05, CTX-06 |
| Past-chat reconciliation | PRIV-09 |
| Material destination change invalidates designation; reclassification safeguards; main-assistant external warning; revocation limits | PRIV-01, PRIV-04, PRIV-05, CTX-04 |

## Accepted trade-offs and residual risks

- Private conversations pause when no eligible private model exists,
  rather than degrading silently. Accepted for non-downgradeability.
- Specification A exceeds the GOV-05 400-word target. The warning is
  non-blocking. Splitting it further would separate interlocking
  guarantees.
- Private classification is a user declaration, not a verified
  guarantee. A misdeclared model is trusted as declared; the product
  states this honestly.
- A confirmed sharing grant covers current and future contents
  without per-memory classification or provenance tracking. Material
  learned later flows under an earlier decision. Accepted under
  DEC-17 to preserve user autonomy without information-flow tracking.
- Revocation stops future access but cannot retract disclosures
  already made to an external provider. This is communicated at
  revocation without adding friction.
- Personas lose automatic General Memory and LP access. Existing
  personas must complete a one-time authorization; until then their
  inference fails. Accepted as the DEC-16 security exception.
- Warning examples are illustrative, not exhaustive. A user may
  authorize without seeing every affected item.

## Impact

This is a specification-only change. No production code, technical
design or implementation is authorized by this proposal. On final
owner approval, implementation, the Token Factory removal under
DEC-13, and reconciliation under GOV-01 and GOV-09 require separate
reviewed work. Adversarial review should attack: any persona
execution surface reaching inference without the CTX-03 gate; any
configuration surface writing sharing state without CTX-05
safeguards; a private designation surviving a material destination
change; any auxiliary path inheriting a foreground model; private
historical content leaking through past-chat search; and revocation
leaving derived copies readable.
