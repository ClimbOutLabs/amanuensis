# Design: Ephemeral records off GitHub, product decisions versioned, PR-only delivery

Status: final spec for implementation. Sources: the researcher
`BEGIN_SPEC_INPUT` mechanism (classification boundary, mechanism items 1 to 8,
PR-only enforcement, AC1 to AC8) and the researcher addendum (deterministic
leak gates, pattern taxonomy L1 to L12, placements, allowlist, baseline,
historical scope, AC9 to AC12), incorporated verbatim in substance. Addendum
2 (no private troubleshooting content on GitHub, D1 to D3 gates, G1 to G4
guidance, AC13 to AC15) is incorporated as well. The addendum supersedes
prior AC3. This document records the disposition of every addendum element in
the final sections.

Note on literals: this file lives under `openspec/**`, which the new gates
scan. It therefore quotes patterns only as escaped regex source and refers to
canonical fixture strings by file and line pointer instead of spelling them
out. The literal must-fail and must-pass strings live only in the scanner
test files, the allowlist file, and the pre-existing canonical homes.

## Auto-forecast

- `estimated_scope`: `large`.
- `affected_files`: `scripts/check-repo-rules.mjs`, `tests/repo-rules.test.mjs`,
  `scripts/check-pr-hygiene.mjs`, `tests/pr-hygiene.test.mjs`,
  `scripts/check-no-private-data.mjs`, `tests/private-data-scan.test.mjs`,
  `scripts/leak-allowlist.txt` (new), `.gitignore`,
  `.opencode/runs/.gitignore` (tracked exception), `AGENTS.md`,
  `CONTRIBUTING.md`, `openspec/DECISIONS.md`, `engineering/WORKFLOW.md`,
  `.github/pull_request_template.md`, `engineering/harness/oak-deliver-leak-check/`
  (reviewed harness patch and instructions), and this change folder. Local-only
  runtime moves, including `.opencode/runs` logs and `.planning/` evidence
  absent from `origin/main`, remain outside the pull-request diff. Addendum 2
  adds no new runtime files: its two extra hygiene rules land in
  `scripts/check-pr-hygiene.mjs` and its guidance lands in
  `engineering/WORKFLOW.md` and the pull-request template.
- `suggested_phases`: P1 baseline and verification, P2 path guards, P3
  pull-request leak gate, P4 tracked-tree backstop, P5 governance and local
  relocation, P6 external verification records. Owner chose option A: one pull
  request with phases P1 to P6 executed in order, with T5 autonomy-log
  relocation and active loop-contract updates deferred to AC4 closeout until
  the active Phase 5 loops close or are released.

## Problem

GOV-11 required every owner decision to be recorded in the active change's
canonical record in the same commit as the work it enables. Applied literally
to run-scoped directions, that rule put one-off run authorizations and run ids
into a tracked design document in a public repository. The owner ruled that
internal run decisions must not enter public records. The mechanism must stop
the recurrence across sessions and restarts without weakening the versioning
of durable product decisions.

## Boundary analysis (GOV-16)

| Boundary        | Property                                                                     | Check                                      | Evidence                       |
| --------------- | ---------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------ |
| Tracked paths   | No tracked file under a local-only prefix                                    | `findRepoRuleProblems` in the layout job   | AC1 tests, green layout job    |
| Added content   | No leak-class string in any added line, title, body, or commit message       | Pull-request hygiene rules L1 to L10       | AC9 fixtures, hygiene job      |
| Tracked tree    | No undispositioned leak-class string in tracked files outside `.planning/**` | Private-data scanner plus exact allowlist  | AC10 baseline and dispositions |
| Local state     | Autonomy logs live only under `.opencode/runs/<slug>/`                       | Hash-preserving move, loop contract update | AC4 local hashes               |
| Governance text | GOV-11 states the versioned and local boundary                               | Text review against this design            | AC5                            |
| Delivery        | No direct push to `main` without a pull request                              | Server-side branch protection              | AC7 recorded verification      |

Failure modes: a sibling session reintroduces a run record through a shared
worktree, a false positive blocks a legitimate pull request, a local-only
path becomes a dead reference in a pull-request body, or a secret lands in a
local log. The path guard, the added-lines gate, the exact allowlist, and the
sanitized pull-request summary address these in that order. No single layer
is sufficient alone.

## Classification boundary (normative)

Versioned, in `openspec/DECISIONS.md` and the active change record: durable
product behavior, architecture, security and privacy posture, shipped
defaults, any decision changing tracked-artifact meaning such as spec text,
invariant tests, baseline pins, and thresholds, and the GOV-11 amendment
itself. Same-commit timing applies to this class only.

Local-only, under `.opencode/runs/<slug>/`, `.opencode/loops/<slug>.*`, and
`.opencode/handoffs/`: run and session ids and hashes, iteration budgets,
retry notes, lock holders, sibling-contention records, run-scoped
authorizations such as a one-run buildbox SSH grant or a replacement-run
grant, continue rulings and gate waivers as applied to one run, autonomy
logs, loop state and history, run summaries and events, raw transcripts, and
machine-local paths and hostnames in logs.

Grey rulings:

