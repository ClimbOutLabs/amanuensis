# Verification: ephemeral-records-off-github

This record summarizes the baseline, implementation, review-correction, and
delivery evidence for change `ephemeral-records-off-github`. Raw baseline
outputs remain local and untracked under `.opencode/runs/`. No raw matched
text is copied here.

## Branch, review, and delivery state

- Delivery base: `origin/main` at `fe3d5f8afc66ca8d5b08dc6448d4bf999f170033`.
- Pre-correction reviewed HEAD: `d87cc7e2c5a8bfe598fd4ce814e3fc0800766bdf`.
- Correction tested code commit: `3f6456e3b81e42ddf0c37950db4f645b6a766c22`.
- Evidence-only verification commit: `b0cf75122452a9de6080fa8c229de9d10e016cca`.
- Closure code commit: `aaa06bb0e30708ecb088b7013b5db95120e33c8d`.
- Current GOV-15 doc-record correction candidate: `60e88f170b0a4af00d3ab51fee6f9dd64e931c41` (this docs-only correction applies on top).
- Owner option A: one pull request with phases P1 to P6 executed in order.
- Phase 5 candidate: `ac68b05b2949733d3d3abed3f69642da53acbfdd`; merge base with
  `origin/main` is `25a5bd459255414fd9eeec8e9fd6a32528932ead`.
- Branch: `fix/ephemeral-records-guardrails`.
- Pull request: #1192 (`https://github.com/ClimbOutLabs/amanuensis/pull/1192`),
  opened by `oak deliver pr` at exit 0.
- CI at evidence time: unknown. `oak deliver checks --root . --pr 1192` exited
  2 with `command_failed: gh pr checks failed`, and direct `gh pr checks 1192`
  and `gh auth status` were blocked by session shell permission before
  execution. No check conclusion is claimed.

## P1 baseline and dispositions (T0)

The five baseline commands were rerun on the delivery base. Each matched the
local baseline path:line set exactly: runs 30 lines, IPs 514 lines, paths 396
lines, SSH 11 lines, transcript 4 lines. Every one of the 955 hits is listed
individually in `baseline-dispositions.md` with path and line, class, redacted
placeholder shape, and disposition. No literal private identifier, username,
host, or log content appears there.

| Baseline            | Hits | Normative classes (line hits)                           | Dispositions                                          | Approximation-only |
| ------------------- | ---: | ------------------------------------------------------- | ----------------------------------------------------- | -----------------: |
| Run and session ids |   30 | L2: 30                                                  | historical-path: 30                                   |                  0 |
| Addresses           |  514 | L10: 1, L3: 91, L4: 411, L5: 12, L6: 30, L9: 7          | allowlist-exact: 30, fixture: 444, historical-path: 2 |                 38 |
| Paths and hostnames |  396 | L3: 12, L4: 33, L5: 61, L6: 145, L7: 106, L8: 25, L9: 2 | allowlist-exact: 45, fixture: 290, historical-path: 1 |                 60 |
| SSH user at host    |   11 | L10: 1, L3: 6, L4: 1, L9: 11                            | allowlist-exact: 6, fixture: 3, historical-path: 2    |                  0 |
| Transcript and ANSI |    4 | D2: 4, D1: 0                                            | out-of-scope D2: 4                                    |                  0 |

The 98 approximation-only lines matched the baseline grep approximation but
produced no normative JavaScript rule hit; they remain documented with safe
placeholders in the table. The four D2 hits are source-site role-field lines in
SDK and Go code. D2 applies to PR titles via commit scope, body, and commit
messages, never added lines or the tracked tree, so those hits are recorded as
out-of-scope D2 rather than allowlisted. No L1 or L11 secret hit was found and no real-leak-fixed hit was
needed.

The L10 exact machine-hostname denylist was derived from the baseline hits as
one exact hostname. Its literal is kept in the scanner denylist and the exact
allowlist entries and is not repeated here.

`scripts/leak-allowlist.txt` contains 393 exact `path`, `string`, `rationale`
entries covering every normative pre-change hit outside `.planning/**`.
Fields are trimmed and non-empty, paths and strings contain no whitespace or
globs, and every string matches an L1 to L10 rule. The one canonical shipped
mail container home path does not trigger L7 because it lacks a trailing slash,
so no unused allowlist reserve is stored. The existing
`private-data-allowlist.txt` remains the L11-only path and glob allowlist.

Tracked status: the delivery base had zero tracked files under
`.opencode/loops/`, `.opencode/runs/`, `.opencode/handoffs/`, or
`docs/ai/runs/`. No tracked ephemeral file needed untracking. Per owner
decision Q2, `.opencode/runs/.gitignore` is now tracked with `*` and
`!.gitignore`, making the root `.gitignore` exception real for fresh clones
and pre-push.

