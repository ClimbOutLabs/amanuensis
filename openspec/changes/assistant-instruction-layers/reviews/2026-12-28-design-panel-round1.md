# Design panel review: round 1

- Change: `assistant-instruction-layers`
- Candidate: `f96724a87df57d4d9e4cae168af4c831be1ced71`
- Base: `fc575f756ca94dce47f32b1573321d3951c2b2f7`
- Branch: `feat/assistant-instruction-layers`
- Gate: GOV-14 parallel design panel plus GOV-19 UI/UX lens for user-visible help copy, at the spec/design gate before implementation.

## Lens verdicts

| Lens | Verdict | Adversarial verdict | Blocking | Should fix | Nit | Pre-existing |
| --- | --- | --- | --- | --- | --- | --- |
| Feature | HOLD | `not_safe_to_commit` | 3 | 0 | 1 | 0 |
| Horizontal | HOLD | `not_safe_to_commit` | 2 | 0 | 3 | 1 |
| Vertical | PASS (canonical `pass_with_observations`) | `safe_to_commit` | 0 | 3 | 3 | 0 |
| UI/UX | HOLD | `not_safe_to_commit` | 1 | 1 | 1 | 1 |

Consolidated verdict for the candidate: `needs_changes`. No approval is claimed from Round 1.

## Provider separation caveat

Round 1 authors and reviewers ran on the same configured provider in this harness. Recorded as `provider_separated=false`. This is not a provider-separated review and must not be cited as one. Round 2 rechecks also record provider identity honestly.

## Consolidated findings and dispositions

The file and line references identify the candidate under review (`f96724a87df57d4d9e4cae168af4c831be1ced71`). All findings below are fixed in the design/spec revision and are pending Round 2 recheck.

