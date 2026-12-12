# Amanuensis — Decisions

Status: Authoritative. Approved by the owner.
This document records choices. It does not restate PRODUCT.md or INVARIANTS.md.
Where a choice depends on them, it cites them by section or number.

## Decided

- DEC-01 Platform relationship, product definition, and core concepts are as stated in PRODUCT.md. They are not restated here.
- DEC-02 Offline mode is no longer a supported product feature.
- DEC-03 Hindsight is entirely superseded.
- DEC-04 Semantic memory retrieval runs locally. The embedding model is a delegated engineering decision.
- DEC-05 Docker is the supported sandbox provider. Hardened sandbox slots are intentional security architecture.
- DEC-06 Prompt Guard is experimental and disabled by default.
- DEC-07 First-party connectors receive preferential treatment because the owner controls their implementation and release lifecycle, within INV-11 to INV-13.
- DEC-08 Web search provider selection is a delegated engineering decision.
- DEC-09 Email must accommodate multiple providers and authentication mechanisms. OAuth must not be the only supported mechanism.
- DEC-10 Derived facts should remain consistent with their source memories following user edits or deletions.
- DEC-11 The dedicated Gmail integration is superseded. The general-purpose built-in Email MCP connector is the sole supported email integration, as specified in the approved Email SPEC at `openspec/specs/email/spec.md`. The legacy Gmail specification in `specs/email-integration.md` is preserved as historical engineering evidence only.
- DEC-12 Demo Mode remains a supported product feature. It will be governed by its own SPEC. Email references the Demo Mode contract without duplicating it.
- DEC-13 Token Factory is retired as a supported inference routing path. It is not a privacy boundary, and no requirement depends on it; any routing or fallback that remains until its removal is evaluated under PRIV-07. Removal is separate reviewed engineering work.
- DEC-14 Existing configurations continue on adoption of a new SPEC: models, personas, roles, conversations, memories, data and explicit sharing grants retain their established functionality, status and access, with no reconfirmation for unchanged settings and nothing retrospectively deleted, reclassified or restricted, except where an approved SPEC expressly provides otherwise.
- DEC-15 Privacy-aware inference, Learned Profile sharing and Persona Context Authorization are as specified in their approved SPECs at `openspec/specs/privacy-aware-inference/spec.md`, `openspec/specs/learned-profile-sharing/spec.md` and `openspec/specs/persona-context-authorization/spec.md`. Model privacy is by user declaration, conversation privacy is one-way, auxiliary inference including subagents is covered, and persona models are exclusive to persona settings.
- DEC-16 Explicit persona context authorization is a security-related exception to DEC-14. Previously implicit persona access to General Memory and the Learned Profile is not grandfathered, for new or existing personas. Each authorization has one authoritative source of truth. Existing persona configurations, memories and other data are preserved, and no data deletion is authorized.
- DEC-17 General cross-persona and topic vault sharing are retained as supported capabilities. Rationale: preserving valuable functionality and user autonomy through explicit authorization, without introducing unnecessary information-flow tracking. Sharing remains explicit, scoped, read-only and revocable, under one authoritative authorization state, with disclosure safeguards for new or expanded grants to external personas. Memory access follows established grants irrespective of the originating conversation's inference classification. Vault grants cover summaries and derived facts, not raw retained exchanges, which follow PRIV-09. Private historical conversation content remains independently protected. Existing explicit sharing grants are preserved under DEC-14; the DEC-16 exception for General Memory and the Learned Profile is unchanged.
- DEC-18 Assistant-initiated past-chat search is restricted to private inference, enforced server-side against the effective inference destination, for the main assistant, personas, subagents, auxiliary inference and unattended execution. External inference has no past-chat search access, including its own historical conversations. General Memory and vault-sharing grants do not override this restriction. Main-assistant conversations are no longer universally accessible to personas. Existing conversations, indexes and memory contents are preserved, and users remain free to intentionally provide historical conversation content to external models. The authenticated user's sidebar search is unaffected. Rationale: persistent memory provides continuity without granting external inference searchable access to the user's historical conversations; the marginal convenience of external past-chat retrieval does not justify its disclosure surface. This is an explicit privacy-related exception to DEC-14.
- DEC-19 Data import never substitutes a model for a persona. Archived persona model names import verbatim; a model that is not on the importing instance stays named, its turns refuse visibly, and reassignment is an explicit safeguarded settings act by the owner. No substitute recipient ever receives persona data by import.
- DEC-20 Rollback and recovery: binary-only rollback over upgraded data is prohibited. Recovery is forward-fix, or restore of a pre-upgrade backup into a fresh instance with protected re-import. When data was created after the upgrade, restoring an older copy would lose the newer data and is prohibited with a plain warning; the only path is forward-fix.
- DEC-21 Nightly tidy of a persona vault binds to that persona's configured model, or to a designated-private rung, and skips visibly when neither is available. There is no external summaries-only rung for persona vaults, and raw or ambiguous legacy entries reach the sorter only for a designated-private model.
- DEC-22 Phone calls guard delivery-derived input: linked reminder or schedule text enters a call only when the schedule is not persona-bound or the call model is designated private; otherwise it is withheld from every model-bound copy while the call still answers. Persona-bound delivery text is never persisted into app-visible history, even when the original call recipient was eligible to hear it.
- DEC-23 The operator-configured screen destination is authorized only for summary-class payloads with current authority and known non-private origin, verified at the send boundary against the host session record. Private information and raw transcripts are never transmitted to the screen. Deliberate relabeling by the owner in their own vault files is intentional disclosure to their own configured destination, outside the accidental-send guarantee.

