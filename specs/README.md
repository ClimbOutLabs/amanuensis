# Feature Specs

This directory holds legacy feature specifications for Amanuensis. We practice Spec-Driven Development. On the legacy route, every nontrivial feature starts here as a written spec before any code is written. Native OpenSpec work starts from its approved OpenSpec record instead, under the routes below.

## Rules

1. **Spec first.** No implementation begins until the spec is written and approved.
2. **Approval required.** Each spec must be reviewed and approved (by the maintainer) before coding starts. A spec without approval is a draft, not a plan.
3. **Concise.** Specs describe the problem, the solution, key design decisions, scope, privacy implications, testing approach, and out-of-scope items. They are not implementation plans.
4. **Privacy section is mandatory.** Every spec must address privacy: what data is involved, where it flows, and what stays on the device.
5. **Testing uses synthetic data.** Specs must state that tests use synthetic data, never the user's real data.

## Every PR links its spec

Which record a PR links depends on the governing route. Do not create a duplicate spec only to satisfy both routes.

1. **Native OpenSpec route.** When the work is governed by an approved OpenSpec record, the canonical record is the approved change and, after acceptance, the reconciled spec under `openspec/specs/`. Link that OpenSpec change or spec path on the PR Spec line. Spec-first approval means the owner approval recorded against the exact change revision before implementation. The privacy and synthetic-data obligations above still bind the OpenSpec delta and its tests.
2. **Legacy route.** When the work is governed only by a legacy spec in this folder, the canonical record is that `specs/` file. Link it on the PR Spec line. One shared spec per feature still applies: a feature split across several PRs links the same shared spec in each PR, and a PR that fits an existing spec links that spec rather than adding a new one.
3. **Spec on the branch, named after the topic (legacy route only).** If a new legacy spec is not in the repo yet, the branch's first commit adds it as `specs/<topic>.md`, named after the topic in plain hyphenated words (for example, `specs/memory-vault.md`). Do not name it after the branch: branch names contain slashes, and this folder is flat.
4. **The spec sets the scope.** The reviewer judges the PR against the linked canonical record. Work that record did not ask for is scope creep and a review finding. Work that record asked for that the PR did not do is also a finding.
5. **Specs are public.** This repo is public, so a spec holds only what a public reader needs: the problem, the change, and how it is tested. No private notes, internal planning, personal details, or local file paths.
6. **Engineering scaffolding.** A tooling-only scaffolding change under `engineering/WORKFLOW.md` is governed by its owner-authorized directive and blueprint, not by the trivial exemption. Link that directive or change record on the PR Spec line and record the owner acceptance gate in Review and evidence.

## Lifecycle

- `draft` - written, awaiting review
- `approved` - reviewed and approved, ready for implementation
- `implemented` - the feature has landed; the spec stays as documentation

Mark the status at the top of each spec file.

## Relationship to OpenSpec

Approved and reconciled specifications live under `openspec/specs/`, with product authority in `openspec/PRODUCT.md`, `INVARIANTS.md`, and `DECISIONS.md`. That reconciled set is authoritative. Files in this legacy `specs/` folder that have not been reconciled stay as evidence of established intent: consult them when relevant, preserve their status as history, and surface conflicts instead of treating either copy as silently superseded. Mark a legacy file superseded only after its replacement is reconciled and approved. Do not move legacy files as part of unrelated work.

## Related

- Implementation PRs must link their spec on the Spec line of `.github/pull_request_template.md`.
- Feature requests that have not been spec'd yet live outside this directory.
