# Proposal: Goals behind an experimental feature flag

## Why

The owner does not want any Goals surface in Aman.
The owner's words were that they do not want goals related things at all because the feature is broken.
A person using Aman today can find Goals in the rail, on a page, in chat tools, in the HTTP API, and in guide content.
This change removes every one of those surfaces while the flag is off.
It does not fix the broken Goals behavior.
Fixing that behavior is out of scope for this change.

## Outcome

A single environment variable named GOALS_ENABLED controls the feature.
It lives only in server configuration and defaults to false.
There is no Settings toggle and no in-app entry point for it.
A visible toggle would itself be a Goals surface while the feature is off.
Changing the variable requires a restart.
While the flag is off, Aman has no Goals surface anywhere.
The server does not mount the goals router.
The server does not offer goal tools to chat turns.
The client does not mount the goals provider, so the rail entry, the page, and the chat menu item render nothing.
The guide knowledge refresh excludes the goals topic, so no Goals page is indexed or served.
Direct calls to the goals API return 404 while off.
Any goals handler or tool that somehow runs rechecks the flag at dispatch and refuses.
Stored goals stay in their tables untouched in both stores.
Turning GOALS_ENABLED=true back on restores the same goals exactly as they were.
No migration is added and no data is deleted.
No Goals code, route, tool, UI, store, or table is removed.
Removing Goals entirely is a separate future phase if the owner wants it.

## Authority and decisions

- Owner decisions D-01 to D-05 were locked in the Phase 4 context record on 2026-12-14.
- D-01 sets the env-only flag with no Settings toggle.
- D-02 lists every surface that must be absent while off.
- D-03 preserves stored goals untouched and unreachable while off.
- D-04 requires absence rather than refusal as the primary behavior, with a dispatch recheck as defense in depth.
- D-05 requires dormancy rather than deletion.
- These decisions are recorded in openspec/DECISIONS.md as DEC-34 per GOV-11.
- INV-01 least privilege applies to the dispatch rechecks.
- INV-14 applies if any conflict with the invariants appears.

## Scope

In scope are the server flag, the router and turns gates, the dispatch rechecks, the capabilities propagation, the conditional frontend provider mount, the runtime guide filter, and the regenerated capability contract.

Out of scope are deleting Goals, adding a Settings toggle, read-only Goals access while off, and fixing any pre-existing Goals behavior.

The deferred ideas from the context record stay deferred by name.
Delete Goals entirely stays a separate future phase.
An in-app Settings toggle stays rejected for this phase.
Read-only Goals while off stays rejected.

## Risk route

Standard.
The change crosses routing, tool dispatch, configuration, the capabilities contract, the frontend provider tree, and guide knowledge.
It does not change stored data, authorization scope, or inference destinations.
The GOV-14 parallel panel must disposition this change before merge through the factory.
The panel needs the Feature, Horizontal, and Vertical reviewers plus the UI/UX lens per GOV-19 because the change has a user-visible surface.
Reviewers must run on different model providers than the author.
This task does not open the pull request.
