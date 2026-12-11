# Engineering workflow

This is the execution protocol, not product authority. Read root and applicable scoped `AGENTS.md`. Discover approved product documents and relevant OpenSpec specifications; surface conflicts under existing governance. Apply this workflow proportionately. Do not turn an unapproved proposal into permission to implement it.

## 1. Start and classify

Establish repository, worktree, base and candidate SHA, dirty status, change ID, and authorized stage. Identify the intended outcome, existing approved requirements, applicable invariants and non-goals. Classify by highest risk:

- **Small:** truly trivial or bounded reversible maintenance with no changed product behavior, trust boundary, data or public contract. Targeted diff/checks and normal PR rules; use an approved spec where required.
- **Standard:** nontrivial feature, bug fix or refactor inside known boundaries. Approved spec/change, impact assessment, scoped plan, independent review and evidence.
- **Critical:** privacy, authorization, external data flow, credential handling, sandbox, persistent data, recovery, high-impact migration, cross-subsystem contract or uncertain blast radius. Full specification, design and implementation assurance, with negative/contract/migration tests as applicable and explicit owner approval of material product/risk decisions.

Never downgrade to avoid review. Existing product governance and CI gates remain binding. If intent or authority is missing, investigate read-only; do not start implementation. Load the impact-review skill whenever the task crosses protected data, persistence, runtime, configuration, or feature boundaries.

## 2. Canonical change record

Use the native OpenSpec change directory; do not maintain a second task registry. For a material mission, record these fields in the existing artifacts, not necessarily as new files for every task:

| Artifact | Content |
|---|---|
| `proposal.md` | Problem, outcomes, non-goals, owner decisions, applicable authority, risk, permitted scope, accepted residual risks, requirement references and approval identity/revision. |
| `specs/<capability>/spec.md` | Native OpenSpec delta and observable scenarios. Stable identifiers. Product behavior, not design. |
| `design.md` | Relevant code and seams, alternatives, design choices/rationale, migration and rollback, expected evidence, risks, affected contracts. |
| `tasks.md` | Ordered work units, requirement IDs, dependencies, allowed write scope, verification and stop conditions. |
| `reviews/` | Cold review records, stable findings, dispositions and recheck evidence. |
| `verification.md` | Exact candidate, actual check results, requirement coverage, gaps, remaining risk and readiness. |

Do not duplicate the approved SPEC or governing documents in each packet; link them. Mark proposed governing amendments as proposed. Record owner approvals against exact revision/tree or artifact digest. A changed artifact or governing decision invalidates affected approvals; a different candidate requires verification of what changed. Distinguish evidence-only commits from code/spec changes; never certify a different tree without examining the delta.

## 3. Lifecycle and gates

| Stage | Actor | Entry and exit |
|---|---|---|
| Discover | Product specialist / investigator | Read authority and relevant legacy evidence. Exit with explicit outcome, conflicts and proposed change. |
| Spec review | Fresh read-only reviewer(s) | Pin candidate; validate syntax; check intent, interactions, guarantees and observable properties. Exit with dispositions and explicit owner approval of material intent. |
| Design | Architect | Approved change only. Compare minimal alternatives; map impacted surfaces; plan tests, migrations, integration, and recovery. |
| Design review | Fresh reviewer | Test design against approved requirements and affected contracts; check feasibility, complexity, negative cases and scope. Approve only under delegated authority; escalate material decisions. |
| Build | Implementation agent | Approved specification and sufficiently reviewed design/tasks; work only within authorized scope. Test at each independently verifiable checkpoint. |
| Verify | Fresh implementation reviewer | Inspect actual diff and execute relevant tests against exact candidate. Independently check every applicable requirement and invariant, including negative paths. |
| Accept/archive | Maintainer | Required evidence, no unresolved blockers, existing CI and owner decision satisfied. Publish baseline via native OpenSpec lifecycle; retain change rationale and review trail. |

Small/standard routes may combine artifacts and stages when permitted by governance, not skip necessary approval or evidence. Critical work uses independent reviews at each material gate. Do not treat validator PASS as product approval. Only the owner/authorized existing policy can accept risk or authorize merge, publication or deployment.

## 4. Work packets and consultation

A task handoff must be executable without the prior conversation. Include:

```text
Repository / worktree / base SHA / candidate SHA:
Change ID / stage / risk route:
Authorized outcome and requirement IDs:
Relevant governing docs and scoped instructions:
Write scope / allowed operations / non-goals:
Dependencies, assumptions and evidence pointers:
Already completed / actual verification / limitations:
Stop and escalate if:
Deliverable and next gate:
```

