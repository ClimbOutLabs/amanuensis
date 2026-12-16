# Design: Goals behind an experimental feature flag

Candidate: Phase 4 plans 04-01 to 04-04 at the candidate revision recorded in the plan summaries.
Authority: openspec/changes/goals-experimental-flag/specs/goals-flag/spec.md, DEC-36, and owner decisions D-01 to D-05.
Risk route: Standard.
GOV-13 applies because this change owns one spec in its own pull request.
GOV-11 applies because DEC-36 records the owner decisions in the same commit stream as the work.

## Owner decisions

- D-01: The flag is the env var GOALS_ENABLED in packages/trueforge/src/config.ts via parseBoolean, defaulting to false. It is read at startup. Changing it requires a restart. There is no Settings toggle and no in-app entry point.
- D-02: When the flag is off, every Goals surface is absent. That covers the UI rail entry and page, the /api/v1/goals routes, the chat goal tools, goal pinning and goal checks, and Goals mentions in prompt or guide content. The server must not mount the goals router and must not offer goal tools to chat turns while off.
- D-03: Goals already created stay in their tables untouched in both the SQLite and Postgres stores. While off they are unreachable through any route, tool, or page. Turning GOALS_ENABLED=true back on restores the same goals exactly as they were. This phase adds no migration and deletes no data.
- D-04: While off, Goals is not mounted rather than mounted-but-refusing. Direct calls to /api/v1/goals return 404, the Goals page is unreachable, and no goal tools are offered to turns. As defense in depth, any Goals handler or tool that somehow runs must recheck the flag at dispatch and refuse when off.
- D-05: This phase gates Goals. It does not delete the Goals code, routes, tools, UI, stores, or tables.

## Mechanism

The flag is defined once in config.ts beside MEMORY_SCREEN_ENABLED.
The JSDoc names the env var and the default false.
No other file reads the raw environment for this flag.

The app gates sit on the two existing goalStore conditions in app.ts.
The router mount now also requires configuration.GOALS_ENABLED.
The turns goals payload now also requires configuration.GOALS_ENABLED.
While off the router falls through to the route-not-found handler.
While off the turns goals context is undefined, so no goal tools and no goals instruction section are offered.
The store construction in main.ts stays unchanged and dormant.

The capabilities payload carries goals.enabled from the same configuration value.
GoalsCapabilitySchema follows the VoiceCapabilitySchema shape with a single enabled field.
The frontend reads that field at boot and mounts GoalsProvider only when it is true.
Every Goals UI surface already self-hides without the provider, so no trueforge-ui component changes were needed.
An absent field from a server that predates the field reads as off.

The guide filter runs at refresh time in refreshGuideKnowledge.
While off, the goals topic is excluded from the topic set fed to the existing stale-document deletion loop.
A fresh install therefore never indexes a Goals page.
An upgraded install loses the already-indexed Goals page on the next refresh.
Turning the flag back on re-indexes the same generated topic unchanged.
The generated pack, the topic source, and the generator are untouched.

## Boundary analysis (GOV-16)

| Boundary                               | Property                                                                                                                                               | Check                                                                                                                                   | Evidence                                                                                                                                                                                           |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Routing mount (D-02, D-04)             | While GOALS_ENABLED is false the goals router is not mounted and every /api/v1/goals path returns 404                                                  | Boot the app with the flag false and request the list route. Boot with the flag true and request the same route                         | goalsFlagApp.test.ts proves 404 at boot while off and 200 with an empty list at boot while on                                                                                                      |
| Router dispatch recheck (D-04)         | A directly mounted goals router refuses every route while off, including nested routes such as GET /api/v1/goals/{id}                                  | Create a goal while on, flip the flag off, then request list and get in the same test                                                   | goals.test.ts toggle case proves list 404 and get 404 while off. The guard uses the star pattern so nested routes are covered                                                                      |
| Tool dispatch (D-02, D-04)             | While off, no goal tool is offered to a turn and a directly dispatched goal tool refuses with no store writes and no new cycle                         | Run the tool set with the flag off and attempt create, list, get, and check                                                             | goalTools.test.ts flag-off cases prove refusal with an unchanged store. spaceCapability.test.ts proves no goal tool names and no goals instruction text while the turns goals context is undefined |
| Capabilities propagation (D-02)        | The capabilities payload always carries goals.enabled mirroring GOALS_ENABLED, present and false while off                                             | Read the payload with the flag on and with the flag off                                                                                 | capabilities.test.ts asserts the mirror in both directions and in every exact payload literal                                                                                                      |
| Frontend provider presence (D-02)      | Without GoalsProvider, no Goals rail button, page heading, or New goal action renders                                                                  | Render the sidebar layout without a provider and query by role and text                                                                 | SidebarLayout.test.tsx no-provider block proves the button, heading, and New goal text are absent                                                                                                  |
| Guide knowledge (D-02)                 | While off, no Goals topic is indexed. An already-indexed Goals page is removed on the next refresh. Turning the flag back on re-indexes it unchanged   | Install with the flag off, then toggle off and on across refreshes                                                                      | install.test.ts proves the flag-off title set, on-to-off removal, and off-to-on restore                                                                                                            |
| Stored data (D-03)                     | A goal created while on is unreachable while off and reads back byte-identical after an off interval and an on flip. No migration or store edit occurs | Create through the router while on, flip off and assert 404 with the store record intact, flip on and compare the full read-back object | goals.test.ts toggle case compares the whole goal object. The phase diff over db, main.ts, goalService.ts, and goalStoreAdapter.ts is empty                                                        |
| Generated files (D-05)                 | Flag-on behavior matches the pre-change tree. Generated guide and OpenAPI outputs stay consistent and are never hand-edited                            | Run guide:check, test:help-coverage, and the three package suites at the candidate revision                                             | Plan 04-04 records the buildbox run. The guide pack diff over the phase is empty                                                                                                                   |
| Configuration authority (D-01, INV-01) | Only the operator-set env var can turn Goals on. No Settings surface, client field, or model output can set it                                         | Inspect config.ts as the single reader and confirm unset defaults to false                                                              | config.test.ts asserts the default while unset. No settings schema names the flag                                                                                                                  |

