# Design: three-SPEC reconciliation

## Boundary analysis (GOV-16)

Dimensions are feature-dependent; this reconciliation touches authorization,
persistence, and multi-user boundaries, so the matrix concentrates there.

| Boundary                | Guarantee (property)                                                                                                                                                                                         | Check                                                                                                                                                                                             | Evidence pointer                                                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| LP learning             | Persona-turn input never updates the Learned Profile, including delayed/background processing (LP-02)                                                                                                        | Code trace of every `profileLearningForTurn` caller + delayed drain snapshot; existing profileLearning suites                                                                                     | `src/runtime/profileLearning.ts`, `src/apis/turns.ts` call sites                                                                  |
| LP read                 | Only the main assistant (always) and granted personas read LP; read-only; one authoritative decision (LP-01/03, CTX-05)                                                                                      | Trace render flag through resolver + per-iteration refresh; confirm no surface keeps a separate LP grant                                                                                          | `src/runtime/PersonalizationTurnResourceResolver.ts`, `src/personalization/profile.ts`                                            |
| LP disclosure           | External grant/re-enable shows actual examples first (LP-04)                                                                                                                                                 | API + UI trace of the same disclosure path as General Memory                                                                                                                                      | `src/apis/personas.ts`, PersonaSettings card                                                                                      |
| GM access               | Personas reach General Memory only via recorded CTX grant — never via another surface (CTX-01/05)                                                                                                            | Trace every path that can add the tenant namespace to a persona's read plan, incl. sharing-file namespaces                                                                                        | `vaultReadNamespaces`, `memoryReadPlanForActor`                                                                                   |
| Vault sharing ownership | A grant is effective only when the namespace owner and the grantee are established under the caller's authority; cross-user grants need the namespace owner's consent, not the grantee's (CTX-05/06, INV-02) | Probe sharing PUT with: grantee owned by another user, namespace owned by another user, `default` namespace as a grantee entry, main-assistant key entries; trace recall-side consumption of each | `src/apis/memoryVault.ts` PUT, `markdownMemoryFiles.ts` sharing read/write + `vaultReadNamespaces`, boot `stampLegacyVaultGrants` |
| Grant validity          | Stamped grants dispatch only to the confirmed destination; unstamped legacy grants are continuity on the home instance and withheld after restore (CTX-06, DR-08)                                            | Trace stamp write/read/delete on every writer (PUT sharing, boot, import)                                                                                                                         | `privacyPolicy.ts`, import restore path                                                                                           |
| Revocation              | Revoked GM/LP/sharing authority is withheld at next retrieval and next dispatch, including queued/resumed work (CTX-04)                                                                                      | Trace per-iteration revalidation (memory + LP) and gate re-reads on schedule/resume paths                                                                                                         | `memoryCapability.ts`, `turnInternalSources.ts`                                                                                   |
| Private-to-shared       | Summaries from private conversations follow grants; raw exchanges never cross to external recipients under any grant (CTX-06, PRIV-09)                                                                       | Trace kind classification + raw filtering in recall/loadPages for owner, granted-persona, and main scopes                                                                                         | `classifyEntryKind`, recall filtering, `vaultReadNamespaces`                                                                      |

## Method

1. Coordinator traces each requirement to code and records candidate findings in
   `tasks.md` as questions, not conclusions.
2. Parallel panel (GOV-14): Feature, Horizontal, Vertical reviewers independently
   challenge the trace and the boundary completeness on the same pinned candidate.
   The cross-user sharing seam above is a named probe area for all three lenses.
3. Confirmed gaps only: fix with regression tests, or record as product decisions for
   the owner when the gap is a semantics choice (e.g. who may grant cross-user access).
4. Documentation agent: impact assessment up front, reconciliation at close.
5. Verification record with requirement-to-evidence map for any fixes.

## Non-goals

No automatic model selection. No reopening of settled forks or DEC-13…23 without new
evidence. No new machinery (GOV-12): this reconciliation rides existing suites,
reviewer confinement, and the buildbox sequence.
