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
openspec/DECISIONS.md as approved at this revision (its decided list
ends at DEC-12), and the approved Email SPEC as the structural
example. Decisions DEC-13 to DEC-18 named in this proposal are
owner-approved amendments pending promotion, not yet authority.
Existing implementation
and historical specs/ documents are evidence, not authority.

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
- Restrict assistant-initiated past-chat search to private inference
  only, enforced server-side against the effective destination for
  the main assistant, personas, subagents, auxiliary inference and
  unattended execution. External inference gets no past-chat search,
  including its own history. Main-assistant conversations are no
  longer universally accessible to personas. The user's sidebar
  search is unaffected.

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

Owner-approved 2026-12-11 (see Owner decisions recorded). These
amendments are proposed here and are NOT yet applied to the
authoritative documents by this change; they are applied on promotion.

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

Status: DEC-13 to DEC-18 are owner-approved amendments in this change (2026-12-11, OD-1). They are not yet recorded in `openspec/DECISIONS.md` at this revision; they are applied on promotion. DEC-13 and DEC-14 were drafted here from the traceability below and approved as drafted. If approved, add DEC-13 to DEC-18:

```markdown
- DEC-13 Token Factory is retired as a supported inference routing path. It is not a privacy boundary, and no requirement depends on it; any routing or fallback that remains until its removal is evaluated under PRIV-07. Removal is separate reviewed engineering work.
- DEC-14 Existing configurations continue on adoption of a new SPEC: models, personas, roles, conversations, memories, data and explicit sharing grants retain their established functionality, status and access, with no reconfirmation for unchanged settings and nothing retrospectively deleted, reclassified or restricted, except where an approved SPEC expressly provides otherwise.
- DEC-15 Privacy-aware inference, Learned Profile sharing and Persona Context Authorization are as specified in their proposed SPECs. Model privacy is by user declaration, conversation privacy is one-way, auxiliary inference including subagents is covered, and persona models are exclusive to persona settings.
- DEC-16 Explicit persona context authorization is a security-related exception to DEC-14. Previously implicit persona access to General Memory and the Learned Profile is not grandfathered, for new or existing personas. Each authorization has one authoritative source of truth. Existing persona configurations, memories and other data are preserved, and no data deletion is authorized.
- DEC-17 General cross-persona and topic vault sharing are retained as supported capabilities. Rationale: preserving valuable functionality and user autonomy through explicit authorization, without introducing unnecessary information-flow tracking. Sharing remains explicit, scoped, read-only and revocable, under one authoritative authorization state, with disclosure safeguards for new or expanded grants to external personas. Memory access follows established grants irrespective of the originating conversation's inference classification. Vault grants cover summaries and derived facts, not raw retained exchanges, which follow PRIV-09. Private historical conversation content remains independently protected. Existing explicit sharing grants are preserved under DEC-14; the DEC-16 exception for General Memory and the Learned Profile is unchanged.
- DEC-18 Assistant-initiated past-chat search is restricted to private inference, enforced server-side against the effective inference destination, for the main assistant, personas, subagents, auxiliary inference and unattended execution. External inference has no past-chat search access, including its own historical conversations. General Memory and vault-sharing grants do not override this restriction. Main-assistant conversations are no longer universally accessible to personas. Existing conversations, indexes and memory contents are preserved, and users remain free to intentionally provide historical conversation content to external models. The authenticated user's sidebar search is unaffected. Rationale: persistent memory provides continuity without granting external inference searchable access to the user's historical conversations; the marginal convenience of external past-chat retrieval does not justify its disclosure surface. This is an explicit privacy-related exception to DEC-14.
```

No INVARIANTS.md amendment is proposed. SPEC grants should be
designated scoped and revocable under INV-15 on approval.

## Traceability

| Owner decision                                                                                                                       | Requirements                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| Privacy-aware delegation intent, rounds 1-3                                                                                          | PRIV-01 to PRIV-09, LP-01 to LP-05, CTX-01 to CTX-06                                                               |
| External by default, private by declaration, local endpoint is not private inference                                                 | PRIV-01                                                                                                            |
| One-way conversation privacy, no downgrade, no silent fallback                                                                       | PRIV-02, PRIV-04, PRIV-07                                                                                          |
| Auxiliary coverage including subagents                                                                                               | PRIV-03, PRIV-06                                                                                                   |
| Persona model exclusive to persona settings (verified round 4)                                                                       | PRIV-06                                                                                                            |
| Learned Profile asymmetry                                                                                                            | LP-01, LP-02, LP-03                                                                                                |
| DEC-13 Token Factory retirement                                                                                                      | No requirement names it; PRIV-07 covers any routing or fallback generally. Removal is a separate engineering item. |
| DEC-14 Configuration continuity                                                                                                      | PRIV-08, LP-05, CTX-06                                                                                             |
| DEC-16 Context authorization exception                                                                                               | CTX-01 to CTX-05, LP-05, PRIV-08                                                                                   |
| DEC-17 Vault sharing retained                                                                                                        | CTX-05, CTX-06                                                                                                     |
| DEC-18 Past-chat search restricted to private inference (supersedes earlier PRIV-09 policy)                                          | PRIV-09                                                                                                            |
| Material destination change invalidates designation; reclassification safeguards; main-assistant external warning; revocation limits | PRIV-01, PRIV-04, PRIV-05, CTX-04                                                                                  |