If an unresolved choice changes intent, trust, public interface, compatibility, migration, data or material risk/cost, return a consultation packet: decision needed, evidence, feasible options, risks/trade-offs, recommendation, consequences of no action. Record the authorized resolution and revision in the proposal or governing decision log as appropriate. Do not improvise owner intent. Routine reversible implementation tactics inside the envelope are delegated.

## 5. Independent reviews

Use a fresh context and same immutable candidate. Give reviewers governing sources and approved owner decision evidence, not the author's narrative or previous reviewers' results. Separate product intent, interaction/security, and engineering/evidence lenses when risk warrants. Reviewers must not change the candidate; use a qualified read-only environment and separate scratch for permitted checks. One reviewer role can be invoked in different fresh sessions. Multiple reviews are not a voting system.

Authors and independent reviewers must use different model providers. Choose an approved model explicitly for each run and record it; do not rely on a role's pinned model alone. After any consequential run, verify provider, model, and agent identity from the session export, not from the prompt or the agent's claim. If the export shows a different provider, model, or agent than authorized, treat the run as unqualified and repeat it.

Return:

```text
Candidate and sources verified:
Lens / scope / methods:
Finding ID | severity | requirement/invariant | file/line | evidence | consequence | minimum correction or decision
Accepted trade-offs (with decision reference):
Checks executed / results:
Unverified claims or gaps:
Verdict: PASS / HOLD / BLOCKED
```

Severity: P0 immediate severe risk/data loss; P1 material guarantee, security, migration or correctness violation; P2 important ambiguity, gap or regression; P3 nonblocking improvement. Severity is grounded in consequence. A HOLD has actionable findings. BLOCKED means required evidence/environment is unavailable. PASS means no unresolved blocking findings within the reviewed scope, not that all implementation is proven. Distinguish proposals from findings. Authors may respond; independent reviewer rechecks the correction. After two rounds without convergence, diagnose the cause and escalate instead of looping indefinitely.

## 6. Build and verify

One active writer per file; serialize overlapping contract changes. Use isolated worktrees with no unrelated user data. A worktree is isolation, not read-only enforcement; pair it with host-enforced read-only access when a reviewer must not write. Record actual base and merge target; reassess after rebase/conflict resolution. Use package scripts and existing test layout. Keep shared backend contracts and generated schemas synchronized per scoped rules. Use synthetic data and mock external destinations. Run targeted tests after each wave, existing full/applicable CI at integration, and preserve rollback paths. No silent test skips or weakening tests to make them pass. Do not change unrelated code, safety rules or production environment.

Readiness record: exact base/candidate, approved spec, actual write scope, requirement-to-evidence mapping, actual commands and outcomes with environment, test limitations, migration/rollback, docs, independent finding dispositions, unresolved risk, owner approval reference. Label static evidence, test-source expectations, executed tests, live verification, CI and acceptance separately. Keep raw sensitive material out of the public repository. Evidence tied to an earlier candidate is not automatically current. Hooks and CI enforce machine-checkable properties; agent verdicts alone do not.

## 7. Qualified invocation

OpenCode root and scoped instructions, role selection, skills, and edit-denial were qualified in Phase 0 on a disposable synthetic fixture. Use explicit agent invocation for consequential work, for example `opencode run --standalone --agent spec-reviewer --model <provider/model> "<packet>"`, in a fresh session. Headless slash commands remain unqualified: a slash string sent through headless run was treated as a plain prompt and did not switch agents, so do not rely on it to create an independent review. The `review-spec` command file is a thin interactive adapter only; launch it in a fresh interactive context.

Agent permission declarations are not an operating-system security boundary. The reviewer profile removes write tools and leaves shell in ask mode, which auto-rejects in non-interactive runs, but only host-enforced read-only storage, credentials withheld from the session, and verified unchanged hashes prove a reviewer did not write. Do not launch a reviewer with live private data, secrets, or unrelated home files accessible.

Muse-native skill discovery remains unqualified. The impact-review skill under `.opencode/skills/` is discovered by OpenCode; an agent outside OpenCode must read that file, this workflow, and the role body explicitly. Never assume a skill, role, or `@file` reference loads portably without a fresh qualification for that backend.

## 8. Learn from completion

Record risk route, owner interventions/attention, agent runs and cost if available, lead time to verified readiness, review findings by stage, rework, known escapes/rollbacks, and harness/context failures. Mark unknowns honestly. Capture recurring root causes as a proposed update to the canonical owner: global/scoped rule, skill, approved decision, spec, test or harness. Do not create a separate knowledge file for an existing fact. Add new primitives only when their measurable utility warrants their maintenance cost.
