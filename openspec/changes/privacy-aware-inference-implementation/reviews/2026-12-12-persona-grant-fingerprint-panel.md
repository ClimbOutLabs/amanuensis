# Persona grant fingerprint fix: panel record (BLOCKED)

Candidate: `5c8f9e77f` on `fix/persona-grant-fingerprint` (base `main` 25a5bd459).
Author: opencode provider, `muse-ember-1.1-free` (this session).
Scope: refuse persona context grants whose model cannot be classified instead of
stamping a null fingerprint; refuse unverifiable persona model changes;
surface the current class fingerprint in disclosure examples; let the context
card detect and re-confirm a stale grant without toggling a choice off and on.
Requirements: CTX-02, CTX-04, PRIV-07 in
`openspec/specs/persona-context-authorization/spec.md` and
`openspec/specs/privacy-aware-inference/spec.md`.

## Panel attempts

- `openai/gpt-6.2-sol`, candidate 9a1479a7b, all four lenses: every lens exited
  1 with "ChatGPT usage limit reached". No review text was produced.
- Owner approved trying a substitute reviewer provider in this session.
- `muse/muse-profile-tbh-model-muse-wonder-1.0`, candidate 9a1479a7b, all four
  lenses: every lens exited 1 with "Model unavailable" in the confined
  standalone runner.
- `muse/muse-profile-tbh-model-muse-ember-1.1`, candidate 5c8f9e77f, feature
  lens probe: exited 1 with "Model unavailable".

Verdict: BLOCKED. No lens completed, so there is no panel PASS for this
candidate. The candidate-changed-files manifest was empty after each attempt,
so the snapshots were not written by the reviewers. Identity was not verified
from session exports because no reviewer session produced a review.

## Coordinator checks executed (not reviewer evidence)

On the buildbox (`opc@100.113.87.108`, candidate folder
`~/amanuensis-candidate-persona-fp`, preflight fingerprint recorded by
`pnpm check:execution-env`):

- Jest `tests/unit/apis/personas.test.ts`: 19 passed, including the new
  unclassifiable-grant refusal and designated-private stale re-stamp tests.
- Vitest `PersonaSettings.test.tsx`: 11 passed, including the new stale grant
  re-confirmation flow.
- Frontend `tests/personaApi.test.ts`: 10 passed.
- `pnpm --filter @truefoundry/trueforge typecheck:only`: clean.
- `trueforge-ui` typecheck: clean. Frontend typecheck: clean after the UI
  package build supplied its declarations.
- New-assertions check against `main...fix/persona-grant-fingerprint`:
  "No added type or non-null assertions."
- Changed-file ESLint: clean except `packages/frontend/src/personaApi.ts`
  type-resolution errors caused by the unbuilt UI package in the candidate
  tree (the same file typechecks clean once the UI build exists).

Live evidence for the defect, from the sidd-nextgen instance on 2026-12-12:
nine personas granted with a null fingerprint and one (Vishwa) stamped for the
model's former external classification while `qwen4` is designated private.
Cole was repaired by the toggle workaround at 12:02 UTC, after which its
fingerprint matched the current private class fingerprint and the turn passed.

## Gate state

Do not merge on this record. Rerun the panel when a reviewer model is
available (GPT quota reset, or another provider the owner names), against the
exact candidate that will merge.
