# Design: persona grant fingerprint stamping

## Request trace (the path that failed)

1. Owner opens persona settings. The context card reads the recorded
   `context_authorization` decisions (status plus `destination_fingerprint`)
   and the model catalog's private-by-declaration flag.
2. Owner saves choices. The card sends both decisions to
   `PATCH /api/v1/personas/{id}/context-authorization`.
3. The API classifies the persona model (`classifyModelFqn`: provider type,
   base URL, model ID, and the private designation row), checks disclosure
   requirements, stamps each granted source with the class fingerprint, and
   commits with the authorization revision compare-and-swap.
4. A later turn resolves the persona, assembles memory and profile content
   under the recorded decisions, and the final-send guard re-reads the
   persona record and compares each granted stamp with the fingerprint of
   the destination that will actually serve the request.

The fingerprint inputs and the guard are correct (proven live: a correctly
stamped grant sends). The failures were at steps 2 and 3 (stamping null or
leaving a stamp behind after a model change) and at step 1 (the card could
not see staleness).

## Boundary analysis (GOV-16)

| Boundary | Property | Check | Evidence |
| --- | --- | --- | --- |
| Authorization write | No new grant is recorded without a destination fingerprint established when the save is evaluated; an unchanged grant keeps its stamp so the other source can still be revoked | Refuse new grants on an unclassifiable model with 422 and stored decisions unchanged; preserve unchanged granted entries verbatim | Jest: new grant against a persona whose model left the catalog returns 422 and the record stays unconfigured; revoking one source on an unclassifiable model returns 200 with the other stamp preserved |
| Owner scope | Context decisions and disclosure examples are readable and writable only by the persona owner | Every handler scopes by `created_by`. Shared-vault examples apply the same-owner filter used by boot stamping | Jest: another owner receives 404 for both the PATCH and the disclosure-examples read |
| Card fingerprint fetch cost | The stale check fetches full disclosure examples per granted persona on mount and refocus | The endpoint scans the vaults it examples from. This is settings-page load only, never per-turn work | Recorded disposition (round 12 HX-02): a fingerprint-only mode is a deferred optimization, not a gate item. The unknown-fingerprint path already keeps Save available without examples |
| Persona model change | A move to a model that is not configured is refused before saving | The pre-existing availability assertion returns 422; the row is unchanged | Jest: persona update after its model left the catalog returns 422 with the stored role unchanged |
| Unclassifiable source model on move | Pre-existing residual: a move whose source model can no longer be classified skips the private-to-external disclosure detection, while granted sources stay stale and fail closed | `classifyModelFqn` returns undefined for a departed source model, so the move is not detected as private-to-external | Accepted residual referred to a separate change. The card guidance to choose the model again can reach this path, so it is recorded here rather than discovered later |
| Destination or classification change (existing data) | Stale grants fail closed at chat dispatch and can be re-confirmed on the card in one save | Guard unchanged for the chat role; disclosure examples expose the current class fingerprint; card compares recorded stamps with it | Jest: stale grant on a designated-private model restamps on re-save and examples report the current fingerprint. Vitest: external stale grant opens the dialog and confirms with the disclosure revision |
| Auxiliary and unattended dispatch | The stamp property above is bounded to chat-role sends whose model is the persona model | The final-send persona check runs only for that role and model. Auxiliary and unattended paths keep their pre-existing behavior | Pre-existing residual (round 1 P2-5), referred to a separate change. No new claim is made for those surfaces |
| Disclosure for external models | Re-confirmation of a stale external grant shows actual examples bound by the disclosure revision before saving | Server `destinationChanged` branch already required this; the card now enters that branch for stale grants too | Vitest stale-grant flow asserts examples shown, no write before confirm, confirmed write with revision after |
| Card resilience | A failed fingerprint lookup must not present a possibly stale grant as fresh with Save disabled; a known-unclassifiable model must not be presented as a stale-destination re-confirmation | Unknown (absent/failed) fingerprint counts as potentially stale: Save stays enabled, external saves go through the dialog fetch, private saves restamp server-side. Explicit null shows choose-the-model-again guidance and still allows revoking a source | Vitest: mount lookup fails, Save is enabled, save fetches examples and confirms; null fingerprint shows guidance and one-source revocation saves |
| Wire compatibility | Older clients keep working against this server. Newer clients against an older server degrade explicitly: absent fingerprint reads as unknown, Save stays available, and the older server can still write a null stamp until it is upgraded | New response field is optional and additive; the frontend parser includes it only when the server sent it | Frontend personaApi tests cover absent, string, and null shapes |
| Persistence | No stored shape changes; no migration | Stamps live in the existing `context_authorization` JSON; null stamps from before remain readable and fail closed until re-confirmed. An unreadable stored record degrades differently per backend (Postgres normalizes to unconfigured, SQLite projects raw JSON), pre-existing | Store contracts unchanged; no migration files in the diff |
| Concurrency (classification race) | A grant stamped for a raced destination is never sent to the new destination | Classification happens before the in-process disclosure lock (pre-existing); the CAS revision does not cover provider edits | Dispatch guard re-reads the current classification and withholds mismatched stamps (fail closed, property holds); a dedicated race test is not claimed |
| Partial writes (model change) | A failed sharing restamp leaves sharing stamps withheld, while the confirmed persona authorization already committed | Persona row, authorization CAS, and sharing file writes are sequential and pre-existing. GM/LP stamps commit before the sharing write, so they stand for the confirmed destination. Sharing stamps stay stale and are withheld, and a retry no longer sees a private-to-external move to restamp them | Adjacent and out of scope for this change. The owner sees an error after a partial success |
| Wire behavior change (PATCH refusals) | A client that previously received 200 with a null stamp now receives a refusal with no write and a visible reason | New grants on unclassifiable models return 422 `model_unverifiable` with stored decisions unchanged. Older UI surfaces show their generic error state and cannot enter dialog recovery | Jest refusal cases; the card recovery is covered by Vitest |
| Cross-surface authorization (Memory Sharing) | The persona card is the re-confirmation surface for stale grants | The sharing panel edits the same record with toggles and a generic failure line, and has no stale indicator. A new grant on an unclassifiable model returns the new 422 there with only that generic line | Accepted residual recorded in the proposal non-goals. Revocation still works through the same PATCH. Recovery for refusals is the persona card |
| CAS conflict recovery | A 409 never loops on a stale revision or hides its reason behind the dialog | Provider reloads personas after a failed write; the card closes its disclosure dialog on a stale-revision conflict | Vitest: conflict closes the dialog and shows the reason |
| Sharing-file stamps on confirmed moves | Only same-owner namespaces receive the new destination stamp, cross-owner entries are never stamped valid, and the sharing revision increments | Pre-existing restamp block on the private-to-external path | Adjacent and out of scope for this change. No new test is claimed for it |
| Disclosure revision binding and PUT snapshot | The revision binds recorded state, destination, and examples, not the proposed grant set. Persona PUT dialog sections derive from the list snapshot, so a grant recorded after the snapshot but before the examples fetch is bound by the revision without its section being displayed | Pre-existing. Concurrent changes after the fetch yield a 409 at commit. Pre-fetch changes are the recorded residual | Accepted residual, recorded in the proposal non-goals. Binding proposed decisions or deriving sections from current server state needs its own change |
| Designation and provider writes (producer) | A classification change invalidates prior confirmations without silently restamping anyone | Designation and provider writes already run the affected-persona safeguard under the disclosure lock and reconcile stale designations (pre-existing) | Grants fail closed at dispatch until re-confirmed on the card |
| Import and export continuity | Import preserves each persona's context choices and stamps (DEC-27). Imported null or stale stamps stay fail-closed on the importing instance until re-confirmed, and designations restore only on a destination fingerprint match | Import writes the archived authorization after creating the persona, inside the import transaction. Absent records still upgrade to unconfigured | Round-trip test asserts authorization survives export and import. DEC-26 no-repair applies to imported records too |
| Cross-process serialization | The disclosure lock serializes writers in one process. Single-process write serving is the supported Aman deployment shape (DEC-28) | Persona writes carry a database CAS. Sharing-file writes are read-modify-write without one (pre-existing) | Cross-process interleaving can restore a concurrently revoked share. Serialization across processes is a separate referred change if hosted multi-replica serving is ever supported |
| Rollback | Reverting the code needs no data migration | No stored shape changes. Real fingerprints written by the new code match the old guard unchanged | Revert the branch. Records written under either version stay readable |