1. An owner product approval that enables a pull request versions its
   substance, the decision reference, and the product-artifact revision. Run
   and session ids stay local.
2. A safety test-acceptance keeps its run-disposition local. Only tracked
   expectation changes such as pins, baselines, and exit contracts are
   versioned, without run ids or acceptance narrative. The pull-request body
   carries a sanitized one-liner.
3. A standing-procedure deviation is versioned at its canonical owner. A
   candidate-specific deviation stays local and is summarized in sanitized
   form in the pull-request body only when it affects the verdict.
4. A one-off process direction such as a reviewer model or execution
   environment creates no DEC entry unless it creates a standing obligation.
   It is captured in the pull-request template identity block only.

A discarded tracked edit is preserved verbatim in the local autonomy log.
That preservation pattern is required for any future discard.

## Deterministic leak-gate taxonomy

Patterns are JavaScript regexes for the Node scanners. Scanner self-files are
exempt through the existing `SELF_PATHS` mechanism in
`scripts/check-pr-hygiene.mjs` or through the exact allowlist.

- L1 oak run id: `/\boak_\d{8}T\d{6}Z_[0-9a-f]{8}\b/`
- L2 session id: `/\bses_[0-9A-Za-z]{20,}\b/`. This extends the existing
  session rule in `scripts/check-pr-hygiene.mjs`.
- L3 CGNAT and Tailscale concrete IP:
  `/\b100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}\b(?!\s*\/\d{1,2}\b)/`.
  The CIDR lookahead spares the canonical `100.64.0.0/10` prose in
  `docs/install.mdx`.
- L4 RFC1918 concrete IP:
  `/\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})\b(?!\s*\/\d{1,2}\b)/`.
  The lookahead spares CIDR prose. A concrete RFC1918 fixture with a port is
  allowlisted by exact string.
- L5 Tailscale host: `/\b[a-z0-9-]+\.ts\.net\b/i`. This generalizes the
  existing rule in `scripts/check-no-private-data.mjs`. Extend that rule. Do
  not add a parallel one there.
- L6 concrete local name: `/\b[a-z0-9-]+\.local\b/i`. The placeholder form
  in `docs/install.mdx` passes because it is not a concrete name.
- L7 Unix absolute path: `/\/(?:home|Users|root)\/[A-Za-z0-9._-]+\//`.
  Known fixtures and one shipped path are allowlisted by exact string. The
  tilde form is not gated.
- L8 Windows absolute path: `/\b[A-Za-z]:\\Users\\[A-Za-z0-9._-]+\\/`
- L9 SSH user-at-host:
  `/\b[A-Za-z0-9._-]+@(?:\d{1,3}(?:\.\d{1,3}){3}|[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?:local|lan|internal|home))\b/i`.
  This is narrow by design. Generic email addresses are not gated.
- L10 machine hostname: no generic regex. An exact-string denylist is derived
  from the baseline in task T0. The words for the build host and the inference
  host alone are not gated.
- L11 secrets, env files, and keys: reuse the existing checks in
  `scripts/check-no-private-data.mjs` unchanged. No duplication.
- L12 loopback, localhost, ports, and CIDR ranges: an explicitly allowed
  canonical class. Never gate it.

## Placement

No new workflow is added. The existing layout job, the existing private-data
job, and the existing pull-request hygiene job carry the gates.

Added lines, the pull-request title and body, and commit messages are gated
by new entries in the `RULES` array of `scripts/check-pr-hygiene.mjs`, with
`where` covering body, commit, and added lines for classes L1 to L10. The
body is deterministically gated through the existing `PR_BODY` environment
plumbing in the hygiene workflow. Template text remains guidance for people.
Commit messages are inherited through the existing commit reading. No
separate hook is added.

The tracked-tree backstop extends the pattern list in
`scripts/check-no-private-data.mjs` with L1 to L10 and the same exact-string
allowlist. It becomes blocking only after task T0 completes.

The layout guard in `scripts/check-repo-rules.mjs` owns only the ephemeral
path prefixes listed under task T2. It gains no content regexes.

Content-pattern ownership is therefore split: `check-pr-hygiene.mjs` owns
diff, body, and commit gating. `check-no-private-data.mjs` owns the tracked
backstop and all L11 behavior. `check-repo-rules.mjs` owns path prefixes
only.

## No private troubleshooting content on GitHub (Addendum 2)

Owner rule: content obtained during private or local troubleshooting must not
reach GitHub in any form. That covers raw log excerpts, chat or conversation
transcripts and quoted turns, terminal output, local file contents from the
owner's box, and tool or session traces. It applies to committed text, docs,
and specs, to test fixtures, snapshots, and assertions, to commit messages,
and to pull-request title and body matter. Only abstracted and sanitized
findings may enter GitHub: generalized descriptions, synthetic or redacted
examples, error classes, counts, and verdicts. This rule makes the
troubleshooting-specific case explicit in its existing owners. It creates no
parallel rulebook. Existing anchors are the invented-fixture-data rule in
`AGENTS.md`, the no-raw-transcript evidence rules in
`engineering/WORKFLOW.md`, and the no-raw-transcript line in the pull-request
template.

