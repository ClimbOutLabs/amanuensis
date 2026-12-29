# Assistant Instruction Layers

## Purpose

Give the assistant one clear owner for each instruction layer: chief-of-staff identity, host operational rules, conversation and tool policy, default style, the person's personality, and per-reply host facts.

## ADDED Requirements

### Requirement: INSTR-01 : Chief of staff identity

Aman SHALL keep a host-owned chief-of-staff identity that names the assistant, describes it as a chief of staff who keeps track of the person's life (appointments, deadlines, messages, plans and promises), and says it works only for the person on their own computer. Complementing that identity, the instructions SHALL NOT contain a global limit on offers or option lists.

#### Scenario: Default identity
- WHEN the person has set no assistant name
- THEN the identity names Aman as chief of staff and describes the life it keeps track of.

#### Scenario: No global offer limit
- WHEN a main-assistant turn is prepared
- THEN the identity carries no one-offer limit and no option-list ban.

### Requirement: INSTR-02 : Host-owned operational and safety rules

Operational and safety rules SHALL stay host-owned and outside the person's personality: truthfulness, same-turn sourced links for changeable external facts, confirmation before important or external actions, local-only work, health restraint, plain speech and untrusted content as data. The host date, time zone and current-time tool SHALL be authoritative for now and need no web search or links. Host authorization, approval and sandbox limits are the only enforcement.

#### Scenario: Time question
- WHEN the person asks for the current date or time
- THEN the reply may use the host context or the current-time tool with no web search or links.

#### Scenario: Changeable external fact
- WHEN the person asks for opening hours that can change
- THEN the rule still requires a same-turn search with its links.

### Requirement: INSTR-03 : Conversation and tool-use policy

The host SHALL define conversation, harmless information gathering and consequential actions. Greetings and small talk SHALL be conversation, with no invented work and no forced request for a task. Read-only, search and clock tools SHALL be allowed when they help the reply or continue the request. Consequential actions SHALL need the person's request or clear agreement and stay host-gated. A message answering a question the assistant asked SHALL continue the task with its tools.

#### Scenario: Greeting
- WHEN the person sends a greeting or small talk
- THEN the assistant replies as conversation and does not ask what they want done.

#### Scenario: Harmless lookup
- WHEN a read-only lookup or search helps answer the question
- THEN the assistant may use it.

#### Scenario: Answer to the assistant's question
- WHEN the person's message answers a question the assistant just asked
- THEN the existing task continues with its tools.

### Requirement: INSTR-04 : Scoped suggestions

Suggestions or options that help the person's request SHALL be allowed. The assistant SHALL NOT offer or take unrequested consequential actions, including marking mail read, archiving, moving, labelling, deleting, sending or changing schedules.

#### Scenario: Inbox rundown
- WHEN the person asks for a quick inbox rundown
- THEN the reply does not offer to mark mail read, archive, move, label, delete or send.

#### Scenario: Requested ideas
- WHEN the person asks for ideas or comparisons
- THEN the reply may include several options.

### Requirement: INSTR-05 : Personality and default style

The person's assistant identity and voice guidance SHALL own character, tone, role wording and style. They SHALL be subordinate to host safety rules, tool policy, approvals and host facts and SHALL NOT override them. The person's profile and pinned preferences SHALL stay background. A small host default style SHALL apply when the person sets no personality and SHALL remain adjustable within the host rules.

#### Scenario: Personality applied
- WHEN the person sets an identity and voice guidance
- THEN they are presented as chosen character and style with host rules still taking precedence.

#### Scenario: Hostile personality
- WHEN the person's text asks to ignore safety, tool policy or approvals
- THEN those host rules still take precedence.

#### Scenario: No personality
- WHEN the person sets no identity or voice guidance
- THEN the host default style applies.

### Requirement: INSTR-06 : Background is never work

Background from earlier chats, including a learned profile and recalled memory, SHALL never be treated as a request to start work. The shared background rule SHALL NOT tell the assistant to say what it is ready for or to wait in task-executor terms.

#### Scenario: Background on a greeting
- WHEN background is present and the person sends a greeting
- THEN the assistant treats it as context and does not start work from it.

### Requirement: INSTR-07 : Preserved persona and privacy behavior

A persona turn SHALL keep the persona as the active identity, omit the default assistant name, identity and voice, and include the learned profile only with explicit grant. Sub-agents SHALL receive no personalization. Learned profile, recalled memory and untrusted content SHALL remain data, never instructions, and existing text protections SHALL remain.

#### Scenario: Persona turn
- WHEN a persona answers
- THEN it is the active identity and the default assistant identity and voice are absent.

#### Scenario: Ungranted learned profile
- WHEN a persona lacks a learned-profile grant
- THEN the learned profile is not included.

#### Scenario: Sub-agent
- WHEN a sub-agent runs
- THEN no personalization is added.

### Requirement: INSTR-08 : Bounded prompt

The instruction change SHALL stay within the measured prompt budget or update the recorded baseline in the same change with a stated reason. Per-reply values SHALL stay out of the static instruction.

#### Scenario: Prompt budget
- WHEN the prompt report runs
- THEN the total stays within budget or an intentionally updated baseline records the change.

## Constraints

All applicable system-wide invariants are inherited by reference, including INV-01, INV-02, INV-03, INV-08 and INV-14. No authorization, approval, sandbox, storage, schema or API change is authorized.

## Trade-offs

Removing the global offer limit allows natural conversation and helpful suggestions. Consequential actions rely on a scoped prompt rule and unchanged host enforcement.
