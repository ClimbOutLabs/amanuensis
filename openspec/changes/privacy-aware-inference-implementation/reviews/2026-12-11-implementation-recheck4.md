# Implementation recheck round 4 (targeted) — privacy-aware inference (2026-12-11)

Candidate: `4b354e576`.
Reviewer (verified from session export `ses_d98ccffd9ffegZfEGc9NpejUHT`): agent
`spec-reviewer`, provider `openai`, model `gpt-6.2-sol`. Sentinel unchanged.

Verdict: BLOCKED on verification completeness within the call cap, not a code defect:
settings designation, provider PUT call site, and provider DELETE confirmed;
import/boot transaction chains not fully traced. Two coordinator actions close the
remaining trace:

- Boot: both reconciliations now abort boot on failure (no serving with known-stale
  rows), and the pre-clean runs before the env write so a crash after a previous
  boot's env change is cleaned before requests are served.
- Import: stale-row deletion and restoration already run on the transaction handle
  (raw SQL `execute(tx)` and tx-bound writes); trace supplied in the round-5 packet.

---

**Verdict: BLOCKED — Round 3 P1 is not fully verified.** The API changes address the reported race and split-write pattern at the call sites. I did not verify the full transaction chain or rule out a remaining boot-path split write within the eight-call limit.

**Candidate and scope:** Read-only static recheck of `/candidate`, supplied as `4b354e576`; the SHA was not independently verified. Reviewed the Round 3 finding against `engineering/WORKFLOW.md`, the scoped server transaction rules, and the PRIV-01/PRIV-04 references in the approved privacy-aware inference spec.

| Seam                 | Evidence and disposition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Settings designation | **Confirmed.** `modelProviders.ts:481–500,533–545` reads the provider and computes the fingerprint under the same lock as the designation set or delete.                                                                                                                                                                                                                                                                                                                                                     |
| Provider PUT         | **Confirmed at the call site.** `modelProviders.ts:338–365` computes the safeguard under the lock and passes the upsert transaction to `reconcileDesignations`. `privacyPolicy.ts:154–157` forwards it through `modelPrivacyDbFor` for the read; I did not verify the cleanup write uses that same handle.                                                                                                                                                                                                   |
| Provider DELETE      | **Confirmed at the call site.** `modelProviders.ts:402,455–467` deletes the provider and awaits designation cleanup in the same transaction callback under the lock.                                                                                                                                                                                                                                                                                                                                         |
| Import and boot      | **Not fully verified.** `importService.ts:2045–2053` shows the lock enclosing the designation snapshot and transaction entry; I did not confirm the stale-row deletion or restored designation write uses that transaction. `main.ts:823,852` shows both reconciliation calls. The writer search also found an upsert with no transaction argument at `runtime/tokenFactoryProvider.ts:125`; I did not establish whether boot calls it or whether a failed post-write cleanup can leave a stale designation. |

**Checks and limits:** Source reads and writer search only. No edits, builds, tests, or OpenSpec validation. No trade-off accepted or new P1 established. To close the recheck, trace the cleanup writes to the actual transaction handle and establish what happens if boot reconciliation fails after a provider write. Session-export identity and author-provider separation remain for the coordinator to verify.