Governance numbering: the actual delivery base carries DEC-01 through DEC-36,
so the next free entry is DEC-37. DEC-37 records this change and no prior entry
was renumbered.

## P2 path guards and gitignore (T1, T2)

`findRepoRuleProblems` rejects tracked files under `.opencode/loops/`,
`.opencode/runs/` except `.opencode/runs/.gitignore`, `.opencode/handoffs/`,
and `docs/ai/runs/` with a local-only message that names `git rm --cached`.
Mirror tests cover each prefix and the pass cases. The root `.gitignore`
carries loop, handoff, runs-contents with the tracked `.gitignore` exception,
and `docs/ai/runs/` entries. It does not blanket-ignore `.planning/`.
`.opencode/runs/.gitignore` is tracked as `*` and `!.gitignore` per Q2.

## P3 pull-request leak gate (T3)

`scripts/check-pr-hygiene.mjs` gates added lines, title, body, and commit
messages for L1 to L10, plus D1 ANSI escapes and D2 transcript framing in PR
title via commit scope, body, and commit messages only, never added lines.

Allowlist semantics are shared with the tracked backstop:

- One match-span containment helper runs patterns over original text and
  exempts a match only when its full `[start,end)` span is inside an occurrence
  of an allowlist entry's exact string for that file scope. Partial tokens and
  superstrings are not exempted, and only entries that cover a suppressed match
  are counted and printed.
- File-scoped allowlist entries apply to added lines and tracked files only.
  Titles, bodies, and commit messages are checked with an empty allowlist.
- `parseLeakAllowlist` trims fields, rejects empty values, globs, and
  whitespace fragments, and rejects strings that match no L1 to L10 rule.
- CLI main resolves base and head to full commit OIDs, passes explicit git cwd,
  reads `scripts/leak-allowlist.txt` from the resolved head commit blob rather
  than the dirty worktree, treats a missing head path as empty, and fails
  closed with a concise error on git or parse failure.
- Pull-request hygiene self paths are the pre-existing
  `scripts/check-pr-hygiene.mjs` and `tests/pr-hygiene.test.mjs` plus
  `scripts/leak-allowlist.txt`. The tracked-tree scanner excludes only
  `scripts/leak-allowlist.txt`; other scanner and test files are scanned for
  added lines and tracked content. Synthetic fixture literals are assembled
  from parts.
- Tests cover synthetic L1 to L10 shapes, explicit D1/D2 PR-title failures
  through commit scope, D1/D2 body and commit failures with added-line passes,
  new `.planning/` added-line failure, exact path and exact string allowlisting
  including same-path different-string rejection, real-allowlist near-miss and
  superstring failures across title, body, commit, and added line, parser
  validation, and CLI commit-tree binding. L10 hostnames are
  assembled in source so the scanner does not self-match.

## P4 tracked-tree backstop (T4)

`scripts/check-no-private-data.mjs` extends the tracked content scan with L1
to L10, generalizes L5 in place, keeps L11 credential, `.env`, and filename
behavior unchanged, reads the same exact allowlist with full match-span
containment, excludes `.planning/**` from L1 to L10 only, and scans scanner and
test files with only `scripts/leak-allowlist.txt` self-exempt. It prints only
used allowlist entries.

L5 `.ts.net` scope decision: the tracked-tree scan excludes `.planning/**` from
all L1 to L10 classes, including L5. Other tracked self files, including
scanner and test files apart from the allowlist file, are scanned by L5. Added
lines in `.planning/**` and in scanner or test files remain covered by L5 in
pull-request hygiene.

AC11 wording correction: the pre-existing Tailscale lookalike test now uses
`box.ats.net`, which contains no `.ts.net` label and is correctly ignored by
L5. The previous lookalike fixture was itself a `.ts.net` name matched by the
generalized L5 rule, so changing that fixture is the L5-mandated exception to
AC11's unmodified-tests wording. L11 tests remain unchanged.

## P5 governance, docs, and local relocation (T5, T6, T7)

GOV-11 is rewritten in `openspec/DECISIONS.md` and `engineering/WORKFLOW.md`,
reconciled in root `AGENTS.md`, and recorded in DEC-37. The qualified recording
rule states that durable decisions are recorded in canonical docs and
ephemeral decisions in their designated local-only homes, and neither source
counts as a failure when used for its designated class. DEC-37 corrects D1 and
D2 scope to PR title via commit scope, body, and commit messages only, never
added lines.