Deterministic gates for this rule are only D1, D2, and D3. Everything else is
guidance plus review. No class outside D1 to D3 may be implemented as a regex
gate.

- D1, ANSI escapes: `/\x1b\[[0-9;]*[A-Za-z]/` in
  `scripts/check-pr-hygiene.mjs`, scoped to PR title via commit scope, body,
  and commit messages only. Never added lines, because terminal-rendering
  fixtures legitimately contain escapes. False-positive cost in scope is near
  zero.
- D2, transcript turn framing: `/^\s*(Human|Assistant|User|You):\s+\S/m`
  in `scripts/check-pr-hygiene.mjs`, scoped to PR title via commit scope, body,
  and commit messages only. Never added lines, because chat-product fixtures
  legitimately contain role turns and the false-positive cost there is
  unacceptable. Disposition: D2 is **kept** in body and commit scope, with the
  PR title read through commit scope. Rationale: the scope restriction removes
  the unacceptable-cost class, since product fixtures live in added lines.
  Turn framing in a pull-request title, body or commit message has near-zero
  legitimate use, and that scope is exactly where raw pastes arrive.
  Demotion to guidance-only was considered and rejected for that reason. The
  scope-proof tests in AC13 must pass either way, so a future false-positive
  surprise can demote D2 by recorded decision without redesign.
- D3: all Addendum 1 L1 to L12 identifier, path, and host patterns with their
  unchanged scopes, including added lines. These are the deterministic net
  for log excerpts, which leak through identifiers.

Explicitly not gateable, assigned to guidance and review: raw log-line shapes
such as timestamps, levels, and stack lines, which are shape-identical to
legitimate product and public text; tool-output dumps as such; chat or local
file content as such; and abstraction quality.

Guidance, written into the evidence rules of `engineering/WORKFLOW.md` near
its existing transcript rules and into the pull-request template:

- G1, synthetic-only fixtures: fabricate minimal reproductions with invented
  data. Never paste real logs, transcripts, or tool output into fixtures,
  snapshots, or assertions, even partially.
- G2, abstraction standard: evidence text states the failure class, the
  deciding condition, and counts or verdicts. Any cited deciding line is
  paraphrased with identifiers replaced by placeholders such as `<host>`,
  `<run-id>`, and `<path>`, following the L1 to L12 classes. A verbatim quote
  is allowed only when the line contains zero private content.
- G3, pull-request sanitization: the template gains an explicit line that no
  private troubleshooting content, meaning logs, transcripts, terminal or
  tool output, and local file contents, may appear in the diff, body, commits,
  or evidence. The description carries a self-contained sanitized summary and
  cites any local-only reference under `.opencode/runs/<slug>/` only as a
  path, never as the only place the evidence exists.
- G4, reviewer checklist: the template's review and evidence section gains one
  checklist item stating that no private troubleshooting content appears in
  the diff, body, commits, or evidence, and that deciding lines are sanitized
  per G2. The template also notes that author-local provenance such as raw
  session exports, transcripts, and session ids stays local-only under
  `.opencode/runs/<slug>/` and is not published.

Grey cases:

- Minimal excerpt for actionable security or bug evidence: the shortest
  excerpt, identifiers redacted to placeholders, and no surrounding log
  context. Any verbatim-excerpt owner exception is recorded local-only under
  `.opencode/runs/<slug>/`. Only the versioned substance enters GitHub, per
  the classification boundary.
- Already-public upstream error text and logs are not private troubleshooting
  content. They are quotable with attribution, still subject to L1 to L12
  scrubbing.
- A synthetic reproduction of a real failure, with invented values in the
  same class, is allowed and preferred over any excerpt.
- Verbatim preservation in the autonomy log is compatible with this rule. Its
  home is local-only and gitignored, outside GitHub scope. The rule governs
  GitHub artifacts only.

## Allowlist

A new file `scripts/leak-allowlist.txt` holds one entry per line in the form
path, tab, exact matched string, tab, rationale. Fields are trimmed and must be
non-empty. Paths and strings must not contain whitespace or glob characters,
and each string must match at least one L1 to L10 rule. Path-only and glob
exemptions are forbidden for L1 to L10. The existing glob allowlist for
private-data scanning remains L11-only and unchanged. Entries are printed when
used, and only entries that actually cover a suppressed match are counted.

Both scanners use one shared match-span containment helper. Patterns run over
the original text and a match is exempt only when its complete [start, end)
span is contained in an occurrence of an allowlist entry's string for that
scope. Partial tokens and superstrings are never exempted by substring
blanking. File-scoped path and string entries apply to added lines and tracked
files only. They are never applied to pull-request titles, bodies, or commit
messages, which are checked with an empty allowlist.

Canonical entries seeded from the addendum, each by exact path and string: the
standing buildbox SSH string already public in `AGENTS.md` and
`engineering/WORKFLOW.md`, with the rationale that the standing procedure is
already public. The same string in the privacy-aware-inference verification
record is allowed by exact entry by default. The owner may instead direct
that it be scrubbed. That choice is recorded in task T0 evidence and is not
assumed here. A dogfood credentials fixture path under a home directory and
one concrete RFC1918 fixture with a port are allowlisted by exact string. The
shipped mail container home path has no trailing slash and does not trigger
L7, so no allowlist entry is stored for it.

