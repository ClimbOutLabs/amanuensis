---
description: Invoke cold independent specification review for a pinned OpenSpec change and lens.
agent: spec-reviewer
---

Review the exact change, candidate revision, and lens supplied in: $ARGUMENTS.

Use `engineering/WORKFLOW.md` and the spec-reviewer role. Verify that this is a fresh independent context. If prior author or reviewer reasoning is present, stop and require a fresh session. Verify the candidate and approved owner decision sources before assessing. Return findings only; no edits or implementation. If input or required evidence is missing, report BLOCKED with what is needed.

This command is a thin adapter only. It does not create an independent session by itself. Interactive and auto-approved execution are outside the qualified posture, and headless slash invocation remains unqualified. For a qualified review, use a fresh, headless, non-interactive session with explicit selection and no auto-approval or shell approval, for example `opencode run --standalone --agent spec-reviewer --model <provider/model> "<packet>"`, with a different provider than the author, the standalone tool server running inside the confinement boundary, and the candidate mounted read-only with a separate writable scratch folder. Then verify provider, model, and agent from the session export.
