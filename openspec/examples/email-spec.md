# Email Integration

**Status: Non-authoritative example.**

This document demonstrates specification structure,
brevity and abstraction only. Its requirements are
illustrative and must never be treated as approved
product intent.

## Purpose

Enable users to delegate email work while retaining control over communications made on their behalf.

## Requirements

### Requirement: EMAIL-01 — Provider support

Aman SHALL accommodate multiple email providers and authentication mechanisms.

#### Scenario: Connecting an account

- WHEN a user connects a supported email account
- THEN Aman makes the authorized capabilities available.

### Requirement: EMAIL-02 — Permissions

Aman SHALL allow separate authorization of reading and composition.

#### Scenario: Read-only access

- WHEN only read permission is granted
- THEN Aman cannot compose or send email.

### Requirement: EMAIL-03 — Sending

Aman SHALL require separate approval for saving a draft and sending it.

#### Scenario: Unauthorized send

- WHEN a send lacks either required approval
- THEN Aman refuses the send.

### Requirement: EMAIL-04 — Delivery uncertainty

Aman SHALL distinguish successful, failed and uncertain send outcomes.

#### Scenario: Uncertain delivery

- WHEN delivery cannot be confirmed
- THEN Aman reports uncertainty and does not automatically retry.

### Requirement: EMAIL-05 — Scheduled execution

Aman SHALL restrict scheduled email operations to reading.

#### Scenario: Scheduled send

- WHEN a scheduled execution attempts to send email
- THEN the operation is refused.

## Constraints

All applicable system-wide invariants are inherited.

## Trade-offs

Separate draft and send approvals introduce interaction overhead in exchange for greater user control.
