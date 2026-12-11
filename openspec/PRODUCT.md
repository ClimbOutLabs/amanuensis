# Amanuensis — Product

Status: Authoritative. Approved by the owner.
Binding rules live in INVARIANTS.md. Choices and open items live in DECISIONS.md.
This document repeats neither.

## Product

Amanuensis, called Aman, is a local-first personal chief of staff for household users.
Local-first means the user's primary data and control reside on the user's own system.
It helps the user manage daily life, communications, and follow-through.

## Platform relationship

Aman is built on the inherited TrueForge platform.
TrueForge enables Aman. It is not an independently supported product.
Its roadmap does not govern Aman, and an inherited capability is not a product commitment.
Such a capability may remain unsupported unless it creates material risk or maintenance cost.

## Core concepts

These definitions have their only home here.

- Memory: a historical record of a conversation, stored as a summary or as the raw conversation, as the user prefers.
  Only the user may edit or delete an existing memory.
- Fact: derived knowledge about an entity, derived from memories.
  Aman may create and maintain facts. No other fact source is approved.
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

## Product commitment

Complete user data export is essential.
Feature-specific authorization policy belongs in that feature's SPEC and is not stated here.
