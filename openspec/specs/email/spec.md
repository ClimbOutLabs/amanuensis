# Email Integration

Status: Approved.

## Purpose

Delegate email across accounts while retaining control over every send.

## Requirements

### Requirement: EMAIL-01 — Integration and accounts

The built-in Email MCP connector SHALL be the sole supported integration, superseding Gmail. Per DEC-09, it SHALL support multiple providers and mechanisms, not OAuth alone, and multiple authorized accounts, including same-provider accounts. Reading, composing and sending SHALL be separately authorizable. Composition SHALL NOT require reading unless a provider imposes it, disclosed at connection. The user SHALL retain the ability to disconnect an account, after which Aman SHALL NOT use it.

#### Scenario: Compose-only

- WHEN only compose is granted
- THEN Aman composes and cannot read.

#### Scenario: Disconnect

- WHEN a user disconnects an account
- THEN Aman no longer uses that account.

### Requirement: EMAIL-02 — Reading and searching

Aman SHALL read messages and threads, list received attachments and provide them via the File Access contract. It SHALL search all authorized accounts by default unless narrowed. Results SHALL name the account and disclose truncation.

#### Scenario: Default search

- WHEN no account is named
- THEN all authorized accounts are searched.

### Requirement: EMAIL-03 — Composing and drafting

Aman SHALL compose messages with recipients, subject, rich formatting and attachments via the File Access contract. It SHALL create, save and update drafts without per-action approval, sending nothing.

#### Scenario: Draft saved

- WHEN a draft is saved
- THEN no approval is requested, nothing sent.

### Requirement: EMAIL-04 — Replying and forwarding

Aman SHALL reply in the source thread and forward messages with an optional note, showing source context before sending.

#### Scenario: Reply

- WHEN a user replies
- THEN the reply stays in-thread.

### Requirement: EMAIL-05 — Sending

Every send SHALL require explicit approval, with no draft required and no standing cover. Aman SHALL auto-select the sending account when determinable, ask when ambiguous, and always show an account dropdown at approval. Approval SHALL cover the sending account, all recipients including CC and BCC, the rendered message content and attachments. Only that approved message SHALL be sent, attachments matching approval exactly. Changes require fresh approval per INV-03. Unshowable messages SHALL be refused.

#### Scenario: Attachment changed

- WHEN an attachment changes post-approval
- THEN Aman refuses, seeking fresh approval.

### Requirement: EMAIL-06 — Outcomes and schedules

Aman SHALL distinguish sent, not-sent and uncertain outcomes. When the send outcome is uncertain, Aman SHALL report uncertainty directing the user to the Sent folder and SHALL NOT automatically retry the send. Scheduled executions SHALL be read-only.

#### Scenario: Uncertain delivery

- WHEN delivery is unconfirmed
- THEN uncertainty is reported, no automatic retry.

## Constraints

Invariants inherited by reference: INV-01, INV-02, INV-03, INV-05, INV-06, INV-07, INV-10, INV-11 to INV-13, INV-15. File Access and Demo Mode contracts apply by reference. Disconnect and revocation mechanics are delegated. This SPEC does not claim implementation compliance.

## Dependencies

Outstanding specification dependencies: a File Access SPEC and a Demo Mode SPEC. Email references their applicable contracts without duplicating them.

## Trade-offs

Approval and account choice add steps for exact control over account, message and attachments.
