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

| Artifact                     | Content                                                                                                                                                                                                                                                                                     |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `proposal.md`                | Problem, outcomes, non-goals, owner decisions, applicable authority, risk, permitted scope, accepted residual risks, requirement references and approval identity/revision.                                                                                                                 |
| `specs/<capability>/spec.md` | Native OpenSpec delta and observable scenarios. Stable identifiers. Product behavior, not design.                                                                                                                                                                                           |
| `design.md`                  | Boundary analysis (GOV-16: applicable boundaries, invariants, failure modes, property → check → evidence per guarantee; depth proportional to risk), relevant code and seams, alternatives, design choices/rationale, migration and rollback, expected evidence, risks, affected contracts. |
| `tasks.md`                   | Ordered work units, requirement IDs, dependencies, allowed write scope, verification and stop conditions.                                                                                                                                                                                   |
| `reviews/`                   | Cold review records, stable findings, dispositions and recheck evidence.                                                                                                                                                                                                                    |
| `verification.md`            | Exact candidate, actual check results, requirement coverage, gaps, remaining risk and readiness.                                                                                                                                                                                            |

Do not duplicate the approved SPEC or governing documents in each packet; link them. Mark proposed governing amendments as proposed. Record owner approvals against exact revision/tree or artifact digest. A changed artifact or governing decision invalidates affected approvals; a different candidate requires verification of what changed. Distinguish evidence-only commits from code/spec changes; never certify a different tree without examining the delta.

## 3. Lifecycle and gates

| Stage          | Actor                             | Entry and exit                                                                                                                                                                                  |
| -------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Discover       | Product specialist / investigator | Read authority and relevant legacy evidence. Exit with explicit outcome, conflicts and proposed change.                                                                                         |
| Spec review    | Fresh read-only reviewer(s)       | Pin candidate; validate syntax; check intent, interactions, guarantees and observable properties. Exit with dispositions and explicit owner approval of material intent.                        |
| Design         | Architect                         | Approved change only. Compare minimal alternatives; map impacted surfaces, including the GOV-16 boundary analysis; plan tests, migrations, integration, and recovery.                           |
| Design review  | Fresh reviewer                    | Test design against approved requirements and affected contracts; check feasibility, complexity, negative cases and scope. Approve only under delegated authority; escalate material decisions. |
| Documentation  | Documentation agent               | Impact assessment at design stage for Standard/Critical; in-wave updates when a wave lands described behavior; final reconciliation before Verify closes (GOV-15).                              |
| Release        | Release agent                     | Train evaluation on verified `main`; version recommendation for owner approval; image pin merge when green; draft verification per artifact; owner sign-and-publish handoff (GOV-18).           |
| Build          | Implementation agent              | Approved specification and sufficiently reviewed design/tasks; work only within authorized scope. Test at each independently verifiable checkpoint.                                             |
| Verify         | Fresh implementation reviewer     | Inspect actual diff and execute relevant tests against exact candidate. Independently check every applicable requirement and invariant, including negative paths.                               |
| Accept/archive | Maintainer                        | Required evidence, no unresolved blockers, existing CI and owner decision satisfied. Publish baseline via native OpenSpec lifecycle; retain change rationale and review trail.                  |

Small/standard routes may combine artifacts and stages when permitted by governance, not skip necessary approval or evidence. Critical work uses independent reviews at each material gate. Do not treat validator PASS as product approval. Only the owner/authorized existing policy can accept risk or authorize merge, publication or deployment.

Reserved decisions under GOV-02 stay with the owner at every gate: material product requirements, material architectural decisions, decisions outside delegated authority, and any change to `INVARIANTS.md` or to the tests that verify an invariant. Independent design or implementation review never substitutes for that approval. When a reserved decision is triggered, record the exact owner authorization, its revision, and the decision reference in the proposal or governing decision record before proceeding. Routine reversible engineering tactics inside approved boundaries need no added approval.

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

Use fresh contexts and the same immutable candidate. Standard and Critical changes are reviewed by a parallel panel of three independent reviewers from the outset (GOV-14), each in its own fresh session:

