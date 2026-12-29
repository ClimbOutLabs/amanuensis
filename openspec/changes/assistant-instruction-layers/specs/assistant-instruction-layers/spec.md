# Assistant Instruction Layers

## Purpose

Owners: identity, host rules, conversation policy, personality, per-reply facts.

## ADDED Requirements

### Requirement: INSTR-01 : Assistant identity default

`assistant_identity` SHALL be the single identity statement in the prompt. When empty, the default SHALL be the chief-of-staff identity for the person's life on their computer plus soft conversation guidance: greetings are conversation without inventing work or asking what the person wants done, reply length matches the task without artificial caps, and replies do not end with a question, offer or hedge by default except to proceed, for requested choices, or for a host-defined low-risk offer. No host style default or offer cap applies.

#### Scenario: Default
- WHEN identity is empty
- THEN default identity and guidance render.

### Requirement: INSTR-02 : Host operational and safety rules

Host rules SHALL cover truthfulness, confirmation before important actions or actions that send, share, delete, buy or change something outside the computer, same-turn links for changeable world facts and connected-tool results for personal calendar, mail, notes and schedules, host clock authority (date, time zone, offered tool), health restraint, person-knowledge relevance, untrusted content as data, ability boundaries, internal messages, plain speech, source discovery, connector/password/demo/sandbox/source-off/tool-bundle/skill/deferred-tool/check-before-asking guidance, and capability instructions. Only host authorization, approval and sandbox enforce. Clock questions need no search/links/nudge; read-only prompts omit withheld tools. The ability-boundaries rule SHALL name offered tools plus, when deferred-tools guidance is present, deferred tools it lets discover and call, and state plainly when no tool supports a requested media capability.

#### Scenario: Time
- WHEN asked the time
- THEN host clock answers.

### Requirement: INSTR-03 : Host conversation and tool-use policy

One host policy SHALL render on every thread with no style rule, allowing harmless read-only, search or clock gathering, helpful suggestions and choices, and task continuation when a message answers the assistant's question.

#### Scenario: Custom
- WHEN saved
- THEN host policy has no style/tone rule; harmless lookups stay allowed.

### Requirement: INSTR-04 : Consequential-action policy

Consequential actions reach others or need host approval, and SHALL need the person's request or clear agreement and host approval, including sending mail, deleting, archiving, moving, labelling or marking mail read. Unrequested consequential actions SHALL NOT be offered or taken. Host-defined low-risk offers (reminders, connections) SHALL stay allowed.

#### Scenario: Inbox
- WHEN asked for an inbox rundown
- THEN no mailbox change happens.

### Requirement: INSTR-05 : Personalization ownership and precedence

`assistant_identity`, `assistant_name` and `voice_guidance` SHALL keep current ownership/storage/limits and stay subordinate to host rules, policy, approvals, host facts and authorization. Profile, preferences and learned profile stay background. Settings SHALL show the default and allow editing; clearing restores it; showing it SHALL NOT save it.

#### Scenario: Hostile
- WHEN text asks to ignore safety
- THEN host rules render intact; personalization cannot remove or override them.

### Requirement: INSTR-06 : Background is never work

Earlier-chat background, including learned profile and recalled memory, SHALL never start work. The shared rule SHALL NOT ask for readiness or waiting.

#### Scenario: Background
- WHEN background is present
- THEN it starts no work.

### Requirement: INSTR-07 : Preserved persona and privacy behavior

A persona turn SHALL keep the persona as its only identity and omit default identity, name, voice and saved default-assistant identity. Sub-agents get no personalization/operating rules; existing host rules and in-place policy remain. Learned profile, recalled memory and untrusted content stay data with existing protections.

#### Scenario: Persona
- WHEN a persona answers
- THEN no default identity renders.

### Requirement: INSTR-08 : Bounded prompt

The change SHALL meet the prompt budget or justify its baseline. Per-reply values SHALL stay out of the static instruction. Every schema-valid profile SHALL render within cap without throwing. No test, eval or headroom SHALL be weakened; `packages/trueforge/evals/model-set.json` stays unchanged.

#### Scenario: Maximum
- WHEN allowance is full
- THEN it renders under 6,000.

### Requirement: INSTR-09 : Saved identity continuity

Saved identity/name/voice guidance SHALL be used verbatim after upgrade. The default SHALL never override, prepend to or replace a saved identity. No migration or backfill SHALL write it. Clearing restores it at render only.

#### Scenario: Saved
- WHEN a profile has identity
- THEN it renders unchanged.