`engineering/WORKFLOW.md` adds G1 and G2 evidence guidance, defines the
L1 to L12 classes, and reconciles GOV-17 and reviewer-mount evidence so raw
host, fingerprint, and binding details stay local-only while published evidence
uses sanitized placeholders. `.github/pull_request_template.md` carries the
local-only reference rule, self-contained sanitized summary wording, the
one-off process execution environment identity field, and one reconciled G4
reviewer checklist item. `CONTRIBUTING.md` documents the new gates, allowlist
format, `.planning/` boundary, synthetic-fixture rule, and harness boundary.
`documentation-impact.md` records the GOV-15 impact assessment and
reconciliation, including the two named residuals: the pre-existing
`merge_group` stub and the legacy Python scanner.

- AC4 closeout deferral: both Phase 5 autonomy logs remain in their current
  local paths until the active hash-bound Phase 5 loops close or are released.
  No `docs/ai/runs/` path is tracked. The two global `/autonomous` template
  copies were confirmed byte-identical at
  `$OPENCODE_CONFIG_DIR/commands/autonomous.md` and
  `<installed-kit-root>/opencode/commands/autonomous.md`. Exact amended text in
  both copies:

  ```text
  autonomy_log: .opencode/runs/<slug>/autonomy.md
  Write `.opencode/runs/<slug>/autonomy.md` as the work proceeds, with:
  ```

- GOV-15 note: `documentation-impact.md` was produced retrospectively during
  review closure after implementation, not at the design stage. That timing
  gap is recorded rather than claimed as design-stage reconciliation.
- AC8 pending disposition: the Phase 5 base options (i), (ii), and (iii), the
  `oak deliver` branch-to-pull-request requirement, and forbidden direct-to-main
  variants are recorded in this change record. This change chooses no Phase 5
  base option. The Phase 5 delivery record itself remains pending owner
  disposition.

## P6 external verification and Phase 5 collision

Branch protection for `main` remains owner-side pending with the repository
owner with GitHub admin rights. `/usr/bin/gh` exists, but session shell
permission blocked `gh auth status`, `gh api repos/ClimbOutLabs/amanuensis/branches/main/protection`,
and direct `gh pr checks 1192` before execution. No protection or monitoring
attestation is claimed.

Phase 5 `.planning/` collision measurement (repeatable through
`node openspec/changes/ephemeral-records-off-github/phase5-compatibility.mjs --base origin/main --phase5 ac68b05b2 --harness-module "$HOME/.config/opencode-oak/scripts/deliver.mjs"`):

- Origin/main to Phase 5 candidate adds 220 `.planning` files and 34,971 added
  lines.
- `check-pr-hygiene` over the real diff exits 1 with 427 problems in 128
  `.planning` files: L3 121, L5 3, L6 2, L7 141, L9 121, L10 39. All 427 are
  in `.planning/` added lines.
- The installed pre-upload scanner blocks the same outgoing Phase 5 commits
  with `leak_check_blocked: L3=163, L5=3, L6=2, L7=146, L9=163`.
- `.planning/` paths absent from `origin/main` must stay out of an
  `origin/main`-bound PR diff unless the owner dispositions them. This corrects
  the earlier Phase 5 compatibility claim. The tracked-tree private-data gate
  passed on the Phase 5 tree only because `.planning/**` is excluded there;
  that does not make the Phase 5 diff compatible with the added-lines and
  pre-upload gates.

## Installed harness patch record (owner Q1=A)

The installed harness cannot source revision-controlled repository code
directly. This repository ships the exact reviewed patches, tests, pinned
locations, hashes, and install instructions under
`engineering/harness/oak-deliver-leak-check/`. The executable harness remains
the local installed copies at `$OPENCODE_CONFIG_DIR/scripts/` and the installed
kit package's `opencode/scripts/`. Kit pin is
`opencode-agent-orchestration-kit` 2.0.0.

- Patched hashes: `deliver.mjs`
  `a59c26ab671fc2677760e9ba33e57cdb4737cb0dca5c674a43cab6b17e512d8d`,
  `deliver.test.mjs`
  `c7764a6abc9b82fe1263f3c2319694e6c57d56c88a038952aaa538d7b5c2b389`,
  `deliver.d.mts`
  `f7e6f7736bd1c68d3eba1df29d71db40e5cf95f8a631afb7a6ed6260455875c9`.
- Baseline hashes are recorded in the README and the patches apply cleanly to
  them.
- Both installed copies run 66 of 66 harness tests. The check reads the
  allowlist from the outgoing commit tree, applies full match-span containment
  only to per-file added lines, never to title/body/commit text, reports only
  classes and counts, and fails closed on unavailable scanner input. When the
  branch has an `origin` remote-tracking ref that exists and is an ancestor of
  HEAD, the check scans only `<remote-tracking>..HEAD`; otherwise it falls back
  to `baseCommit..HEAD`. It keeps per-commit message and added-line checks for
  every outgoing commit and fails closed on tracking-ref or ancestry errors.
