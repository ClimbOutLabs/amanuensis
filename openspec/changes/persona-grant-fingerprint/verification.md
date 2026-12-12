# Verification record

## Candidate

- Branch: `fix/persona-grant-fingerprint`.
- Base: `main` at 25a5bd459255414fd9eeec8e9fd6a32528932ead.
- Code commits under review:
  - `5c8f9e77f756421704d180a54f0358a837609353` (server refusal, fingerprint
    exposure, card stale detection, server and UI tests)
  - `c5186aac4` (panel round 1 correction: unknown fingerprint keeps Save
    available, plus its Vitest case)
  - `09b0a417e68d11901b6a202ddce1a0f7c2d0f604` (panel round 2 corrections:
    one-source revocation on unclassifiable models, absent-vs-null
    fingerprint states on the card, server-demand disclosure dialog retry,
    route description accuracy, and their tests)
  - the panel round 3 correction commit on this branch (dialog classification
    from the server refusal, changed-decisions-only payloads, fingerprint
    refetch on designation change, 409 reload recovery, optional wire field,
    dispatch guard tests, and their tests)
  - `4ecfe1d44` (panel round 6 corrections: dialog section and payload
    snapshots, persona PUT dialog recovery, stable refusal codes, server
    external re-confirmation and persona-move tests)
  - `2a560f336` (panel round 7 corrections: CTX-08 external scenario,
    dialog freshness gating, stable-code test assertions)
  - `78c6bdb6c` (panel round 8 corrections: catalog-identity and focus
    refetch of the fingerprint, mixed-state server test, design rows for
    producer/import/cross-process/rollback)
  - `329717ac9` (panel round 9 corrections: import preserves archived
    context authorization per DEC-27, dialog freshness gating, DEC-28
    single-process record)
  - `ebf21433c` (panel round 10 corrections: dialog desired-status capture,
    superseded-fetch fall-through, route refusal-code descriptions,
    regenerated OpenAPI and SDK outputs, rounds 8-9 consolidation record)
  - `bd347517d` (panel round 11 corrections: owner-scope tests,
    classification lookup-failure distinction, examples cache header,
    endpoint-absent fall-through)
  - `14f9cadef` (panel round 12 corrections: declared 503 response with
    regenerated contracts, lookup-failure refusal for re-confirmation
    saves, same-owner filter for shared-vault examples, record wording).
    The test counts below were run against this commit's tree, except the
    generated-contract result, which was regenerated on this tree. This
    documentation commit adds records only and changes no code, so the
    counts describe the exact code tree the panel recheck reviews. A
    commit cannot name its own hash inside itself; the runner-recorded
    recheck hash is the panel header for the round that reviewed this
    tree.

## Environment

Buildbox `opc@100.113.87.108` (host `buildbox-vcn`, arm64), candidate folder
`~/amanuensis-candidate-persona-fp` synced from the worktree excluding
`node_modules`, `dist`, and `.git`, under `flock` on `~/persona-fp.lock`.
`pnpm check:execution-env` passed (node v22.23.2, pnpm 11.16.0). The .git
exclusion and the synthetic single commit on the buildbox are limitations:
git-based checks that need real history ran in the DGX checkouts instead, as
noted per check.

## Checks executed

Coordinator-executed (author), not reviewer evidence:

- Jest `tests/unit/apis/personas.test.ts`: 26 passed. New cases: grant for
  an unclassifiable model refused with stored decisions unchanged;
  designated-private stale grant restamps on re-save and disclosure examples
  report the current class fingerprint; one-source revocation on an
  unclassifiable model preserves the other grant; persona update bound to a
  departed model refused with the row unchanged; stale external grant
  re-confirms only with a matching disclosure revision (wrong revision
  returns 409 with the record unchanged).
- Vitest `PersonaSettings.test.tsx`: 24 passed. New cases: stale external
  grant re-confirmed through the disclosure dialog in one save; failed
  fingerprint lookup keeps Save available and confirms through the dialog;
  unclassifiable model shows choose-the-model guidance and still allows
  one-source revocation; absent fingerprint field is not treated as stale;
  server disclosure refusal opens the dialog with external copy; one-source
  revocation with a stale sibling needs no dialog; stale grant re-confirms
  in the same save that first decides the other source; a null fingerprint
  from the dialog fetch shows guidance instead of a dialog; a stale-revision
  conflict closes the dialog and shows the reason; a window refocus refetch
  detects an external destination change with no designation flip.
- Generated contracts: `pnpm sdk:generate` on the buildbox succeeded,
  including OpenAPI writes to both copies, SDK generation, and the
  generated wire suite (1502 passed). `class_fingerprint` is present in
  both OpenAPI copies and the SDK types. The regenerated outputs are
  committed with this change.
- Jest `tests/unit/dataImport/modelProviderRoundTrip.test.ts`: 4 passed,
  including archived persona context authorization surviving export and
  import.
- Jest `tests/unit/runtime/privacyDispatchGuard.test.ts`: 3 passed
  (grantMatchesRecipient matching rules; dispatch guard refuses before the
  inner client call and dispatches when authorized).
- Frontend `tests/personaApi.test.ts`: 12 passed, including string and null
  `class_fingerprint` parser cases.
- `pnpm --filter @truefoundry/trueforge typecheck:only`: clean.
- `trueforge-ui` typecheck (`tsc --noEmit`): clean.
- Frontend typecheck: clean after building `trueforge-ui` so its
  declarations exist in the candidate tree.
- Changed-file ESLint: clean for the touched server and UI files. The
  frontend `personaApi.ts` lint showed unresolved-type errors only because
  the UI package declarations were absent in the candidate tree; the same
  file typechecks clean once the UI build exists.
- New-assertions check (`--base main --head fix/persona-grant-fingerprint`,
  run from the fix worktree with the main checkout's dependencies):
  "No added type or non-null assertions."
- OpenSpec: `openspec validate persona-grant-fingerprint --type change`
  passes. `--strict` fails only on the >500-character warning for the
  MODIFIED CTX-02 text copied from the approved spec, whose own strict
  validation carries the same class of pre-existing warnings
  (`openspec validate --specs`: 4 passed, 0 failed).

Reviewer-executed: none. Panel sessions are read-only static reviews; they
ran no tests. Round 1 verdicts and dispositions are in
`reviews/2026-12-12-panel-round1-consolidation.md`.

## Live evidence behind the fix

From the running sidd-nextgen instance on 2026-12-12 (read-only queries and
logs): nine personas granted with null fingerprints, one stamped for the
model's former external classification while `qwen4` is designated private,
dispatch refusals at 12:00 and 12:01 UTC for Cole, successful Cole re-stamp
via the toggle workaround at 12:02 UTC, and a passing turn after that.

## Not verified

- The full `pnpm test:trueforge`, `pnpm test:trueforge-ui`, and
  `pnpm test:frontend` suites. Only the targeted files named above ran.
- Packaged consumers and built-app journeys. The disclosure response gained
  an additive field; SDK regeneration happens in CI.
- A live re-test of a stale persona after deploying this change. That needs
  a release train and owner sign-off.
- The UI panel lens. The `ui-reviewer` agent does not exist on `main`, so
  the confined runner cannot start it against this candidate.

## Rollback

Revert the branch. No migration was introduced. Records written under the
new code (real fingerprints, refusal errors) remain valid under the old
code.