## Governance

- GOV-01 Every supported feature has an authoritative SPEC that is reconciled against its implementation.
- GOV-02 The owner approves material product requirements, material architectural decisions, any material decision outside delegated authority, and any change to INVARIANTS.md or to the tests that verify an invariant.
- GOV-03 Engineering decisions are delegated only within approved boundaries. Anything outside them returns to the owner under GOV-02.
- GOV-04 Owner-facing SPECs describe observable behavior, not implementation mechanisms.
- GOV-05 A standard SPEC targets 400 words. Above 700 words it receives a non-blocking warning only.
- GOV-06 OpenSpec manages the specification lifecycle.
- GOV-07 A fresh specification agent receives authoritative context and then independently discovers the SPECs that apply to its task.
- GOV-08 Agents surface conflicts and missing decisions. They do not invent product intent.
- GOV-09 Material implementation changes require independent review and verification.
- GOV-10 Engineering agents own outcomes from brief intent through tested, independently reviewed and authorized release within approved boundaries. They execute routine operations, coordinate agents, resolve ordinary technical ambiguity and address review findings without owner relay. The owner decides meaningful product questions, consequential design choices, invariant arbitration and GOV-02 reserved decisions. Before escalating, an agent investigates the implementation and authorities and presents the decision, alternatives, trade-offs and a reasoned recommendation. Agent context artifacts are maintained engineering assets: when an agent fails, classify the cause as missing knowledge, inadequate instructions, a deficient reasoning framework, context discovery or execution, correct the responsible existing primitive, preserve the decision in this record where durable, and judge the correction by later agent behaviour. Do not add instructions where an existing instruction already covers the failure. Owner-approved 2026-12-11.
- GOV-11 Every owner decision is recorded automatically in the same session it is made, in this record when it has durable product or governance effect (next free DEC number) and always in the active change's canonical record (design/proposal owner-decisions section) in the same commit as the work it enables. A decision that exists only in conversation, logs, or review packets is not recorded. The coordinating agent owns the recording; the owner never has to ask for it to be written down. Process choices the owner directs mid-change (reviewer model, execution environment) are recorded in the active change's review/verification records the same way.
- GOV-12 Process improvements are adopted only when they speed up delivery or raise quality at lower total cost. Handbook and method critiques inform judgment; they are not adopted mechanically, and process machinery (templates, preflight suites, certification ladders, dashboards) is not built ahead of the code it would serve. Prefer the cheap embedded form (a rule in AGENTS/WORKFLOW, a half-page sketch in the design) over new infrastructure; defer machinery until a feature demonstrably pays for it. Owner-directed 2026-12-11.
- GOV-13 One spec, one PR. Each approved SPEC lands in its own pull request with its own review, CI, and rollback boundary. Future work must not bundle unrelated specs into one PR; split the branch before opening it.
- GOV-14 Parallel reviewer panel. Standard and Critical changes are reviewed by three independent fresh reviewers working in parallel from the outset — Feature (product intent and SPEC fidelity), Horizontal (cross-cutting guarantees: trust boundaries, authorization, persistence, concurrency, migration, contracts), and Vertical (one end-to-end slice traced through every layer to its durable effects, including failure paths). Horizontal and Vertical reviewers independently challenge boundary-analysis completeness before implementation. The coordinator consolidates findings, preserving dissent; any lens's unresolved P1 holds the gate. Rechecks involve only the affected lens(es). Trivial changes need no panel. Owner-directed 2026-12-11.
- GOV-15 Documentation agent. A dedicated invocable documentation agent (`.opencode/agents/documentation.md`) with documentation-only write scope owns documentation impact assessment and final reconciliation for Standard and Critical changes; intermediate dispatch follows actual documentation impact, not every wave. It covers user, developer, architecture, operational, and release documentation, maintains canonical documents, and removes obsolete guidance. It never modifies code, specifications, approved decisions, or independent verification evidence, and there is no separate documentation approval gate. Owner-directed 2026-12-11.
- GOV-16 Front-loaded boundary analysis. Standard and Critical designs carry a boundary analysis inside `design.md` (no separate artifact), with depth proportional to risk and dimensions chosen per feature rather than copied from a prior change. It identifies applicable boundaries, invariants, and failure modes, and expresses each guarantee as property → check → evidence. Horizontal and Vertical reviewers challenge its completeness before implementation begins. Owner-directed 2026-12-11.
- GOV-17 Deterministic execution safeguards. Builds and resource-intensive tests run under an exclusive execution lock per candidate checkout on the designated execution host, covering synchronization, builds, and tests as one serialized sequence. A preflight (`pnpm check:execution-env`) verifies toolchain and candidate integrity and captures the environment fingerprint for verification evidence. Existing lint and new-assertion checks run at applicable wave boundaries. No additional CI gate for documentation compliance. Owner-directed 2026-12-11.
- GOV-18 Release agent and train. A dedicated release agent (`.opencode/agents/release.md`, invoked per evaluation) owns cutting releases from `main`: it evaluates the verified head on the release train (daily checkpoint; cut when user-visible change has landed since the last published release and `main` is verified green, expedited for install, upgrade, privacy, or data-safety fixes), recommends the version from commit classification for owner approval, publishes the images, and merges the machine-generated image-pin pull request itself once CI is green and the diff touches only `installer/release.json`. The owner keeps approving the tag and signing the release record on their own machine. The release key never enters CI. Every artifact cell the runners support (Windows, Mac, and Linux, each x64 and arm64) is built and smoke-checked natively. Owner-directed 2026-12-12.
- DEC-24 Raw diary recall scope: raw retained exchanges are recalled only by a designated-private recipient within its own vault and its explicitly authorized General Memory. Vault-sharing grants authorize summaries and derived facts only, never raw exchanges. The past-chat search setting governs past-chat search, not diary recall. Private model designation never expands data access authorization. Owner-directed 2026-12-11.
- DEC-25 Single user per instance, regardless of authentication mode. Vault sharing is same-owner only: a grant is effective only when the caller owns the source namespace and the grantee resolves in the caller's scope; cross-user grants are rejected and ambiguous historical entries are preserved but inactive. No cross-user consent flow is introduced, and existing authentication providers are not removed; unsupported multi-user configurations must not be able to bypass ownership boundaries. Owner-directed 2026-12-11.

