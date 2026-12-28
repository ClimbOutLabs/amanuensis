# Verification: ephemeral-records-off-github

This record summarizes the baseline and implementation evidence for change
`ephemeral-records-off-github`. Raw baseline outputs remain local and
untracked under `.opencode/runs/`. No raw matched text is copied here.

## P1 baseline and dispositions (T0)

The five baseline commands were rerun on the delivery base `origin/main` at
`fe3d5f8afc66ca8d5b08dc6448d4bf999f170033`. Each matched the local baseline
path:line set exactly: runs 30 lines, IPs 514 lines, paths 396 lines, SSH 11
lines, transcript 4 lines.

| Baseline            | Lines | Normative classes (lines)                               | Disposition                                                                                                                                                                                                                                   |
| ------------------- | ----: | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Run and session ids |    30 | L2: 30                                                  | All pre-existing tracked review and verification references, exact allowlist entries.                                                                                                                                                         |
| Addresses           |   514 | L3: 91, L4: 411, L5: 12, L6: 30, L9: 7                  | Existing test fixtures, documentation or source examples, and the standing public buildbox procedure; exact allowlist entries. 38 approximation-only lines matched no normative JS rule.                                                      |
| Paths and hostnames |   396 | L3: 12, L4: 33, L5: 61, L6: 145, L7: 106, L8: 25, L9: 2 | Existing test fixtures, documentation or source examples, the shipped state home, the dogfood credentials fixture, and pre-existing tracked proposal path; exact allowlist entries. 60 approximation-only lines matched no normative JS rule. |
| SSH user at host    |    11 | L3: 6, L4: 1, L9: 11                                    | Standing public buildbox procedure (exact allowlist by default, no owner scrub direction given), documentation example, and test fixtures; exact allowlist entries.                                                                           |
| Transcript and ANSI |     4 | D2: 4, D1: 0                                            | Role-field source lines in SDK and Go code. D2 is scoped to body and commit messages only, never added lines or the tracked tree, so no allowlist entry is needed.                                                                            |
| Secrets             |     0 | L1: 0, L11: 0                                           | No secret, private key, or run-id hit in the baseline. No real-leak-fixed or unallowlistable hit was found.                                                                                                                                   |

The L10 exact machine-hostname denylist was derived from the baseline hits as
one exact hostname. Its literal is kept in the scanner denylist and the exact
allowlist entries, not repeated in this summary.

`scripts/leak-allowlist.txt` contains 394 exact `path`, `string`, `rationale`
entries covering every normative pre-change hit outside `.planning/**`, plus
the canonical entries named by the design. The existing `private-data-allowlist.txt`
remains the L11-only path and glob allowlist and is unchanged. The canonical
shipped mail container home path entry at `scripts/leak-allowlist.txt:398` is
retained as a documented reserve because the container path has no trailing
slash and does not trigger L7 today.

Tracked status: `git ls-files` on the delivery base contains zero files under
`.opencode/loops/`, `.opencode/runs/`, `.opencode/handoffs/`, or
`docs/ai/runs/`. No tracked ephemeral file needed untracking. The local
untracked `.opencode/runs/.gitignore` was preserved and not staged. On the
Phase 5 candidate, zero ephemeral-prefix files are tracked and the 22 tracked
`.planning/phases/05-*` historical files stay excluded from the tracked leak
scan.

Governance numbering: the actual delivery base carries DEC-01 through DEC-36,
so the next free entry is DEC-37. DEC-37 records this change and no prior entry
was renumbered. The design's expected DEC-49 belongs to a different lineage.

## P2 path guards and gitignore (T1, T2)

`findRepoRuleProblems` now rejects tracked files under `.opencode/loops/`,
`.opencode/runs/` except `.opencode/runs/.gitignore`, `.opencode/handoffs/`,
and `docs/ai/runs/` with a local-only message. Mirror tests cover each prefix
and the pass cases. The root `.gitignore` carries the loop, handoff, runs
contents with the single `.gitignore` exception, and `docs/ai/runs/` entries.
It does not blanket-ignore `.planning/`. `pnpm check:repo-rules` passes on the
clean tree, and the scratch-tree gitignore evidence is recorded below.

## P3 pull-request leak gate (T3)

`scripts/check-pr-hygiene.mjs` gates added lines, title, body, and commit
messages for L1 to L10, plus D1 ANSI escapes and D2 transcript framing in body
and commit scope only. It consults `scripts/leak-allowlist.txt` by exact path
and exact string, prints entries when used, and self-exempts the allowlist and
scanner test files. Synthetic must-fail and must-pass tests cover all classes,
the D1 and D2 scope halves, the new `.planning/` added-line failure, and the
exact allowlist.

## P4 tracked-tree backstop (T4)

`scripts/check-no-private-data.mjs` extends its content scan with L1 to L10.
L5 generalizes the existing Tailscale hostname rule instead of duplicating it.
L11 credential, `.env`, and filename behavior is unchanged. The backstop reads
the same exact allowlist, excludes `.planning/**` from L1 to L10 only, skips
scanner self-files, prints used allowlist entries, and fails on every leak
class. The tracked-tree gate is green on the pre-change tree plus the allowlist.

## P5 governance and local relocation (T5, T6, T7)

