# Tasks: Ephemeral owner-control records stay off GitHub

Canonical detail lives in `design.md` in this folder. Requirements are AC1 to
AC15 there. AC3 is superseded by AC9 to AC12, and AC9 uses synthetic fixtures
only. Scope is `large`. Phases P1 to
P6 are the slices executed under owner option A in one pull request, with T5
autonomy-log relocation and active loop-contract updates deferred to AC4
closeout until the active Phase 5 loops close or are released. This change
never chooses Phase 5 base option
(i), (ii), or (iii), and never delivers any option except by `oak deliver`
from a feature branch to a pull request.

## P1: Baseline and verification (T0)

- [x] Run the five baseline grep commands from `design.md`, including the transcript command, and save the outputs. Keep raw outputs local or summarized. Never commit a raw baseline.
- [x] Disposition every hit as allowlist-exact, fixture, historical-path, or real-leak-fixed.
- [x] Derive the L10 exact hostname denylist from the hits. Gate no bare host words.
- [x] Confirm `git ls-files` status for every ephemeral prefix and `.planning/phases/05-*`.
- [x] Untrack any tracked ephemeral file with `git rm --cached`, preserving the local copy byte-for-byte.
- [x] Confirm the next free DEC number on the delivery lineage (actual DEC-37 on origin/main) and both global autonomous-spec locations (`$OPENCODE_CONFIG_DIR/commands/autonomous.md` and `<installed-kit-root>/opencode/commands/autonomous.md`).

## P2: Path guards (T1, T2, T10)

- [x] Extend `findRepoRuleProblems` for the four ephemeral prefixes with a local-only message.
- [x] Add mirror tests to `tests/repo-rules.test.mjs`. Add no content regexes to the layout guard.
- [x] Add the gitignore entries with the single runs `.gitignore` exception. Do not blanket-ignore `.planning/`.
- [x] Prove AC2 with `git status` and `git check-ignore -v` evidence on a scratch tree.
- [x] Track `.opencode/runs/.gitignore` (`*` and `!.gitignore`) as the single runs exception (owner Q2).

## P3: Pull-request leak gate (T3)

- [x] Add L1 to L10 rules to `scripts/check-pr-hygiene.mjs` for body, commit, and added lines.
- [x] Add the D1 ANSI-escape and D2 transcript-framing rules in PR title via commit scope, body, and commit messages only. Never added lines.
- [x] Consult `scripts/leak-allowlist.txt` in the hygiene scanner. Add that file to its self-exempt set.
- [x] Add must-fail and must-pass fixtures to `tests/pr-hygiene.test.mjs` with synthetic shape-identical identifiers as in-memory inputs only. Never embed real discarded-diff text or the real run id from the local autonomy log in any tracked file.
- [x] Prove the D1 and D2 scope halves: PR title via commit scope and body/commit fail, added lines pass.
- [x] Prove the new `.planning/` added-line failure and the tracked `.planning/` pass have separate halves.
- [x] Apply shared match-span containment, hardened allowlist parsing, and commit-tree allowlist binding for the hygiene CLI (GOV-14 correction).
- [x] Do not apply file-scoped allowlist entries to title, body, or commit text; cover real-allowlist near-miss and superstring failures.
- [x] Add explicit D1/D2 PR-title must-fail tests in product and harness suites and keep harness patch hashes synced.

## P4: Tracked-tree backstop (T4)

- [x] Create `scripts/leak-allowlist.txt` with tab-separated exact path, string, and rationale entries.
- [x] Extend `scripts/check-no-private-data.mjs` with L1 to L10, generalizing the existing Tailscale-host rule. Keep L11 unchanged.
- [x] Exclude `.planning/**` from the tracked scan only. Print allowlist entries when used.
- [x] Add fixtures to `tests/private-data-scan.test.mjs`.
- [x] Enable blocking only after P1 completes. Prove the gate green on the pre-change tree plus the allowlist.
- [x] Remove scanner and test self-exemptions except the allowlist file; assemble synthetic fixtures from parts and test scanner/test detection (GOV-14 correction).
- [x] Document L5 `.ts.net` scope for `.planning/**` and scanned self files (GOV-14 correction).

