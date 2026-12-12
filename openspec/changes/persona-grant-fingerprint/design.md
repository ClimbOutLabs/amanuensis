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
| Authorization write | No source is recorded granted without a destination fingerprint established at commit | Refuse the save with 422 when a granted source's model is unclassifiable; stored decisions unchanged | Jest: grant against a persona whose model left the catalog returns 422 and the record stays unconfigured |
| Persona model change | A move to an unclassifiable destination cannot strand granted sources on an unverifiable stamp | Refuse before saving, inside the disclosure write lock, when the model changed, the new model is unclassifiable, and any source is granted | Code path reuses the existing `PersonaDisclosureStaleError` 409; covered by the existing private-to-external tests plus typecheck |
| Destination or classification change (existing data) | Stale grants fail closed at dispatch and can be re-confirmed on the card in one save | Guard unchanged; disclosure examples expose the current class fingerprint; card compares recorded stamps with it | Jest: stale grant on a designated-private model restamps on re-save and examples report the current fingerprint. Vitest: external stale grant opens the dialog and confirms with the disclosure revision |
| Disclosure for external models | Re-confirmation of a stale external grant shows actual examples bound by the disclosure revision before saving | Server `destinationChanged` branch already required this; the card now enters that branch for stale grants too | Vitest stale-grant flow asserts examples shown, no write before confirm, confirmed write with revision after |
| Card resilience | A failed fingerprint lookup must not present a possibly stale grant as fresh with Save disabled | Unknown fingerprint counts as potentially stale: Save stays enabled, external saves go through the dialog fetch, private saves restamp server-side | Vitest: mount lookup fails, Save is enabled, save fetches examples and confirms |
| Wire compatibility | Older servers and clients keep working | New response field is additive; the frontend parser includes it only when the server sent it | Frontend personaApi tests (10 passed) cover both shapes |
| Persistence | No stored shape changes; no migration | Stamps live in the existing `context_authorization` JSON; null stamps from before remain readable and fail closed until re-confirmed | Store contracts unchanged; no migration files in the diff |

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
scope here.

## Rollback

Revert the branch. No data migration was introduced, so pre-change records,
including null stamps, remain readable by the older code. A grant
re-confirmed under the new code carries a real fingerprint, which the older
guard matches normally.