## Accepted trade-offs and residual risks

- Private conversations pause when no eligible private model exists,
  rather than degrading silently. Accepted for non-downgradeability.
- Specification A is 1,321 words at this revision. A GOV-04 and
  GOV-05 conciseness review brought it from 1,171 to 970 words:
  repetition between PRIV-03 and PRIV-07, duplicated governing
  definitions, and verbose scenarios were removed, and no
  requirement, guarantee, trade-off or scenario outcome was removed.
  Routine clarifications since then added observable scenarios and
  exception wording, and owner decisions OD-1 to OD-4 added legacy
  start state, recipient scope and transition trigger, bringing it
  to 1,321. It still exceeds the 400-word target and the 700-word
  warning threshold. Persona Context Authorization is 883 words
  and exceeds the same threshold
  for the same reason: six interlocking requirements share one
  authoritative authorization state, and each requires its own
  observable scenario. The remaining length is essential complexity:
  nine independently testable guarantees share one set of
  classification definitions and one enforcement rule, and each
  requires its own observable scenario. Splitting, for example
  past-chat retrieval, would duplicate those definitions and the
  effective-destination rule across two SPECs and would separate
  interlocking guarantees, so it was rejected as a word-count
  exercise rather than a product boundary.
- Private classification is a user declaration, not a verified
  guarantee. A misdeclared model is trusted as declared; the product
  states this honestly.
- A confirmed sharing grant covers current and future contents
  without per-memory classification or provenance tracking. Material
  learned later flows under an earlier decision. Accepted under
  DEC-17 to preserve user autonomy without information-flow tracking.
- Vault grants exclude raw retained exchanges (OD-5), so granted
  continuity carries summaries and derived facts only; verbatim
  continuity remains past-chat scope under PRIV-09. Accepted so the
  memory path cannot bypass DEC-18.
- Revocation stops future access but cannot retract disclosures
  already made to an external provider. This is communicated at
  revocation without adding friction.
- Personas lose automatic General Memory and LP access. Existing
  personas must complete a one-time authorization; until then their
  inference fails. Accepted as the DEC-16 security exception.
- Warning examples are illustrative, not exhaustive. A user may
  authorize without seeing every affected item.
- External inference loses assistant-initiated past-chat search,
  including over its own historical conversations, and private
  personas lose universal access to main-assistant conversations.
  Accepted under DEC-18: persistent memory provides continuity
  without searchable external access to historical conversations.
  Indexes and contents are preserved, so the loss is of access,
  not of data.

## Owner decisions recorded 2026-12-11

Decided by the owner for this change, on implementation evidence recorded in the session. Each resolution is implemented in the delta specs named; approval of the exact revised candidate and promotion follow under GOV-02.

- OD-1 Decision record and legacy start state: DEC-13 to DEC-18 approved as drafted (DEC-17 amended for OD-5). Existing undeclared models are external until designated private; no existing conversation is retroactively private; existing personas start General Memory and Learned Profile decisions unconfigured; all data and explicit grants preserved. Implemented in PRIV-01, PRIV-08, CTX-02, LP-05.
- OD-2 Effective recipient scope: actor-bound scope at the effective destination. Persona-owned context goes only to the persona's foreground model and distinct auxiliary roles; granted context only under a recorded grant whose safeguards match the destination; a material destination change invalidates a prior external confirmation; unattended persona-bound runs inherit the persona gate and model, and unattended roles without a persona act within main-assistant scope with no persona-owned or granted context. Implemented in PRIV-07 (with PRIV-03, PRIV-05, CTX-03, CTX-06).
- OD-3 Privacy transition trigger: private status binds before first dispatch when a private persona is resolved or a designated private model selected, whichever is first, so pre-turn auxiliary calls are private-context calls. Before persona identity and persona-context-authorization resolve, no inference call receives conversation, persona or granted context, deterministic resolution and local-only processing excepted. Implemented in PRIV-02.
- OD-4 Past-chat authorization: the main assistant searches only main-assistant history; a private persona searches its own turns, vault-granted personas' turns, and main-assistant history only under a General Memory grant; scope applies per message; delivery only to the eligible private recipient, with no private helper acting as intermediary to an external recipient. Implemented in PRIV-09.
- OD-5 Raw retained exchanges: vault grants cover summaries and derived facts, not raw retained exchanges, which follow PRIV-09 eligibility and scope regardless of vault grants. Implemented in CTX-06; DEC-17 below carries the same clause.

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
