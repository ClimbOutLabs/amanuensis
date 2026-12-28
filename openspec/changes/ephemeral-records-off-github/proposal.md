# Proposal: Ephemeral owner-control records stay off GitHub

## Why

A sibling session wrote run-specific owner authorizations (a run id with a
buildbox validation authorization, and one replacement-run grant) into the
tracked `fix-context-token-bloat` design doc because GOV-11 told it to record
every owner decision in the active change's canonical record. The owner ruled
that internal run decisions must not enter public records. The edit was
discarded and preserved verbatim in a local autonomy log. The mechanism must
prevent recurrence across sessions and restarts.

Delivery must also stay pull-request-only. Nothing in the tree can stop a
direct push to `main`. Branch protection is a server-side setting that this
change verifies and records. It does not by itself configure that setting.

## Outcome

Ephemeral owner-control and run records never reach GitHub. Durable product
decisions stay versioned, as they are today. Delivery is always a pull
request and never a direct push to `main`.

The same rule covers private troubleshooting content more broadly. Raw logs,
transcripts, terminal output, and local file contents from the owner's box
never reach GitHub as text, test material, or pull-request matter. Only
abstracted and sanitized findings do. Two extra hygiene rules gate ANSI
escapes and transcript turn framing in pull-request titles via commit scope,
bodies, and commit messages, never added lines, and guidance G1 to G4 in the workflow evidence rules and the
pull-request template covers everything no regex can decide.

Three deterministic layers enforce this:

- Tracked-file path rules and `.gitignore` keep local-only homes out of Git.
- Pull-request hygiene gates block leak-class patterns in added lines, the
  pull-request title and body, and commit messages. The body is gated through
  the existing `PR_BODY` plumbing. No new workflow is added.
- A tracked-tree backstop in the private-data scanner blocks the same classes
  in already-tracked files, but only after a recorded baseline is fully
  dispositioned and an exact-string allowlist is in place.

## Classification boundary

Versioned records are durable product behavior, architecture, security and
privacy posture, shipped defaults, and any decision that changes the meaning
of a tracked artifact. The GOV-11 amendment in this change is versioned. The
same-commit timing rule is retained for this class only.

Local-only records live under `.opencode/runs/<slug>/`,
`.opencode/loops/<slug>.*`, and `.opencode/handoffs/`. They include run and
session ids and hashes, iteration budgets, retry and lock notes, run-scoped
authorizations and gate waivers as applied to one run, autonomy logs, loop
state and history, raw transcripts, and machine-local paths and hostnames in
logs.

Grey rulings are fixed in `design.md`. In short: an owner product approval
versions its substance, its decision reference, and the product-artifact
revision, while run ids stay local. A safety test-acceptance keeps its
run-disposition local and versions only tracked expectation changes. A
standing-procedure deviation is versioned at its canonical owner. A
candidate-specific deviation stays local and is summarized in sanitized form
in the pull-request body only when it affects the verdict.

## Scope

In scope are the repository layout guard, the gitignore entries, the
pull-request leak gates including the ANSI-escape and transcript-framing
rules in PR title via commit scope, body, and commit messages (never added lines), the tracked-tree backstop, the exact-string
allowlist, the baseline and its dispositions including the transcript
baseline, the GOV-11 rewrite with one new decision entry, the G1 to G4
guidance wording, the autonomy-log relocation, the pull-request template
wording, and the branch-protection verification record.

## Non-goals

This change does not choose the Phase 5 base strategy. Options (i), (ii), and
(iii) all stay possible and all require branch-to-pull-request delivery. This
change does not fix the 18 lineage conflicts. It adds no dependency, no new
workflow, and no pre-push hook. It adds no regex gate beyond the deterministic
net in `design.md`. It does not blanket-ignore `.planning/`. It
does not retroactively scrub historical `.planning/` evidence and it does not
rewrite history. It keeps loopback addresses, localhost, ports, and CIDR
ranges allowed. It does not gate generic email addresses. It does not claim
branch protection or a global harness amendment without recorded evidence.

## Authority and decisions

GOV-11 is amended by this change and recorded as the next free DEC entry on
the delivery lineage. No prior DEC entry is renumbered. GOV-13 keeps this
work as one spec in its own pull request. The pull-request template wording
is guidance for people. The deterministic body gate is the existing
pull-request hygiene job.

## Risk route

Standard. The change crosses repository rules, CI gates, governance text, and
local agent state. It touches no product runtime, stored data, or schema. The
design carries the boundary analysis required by GOV-16.