GOV-11 is rewritten in `openspec/DECISIONS.md` and `engineering/WORKFLOW.md`
with the versioned and local classification boundary and the grey rulings.
DEC-37 records the amendment. `engineering/WORKFLOW.md` adds G1 and G2
evidence guidance and the grey cases. `.github/pull_request_template.md`
adds the local-only reference rule, G3 sanitization, and the G4 reviewer
checklist item. Root `AGENTS.md:77` was reconciled to the amended GOV-11
boundary so durable decisions stay versioned in the same commit while
ephemeral run records stay local-only.

L5-mandated exception to AC11 wording: the existing Tailscale lookalike test
was updated to the genuine near-miss `box.ats.net`, which L5 rejects at its
word boundary while the old narrower rule did not match. L11 tests remain
unchanged.

Autonomy-log relocation is pending for the two active Phase 5 runs. Both
`.opencode/loops/phase05-deferred-journeys.md` and
`.opencode/loops/phase05-red-journey-suites.md` are bound to their active loop
state `contract_hash` values. Editing either contract or moving the logs its
state still references would invalidate the active run, so the local logs and
contracts were left untouched as owner instruction requires. No tracked
`docs/ai/runs/` path exists. The global `/autonomous` template was located in
the installed configuration and the kit payload and its `autonomy_log` value
and autonomy-log write instruction were amended to
`.opencode/runs/<slug>/autonomy.md`.

## P6 external verification records (T8, T9)

Branch protection for `main`: `/usr/bin/gh` is installed, but the session
shell permission denied both `gh auth status` and
`gh api repos/ClimbOutLabs/amanuensis/branches/main/protection` before
execution. No protection or required-check attestation is claimed. This is
owner-side pending with the repository owner with GitHub admin rights. Exact
pending commands:

```sh
gh api repos/ClimbOutLabs/amanuensis/branches/main/protection
gh api repos/ClimbOutLabs/amanuensis/branches/main/protection/required_status_checks
```

Phase 5 delivery record (AC8): Phase 5 base options (i) lineage merge or rebase
on the branch then a pull request, (ii) cherry-pick onto an origin/main-based
branch then a pull request, and (iii) stacked pull request on a lineage base
all require delivery through `oak deliver` from a feature branch as a pull
request to `main`. Direct pushes, cherry-picks, or merges to `main` outside
`oak deliver` are forbidden. This change does not choose among the options.
The owner choice is recorded separately when made.

## Validation

Validation ran locally on the DGX host with lightweight Node checks. The local
runtime is Node v22.24.0 and pnpm 11.16.0 while `.nvmrc` names 22.23.2. No
build, full suite, or resource-intensive test ran on the DGX host.

| Step | Command or check                                          | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1    | Five baseline commands rerun on `origin/main`             | Exit 0, path:line sets match local baseline exactly (30, 514, 396, 11, 4).                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 2    | `pnpm test:repo-policy`                                   | Exit 0, 29 of 29 tests passed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 3    | `pnpm test:pre-push`                                      | Exit 0, 41 of 41 tests passed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 4    | `pnpm check:repo-rules`                                   | Exit 0, repository layout rules hold.                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 5    | Synthetic `check-pr-hygiene` base/head CLI cases          | Exit 0 clean and scope passes, exit 1 on every must-fail case: clean added line pass; L1 in title, body, added line, and commit message fail; new `.planning/` L7 added line fails; D1 added-line pass and body fail; D2 added-line pass and body fail. Allowlist CLI case exits 0 and prints its used entry.                                                                                                                                                                                                      |
| 6    | `pnpm test:private-data` and pre-change tracked scan      | Exit 0, 8063 tracked files checked on committed HEAD, 393 allowlist entries printed. The pre-change tree was reproduced by overlaying the new scanners and allowlist on an archived `origin/main` tree staged in a scratch repository: exit 0, 8059 tracked files, 393 entries printed. The Phase 5 candidate archived tree was checked the same way: private-data exit 0 on 8283 tracked files with 374 entries printed, repo-rules exit 0, and the three guardrail test files exit 0 with 38 of 38 tests passed. |
| 7    | Gitignore scratch tree                                    | `git check-ignore -v` shows loop, run, handoff, and autonomy-log artifacts ignored by the new `.gitignore` entries; `.planning/` stays visible; `git add -A` stages none of the artifacts.                                                                                                                                                                                                                                                                                                                         |
| 8    | Relocation before and after hashes                        | Pending because the active Phase 5 contracts are hash-bound to live state. Local contract hashes match active state `contract_hash` values; changing them would invalidate those runs.                                                                                                                                                                                                                                                                                                                             |
| 9    | Staged name list review against ephemeral prefixes        | Run before commit; only explicit paths commit and no ephemeral prefix is staged.                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 10   | Pull-request CI in layout, private-data, and hygiene jobs | Not run. No push or pull request was created by instruction. Pending delivery.                                                                                                                                                                                                                                                                                                                                                                                                                                     |

The installed harness `deliver.mjs` test suite passed 56 of 56 tests in both
the configuration copy and the kit payload copy, including synthetic
must-fail, must-pass, scanner-unavailable, and later-removed leak cases. Its
pre-upload check reads every outgoing commit and its file additions before
push and reports only rule classes and counts.
