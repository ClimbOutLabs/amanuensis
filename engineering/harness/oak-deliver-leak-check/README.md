# Oak deliver pre-upload leak check (reviewed harness patch)

This directory versions the reviewed `oak deliver` pre-upload leak check as
patches, tests, pinned locations, and install instructions. The executable
harness itself lives outside this repository. This directory ships the exact
reviewed patch and test evidence; it does not make CI execute the harness.

## Pin and boundaries

- Kit pin: `opencode-agent-orchestration-kit` 2.0.0.
- Installed locations:
  - OpenCode config copy: `$OPENCODE_CONFIG_DIR/scripts/deliver.mjs`,
    `deliver.d.mts`, `deliver.test.mjs`.
  - Global kit payload copy: `<installed-kit-root>/opencode/scripts/deliver.mjs`,
    `deliver.d.mts`, `deliver.test.mjs`.
- Baseline hashes:
  - `deliver.mjs`: `1a8679696110d6833344bbf4e74eda6b551e89af04ce4837e2cb983c5edd086b`
  - `deliver.test.mjs`: `75bc2b006293cbc67b27b88d2164a06cb3cbd40daf95dd9a54fd9f13a00ec7de`
  - `deliver.d.mts`: `190487951418c1cc8820938beac0499e2696e025c64c4a8d6afc1f022f67e5c9`
- Patched hashes:
  - `deliver.mjs`: `a59c26ab671fc2677760e9ba33e57cdb4737cb0dca5c674a43cab6b17e512d8d`
  - `deliver.test.mjs`: `c7764a6abc9b82fe1263f3c2319694e6c57d56c88a038952aaa538d7b5c2b389`
  - `deliver.d.mts`: `f7e6f7736bd1c68d3eba1df29d71db40e5cf95f8a631afb7a6ed6260455875c9`
- The kit manifest `$OPENCODE_CONFIG_DIR/.oak/manifest.json` is not rewritten
  here, so its owned-file hashes will differ after the local patch. A kit
  upgrade can overwrite these files. Re-apply or carry the patch forward after
  upgrading.
- The harness does not contain an L10 machine-hostname regex. L10 exact local
  indicators are read only from the untracked local file
  `.opencode/runs/leak-indicators.txt` when present. No private machine literal
  is tracked in the harness or in this patch directory.

## What the patch does

- Runs before the existing push in `oak deliver`.
- Reads the project allowlist from the outgoing commit tree at
  `scripts/leak-allowlist.txt`, not from a dirty worktree.
- Resolves the scan range from the branch's `origin` remote-tracking ref when
  it exists and is an ancestor of HEAD, so the scan covers only
  `<remote-tracking>..HEAD`. A missing or non-ancestor tracking ref falls back
  to the reviewed base, `baseCommit..HEAD`.
- Checks every commit message and each commit's added lines in that range, plus
  the exact prepared pull-request title and body.
- Applies exact allowlist entries with full match-span containment and only to
  per-file added lines. File-scoped allowlist entries never exempt title, body,
  or commit text.
- Reports only rule classes and counts, never matched content.
- Fails closed with `leak_check_unavailable` on git errors, unresolvable
  existing tracking refs, ancestry-check failures, scanner unavailability, or
  allowlist parsing failures. A missing tracking ref is a normal fallback to
  the reviewed base.
- Uses the same pre-existing hygiene self paths as the repository scanner:
  `scripts/check-pr-hygiene.mjs`, `tests/pr-hygiene.test.mjs`, and
  `scripts/leak-allowlist.txt`.

## Install instructions

Using placeholders:

```sh
# Config copy (paths in the patch are relative to the config root)
patch -p1 -d "$OPENCODE_CONFIG_DIR" < engineering/harness/oak-deliver-leak-check/deliver.mjs.patch
patch -p1 -d "$OPENCODE_CONFIG_DIR" < engineering/harness/oak-deliver-leak-check/deliver.d.mts.patch
patch -p1 -d "$OPENCODE_CONFIG_DIR" < engineering/harness/oak-deliver-leak-check/deliver.test.mjs.patch

# Installed kit payload copy (paths are relative to <installed-kit>/opencode)
patch -p1 -d "<installed-kit-root>/opencode" < engineering/harness/oak-deliver-leak-check/deliver.mjs.patch
patch -p1 -d "<installed-kit-root>/opencode" < engineering/harness/oak-deliver-leak-check/deliver.d.mts.patch
patch -p1 -d "<installed-kit-root>/opencode" < engineering/harness/oak-deliver-leak-check/deliver.test.mjs.patch

# Verify hashes and run tests in either copy
sha256sum "$OPENCODE_CONFIG_DIR/scripts/deliver.mjs" "$OPENCODE_CONFIG_DIR/scripts/deliver.test.mjs" "$OPENCODE_CONFIG_DIR/scripts/deliver.d.mts"
node --test "$OPENCODE_CONFIG_DIR/scripts/deliver.test.mjs"
```

## Test evidence

- Installed harness `deliver.test.mjs`: 66 of 66 tests passed in both installed
  copies, covering synthetic must-fail and must-pass cases, exact allowlist
  containment, title/body/commit allowlist non-exemption, commit-tree allowlist
  reads, D1 and D2 title gating with added-line pass, scanner-unavailable and
  git-input-unavailable fail-closed cases, a leak added then removed in a later
  outgoing commit, remote-tracking range narrowing, missing and non-ancestor
  fallback to the reviewed base, and fail-closed tracking-ref and ancestry
  errors.
- The patched scanner was also run against the outgoing guardrail branch with
  the remote-tracking range and returned pass. The patch applies cleanly to the
  pinned baseline files with `patch -p1`.