## Impact review outcome

The impact review traced each crossing one step outward from the flag.

- Source config.ts to consumer app.ts mount and turns payload. Authority is the operator env only. The failure mode is a stale mounted router after a config change in process. The check is the boot-time mount proof in goalsFlagApp.test.ts.
- Source goals router to consumer direct API callers. Authority stays the existing auth middleware plus the flag. The failure mode is a nested route bypassing a root-only guard. That failure was found by the toggle case in plan 04-04 and fixed by widening the guard pattern before this record was written.
- Source turns payload to consumer goal tools. Authority is the absent turns context while off. The failure mode is a resumed or forged turn offering tools anyway. The check is the GoalToolSet dispatch recheck with no store writes.
- Source capabilities payload to consumer frontend boot. Authority is server-reported state only. The failure mode is a client spoofing the field to reveal UI. The effect is limited to the client because the server gates remain the source of truth.
- Source guide filter to consumer persona knowledge. Authority is the refresh-time topic set. The failure mode is a stale indexed Goals page surviving while off. The check is the existing stale-document deletion loop fed by the filtered set.
- Source stored rows to consumer dormant server. Authority is unchanged owner scope at the store. The failure mode is any write during the off interval. The check is the toggle case asserting the stored record fields while unreachable.

No cross-feature impact beyond these edges was found.
No new flagged surface is introduced because the flag itself has no UI.
No credential, inference destination, or authorization scope changes.

## Residual accepted items

The committed OpenAPI spec still carries an empty Goals tag with zero paths.
That tag is accepted documentation chrome because the spec is built without a goal store dep.
No /api/v1/goals path appears in the committed spec or the generated SDK.
The manual built-app signed-in journey with the flag unset remains for /gsd-verify-work per VALIDATION.md and is not claimed as passed here.

## Panel disposition (GOV-14)

Panel run 2026-12-15 on `opencode/muse-ember-1.1-free` (author `anthropic/claude-sonnet-5`, provider-separated), four lenses, all HOLD. Disposition by the owner on 2026-12-15:

- Vertical V-01 (P1, stale open tab after restart): FIXED. The frontend refresh loop now re-reads capabilities and updates the Goals mount state, so an open tab follows an operator restart without a manual reload.
- UI UI-01 (P1, `goals.enabled` mirrors the flag while chat tools also need standalone plus a goal store): ACCEPTED for this change. The page and API paths work in every topology that supplies a store; the chat-tool gap in distributed deployments is documented in `docs/goals.md` and is a follow-up owner decision, not a silent promise.
- Decision citations in this change now name DEC-36 (the Goals decision), not DEC-34 (the WEB-07 amendment).
- Operator documentation for `GOALS_ENABLED` added at `docs/goals.md`.
- Remaining P2/P3 items (boundary-matrix completeness, multi-replica and stale-tab copy nuances, evidence wording) are accepted as recorded residuals by the owner on 2026-12-15; dissent is preserved in the panel records at `/tmp/panel-phase04-ember`.

## Panel requirement

The GOV-14 parallel panel must disposition this Standard change before merge through the factory.
The panel needs the Feature, Horizontal, and Vertical reviewers plus the UI/UX lens per GOV-19.
Reviewers must run on different model providers than the author.
Any unresolved P1 from a lens holds the gate.