- **Feature** — product intent and SPEC fidelity: observable behavior, scenarios, plain-language copy, non-goals.
- **Horizontal** — cross-cutting guarantees across features and subsystems: trust boundaries, authorization, persistence, concurrency and locking, migration and rollback, public contracts.
- **Vertical** — one end-to-end slice traced through every layer to its durable effects, including failure, retry, resume, and abort paths.

Horizontal and Vertical reviewers independently challenge boundary-analysis completeness before implementation. The coordinator consolidates panel findings preserving dissent; reviews are not a voting system, and any lens's unresolved P1 holds the gate. Rechecks involve only the affected lens(es) on the corrected candidate. Trivial changes need no panel. Review depth otherwise scales with risk: the panel mandatory floor never becomes a reason to widen scope or ceremony on small changes.

For an initial cold review, give each reviewer governing sources and approved owner decision evidence, not the author's narrative or other reviewers' results. For a targeted closure recheck, give the prior finding IDs, the correction diff, and the evidence needed to recheck them, but not the prior verdict as an instruction; the recheck reaches its own verdict and does not replace an initial cold gate when one is still required. Reviewers must not change the candidate; use a qualified read-only environment and separate scratch for permitted checks. One reviewer role can be invoked in different fresh sessions.

Authors and independent reviewers must use different model providers. Choose an approved model explicitly for each run and record it; do not rely on a role's pinned model alone. After any consequential run, verify provider, model, and agent identity from the session export, not from the prompt or the agent's claim. If the export shows a different provider, model, or agent than authorized, treat the run as unqualified and repeat it.

For each consequential candidate, keep a sanitized identity and evidence record linked from the change or pull request. It records the exact candidate revision, the authorized agent and model for the author and for each reviewer, the export-verified agent, provider, and model for each run, the session reference, and the verdict location. Publish no raw transcript, credential, or private data. Absent or mismatched identity evidence invalidates that review gate; the run must be repeated in a qualified session.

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

