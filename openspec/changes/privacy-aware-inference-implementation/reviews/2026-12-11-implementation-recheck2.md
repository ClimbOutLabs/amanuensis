# Implementation recheck round 2 (targeted) — privacy-aware inference (2026-12-11)

Candidate: `10cb625c2`.
Reviewer (verified from session export `ses_d98d05e4bffeF0dVsIMVvUrxFa`): agent
`spec-reviewer`, provider `openai`, model `gpt-6.2-sol`. Sentinel unchanged.
The reviewer flagged its own run BLOCKED because the packet named the wrong authorized
model (a stale ollama line from the fallback packet); the session actually ran the
intended GPT model. Observations below are therefore treated as evidence, not as a
gate verdict; a corrected-packet rerun follows the lock fix.

Coordinator dispositions:

- Item 2 (stale designation revival): sequential A→B→A closed by the in-transaction
  deletion; reviewer correctly noted the pre-transaction snapshot left a concurrent-write
  window. FIXED after this round: the import now holds the disclosure write lock from
  the designation snapshot through commit and restoration, serializing against the
  settings designation endpoint.
- Item 4 (screen fail-closed): CLOSED by reviewer (both layers refuse; turn path supplies authorizer).
- Item 3 (phone speech): disposition confirmed (spoken line is audio-only via sayMessage).

---

**Verdict: HOLD — Item 4 is closed; Item 2 closes the sequential regression but does not establish the commit guarantee. No new P1 in the phone seam.**

**Candidate and method:** Static review of the `/candidate` snapshot supplied as `9abca982a`, limited to the Round 2 seams. Used `engineering/WORKFLOW.md`, the impact-review skill, `PRIV-01` in the approved privacy-aware-inference spec, and `INV-05`. The prior review file was unavailable; I used the finding IDs and disposition in the packet, not the prior verdict as evidence.

| Item                          | Disposition                                                                                                                          | Evidence and consequence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **2 — P1, still open**        | The provider upserts and stale-row deletes share `tx`, but the delete loop only sees designations listed **before** the transaction. | `importService.ts:2040–2048, 2212–2232` deletes mismatches and vanished models from that snapshot. A designation added after the snapshot is not considered for deletion. The settings API can write a designation (`modelProviders.ts:476–526`); the reviewed code did not establish a shared serialization boundary with import. Thus the transaction makes deletion atomic for **known rows**, not for every stale row at commit. Minimum closure: demonstrate that shared serialization, or make invalidation and designation writes serialize against the provider destination.                        |
| **2 — regression evidence**   | The test is adequate for the **sequential store-level** A→B→A case.                                                                  | `modelProviderRoundTrip.test.ts:403–482` asserts the stored URL is B after import and A after write-back, with no designation at either point. It does not exercise overlapping writes or HTTP PUT. Matching archived designations are still fingerprint-filtered against the final manifests and applied after commit (`importService.ts:1090–1106, 2239–2255, 2341–2353`); the positive test asserts the restored fingerprint (`modelProviderRoundTrip.test.ts:303–357`).                                                                                                                                 |
| **4 — closed**                | Both layers refuse to send without authorization.                                                                                    | `memoryCapability.ts:1773–1825` leaves items unscreened before dispatch when the per-item callback is absent or denies. `screenClient.ts:139–155` returns an unknown verdict before fetch when its authorizer is absent or denies. The serving turn path supplies `screenAuthorize` (`turns.ts:577, 1170`), the resolver forwards it (`MemoryTurnResourceResolver.ts:99–114`), and the memory screen client installs its payload-kind backstop (`memoryCapability.ts:2056–2061`). No serving caller relying on the old default was found. Two comments still describe the old default; that is nonblocking. |
| **3 — disposition confirmed** | The spoken line itself has no direct path into model messages.                                                                       | `phoneCalls.ts:637–660` and `callTurns.ts:186–202` route it through `sayMessage` to `session.say`. The separately constructed chat opening and delivery details are guarded in `callChats.ts:245–327`; reply authorization is checked before the model request (`:139–147`). The persisted opening omits persona-bound delivery text.                                                                                                                                                                                                                                                                       |

**Accepted trade-off:** Per the coordinator’s Item 3 disposition, user-facing phone audio is distinct from model input. This check does not independently approve the voice service’s data flow.

**Checks and gaps:** Read source and test assertions only. No edits, builds, tests, or OpenSpec validation; shell access was rejected. The snapshot did not expose Git metadata to verify the SHA. The coordinator still needs to verify the authorized `spec-reviewer` / `openai/gpt-6.2-sol` identity, author-provider separation, and isolation from run records.
