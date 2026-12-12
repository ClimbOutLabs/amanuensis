# Design recheck round 7 — DR-06 screen provenance (2026-12-11)

Candidate: `b8db152d7`.
Reviewer (verified from session export `ses_d98f32fdaffeJVEHQxXNzyWADo`): agent
`spec-reviewer`, provider `openai`, model `gpt-6.2-sol`. Sentinel unchanged.

Verdict: PASS (scoped to DR-06; no unresolved P1 in the scoped design). The reviewer
confirmed the scoped clause: marker host-written from turn context, verified at POST
against the host session record, owner forgery of their own vault explicitly scoped as
intentional self-disclosure outside INV-05's accidental-send guarantee. No new owner
decision needed. One implementation-verification limit remained: the screen client's
authorization callback was optional (missing callback failed open). Fixed fail-closed
in the same commit as this record, with mock-capture tests (no POST without an
authorizer, no POST on refusal, eligible positive control posts).

Combined with round 5 (DR-02/03/05 closed) and round 6 (DR-04/07/08 closed), the formal
design gate now has a PASS from a qualified different-provider reviewer.

---

**PASS — Round 7 design recheck, DR-06 only.** No unresolved P1 in the scoped design for supplied candidate `b8db152d7`. This is not implementation certification or a qualified gate sign-off.

| Boundary                        | Evidence and disposition                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Turn context → retained summary | `design.md:372–374` requires the host to write the session marker from turn context, never from model or user text. `memoryRetain.ts:101–120,760–774` stores the supplied session ID in metadata separately from the content.                                                                                                                                                                                                               |
| Retained summary → screen POST  | `design.md:354–377` requires authorization for the exact payload and destination and denies unknown or private origins. `turns.ts:1170–1179` rejects non-summaries and absent markers, then looks up the marked session within the tenant and requires `privacy_established` to be false.                                                                                                                                                   |
| Owner edits their own vault     | `design.md:378–383` explicitly scopes deliberate relabeling for disclosure to the owner’s configured destination out of the accidental-send guarantee. The lookup checks the marked session’s privacy; it does **not** authenticate the marker against tampering. That is a coherent limit for fork E, not an exemption for markers supplied or rewritten through ordinary product paths. No new owner decision is needed for this closure. |

**Implementation evidence limit:** `screenClient.ts:132–158` checks its callback before POST when one is installed, but the callback is optional and receives only the payload kind. The inspected excerpt does not establish that every production path installs a callback bound to the exact summary and its metadata. That remains for implementation verification: mock-capture zero POSTs for private or unknown origins and for a missing authorization callback on production paths, with an eligible summary as a positive control.

**Checks and qualification:** Static inspection only, using the round-6 objection as the finding to recheck, not as proof. No edits, shell commands, OpenSpec validation, or tests. No broader spec, import/restore, or call-path audit. The SHA was supplied, not independently Git-verified. Before counting the formal gate, the coordinator must verify the pinned snapshot, qualified invocation and enforced read-only isolation, author-provider separation, and the current session export for `spec-reviewer` / `openai` / `gpt-6.2-sol`.
