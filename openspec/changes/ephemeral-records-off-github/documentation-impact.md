# Documentation impact assessment and reconciliation (GOV-15)

Change: `ephemeral-records-off-github`
Reviewed correction base: `d87cc7e2c5a8bfe598fd4ce814e3fc0800766bdf`
Tested correction code commit: `3f6456e3b81e42ddf0c37950db4f645b6a766c22`
Evidence-only verification commit: `b0cf75122452a9de6080fa8c229de9d10e016cca`
Closure code commit: `aaa06bb0e30708ecb088b7013b5db95120e33c8d`
GOV-15 doc-record correction candidate: `60e88f170b0a4af00d3ab51fee6f9dd64e931c41` (this docs-only correction applies on top)
Delivery base: `fe3d5f8afc66ca8d5b08dc6448d4bf999f170033`

## Impact assessment

The guardrails change repository rules, CI-facing scanners, contributor
workflow, governance wording, and the pull-request template. It changes no
product runtime behavior, stored data, schema, or installer behavior. This
impact assessment was produced retrospectively after implementation during
review closure, not at the design stage, and that timing gap is recorded.

Affected documentation owners and resulting updates:

- Root `AGENTS.md`: GOV-11 bullet now states the durable and ephemeral
  recording boundary and qualifies that neither source fails when used for its
  designated class. It also points contributors and agents at the local-only
  homes.
- `CONTRIBUTING.md`: added repository hygiene and ephemeral records guidance
  covering path rules, gitignore, `.planning/` collision boundaries, L1 to L10
  gates applied to added lines, title, body, and commit messages, while D1/D2
  gates apply to PR title via commit scope, body, and commit messages and never
  added lines, exact allowlist format and semantics, synthetic-only fixtures,
  local installed harness boundary, and the G4 reviewer checklist.
- `engineering/WORKFLOW.md`: defined L1 to L12 classes in the G1/G2 evidence
  guidance, qualified GOV-11 recording, and reconciled GOV-17 and reviewer
  mount guidance so raw host, fingerprint, and binding details stay local-only
  while published evidence uses sanitized placeholders.
- `openspec/DECISIONS.md`: qualified GOV-11 recording, corrected DEC-37 D1 and
  D2 scope (PR title via commit scope, body, and commit messages only, never
  added lines), and recorded Q1=A and Q2 owner decisions.
- `.github/pull_request_template.md`: clarified the local-only reference rule,
  required a self-contained sanitized summary, added the one-off process
  execution environment identity field, and aligned the G3/G4 wording with the
  single reviewer checklist item.
- `scripts/leak-allowlist.txt` header: documents exact path, string, and
  rationale format, validation rules, match-span containment, added-line and
  tracked-file scope only, and the separate L11 allowlist.
- `scripts/check-no-private-data.mjs`: updated top comment and failure
  next-step message for L1 to L10 leak classes, allowlist format, and the
  `.planning/**` exclusion.
- `scripts/check-repo-rules.mjs`: corrected the ephemeral record failure
  message to name `git rm --cached`.
- `engineering/harness/oak-deliver-leak-check/README.md`: records the pinned
  harness baseline, patched hashes, install instruction placeholders, boundary
  statement, remote-tracking scan-range and fallback semantics, and 66-test
  evidence for the out-of-repo harness change.
- Change records: updated `design.md`, `tasks.md`, `verification.md`, added
  `baseline-dispositions.md`, `phase5-compatibility.mjs`, and this impact
  record. `docs/ai/runs` was not created. The two global `/autonomous` template
  copies were confirmed byte-identical at
  `$OPENCODE_CONFIG_DIR/commands/autonomous.md` and
  `<installed-kit-root>/opencode/commands/autonomous.md` and both carry
  `autonomy_log: .opencode/runs/<slug>/autonomy.md` and the write instruction
  `Write \`.opencode/runs/<slug>/autonomy.md\` as the work proceeds, with:`.

## Reconciliation record

- Source-of-truth alignment, per owner:
  - `AGENTS.md`: states the GOV-11 durable-versus-local recording boundary,
    local-only homes, the designated-class non-failure rule, and GOV-15
    impact-assessment and reconciliation dispatch. It does not define G1 to G4,
    L1 to L12, or D1/D2.
  - `openspec/DECISIONS.md`: carries GOV-11 and DEC-37 with the recording
    boundary, grey rulings, enforcement summary, allowlist semantics, Q1=A and
    Q2, and the D1/D2 scope limited to PR title via commit scope, body, and
    commit messages and never added lines.
  - `engineering/WORKFLOW.md`: carries the GOV-11 recording rule, G1/G2
    evidence guidance, the inline L1 to L12 definitions, the sanitized
    session-reference rule, and the G3/G4 pointer to the pull-request template.
    It states no D1/D2 gate mechanics.
  - `.github/pull_request_template.md`: carries the G3 sanitization rule and
    reconciled G4 reviewer checklist, the local-only reference rule,
    self-contained sanitized summary wording, session-reference placeholder
    and author-local provenance note, and the one-off execution-environment
    field. It states no L1 to L12 or D1/D2 gate mechanics.
- Scanner and allowlist documentation matches implementation: trimmed
  non-empty fields, no globs or whitespace, string must match L1 to L10,
  full-span containment, path-scoped added-line and tracked-file exemptions
  only, no allowlist application to title/body/commits, hygiene self paths for
  the pre-existing scanner and test plus allowlist, and sole allowlist-file
  self-exemption in the tracked-tree scanner.
- Baseline and compatibility evidence is tracked without raw private content:
  `baseline-dispositions.md` carries 955 redacted rows including the four D2
  transcript source hits and 98 approximation-only rows, and `verification.md`
  records the Phase 5 `.planning/` collision counts and pre-upload classes.
- Harness boundary is explicit: the repository ships the reviewed patch,
  tests, pinned locations, hashes, install instructions, and remote-tracking
  range semantics, while the executable harness remains the local installed
  copies outside the repository. Kit upgrades can overwrite it and the kit
  manifest hash is not rewritten.
- Residual documentation not expanded by this change: the pre-existing
  `merge_group` stub in the hygiene workflow and the legacy Python
  `scripts/private-data-scan.py` scanner. Both are recorded as residuals in
  `verification.md` and were not silently changed.

## Owner-side pending items

- Branch protection verification for `main` remains owner-side pending.
- Local Phase 5 autonomy-log relocation remains pending until the active
  Phase 5 loops close or are released.
- Pull-request checks for PR #1192 remain unknown because the session shell
  blocked both the delivery-check wrapper result detail and direct `gh`
  diagnostics.
- AC8 Phase 5 delivery record disposition remains pending owner-side. The
  options (i), (ii), and (iii) and the `oak deliver` requirement are recorded,
  and this change chooses no Phase 5 base option.