## Unresolved product decisions

Only the owner can close these. They are product decisions, not verification tasks.

- OPEN-01 Memory encryption and recoverable key management.
- OPEN-03 Equivalence of security guarantees across the supported Docker execution paths.
- OPEN-04 Whether connector trust binds to a validated implementation version.
- OPEN-05 Remaining historical architectural decisions in the original private repository: adopt, reject, or supersede each one.
- OPEN-06 Further ambiguity found during reconciliation is recorded here for the owner. It is not resolved silently.

## Outstanding specification dependencies

These are missing SPECs, not implementation claims. No compliance with them may be claimed until each SPEC is written and approved.

- DEP-01 File Access SPEC: outstanding. The approved Email SPEC (`openspec/specs/email/spec.md`, EMAIL-02 and EMAIL-03) depends on it for file discovery and access across authorized storage locations.
- DEP-02 Demo Mode SPEC: outstanding. Demo Mode remains supported per DEC-12, and the approved Email SPEC references its contract, but no Demo Mode SPEC has been written or approved yet.

## Implementation verification questions

These are evidence questions only. They add no product requirement and create no release blocker by themselves.
A finding is handled under the invariant or SPEC it actually concerns.

- VER-01 Do stored credentials meet INV-06, and does any credential reach a sandbox under INV-07?
- VER-02 Is any product telemetry emitted, under INV-04, and does each external flow match INV-05?
- VER-03 Does export return the user's data completely and in usable form, per PRODUCT.md?
- VER-04 What guarantees does each Docker execution path provide, and can any path bypass INV-08 to INV-10?
- VER-05 Is Prompt Guard off in a fresh install, per DEC-06?
- VER-06 Does semantic retrieval stay local at retrieval time, per DEC-04?
- VER-07 Does the current implementation keep derived facts consistent with their source memories after a user edits or deletes a memory, as DEC-10 requires?
