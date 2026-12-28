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
  - `deliver.mjs`: `44f07091ba767fb8af3be88ffca9411bb3b60f126da0e7f7483a66fc9541d114`
  - `deliver.test.mjs`: `09f2237844102106f458c3e07653f2a536c50652fb2926b98a962ecdb1873cb5`
  - `deliver.d.mts`: `25d75a8814068220c9d1f0fb9a1e694d03434aa717c94fcd887506a753ade7b5`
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
- Checks every outgoing commit message and each commit's file additions, plus
  the exact prepared pull-request title and body.
- Applies exact allowlist entries with full match-span containment and only to
  per-file added lines. File-scoped allowlist entries never exempt title, body,
  or commit text.
- Reports only rule classes and counts, never matched content.
- Fails closed with `leak_check_unavailable` when git input, the scanner, or
  allowlist parsing cannot run.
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

- Installed harness `deliver.test.mjs`: 59 of 59 tests passed in both installed
  copies, covering synthetic must-fail and must-pass cases, exact allowlist
  containment, title/body/commit allowlist non-exemption, commit-tree allowlist
  reads, D1 and D2 title gating with added-line pass, scanner-unavailable and
  git-input-unavailable fail-closed cases, and a leak added then removed in a
  later outgoing commit.
- The patched scanner was also run against the outgoing guardrail branch and
  returned pass. The patch applies cleanly to the pinned baseline files with
  `patch -p1`.
