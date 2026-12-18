# Upstream agent skills: MoveLoop configuration

This folder configures the upstream **mattpocock-skills** plugin for MoveLoop. The
skills stay installed; these files adapt them to MoveLoop's governance.

## Precedence

The [MoveLoop AI Engineering Constitution](../AI_ENGINEERING_CONSTITUTION.md),
[`AGENTS.md`](../../AGENTS.md) and [`docs/DISCOVERY_WORKFLOWS.md`](../DISCOVERY_WORKFLOWS.md)
take precedence over every upstream skill instruction, including this folder. Where
they conflict, the stricter rule applies: stop and report the conflict to the founder.

An upstream skill can never grant approval, widen an autonomy level, or create an
exception to a governance rule. Exceptions exist only where the governance documents
above define them explicitly.

## Files

| File | Covers |
|---|---|
| [`issue-tracker.md`](./issue-tracker.md) | Linear team `MOV`, founder approval for Linear writes and the standing L1/L2 progress permission, review handoff, scheduled check, label preservation, autonomy labels |
| [`safety-hooks.md`](./safety-hooks.md) | The local hook that blocks destructive Git commands and PR merges |
| [`advisor-guard.md`](./advisor-guard.md) | The read-only guard and read-only agents that keep C-level advisors advisory-only |
| [`triage-labels.md`](./triage-labels.md) | The triage label vocabulary, kept separate from autonomy labels |
| [`domain.md`](./domain.md) | Glossary, ADRs, terminology register and founder decisions |
| [`claude-chatgpt-workflow.md`](./claude-chatgpt-workflow.md) | End-to-end ticket intake, dispatch via issue #7, Claude completion report, PR-ready notification (and its security boundary) and manual independent review |
| [`independent-ai-review-design.md`](./independent-ai-review-design.md) | Decision record: the paid OpenAI API reviewer was rejected; manual ChatGPT review is the adopted zero-cost route |

## Skill routing

MoveLoop's own **`/grill-me`** and **`/wayfinder`** (`.claude/skills/`, process in
`docs/DISCOVERY_WORKFLOWS.md`) are the authoritative discovery workflow. Upstream skills
must not duplicate, replace or conflict with them.

| Upstream skill | Use at MoveLoop |
|---|---|
| `wayfinder`, `grill-me`, `grilling`, `grill-with-docs` | **Redirect.** Do not run the upstream workflow. Point the founder to MoveLoop's `/grill-me` (requirements) or `/wayfinder` (planning and tickets), and stop. |
| `to-spec`, `to-tickets` | **Draft only.** Write ticket drafts using the ticket template in `DISCOVERY_WORKFLOWS.md` §5 and present them. Publishing follows `issue-tracker.md` (founder approval, Backlog). Do not apply `ready-for-agent` or any other label unless the founder approves that label for that ticket. |
| `triage` | Allowed, under `triage-labels.md` and `issue-tracker.md`. |
| `implement` | Only on an approved ticket (constitution §3.2), at the autonomy level the founder set (`AGENTS.md` §4). |
| `implement-spec` | Only when the founder explicitly directs it for a named spec. Branching, merging and PRs follow `AGENTS.md` §3–§4: never merge into or push to `main` or `staging-test`, never close Linear issues, and transition them only as `issue-tracker.md`'s standing permission allows or with founder approval. |
| `domain-modeling`, `improve-codebase-architecture` | Allowed. Repository writes (`GLOSSARY.md`, ADRs) only within an approved task; see `domain.md`. |
| Any other upstream skill (`tdd`, `diagnosing-bugs`, `code-review`, `pr`, `research`, `codebase-design`, `prototype`, …) | Allowed, subject to `AGENTS.md`. |