| ID | Lens | Severity | Requirement | Candidate file/line | Finding summary | Disposition in this revision |
| --- | --- | --- | --- | --- | --- | --- |
| F-01 | Feature | P2 | INSTR-01, INSTR-05, DEC-38 | `spec.md:11,63`; `design.md:94` | User identity was given "character, tone, role wording and style", competing with the host chief-of-staff identity. | Fixed in design/spec: INSTR-05 now says character, tone and style; host chief-of-staff identity and host rules outrank user role text; preamble drops "role you take"; test plan asserts precedence. Recheck round 2. |
| F-02 | Feature | P2 | INSTR-02 | `design.md:72,75,109`; `spec.md:23-27`; `contextUtils.ts:178` | Clock rule forbids web search for time, while `createSourceDiscoveryContract` requires source contents for current facts without a host-clock exception. | Fixed in design/spec: source contract host-facts sentence, host-date phrase, operating rule and source-contract agreement test. Recheck round 2. |
| F-03 | Feature | P2 | INSTR-03, INSTR-04 | `design.md:80`; `spec.md:51-53` | Conversation policy banned "anything that changes something", conflicting with documented non-gated low-risk reminder, connection and space-creation offer flows. | Fixed in design/spec: narrowed to consequential actions (reach someone else or need host approval), non-gated low-risk reminder/connection/space-creation offers preserved, generic suggestions allowed, and approval-gated recurring `create_schedule` is not claimed as a low-risk offer. Boundary row and test added. Recheck round 2. |
| F-04 | Feature | P3 | GOV-05 | `spec.md:1-115` | Spec over 700 words with duplicate offer-rule restatement. | Fixed in design/spec: spec trimmed and measured at 674 words with `wc -w`; the final count is recorded in the verification record at closeout. Recheck round 2. |
| HZ-01 | Horizontal | P1 | INSTR-08, INSTR-05, DEC-14 | `design.md:94`; `profile.ts:9,215,251-253`; `schemas/personalization.ts:95-105` | New preamble pushed a schema-valid max profile over the 6,000-character renderer cap, throwing in turn resolution and the context API. | Fixed in design/spec: 207-character preamble measured against 5,993 worst-case rendered length; schema and renderer caps unchanged; max-valid profile boundary row and test added. Recheck round 2. |
| HZ-02 | Horizontal | P2 | INSTR-02 | `design.md:72,115-130`; `contextUtils.ts:191-205,290-291`; `AgentThread.ts:5117-5132` | Grounding guard would nudge "Search first" on a pure clock question after the prompt forbade searching for time. | Fixed in design/spec: narrow `isClockQuestion` helper skips the nudge only for pure clock/date questions; non-clock freshness keeps the nudge; grounding and contextUtils tests and permitted scope added. Recheck round 2. |
| HZ-03 | Horizontal | P3 | GOV-16, INV-02 | `design.md:122,123,125`; `proposal.md:49` | Boundary table cited unrelated tests, circular diff evidence, and the wrong persona requirement (`CTX-06`). | Fixed in design: evidence now cites `conversationToolPolicy.test.ts` and `instructionLayers.test.ts`, host gate suites and unchanged `model-set.json`; `CTX-06` replaced by `CTX-02`, `CTX-03`, `CTX-05` and `LP-03`. Recheck round 2. |
| HZ-04 | Horizontal | P3 | GOV-15, INSTR-05 | `design.md:128,57-113`; `tasks.md:25` | No user-facing doc copy was planned or stated in Wave 3.2. | Fixed in design/tasks/docs: concrete copy for `docs/personalization.mdx` and the guide topic added, Wave 3.2 aligned, `documentation-impact.md` created. Recheck round 2. |
| HZ-05 | Horizontal | P3 | GOV-16, DIVERGENCE ledger | `design.md:151`; `DIVERGENCE.md:6` | Divergence ledger file list was conditional; unlisted files default to upstream-wins. | Fixed in design/tasks: changed upstream-owned files named with resolution `ours`; Round 2 corrected the list to three upstream-owned files (`InstructionBuilder.ts`, `contextUtils.ts`, `AgentThread.ts`) because `measure-context.ts` is fork-only. Wave 3.2 requires the rows. Recheck round 2. |
| HZ-06 | Horizontal | P3 (pre-existing) | INSTR-08 | `personalInstance.test.ts:138` vs `:26,:76,:191,:234` | `no-task-no-tools` baseline recorded 101 tokens in one setup and 75 in four for the same text. | Fixed in tasks: Wave 3.1 re-measures all five baselines from scratch. Recheck round 2. |
| V-01 | Vertical | P3 | GOV-01, LP-03, CTX | `proposal.md:49`; `design.md:125` | `CTX-06` (vault sharing) was cited for persona identity and learned-profile grant behavior. | Fixed in proposal/design: replaced with `CTX-02`, `CTX-03`, `CTX-05` and `LP-03`. Recheck round 2. |
| V-02 | Vertical | P3 | GOV-11, GOV-13 | `tasks.md:31` | Unit 4.1 said to append DEC-38 though DEC-38 was already present on the candidate. | Fixed in tasks: Unit 4.1 now verifies DEC-38 remains present and unchanged and forbids a duplicate. Recheck round 2. |
| V-03 | Vertical | P3 | INSTR-03, INSTR-07 | `proposal.md:18`; `design.md:40,51,187` | Sub-agent prompt text changes when `<conversation-tool-policy>` replaces `<no-task-no-tools>` on all threads, not stated against the non-goal. | Fixed in proposal/design: explicit clause says the same in-place replacement applies to sub-agent threads with the same position and scope, adding no host rule, personalization or authority. Recheck round 2. |
| V-04 | Vertical | P3 | INSTR-08 | `design.md:55,193`; `profile.ts:9,240-253` | Preamble growth moves the learned-profile truncation point earlier without a boundary row or test. | Fixed in design/spec: measured worst-case and learned-profile behavior stated; max-valid profile test covers with a 4,000-char learned profile; boundary row added. Recheck round 2. |
| V-05 | Vertical | P3 | INSTR-06 | `design.md:59,102`; `backgroundFraming.ts:3`; `memoryCapability.test.ts:181-199` | Background sentence growth had no stated length ceiling against the tight memory budget test. | Fixed in design/tasks: exact sentence frozen at 435 chars (+11), ceiling 436 chars stated; any longer copyedit would require deliberate memory test update. Recheck round 2. |
| V-06 | Vertical | P3 | GOV-05 | `openspec/config.yaml`; `spec.md:1-115` | Spec roughly 920 words against a 700-word warning threshold. | Fixed in design/spec: spec trimmed and measured at 674 words with `wc -w`; the final count is recorded in the verification record at closeout. Recheck round 2. |
| UX-01 | UI/UX | P1 | INSTR-04, INSTR-03, DEC-38 | `design.md:80`; `scheduleCapability.ts:408,1171`; `guide/topics/reminders.md:16` | "Anything that changes something" contradicted the documented proactive reminder offer and other low-risk offers. | Fixed in design/spec: consequential definition narrowed; non-gated reminder, connection and space-creation offers preserved; generic daily-brief next-step suggestions remain allowed; approval-gated recurring schedule creation is not claimed as a low-risk offer. Boundary row and policy test added. Out-of-scope tool and guide copy left unchanged. Recheck round 2. |
| UX-02 | UI/UX | P2 | DEC-38 item 8, GOV-15 | `design.md:57-113,128`; `tasks.md:25` | No user-facing copy or design-stage impact assessment was provided. | Fixed in design/tasks/docs: planned copy added for both user-facing files, `documentation-impact.md` records affected and unchanged docs, final reconciliation pending closeout. Recheck round 2. |
| UX-03 | UI/UX | P3 | INSTR-05, GOV-04 | `spec.md:73-75`; `design.md:88` | Default style existed only in design, not in the requirement or scenario. | Fixed in spec: the INSTR-05 requirement at `spec.md:51` states default style is "brief, warm and concrete"; no separate no-personality scenario remains after trimming. Recheck round 2. |
| UX-04 | UI/UX | P3 (pre-existing) | INSTR-07 | `AgentThread.ts:2261`; `PersonaTurnResourceResolver.ts:113`; `persona.ts:426` | Root `<agent-identity>` still renders on persona turns; test plan could over-claim absence. | Fixed in design test plan: persona-turn absence is scoped to `<personalization-context>`; root `<agent-identity>` rendering noted as pre-existing. No behavior change. Recheck round 2. |

## Next step

Round 2 recheck of the affected lenses against the committed revision after these design and spec corrections.