Self-exemption scope:

- `scripts/leak-allowlist.txt` must spell the strings it exempts, so it joins
  the pre-existing hygiene self paths `scripts/check-pr-hygiene.mjs` and
  `tests/pr-hygiene.test.mjs` in pull-request hygiene, and it is the single
  self-exempt path in `scripts/check-no-private-data.mjs`. Entries remain
  reviewable in the diff and printed when used.
- Pull-request hygiene self paths are `scripts/check-pr-hygiene.mjs`,
  `tests/pr-hygiene.test.mjs`, plus `scripts/leak-allowlist.txt`; other scanner
  and test files are scanned as added lines. Tracked-tree self-exemption is
  only `scripts/leak-allowlist.txt`. Test fixtures are built from parts so no
  whole-file exemption is needed.
- L5 applies to tracked files except `.planning/**`, which is excluded from
  all L1 to L10 tracked-tree checks, and except the allowlist self path. Added
  lines in `.planning/**`, scanner files, and test files remain subject to L5
  in pull-request hygiene.

## Baseline (task T0, implementer-run)

No baseline exists yet. The research session had no shell access, so no hit
counts are known and none may be reported as known. The implementer runs:

```sh
git ls-files | xargs grep -nE 'oak_[0-9]{8}T[0-9]{6}Z_[0-9a-f]{8}|ses_[0-9A-Za-z]{20,}' | tee baseline-runs.txt
git ls-files | xargs grep -nE '100\.(6[4-9]|7[0-9]|8[0-9]|9[0-9]|1[01][0-9]|12[0-7])\.[0-9]{1,3}\.[0-9]{1,3}|(^|[^0-9])(10\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}|172\.(1[6-9]|2[0-9]|3[01])\.[0-9]{1,3}\.[0-9]{1,3}|192\.168\.[0-9]{1,3}\.[0-9]{1,3})' | tee baseline-ips.txt
git ls-files | xargs grep -nEi '/(home|Users|root)/[A-Za-z0-9._-]+/|[A-Za-z]:\\Users\\[A-Za-z0-9._-]+\\|[a-z0-9-]+\.(ts\.net|local)\b' | tee baseline-paths.txt
git ls-files | xargs grep -nE '[A-Za-z0-9._-]+@[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}' | tee baseline-ssh.txt
git ls-files | xargs grep -nP '\x1b|^\s*(Human|Assistant|User|You):\s' | tee baseline-transcript.txt
```

The fifth command is the Addendum 2 transcript baseline. Its hits are
expected to concentrate in chat-product tests and docs and in scanner
self-files, which is the scope evidence for D2's title-through-commit, body, and commit-message ruling.
That expectation is not a result. The implementer records the actual output
and dispositions it like every other hit.

Hit format is path, line, class, and truncated matched text. Evidence is the
five outputs, or a tracked summary of them in this change's verification
record, plus a disposition for every hit: allowlist-exact, fixture,
historical-path, or real-leak-fixed. Baseline evidence files themselves are
local or summarized with truncated matches. They are never committed raw,
because a raw baseline is itself private troubleshooting content.

The grep expressions are a baseline approximation. The JavaScript regexes in
the taxonomy are normative for the gates. The L10 denylist is derived from
these hits during disposition.

Ordering is fixed: the added-lines, body, and commit gate blocks immediately.
The tracked-tree gate blocks only after the baseline is recorded, every hit
is dispositioned, and the gate is demonstrably green on the pre-change tree
plus the allowlist.

## Historical scope

The tracked-tree content scan excludes `.planning/**`. Rationale: recorded
historical evidence contains personal home-directory paths, and that evidence
is not retroactively scrubbed. No history rewrite occurs in this change. The
added-lines, body, and commit gate applies to new `.planning/` content
without exception. The existing gitignore entries for pull-request body
scratch files stay unchanged.

## PR-only delivery

Existing contracts already require delivery through `oak deliver` from a
feature branch and prohibit default-branch pushes, force pushes, and merges.
CI triggers on pull requests and merge groups only. The remaining gap is
server-side: nothing in the tree prevents a direct push to `main`.

This spec does not choose among the three Phase 5 base options. Each option
is compliant only when delivered through `oak deliver` from a feature branch
as a pull request to `main`: (i) a lineage merge or rebase on the branch then
a pull request, (ii) a cherry-pick onto an `origin/main`-based branch then a
pull request, (iii) a stacked pull request on a lineage base. Any direct
push, cherry-pick, or merge to `main` outside `oak deliver` is forbidden.
The owner choice, when made, is recorded separately under the classification
boundary.

## Acceptance criteria

- AC1: Tracking any file under `.opencode/loops/`, `.opencode/runs/` except
  its `.gitignore`, `.opencode/handoffs/`, or `docs/ai/runs/` fails
  `pnpm check:repo-rules` with a local-only message. Tests cover each prefix
  and the pass cases. The layout job is green on a clean tree.
- AC2: The root `.gitignore` entries exist. Loop, run, and handoff artifacts
  in a test tree show as ignored in `git status`, and `git add -A` stages
  none of them.