## P5: Governance and local relocation (T5, T6, T7)

- [ ] Move both phase05 autonomy logs to `.opencode/runs/<slug>/autonomy.md` with hash evidence. Commit neither log. (AC4 closeout deferral until active Phase 5 loops close: see `verification.md`.)
- [ ] Update both loop contracts and any future-contract template to the new `autonomy_log` home. (Global template updated; active loop contracts deferred to closeout: see `verification.md`.)
- [x] Rewrite GOV-11 in `openspec/DECISIONS.md` and `engineering/WORKFLOW.md` with the boundary and grey rulings.
- [x] Add the G1 and G2 evidence guidance and the troubleshooting grey cases to `engineering/WORKFLOW.md` near its existing transcript rules.
- [x] Add one new DEC entry at the T0-confirmed number. Renumber nothing.
- [x] Update the pull-request template evidence block with the local-only reference rule, the G3 sanitization line, and the G4 reviewer checklist item.
- [x] Reconcile `AGENTS.md` and qualify GOV-11 recording wording in `DECISIONS.md` and `WORKFLOW.md`; correct DEC-37 D1/D2 scope.
- [x] Add GOV-15 impact assessment and reconciliation record in `documentation-impact.md` and update `CONTRIBUTING.md`. (Impact assessment was produced retrospectively after implementation, not at design stage; see `verification.md`.)

## P6: External verification records (T7, T8, T9)

- [x] Amend both global autonomous-spec copies at the confirmed locations (`$OPENCODE_CONFIG_DIR/commands/autonomous.md` and `<installed-kit-root>/opencode/commands/autonomous.md`) and record exact amended lines in `verification.md`.
- [x] Record Phase 5 `.planning/` collision counts and repeatable compatibility check in `verification.md` and `phase5-compatibility.mjs`. Also record candidate revisions `3f6456e3b81e42ddf0c37950db4f645b6a766c22`, evidence-only `b0cf75122452a9de6080fa8c229de9d10e016cca`, closure code commit `aaa06bb0e30708ecb088b7013b5db95120e33c8d`, and current GOV-15 doc-record correction candidate `60e88f170b0a4af00d3ab51fee6f9dd64e931c41` in verification.md (this docs-only correction applies on top).
- [ ] Record branch-protection evidence for `main`, or record a named pending owner. Claim neither without evidence. (Owner-side pending: see `verification.md`.)
- [ ] Ensure the Phase 5 delivery record states options (i), (ii), and (iii), the `oak deliver` requirement, and the forbidden direct-to-main variants. (AC8 pending disposition recorded in `verification.md`; Phase 5 delivery record remains pending.)

## Validation order

1. Baseline outputs and dispositions from P1.
2. `pnpm test:repo-policy`
3. `pnpm test:pre-push`
4. `pnpm check:repo-rules`
5. `pnpm check:pr-hygiene` on synthetic revisions carrying the synthetic must-fail fixture, plus the D1 and D2 scope proofs
6. `pnpm test:private-data` and the pre-change tracked-tree green run
7. Gitignore and `git check-ignore -v` evidence
8. Autonomy-log before and after hashes at AC4 closeout, kept local (deferred while active Phase 5 loops remain open)
9. `git diff --cached --name-only` review against the ephemeral prefixes
10. Pull-request CI green in the layout, private-data, and hygiene jobs

## Merge gate

- [ ] One spec, one pull request per GOV-13. PR #1192 is open for this change; merge remains pending review and CI.
- [ ] Independent review dispositions this Standard change before merge. (Pending targeted closure rechecks for affected GOV-14 lenses and GOV-15.)
- [ ] Delivery only through `oak deliver` from a feature branch. Never direct to `main`. (Pending delivery.)
