# Tasks: Goals behind an experimental feature flag

Ordered work units mirroring Phase 4 plans 04-01 to 04-04.
Builds and heavy tests run on the buildbox under the exclusive lock per GOV-17.
The @truefoundry/trueforge package runs Jest, so its suites run through jest.unit.config.cjs with --conditions=trueforge-dev and --env-file=.env.test after build:gen.
Each wave ends green on its own tests plus changed-scope lint and the new-assertions check before the next wave starts.

## Plan 04-01 : Server-side gating

- [x] Add GOALS_ENABLED to config.ts via parseBoolean with default false and no Settings surface. (D-01)
- [x] Require GOALS_ENABLED on the app.ts router mount and the turns goals payload. (D-02, D-04)
- [x] Add goals.enabled to the capabilities payload from the same configuration value. (D-02)
- [x] Recheck the flag in createGoalsRouter with a 404 refusal. (D-04)
- [x] Recheck the flag at the top of each GoalToolSet handler before any store or agent resolution. (D-04)
- [x] Prove the boot-time mount, the dispatch refusals, and the capabilities mirror in the server suites.

## Plan 04-02 : Guide topic filter

- [x] Exclude the goals topic from the refreshGuideKnowledge topic set while the flag is off so the existing stale-document deletion removes any indexed Goals page.
- [x] Prove flag-off install, on-to-off removal, and off-to-on re-index in install.test.ts.
- [x] Leave the generated pack, the topic source, and the generator untouched.

## Plan 04-03 : Contract and frontend gating

- [x] Regenerate the OpenAPI spec and the SDK on the buildbox for the goals capability only. (D-02)
- [x] Mount GoalsProvider in the frontend only when capabilities report goals.enabled true.
- [x] Prove no Goals rail button, page heading, or New goal action renders without a provider.

## Plan 04-04 : Preservation proof, regression, and governance

- [x] Prove a goal created while on stays intact in the store while off and reads back identical when on. (D-03)
- [x] Widen the router guard pattern found by that proof so nested goal routes also refuse while off. (D-04)
- [x] Run the full buildbox regression across test:trueforge, test:trueforge-ui, test:frontend, guide:check, and test:help-coverage. (D-05)
- [x] Create this OpenSpec change and the DEC-34 record in openspec/DECISIONS.md. (GOV-11, GOV-13, GOV-16)
- [ ] Keep the manual built-app signed-in journey with the flag unset for /gsd-verify-work. It is not claimed as passed by the automated suites.

## Merge gate

- [ ] The GOV-14 parallel panel must disposition this Standard change before merge through the factory.
- [ ] The panel needs the Feature, Horizontal, and Vertical reviewers plus the UI/UX lens per GOV-19.
- [ ] Reviewers must run on different model providers than the author.
- [ ] This change must land as one spec in its own pull request per GOV-13.
- [ ] Do not open the pull request from the execution tasks.