- AC3: Superseded by AC9 to AC12. See the disposition section.
- AC4: Both phase05 autonomy logs exist under `.opencode/runs/<slug>/` with
  prior content preserved. No `docs/ai/runs/` path remains tracked or needed.
  Closeout status: deferred until the active hash-bound Phase 5 loops close or
  are released; see `verification.md`.
- AC5: GOV-11 in `openspec/DECISIONS.md` and `engineering/WORKFLOW.md` states
  the versioned and local boundary with the grey rulings. One new DEC entry
  records this amendment. No prior DEC entry is renumbered.
- AC6: The pull-request template states the local-only reference rule and the
  evidence block stays sanitized. Any global autonomous-spec amendment is
  recorded at its confirmed location, or recorded as a named pending item.
- AC7: Branch-protection verification is recorded with command output or an
  admin attestation showing that `main` requires a pull request and the
  required checks, or it is recorded as owner-side pending with a named
  owner. It is never claimed without evidence.
- AC8: The Phase 5 delivery record states options (i), (ii), and (iii) all
  require `oak deliver` branch-to-pull-request delivery, forbids direct-to-main
  variants, and records the owner choice separately when made. Status: pending
  owner disposition in `verification.md`; this change chooses no base option.
- AC9 (amended by Addendum 2): Every L1 to L10 class is implemented as a regex
  with an exit-1 failure in its named job. No gate path relies on agent
  judgment. Tests in `tests/pr-hygiene.test.mjs` and
  `tests/private-data-scan.test.mjs` prove this with **synthetic,
  shape-identical identifiers supplied as in-memory scanner inputs**, in the
  existing test style. A synthetic run-id-and-session-id fixture fails as an
  added line, as a commit message, and in the pull-request body. Embedding
  the real discarded-diff text, or the real discarded-diff run id preserved
  in the local autonomy log, in any tracked file is **forbidden**. That text
  is itself private troubleshooting content and trips the L1 tracked
  backstop. The self-path exemption covers pattern literals only, never real
  content. Test meaning is unchanged: the regexes match shape, not provenance.
  Canonical allowlisted strings, the canonical CIDR range, loopback,
  localhost, the placeholder local name, and scanner self-files pass.
- AC10: The five baseline outputs are recorded in this change's evidence with
  every hit dispositioned. The tracked-tree gate is demonstrably green on the
  pre-change tree plus `scripts/leak-allowlist.txt`. The CI log prints
  allowlist entries that were used.
- AC11: L11 secrets and env behavior is unchanged, with existing tests passing
  unmodified except for additions. `scripts/check-repo-rules.mjs` contains no
  content regexes beyond the prior path rules. Correction note: the
  pre-existing Tailscale lookalike test was updated to `box.ats.net`, which
  contains no `.ts.net` label and is correctly ignored by L5. The previous
  tailnet-suffixed lookalike fixture was itself a `.ts.net` name matched by the
  generalized L5 rule, so changing it is the L5-mandated exception to the
  unmodified-tests wording. L11 tests remain unchanged.
- AC12: Tracked `.planning/**` hits do not fail the tracked-tree gate. A new
  `.planning/` added line carrying an L1 or L7 pattern fails the hygiene gate.
  Test fixtures prove both halves.
- AC13: D1, and D2 as kept above, are implemented in
  `scripts/check-pr-hygiene.mjs` in PR title via commit scope, body, and
  commit messages only, with tests: an ANSI escape in a pull-request title or
  body fixture fails; an ANSI escape in an added test-fixture line passes,
  proving scope; a transcript-framing fixture in the title or body fails; the
  same framing in added lines passes, proving scope either way.
- AC14: `engineering/WORKFLOW.md` and the pull-request template carry the G1
  to G4 wording, including the reviewer checklist item. No new tracked file
  contains private troubleshooting content, evidenced by the dispositioned
  transcript baseline in AC15.
- AC15: The baseline includes the fifth transcript command from the baseline
  section. Its output is recorded in the same hit format and dispositioned
  like every other hit. No results are claimed before the implementer runs it.

## Atomic tasks

- T0 Baseline and verification first. Run the five baseline commands,
  including the Addendum 2 transcript command, and record the outputs.
  Disposition every hit. Derive the L10 denylist.
  Confirm tracked status of every ephemeral prefix with `git ls-files`.
  Confirm the next free DEC number on the delivery lineage. The origin/main
  delivery base ends at DEC-36, so DEC-37 is the next free number and no prior
  entry is renumbered. Confirm both global autonomous-spec locations and their
  exact wording. If any ephemeral file is currently tracked,
  untrack it with `git rm --cached` while preserving the local copy
  byte-for-byte, in the same change and before enabling its guard. Record the
  disposition for the privacy-aware-inference verification strings: allowlist
  exact by default, scrub only on an owner direction.
- T1 Path guard. Extend `findRepoRuleProblems` in
  `scripts/check-repo-rules.mjs` for the four ephemeral prefixes with a
  local-only message. Add mirror tests to `tests/repo-rules.test.mjs`. No
  content regexes are added there. Covers AC1 and AC11 in part.
