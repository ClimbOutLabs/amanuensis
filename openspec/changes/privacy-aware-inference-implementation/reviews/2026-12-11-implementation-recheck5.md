# Implementation recheck round 5 (final confirm) — privacy-aware inference (2026-12-11)

Candidate: `f7dbff3cf`.
Reviewer (verified from session export `ses_d98a56f6effeXbf7OyWjqstbNB`): agent
`spec-reviewer`, provider `openai`, model `gpt-6.2-sol`. Sentinel unchanged.

Verdict: PASS on both traced seams (import transaction chain; boot pre-clean/post-clean
with failure aborting boot). No revival window remains in these seams. This closes the
last P1 from the implementation recheck chain: round 1 (ollama) found the import
fallback remap; GPT rounds 2–5 successively closed the snapshot window, the
read-before-lock window, split-write cleanup, and the boot crash gap.

---

**Verdict: PASS — static recheck of the two specified seams only.** Neither seam leaves a path for an invalidated designation to become private again.

**Candidate and method:** Read-only inspection of `/candidate`, supplied as `f7dbff3cf`. Traced the writes and failure paths against `engineering/WORKFLOW.md`, the package transaction rules, and the PRIV-01/PRIV-08 requirement references. No edits, builds, tests, or OpenSpec CLI validation. Shell was denied, so the SHA was not independently resolved. The coordinator still needs to verify the session export for `spec-reviewer` / `openai/gpt-6.2-sol` and confirm author-provider separation before counting this as a qualified gate.

**A — Import: confirmed.** In `dataImport/importService.ts`:

- **2045–2053:** `await withDisclosureWriteLock(async () => {` encloses both the designation snapshot (`await deps.modelPrivacyStore.listDesignations({ tenant_id: tenantId })`) and `await deps.withTransaction(async tx => {`.
- **2217–2234:** `await deps.modelProviderStore.upsertProvider(..., tx)` and the raw SQL ``await sql`DELETE FROM model_privacy_designation …`.execute(tx)`` use the same `tx`. The delete runs when the model is gone or its fingerprint differs. Both writes commit or roll back together.
- **2347–2361:** The awaited transaction closes at **2348**, then `lock.committed()` runs and the code awaits `deps.modelPrivacyStore.setDesignation({ … designated_private: true })` without a transaction argument. The disclosure-lock callback closes only at **2361**. The store uses `transaction ?? this.#db` (`db/modelPrivacyStore.ts:149–174`), so these are separate, post-commit writes. Only matching archive fingerprints are queued (**1104–1108**, **2244–2260**). An interruption can leave a matching designation unrestored; it cannot undo the committed stale-row deletion.

**B — Boot: confirmed.**

1. **Failure prevents serving.** `main.ts:824–831` awaits pre-clean before the env write at **832–842**; **852–859** awaits post-clean. Both backends wire `withTransaction` to `db.transaction().execute(callback)` (**514**, **710**); reconciliation passes the transaction through to the stale-row delete (`runtime/privacyPolicy.ts:154–183`, `db/modelPrivacyStore.ts:199–215`). Neither reconcile has a catch that continues boot. Startup awaits runtime creation (**1500–1504**) before `serve` (**1699**); its outer catch exits nonzero (**1825–1827**).
2. **Restart closes the crash gap.** If a boot commits a change from destination A to B and stops before post-clean, the next boot pre-cleans against persisted B before it can write A back or serve requests. If that cleanup fails, the next boot exits too.
3. **The env upsert is not in either explicit transaction.** `runtime/tokenFactoryProvider.ts:125` calls `store.upsertProvider(...)` without `tx`; both local stores use their base DB for that single upsert. That leaves a gap on disk, not a serving window for this startup path: post-clean must succeed before serving, and a restart pre-cleans before another env write.

**Findings:** None in scope. No owner decision or residual-risk acceptance inferred. This does not certify unrelated call sites, concurrent server processes, or runtime behavior.