## Alternatives considered

- Restamp silently on every persona model change. Rejected: it would extend
  an external confirmation to a destination the owner never reviewed
  (PRIV-07 requires the safeguards to run again). The confirmed
  private-to-external restamp already exists and is unchanged.
- Compute the class fingerprint in the browser from catalog data. Rejected:
  the catalog does not carry the destination fingerprint inputs the server
  uses, and duplicating the hash inputs in the UI creates a second owner.
- Detect staleness from status alone (always enable Save). Rejected as the
  only mechanism: for external models the server still needs the dialog
  flow, which the card can only enter when it knows a grant is new or stale.
  The fingerprint comparison is the canonical signal; the unknown case
  falls back to allowing the save.

## Concurrency

Classification for the authorization PATCH still happens before the
disclosure write lock, as before this change. A destination change racing
the save can therefore stamp the earlier fingerprint; the dispatch guard
then withholds the grant (fail closed) and the card re-confirmation path
repairs it. Making classification atomic with the commit was raised by the
panel as a pre-existing adjacent finding (P1-4 in round 1) and is out of
scope here. The disclosure lock is an in-process promise chain, so this
serialization assumes a single server process serves writes (DEC-28).
Cross-process sharing-file interleaving is a pre-existing residual outside
this change. A classification lookup that throws reads as unclassifiable
for preservation paths, and refuses a new grant with a retryable 503
instead of the choose-the-model guidance, as recorded in round 11 V11-03.

## Rollback

Revert the branch. No data migration was introduced, so pre-change records,
including null stamps, remain readable by the older code. A grant
re-confirmed under the new code carries a real fingerprint, which the older
guard matches normally.