- T2 Gitignore. Add the loop, handoff, `docs/ai/runs/`, and runs-contents
  entries with the single `.gitignore` exception. Do not blanket-ignore
  `.planning/`. Covers AC2.
- T3 Pull-request leak gate. Add L1 to L10 rules to
  `scripts/check-pr-hygiene.mjs` covering body, commit, and added lines. Add
  D1 and D2 in PR title via commit scope, body, and commit messages only, never
  added lines. Consult `scripts/leak-allowlist.txt` for exact exemptions and
  add that file to the self-exempt set. Add must-fail and must-pass fixtures
  to `tests/pr-hygiene.test.mjs` using synthetic shape-identical identifiers
  as in-memory inputs only: the run-id fixture in all three positions, the
  `.planning/` added-line case, the D1 and D2 title, body, commit, and
  added-line scope proofs from AC13.
  Covers AC9, AC12 in part, and AC13.
- T4 Tracked-tree backstop. Extend `scripts/check-no-private-data.mjs` with
  L1 to L10, generalizing the existing Tailscale-host rule instead of
  duplicating it, consulting the same allowlist, and excluding `.planning/**`
  from the tracked scan. Create `scripts/leak-allowlist.txt` with the
  canonical exact entries. Add fixtures to
  `tests/private-data-scan.test.mjs`, including the tracked `.planning/`
  pass case. Enable blocking only when T0 is complete and the gate is green
  on the pre-change tree plus the allowlist. Covers AC9, AC10, AC11, and
  AC12 in part.
- T5 Autonomy relocation. The future-contract template was updated at both
  confirmed global `/autonomous` locations during this change. Moving both
  phase05 autonomy logs from `docs/ai/runs/<date>-<slug>/` to
  `.opencode/runs/<slug>/autonomy.md` and updating the `autonomy_log` value in
  both active loop contracts is deferred to AC4 closeout until the active
  hash-bound Phase 5 loops close or are released. At closeout, preserve content
  with before and after hashes recorded locally. Covers AC4, deferred.
- T6 Governance rewrite. Rewrite GOV-11 in `openspec/DECISIONS.md` and
  `engineering/WORKFLOW.md` with the classification boundary and grey rulings.
  In the same `engineering/WORKFLOW.md` edit, add the G1 and G2 evidence
  guidance near its existing transcript rules, plus the grey-case rulings.
  Add the new DEC entry at the number confirmed in T0. Renumber nothing.
  Covers AC5 and AC14 in part.
- T7 Template and global wording. Update the evidence block of
  `.github/pull_request_template.md` with the local-only reference rule, the
  G3 sanitization line, and the G4 reviewer checklist item. Amend the global
  autonomous spec only at the exact location confirmed in T0, or record it as
  a named pending owner-side item. Covers AC6 and AC14 in part.
- T8 Branch protection record. Run the verification in task T7 of the
  validation plan. Record evidence or a named pending owner. Covers AC7.
- T9 Phase 5 non-choice record. Ensure the Phase 5 delivery record states the
  three options, the `oak deliver` requirement, and the forbidden variants,
  with the owner choice recorded separately when made. Covers AC8.
- T10 Commit discipline. Commit explicit path lists only. Keep hooks intact.
  Before delivery, check the staged name list against the ephemeral prefixes.

Ordering constraints: T0 precedes T4 enablement. T3 may block immediately.
T1 and T2 land together so a tracked ephemeral file fails CI rather than
being staged silently. T5 relocation and active loop-contract updates are
deferred to AC4 closeout until both active Phase 5 loops close or are released;
before and after hashes are taken locally at that closeout before the move.

## Validation plan (in order)

1. T0 baseline commands from this design, all five including the transcript
   command, with outputs saved and every hit dispositioned in this change's
   evidence.
2. `pnpm test:repo-policy`, which runs the hygiene, repo-rules, and
   new-assertions suites.
3. `pnpm test:pre-push`, which runs the private-data scan suite among others.
4. `pnpm check:repo-rules` on the clean candidate tree.
5. `pnpm check:pr-hygiene` against synthetic base and head revisions carrying
   the synthetic must-fail fixture as an added line, and runs with the
   fixture in the title, body, and a commit message, plus the D1 and D2
   title-fail via commit scope and body-fail proofs, and the added-line-pass
   scope proofs from AC13.
6. `pnpm test:private-data`, plus a run of the tracked-tree gate on the
   pre-change tree to prove it is green with the allowlist and prints the
   entries used.
7. Gitignore evidence: `git status` and `git check-ignore -v` on a scratch
   tree with loop, run, and handoff artifacts, showing every artifact ignored
   and none staged by `git add -A`.
8. Relocation evidence at AC4 closeout, deferred while active Phase 5 loops
   remain open: matching before and after hashes for both autonomy logs,
   recorded in the local run record and never committed.
9. `git diff --cached --name-only` review against the ephemeral prefixes
   before any delivery.
10. CI on the pull request: layout job, private-data job, and hygiene job all
    green, with the branch-protection record from AC7 attached as evidence or
    as a named pending item.

## Non-goals