- Range correction after `95cdc6abbc5325e984031b8cb35a2c8d6f65659d`: the
  pre-upload scanner originally reblocked already-pushed commit `cc45f993a`
  because it rescanned `origin/main..HEAD` under the current allowlist and
  self-exemption rules. The 12 affected lines in
  `tests/private-data-scan.test.mjs` were synthetic fixtures later assembled
  from parts in `3f6456e3b`, and the extra L10 scanner literal was also removed
  in `3f6456e3b`. No historical allowlist entries or history rewrite were
  added. The range correction scans the 7 commits after
  `origin/fix/ephemeral-records-guardrails` at `d87cc7e2c` and passes on the
  guardrail branch.
- L10 decision: the harness has no generic machine-hostname regex and embeds no
  private hostname literal. Exact local indicators are read only from the
  local untracked `.opencode/runs/leak-indicators.txt` when present.
- What is shipped: patch files, test patch, hash pins, install instructions,
  and boundary evidence in the repository. What is not shipped: the executable
  harness modification itself, which lives only in the installed copies and can
  be overwritten by a kit upgrade.

## Validation

Validation runs locally with lightweight Node checks only. Local runtime is
Node v22.24.0 and pnpm 11.16.0 while `.nvmrc` names 22.23.2. No build, full
suite, or resource-intensive test was run on the local host.

| Step | Command or check                                 | Result                                                                                                                                                                                                                                                                                              |
| ---- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Five baseline commands on `origin/main`          | Exit 0, path:line sets match exactly (30, 514, 396, 11, 4); 955 redacted rows in `baseline-dispositions.md`.                                                                                                                                                                                        |
| 2    | `pnpm run test:repo-policy`                      | Exit 0, 37 of 37 tests passed.                                                                                                                                                                                                                                                                      |
| 3    | `pnpm run test:pre-push`                         | Exit 0, 42 of 42 tests passed.                                                                                                                                                                                                                                                                      |
| 4    | `pnpm check:repo-rules`                          | Exit 0, repository layout rules hold.                                                                                                                                                                                                                                                               |
| 5    | Synthetic `check-pr-hygiene` base/head CLI cases | Exit 0 clean and scope passes, exit 1 on every must-fail case, 10 PASS and 0 FAIL.                                                                                                                                                                                                                  |
| 6    | `pnpm test:private-data`                         | Exit 0, 8071 tracked files checked, tracked tree clean with 393 allowlist entries used and printed. Pre-change `origin/main` overlay reproduction: archived base tree with new scanners and allowlist overlaid and staged in a scratch repository, exit 0, 8059 tracked files, 393 entries printed. |
| 7    | Gitignore scratch tree                           | Loop, run, handoff, and autonomy-log artifacts ignored; `.planning/` visible; staging adds none of the artifacts.                                                                                                                                                                                   |
| 8    | Autonomy-log relocation hashes                   | Deferred to AC4 closeout because active Phase 5 loop contracts are hash-bound to live state.                                                                                                                                                                                                        |
| 9    | Staged name list review                          | Only explicit tracked paths staged; no ephemeral prefix or `.planning/` file staged.                                                                                                                                                                                                                |
| 10   | Pull-request CI                                  | Unknown pending, as recorded above; PR #1192 is open.                                                                                                                                                                                                                                               |
| 11   | Phase 5 compatibility measurement                | 220 `.planning` files and 34,971 lines added, 427 hygiene problems in 128 files, harness blocked with L3=163, L5=3, L6=2, L7=146, L9=163.                                                                                                                                                           |
| 12   | Installed harness tests in both copies           | Exit 0, 66 of 66 tests passed in each copy.                                                                                                                                                                                                                                                         |
| 13   | `check-pr-hygiene` on the correction branch diff | Exit 0, title/body/commit/added-lines clean, with only the pre-existing public allowed lines reported as used.                                                                                                                                                                                      |
| 14   | Prettier check on changed files                  | Exit 0, all matched files use Prettier style.                                                                                                                                                                                                                                                       |
| 15   | Phase 5 candidate SHAs                           | Origin/main `fe3d5f8afc66ca8d5b08dc6448d4bf999f170033`, Phase 5 candidate `ac68b05b2949733d3d3abed3f69642da53acbfdd`, merge base `25a5bd459255414fd9eeec8e9fd6a32528932ead`.                                                                                                                        |
| 16   | Harness range check on guardrail branch          | Exit 0. Remote-tracking ancestor `d87cc7e2c` limited scan to the 7 outgoing commits; title, body, commit messages, and added lines clean.                                                                                                                                                           |
