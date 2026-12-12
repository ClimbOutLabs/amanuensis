---
name: impact-review
description: Review compositional effects when an Aman change touches trust boundaries, inference destinations, authorization, persona context, persistent data, runtime lifecycle, configuration, public contracts, or multiple subsystems.
---

# Impact review

Use with the relevant approved product documents, scoped instructions and change. This skill is a reasoning method, not an independent source of product authority. OpenCode discovers this skill; an agent outside OpenCode must read this file explicitly, because Muse-native skill discovery remains unqualified.

1. **Find the owning contract.** What user-visible behavior, invariant, data/authority or lifecycle boundary is changing? Discover applicable approved specs, decisions, legacy evidence and source implementations. Record exact revision. Distinguish intent from actual behavior.
2. **Trace one step outward, then follow material edges.** Identify producers, consumers, stores, caches, queues, indexes, auxiliary roles and tools. For each edge, ask which principal, context, destination and policy applies. Inspect alternate entry points rather than just the visible UI. Stop at a demonstrated boundary; do not inventory unrelated code for its own sake.
3. **Challenge compositions.** Could two individually permitted operations violate a guarantee together? Can a shared store, summarizer, fallback, export/import, background job, delegated tool, search index or derived copy bypass the direct path? Consider defaults, configuration changes, revocation, queued/cached work, restart, migration, retry and failures where relevant. Separate first-order impact from higher-order effects.
4. **Check authority and continuity.** Has the user actually granted the relevant scope? Does a previous decision survive changed destination or state? Is grandfathering explicit? Are accepted residual risks different from unintentional leaks? Do not reinterpret settled trade-offs as defects just because a stricter policy exists. Identify material ambiguity for owner decision.
5. **Demand observable evidence.** Identify negative/adversarial tests with synthetic markers and mock endpoints, valid authorized behavior, configuration transition/migration cases, backend parity and failure recovery as relevant. Assert forbidden effects do not occur, not merely that an interface hides an action. Distinguish inspection from executed verification.
6. **Bound the change.** Compare reuse, simplification, removal and new mechanisms. Choose the smallest change compatible with intent; separate unrelated improvements. Return facts and questions with evidence and proposed verification, not a blanket refactor.

Output: a compact impact table (`source → consumer/destination | authority | failure mode | requirement/evidence | check`) plus blocking issues and decision-ready questions. If no material cross-feature impact is found, state scope inspected and limitations. Update this skill only after a demonstrated recurring discovery failure; product-specific rules stay in their owning SPECs.
