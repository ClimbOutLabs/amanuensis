# Goals Flag

## Purpose

Define the observable behavior of the Goals feature under the GOALS_ENABLED flag.
With the flag off, Aman has no Goals surface anywhere.
With the flag on, Goals behaves exactly as it did before this change.
Stored goals are never deleted by toggling the flag.

## ADDED Requirements

### Requirement: GOALS-01 : Flag definition

Aman SHALL read GOALS_ENABLED only through server configuration.
The flag SHALL default to false when unset.
The flag SHALL have no Settings toggle and no in-app entry point.
Changing the flag SHALL require a restart.

#### Scenario: Flag unset

- **WHEN** GOALS_ENABLED is unset at startup, **THEN** Goals is off

#### Scenario: Flag set true by the operator

- **WHEN** GOALS_ENABLED=true is set before startup, **THEN** Goals is on

### Requirement: GOALS-02 : Absence while off

While the flag is off, Aman SHALL present no Goals surface.
The API SHALL return 404 for every goals route.
Chat turns SHALL offer no goal tools and no goals instruction text.
The UI SHALL render no rail entry, no page, and no chat menu item for Goals.
Guide knowledge SHALL index no Goals topic.

#### Scenario: API absent while off

- **WHEN** a caller requests the goals list or a single goal with the flag off, **THEN** the response is 404

#### Scenario: Tools absent while off

- **WHEN** a chat turn starts with the flag off, **THEN** no goal tool is offered and no goals instruction section is present

#### Scenario: UI absent while off

- **WHEN** the client boots against a server reporting goals disabled, **THEN** no Goals rail button, page, or menu item renders

#### Scenario: Guide absent while off

- **WHEN** guide knowledge refreshes with the flag off, **THEN** no Goals document is indexed and any already-indexed Goals document is removed

### Requirement: GOALS-03 : Dispatch refusal

Any goals handler or tool that runs while the flag is off SHALL refuse at dispatch.
The refusal SHALL happen before any store read or write for that call.

#### Scenario: Router handler refuses while off

- **WHEN** a goals route handler runs with the flag off, **THEN** it returns 404 and writes nothing

#### Scenario: Goal tool refuses while off

- **WHEN** a goal tool runs with the flag off, **THEN** it returns an error result, writes nothing, and creates no new cycle

### Requirement: GOALS-04 : Restoration while on

With the flag on, Goals SHALL behave as it did before this change.
The API, tools, pinning, checks, UI, and guide surfaces SHALL all work on their existing contracts.

#### Scenario: Full behavior restored

- **WHEN** GOALS_ENABLED=true at startup, **THEN** a goal can be created, activated, checked, and read back through the API and tools

### Requirement: GOALS-05 : Data preservation

Toggling the flag SHALL NOT modify, migrate, or delete any stored goal.
A goal created while on SHALL be unreachable while off.
The same goal SHALL read back unchanged when the flag returns to on.

#### Scenario: Toggle round trip

- **WHEN** a goal is created with the flag on, the flag is turned off, and the flag is turned back on, **THEN** the goal reads back with the same id and identical fields
