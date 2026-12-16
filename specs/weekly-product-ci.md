# Weekly product CI

Status: draft for review

A person reviewing the health of Aman should be able to open one scheduled run, see which product behaviors actually ran, read individual failures and inspect evidence at the tested revision. Daily CI supplies deterministic regressions. Every shipped feature needs an end-to-end weekly journey that starts at a supported product entry point and checks an observable outcome. New features extend the same run. Each case needs a positive control and, where the behavior includes refusal, isolation or approval, a negative control.

The weekly run includes live model evaluations, the built product and its signed-in journey, the sandbox and browser, UI inspection, Obsidian, the release upgrade, and LongMemEval. Independent jobs run even if a sibling fails. A case failure makes the strict model job fail even on a first run. A benchmark score, screenshot or passing unit suite alone does not establish a feature journey.

The first two product cases seed a draft goal and a Space in a disposable instance. Each question asks for a fresh value held in the stored record. A pass requires the corresponding read tool and that value in the answer. Activation, step confirmation and Space editing still need their own journeys.

Three separate morning briefs exercise a records request, a reminder and an update from a disposable mailbox. Each attempt starts its own Aman with a fresh database and fresh reference numbers. Two chats establish the background and the callback extension. The scheduler produces the answer that gets graded. The linked case requires the email acknowledgment to name the right request. The ambiguous case leaves two possible requests open. The no-filing case gives the assistant only general instructions from the office. The runner checks the reminder and its due time, a mailbox read during the scheduled run, exact references in the displayed text, and the judge's reading of that text. A setup or judge chat that opens the mailbox fails the case.

The strict model gate checks the planned model, case and repetition individually. A missing or duplicate result fails even if the rows that did arrive all passed.

## The catalog and the report

The journey catalog lives at tests/weekly-journeys.json. Each entry names a stable journey, the person's intent, the supported starting point, the expected sequence, the evidence that proves it, the surfaces it covers, and its executable case or the named reason it has none yet. The coverage job in the weekly run reads every job's artifacts, including the model evaluations, the three morning briefs and both LongMemEval scorings, and writes one row per surface and one row per catalog journey into weekly-coverage.json. A journey whose evidence is missing, stale or failed keeps the whole run red and names the journey. A catalog entry with no executable case yet is a named gap and also keeps the run red until it is wired or the entry is removed on purpose.

The catalog holds 22 journeys: 12 with executable evidence and 10 named gaps. Its journeys claim 46 of the 181 inventory surfaces; the rest rest on the component, browser or installer evidence the surface plan names, which the same report checks row by row.

## Coverage still to establish

The nightly inventory names 181 surfaces, and every one now has a mapped case in the surface plan at tests/weekly-behaviors.json. Mapped files include component and layout checks, so a mapped surface is not yet a journey-grade pass. This is an inventory, not an executed weekly coverage percentage. Audit new tools and routes outside the inventory too.

| Area                                        | Weekly acceptance evidence                                                                                                                                                                                                                       |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Memory, briefs and personas                 | A fact retained in a real chat can be recovered in the right later chat. Exercise corrections, ambiguity, owner isolation and what the scheduled brief actually says.                                                                            |
| Mail, calendar, reminders and notifications | Read a seeded item and verify a permitted write at a disposable destination. For refusal or cancellation, verify that the destination received nothing. Exercise due-time behavior relative to the fixture clock.                                |
| Search, browser and connectors              | Verify a successful result from a known source, match the answer to its evidence, and show an honest failure when the source cannot be read. Exercise authentication and revocation against a disposable service.                                |
| Goals and Spaces                            | Create through the product, inspect persisted state from a fresh session, act through normal approval boundaries and check the new state. Exercise an unchanged or stale revision too.                                                           |
| Other surfaces                              | Track installation, upgrade and restore, sign-in, settings, chat and archive, models, skills, sandbox and code, data export and import, voice, help, mobile and accessibility through user-observable journeys. Record missing cases explicitly. |

## Privacy and evidence

Use synthetic accounts and data. Actions that send, call or change an external account go only to disposable local services. The weekly model and judge can use the configured evaluation provider on synthetic inputs. A real browser or sandbox can be exercised without a model for behavior it owns. Keep credentials out of prompts and artifacts. Record the tested revision, individual case outcomes, absent prerequisites and the evidence needed to reproduce failures.
