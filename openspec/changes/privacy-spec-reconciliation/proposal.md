# Proposal: Reconcile the three privacy SPECs against current main

## Problem

The privacy-aware inference feature landed in PR #1177 against three approved SPECs
(`privacy-aware-inference`, `learned-profile-sharing`, `persona-context-authorization`).
The implementation was verified wave-by-wave during development, but no single
post-merge reconciliation pass has checked each requirement — especially Learned
Profile sharing and vault sharing across users, ownership, grants, and revocation —
against the code as it now stands on `main`, including code merged after the pilot
(LongMemEval harness, guidance restructure).

## Outcome

A requirement-by-requirement reconciliation of all three SPECs against current
`main`, producing:

- a compliance matrix (implemented / partial / missing / contradicted) with code evidence,
- fixes only for genuine gaps the panel confirms, each with regression tests,
- documentation reconciliation (docs agent, GOV-15),
- a `verification.md` recording exact candidate, evidence, and residuals.

No completed work is reopened. Automatic model selection is out of scope.

## Authority and decisions

- SPECs: `openspec/specs/privacy-aware-inference/spec.md` (PRIV-01…09),
  `openspec/specs/persona-context-authorization/spec.md` (CTX-01…06),
  `openspec/specs/learned-profile-sharing/spec.md` (LP-01…05).
- Decisions: DEC-13…23, GOV-01…17 in `openspec/DECISIONS.md`.
- Owner direction (2026-12-11): reconcile all three SPECs against current main;
  establish in particular whether LP and vault sharing are fully implemented,
  including cross-user sharing, ownership, grants, revocation, and private-to-shared
  memory boundaries; identify only genuine outstanding gaps; consult the owner where
  a gap needs a product decision.

## Scope

In scope: LP learning/read paths on every surface; vault sharing grants, ownership,
revocation, and recall boundaries; persona context decisions on every surface;
past-chat and screen boundaries as they interact with sharing. Out of scope: new
features, automatic model selection, reopening settled design decisions (forks A–G,
DEC-13…23) without new evidence.