Choosing Phase 5 base option (i), (ii), or (iii). Fixing the 18 lineage
conflicts. New dependencies or a new workflow. Pre-push hooks. Blanket
ignoring `.planning/`. Retroactive scrubbing or history rewriting.
Renumbering any DEC entry. Gating loopback, localhost, ports, CIDR ranges,
generic email, tilde paths, or the bare words for the build and inference
hosts. Any regex gate outside D1 to D3, including raw log-line shapes and
tool-output dumps. Claiming branch protection or a global harness amendment
without evidence.

## Risks and accepted tradeoffs

A sibling session can still write a run record through a shared worktree
between edits, so the path guard, the leak gate, and the governance rewrite
must land together rather than alone. Exact-string allowlisting trades a
little maintenance for a low false-positive rate. The grep baseline is an
approximation of the JavaScript gates, so disposition must also rely on the
tracked-tree gate run in step 6 of the validation plan. Local logs can still
hold sensitive material, which is bounded by keeping them local-only. The
existing private-data scanner alone does not cover run ids or machine paths,
so this change does not rely on it for those classes before T4.

## Disposition of addendum elements

- (1) Pattern taxonomy L1 to L12: incorporated in full in the taxonomy
  section. L5 extends the existing private-data rule. L10 has no generic
  regex. L11 is reused unchanged. L12 is never gated.
- (2) Placement: incorporated. Rules live in `check-pr-hygiene.mjs` for body,
  commit, and added lines. The tracked backstop lives in
  `check-no-private-data.mjs`. Path prefixes stay in `check-repo-rules.mjs`
  only. No new workflow. One clarification added: both scanners consult the
  shared allowlist and the allowlist file itself is self-exempt, because it
  must spell the strings it exempts.
- (3) Allowlist: incorporated, including the tab-separated format, printed
  use, the ban on path-only and glob exemptions for L1 to L10, and the
  L11-only status of the existing glob allowlist. Canonical entries are
  seeded by pointer-and-rationale in task T4, with exact strings spelled only
  in the allowlist file and the scanner tests.
- (4) Baseline: incorporated as task T0 with the four commands verbatim. No
  hit counts are claimed. Ordering incorporated: added-lines gate immediate,
  tracked-tree gate after baseline and dispositions.
- (5) Historical scope: incorporated. `.planning/**` is excluded from the
  tracked-tree scan only. New `.planning/` content is gated without exception.
- (6) Delta: incorporated. Prior AC3 is superseded by AC9 to AC12. The prior
  restriction of the diff guard to `openspec/**`, `docs/**`, and
  `engineering/**` added lines is rejected as superseded: the addendum gates
  added lines in all files, plus title, body, and commits. AC1, AC2, AC4,
  AC5, AC6, AC7, and AC8 are unchanged.
- (7) Suggested acceptance criteria: incorporated as AC9 to AC12.
- (8) Unknowns: incorporated as T0 outcomes. Baseline counts and dispositions
  are implementer-produced evidence. The privacy-aware-inference strings
  default to allowlist-exact with an owner override recorded in T0. The L10
  denylist is derived during T0 disposition.

### Disposition of Addendum 2 elements

- (1) No-private-troubleshooting-content rule: incorporated as its own design
  section. It extends the existing owners in `AGENTS.md`,
  `engineering/WORKFLOW.md`, and the pull-request template. No parallel
  rulebook is created.
- (2) Deterministic gates: D1 incorporated in PR title via commit scope,
  body, and commit messages only. D2 incorporated in the same title, body, and
  commit scope only, **kept rather than demoted**, with the rationale recorded
  in the D2 bullet: the scope restriction removes the unacceptable-cost
  added-lines class, and turn framing in title, body, or commit text has
  near-zero legitimate use. D3 is Addendum 1 L1 to L12 unchanged. No other
  regex gate is permitted.
- (3) Guidance G1 to G4: incorporated. G1 and G2 go to the
  `engineering/WORKFLOW.md` evidence rules in task T6. G3 and G4 go to the
  pull-request template in task T7.
- (4) Grey cases: incorporated in the Addendum 2 section, including the
  minimal-redacted-excerpt rule with local-only exception recording, public
  upstream text quotable with attribution under L1 to L12 scrubbing, synthetic
  reproductions preferred, and autonomy-log verbatim preservation confirmed
  compatible because its home is local-only.
- (5) Deltas: AC9 amended to synthetic in-memory fixtures with real
  discarded-diff content forbidden in tracked files. AC13, AC14, and AC15
  added. AC10 updated from four baseline outputs to five. All other prior ACs
  unchanged.
- (6) Labels: incorporated. D1 to D3 are exit-1 gates in the existing hygiene
  job. G1 to G4 are guidance plus reviewer checklist. No unlisted class may
  become a regex.

## GOV-14 and GOV-15 review correction record

Corrections applied after the consolidated GOV-14/GOV-15 review at reviewed
HEAD `d87cc7e2c5a8bfe598fd4ce814e3fc0800766bdf` on base
`fe3d5f8afc66ca8d5b08dc6448d4bf999f170033`. Correction tested code commit:
`3f6456e3b81e42ddf0c37950db4f645b6a766c22`; evidence-only verification commit:
`b0cf75122452a9de6080fa8c229de9d10e016cca`; closure code commit:
`aaa06bb0e30708ecb088b7013b5db95120e33c8d`; current GOV-15 doc-record
correction candidate: `60e88f170b0a4af00d3ab51fee6f9dd64e931c41` (this docs-only
correction applies on top). Phase 5 candidate:
`ac68b05b2949733d3d3abed3f69642da53acbfdd` (merge base
`25a5bd459255414fd9eeec8e9fd6a32528932ead`):