Execution environment (GOV-17): compile, build, and run resource-intensive tests (full suites, store contracts, multi-package typechecks, SDK/OpenAPI regeneration) on the buildbox at `opc@100.113.87.108` over SSH with the dedicated key `~/.ssh/buildbox-deploy` (kept on the DGX, never copied to the buildbox). One exclusive execution lock covers synchronization, builds, and tests against the same mutable candidate checkout: hold `flock` on a per-candidate lock file on the buildbox for the whole sequence, and never run a second sync, build, or test sequence against that checkout concurrently. Start every sequence with the preflight (`pnpm check:execution-env` on the buildbox) and record its fingerprint output in the verification evidence. At each wave boundary, run changed-scope lint (ESLint on the wave's changed source files) and the new-assertions check (`node scripts/check-new-assertions.mjs --base <base> --head <candidate>`) on the buildbox before calling the wave green. Dispatch the documentation agent (GOV-15) when a wave actually changes documented behavior, and always for the design-stage impact assessment and the final reconciliation on Standard/Critical work. Sync the exact candidate tree — committed revision plus the uncommitted changes being tested — to a fresh candidate folder on the buildbox (e.g. `~/amanuensis-candidate-<topic>`), excluding `node_modules`, `dist`, and caches but including `.git` (some suites shell out to `git ls-files`); the buildbox pnpm store is warm, so `pnpm install --prefer-offline` is fast. Generate SDK types on the buildbox (`pnpm run sdk:types` at the root) before typechecking there. Run one remote sequence at a time in a candidate folder — overlapping rsyncs and test runs in the same folder invalidate results. Run package scripts there and record host plus candidate revision in verification evidence. The DGX host itself is reserved for inference and agent coordination: local execution there is limited to read-only inspection and lightweight commands (git status/log, small greps, file edits, single-file lint/format checks). Reviewer inference runs are unaffected. If the buildbox is unreachable, record that and escalate rather than silently falling back to heavy local runs.

Release lifecycle (GOV-18): the release agent (`.opencode/agents/release.md`) evaluates `main` at the daily checkpoint and cuts a release when user-visible change has landed since the last published release and the exact head is verified green, expedited for install, upgrade, privacy, or data-safety fixes. It recommends the version from commit classification, publishes the images, and merges the machine-generated pin pull request itself when CI is green and the diff touches only `installer/release.json`. The owner approves the tag and signs and publishes from their own machine. The release key never enters CI. `RELEASING.md` is the canonical procedure, including the platform matrix and per-artifact verification.

Readiness record: exact base/candidate, approved spec, actual write scope, requirement-to-evidence mapping, actual commands and outcomes with environment, test limitations, migration/rollback, docs, independent finding dispositions, unresolved risk, owner approval reference. Label static evidence, test-source expectations, executed tests, live verification, CI and acceptance separately. Keep raw sensitive material out of the public repository. Evidence tied to an earlier candidate is not automatically current. Hooks and CI enforce machine-checkable properties; agent verdicts alone do not.

## 7. Qualified invocation

The only qualified static reviewer posture is: a fresh session, explicit agent and model selection, headless and non-interactive execution, no auto-approval, no shell approval, no inherited author conclusions, and provider, model, and agent identity verified from the session export. Interactive execution and auto-approved execution are outside the qualified posture, including use of the `review-spec` adapter in an interactive context. Headless slash commands remain unqualified: a slash string sent through headless run was treated as a plain prompt and did not switch agents, so do not rely on it to create an independent review.

Use explicit invocation for consequential static review, for example `opencode run --standalone --agent spec-reviewer --model <provider/model> "<packet>"`, with no auto-approval flag. The `--standalone` form is required because a separate private server executes the tools; a confined client connected to the normal background service does not confine that service. The standalone server that executes tools must itself run inside the confinement boundary and see the candidate through host-enforced read-only access, with a separate writable scratch folder and no unrelated private data or credentials in scope. Verify at run time that the tool server is inside the boundary, for example from its read-only mount and failed sentinel write probe, and record the mount and bindings used. An existing mechanism that provides this on the current host is Bubblewrap: launch the standalone server inside the mount, bind the candidate read-only, bind only the scratch folder writable, hide the home folder behind a temporary folder, and bind only the OpenCode configuration, cache, and data that the inference server itself needs for the approved model. Those inference bindings stay accessible to the server process, so keep them minimal, never publish them, and do not give the reviewer tools a route to read them beyond inference. Record each binding and its purpose in the run record. The writable OpenCode data and state bindings hold only server session and inference state for that run; the only writable candidate-area folder is the separate scratch folder. Reviewer read, glob, and grep tools are denied outside the candidate directory: a willing probe with the reviewer permissions was denied `external_directory` on a synthetic marker placed in the bound inference data, while its in-candidate control read succeeded. Prefer a dedicated clean OpenCode state for the reviewer when the approved model can use it; otherwise use the minimal bindings above and treat that exposure as a recorded limitation. That profile was proven on a disposable fixture with the tool server inside the same mount: a willing builder's write tool failed on the read-only-bound sentinel, its shell write failed with a read-only file system error, and a scratch write succeeded, with the sentinel hash unchanged. An ordinary worktree or a plain archive copy without such a mount is isolation, not host-enforced read-only access, and must not be described as enforced.

Agent permission declarations are not an operating-system security boundary. The reviewer profile removes write tools and leaves shell in ask mode, which auto-rejects only when nobody can answer in a non-interactive run. Verified unchanged hashes show that a file did not change; they do not by themselves prove the host denied a write. Do not launch a reviewer with live private data, secrets, or unrelated home files accessible.

## 8. Independent validation route

Static review alone does not execute OpenSpec validation or tests, because shell is not approved in the qualified posture. Use reviewer-controlled coordinator execution for those checks:

1. The reviewer selects each check and records the exact command, working folder, candidate revision, synthetic or mock inputs, and what result would count as pass, fail, or inconclusive. The reviewer may request more checks when the returned evidence is not enough.
2. A coordinator acts only as a mechanical executor. The coordinator runs the selected command verbatim against the pinned candidate, with the candidate kept read-only and a separate writable scratch folder, no live data or unrelated credentials, and no external destination beyond the approved inference and check needs.
3. The coordinator returns the complete command, environment and tool versions, start and finish, full output, exit status, scratch effects, and candidate hash before and after. Nothing is summarised away. A check that fails is a failed check; a check that cannot run is blocked; a check whose output cannot decide the question is inconclusive.
4. The reviewer judges the returned evidence and labels each check as directly performed or coordinator-executed. Coordinator execution is never described as direct reviewer execution, and author assertions are not a substitute for the returned output.

Earlier route evidence showed only that a coordinator can return complete output with a passing exit and with a nonzero exit. That is transport evidence, not a failed verification assertion. Claim a qualified verification route only after real positive and negative controls, chosen by the reviewer, have run under this protocol on a pinned candidate and returned the required evidence. If no executor or isolated scratch is available for a required check, mark that gate blocked instead of approving shell access as a workaround. Dedicated architect and implementation-reviewer role files stay deferred only while a named, qualified actor can take each mandatory design and verification gate before that gate is used.

Muse-native skill discovery remains unqualified. The impact-review skill under `.opencode/skills/` is discovered by OpenCode; an agent outside OpenCode must read that file, this workflow, and the role body explicitly. Never assume a skill, role, or `@file` reference loads portably without a fresh qualification for that backend.

## Ownership and escalation

Within an approved stage and envelope, the coordinating agent owns the outcome. It runs routine commands, prepares evidence, dispatches and re-dispatches agents, resolves ordinary technical ambiguity, and corrects review findings without asking the owner to relay anything. One writer owns each file, and review depth stays proportional to risk: settled findings reopen only on new material evidence.

Escalate to the owner only a meaningful product question, a consequential design choice, invariant arbitration, or a GOV-02 reserved decision. Before escalating, read the implementation and the governing authorities so the packet states the real decision, the feasible alternatives, their trade-offs and consequences, and a reasoned recommendation.

Present every escalation in this order (owner expectation, 2026-12-11): start with the product question in plain language a non-technical reader understands on its own. Then current behavior, what is at stake, the alternatives, user-visible consequences, risks, and your recommendation. Put relevant technical details and invariant references afterward as supporting context, never as prerequisites for understanding the question. Do not remove engineering precision; arrange it so the decision is intelligible without reconstructing implementation context. After the owner decides, record the outcome in the canonical decision record or the change proposal, then continue without a second approval for work the decision already covers.

Recording owner decisions is automatic and immediate (GOV-11): in the same session the owner decides, the coordinating agent writes the decision into `openspec/DECISIONS.md` (next DEC number when it has durable effect) and into the active change's owner-decisions record, in the same commit as the work the decision enables. This includes mid-change process directions (reviewer substitution, execution environment, gate waivers): record them in the change's review/verification records with the same promptness. Never leave a consequential decision only in chat, logs, shell output, or a review packet; if a later audit cannot find it in the canonical artifacts, the recording has failed and is corrected before further dependent work.

## Feedback loop for instrumentation

Context files are code that steers agents, so treat each one as a maintained asset at its existing home: global and scoped instructions for mandatory behaviour, agent files for role ownership, skills for reusable reasoning, `engineering/WORKFLOW.md` for lifecycle, hooks and CI for machine checks, and `openspec/DECISIONS.md` for durable decisions.

When an agent fails, name the failure first, then classify its cause: missing knowledge, inadequate instructions, a deficient reasoning framework, weak context discovery, or execution. Correct the one existing primitive that owns the cause, at the smallest scope that covers it. Add no new instruction where a current one already states the rule; fix wording, placement, or discovery instead. Record only durable choices in the decision record. Then watch later runs: the fix counts only when the same class of task stops failing, and stale context that never helps gets tightened or removed at the canonical home.

## 9. Learn from completion

Record risk route, owner interventions/attention, agent runs and cost if available, lead time to verified readiness, review findings by stage, rework, known escapes/rollbacks, and harness/context failures. Mark unknowns honestly. Capture recurring root causes as a proposed update to the canonical owner: global/scoped rule, skill, approved decision, spec, test or harness. Do not create a separate knowledge file for an existing fact. Add new primitives only when their measurable utility warrants their maintenance cost.