- Allowlist semantics: one shared full match-span containment helper in both
  scanners, parser hardening, commit-tree binding for the hygiene CLI, and no
  file-scoped allowlist application to titles, bodies, or commit messages.
- Self-exemptions narrowed to the pre-existing hygiene self paths plus the
  allowlist file in hygiene, and only the allowlist file in the tracked-tree
  backstop. Test literals are assembled from parts. L5 applies to tracked
  scanner and test files and to `.planning/**` added lines, while `.planning/**`
  remains excluded from tracked-tree L1 to L10 checks.
- Phase 5 `.planning/` collision measured on the real candidate: 220 added
  `.planning` files and 34,971 added lines produce 427 hygiene problems in 128
  files (L3 121, L5 3, L6 2, L7 141, L9 121, L10 39). The pre-upload scanner
  blocks the same candidate with L3 163, L5 3, L6 2, L7 146, L9 163. Any
  `.planning/` path absent from `origin/main` must stay out of an
  `origin/main`-bound PR diff unless the owner dispositions it. This change
  still chooses no Phase 5 base option.
- GOV-11 wording qualified in `AGENTS.md`, `openspec/DECISIONS.md`,
  `engineering/WORKFLOW.md`, and DEC-37 so durable decisions and ephemeral
  decisions are each recorded in their designated homes and neither source is
  a failure when used for its designated class. DEC-37 records the actual D1
  and D2 scope (PR title via commit scope, body, and commit messages only,
  never added lines).
- Baseline evidence is expanded in `baseline-dispositions.md` with one
  redacted row for each of the 955 baseline hits, including the four D2
  transcript hits and 98 approximation-only hits.
- Owner decisions Q1=A and Q2: the reviewed `oak deliver` pre-upload check is
  pinned as patches, tests, and install instructions under
  `engineering/harness/oak-deliver-leak-check/` because the installed harness
  cannot read revision-controlled repository code directly. The repo ships the
  reviewed patch and test evidence, while the executable harness remains the
  local installed copies. `.opencode/runs/.gitignore` is tracked as `*` and
  `!.gitignore`.
- Pre-upload range correction after `95cdc6abbc5325e984031b8cb35a2c8d6f65659d`:
  the installed scanner reblocked already-pushed commit `cc45f993a` because it
  rescanned `origin/main..HEAD` under the current allowlist and self-exemption
  rules. The patch now scans `<remote-tracking>..HEAD` when the branch's
  `origin` tracking ref exists and is an ancestor of HEAD, falls back to
  reviewed `baseCommit..HEAD` otherwise, keeps per-commit added-line and
  message checks, and fails closed on ref or ancestry errors. Patched harness
  hashes and 66-of-66 test evidence are recorded in `verification.md` and the
  harness README. No historical allowlist entries or history rewrite were
  added.
- AC4 remains deferred until both active Phase 5 loops are closed or released.
  AC8 remains pending owner disposition in `verification.md`. Branch
  protection remains owner-side pending. Residuals not expanded in this
  change: the pre-existing merge_group stub and the legacy Python private-data
  scanner.

## Task Contract

- `objective`: Ephemeral owner-control records never reach GitHub. Product
  decisions stay versioned. Delivery is always a pull request, never a direct
  push to `main`.
- `success_criteria`: AC1, AC2, AC4 to AC15 as written in this design. AC3 is
  superseded and AC9 is amended to synthetic fixtures. AC4 closeout remains
  deferred until active Phase 5 loops close, and AC8 remains pending owner
  disposition, as recorded in `verification.md`.
- `non_goals`: As listed in the non-goals section.
- `assumptions`: Researcher evidence pointers are accurate. T0 resolved the
  baseline results, L10 contents, DEC-37 number, both global
  autonomous-template locations, and global harness internals.
  Branch-protection verification remains owner-side pending.
- `open_questions`: none blocking this spec. AC4 relocation and active
  loop-contract updates remain deferred to closeout, and AC8 Phase 5
  disposition remains owner-side pending, as recorded in `verification.md`.
  No T0 item remains open.
- `accepted_tradeoffs`: Exact-string allowlisting over path exemptions.
  Added-lines gating over whole-tree retroactive blocking. Grep baseline as
  evidence with the JavaScript gates as the normative check.
- `validation`: The ten ordered steps in the validation plan.
- `ask_abort_triggers`: Baseline hits that cannot be dispositioned without
  owner direction. Tracked ephemeral files whose untracking would disrupt an
  active sibling run. The global autonomous spec cannot be located. Owning
  evidence shows a real leak in canonical text that needs an owner scrub
  decision beyond the default allowlist-exact entries.

`implementation_decisions_count`: 10. `testing_decisions_count`: 8.
`slices_defined`: 11 (T0 to T10), grouped into phases P1 to P6.
