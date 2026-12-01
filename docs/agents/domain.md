# Domain Docs

> Subordinate to the constitution, `AGENTS.md` and `docs/DISCOVERY_WORKFLOWS.md`.
> See [`README.md`](./README.md#precedence).

How the engineering skills should consume MoveLoop's domain documentation.

## Before exploring, read these

- **`GLOSSARY.md`** at the repo root (single-context layout).
- **`docs/adr/`**: ADRs that touch the area you're working in.
- **`docs/KEYNETIC_TERMINOLOGY_REGISTER.md`**: approved customer-facing terms vs
  internal/technical terms.
- **`docs/LAUNCH_CONTENT_FOUNDER_DECISIONS.md`** and
  **`docs/LAUNCH_LEGAL_FOUNDER_DECISIONS.md`**: founder decisions (`FD-xxx`).

`GLOSSARY.md` and `docs/adr/` may not exist yet. If they don't, proceed without
flagging their absence. They are created by `/domain-modeling` only within an approved
task, and `GLOSSARY.md` is seeded from the terminology register rather than new terms.

## Authority

- **Founder decisions are authoritative.** Agents follow them; they are not open to
  re-argument.
- The terminology register is authoritative for approved wording.
- Other documents are claims to verify against code (constitution §4.4).

## Use the approved vocabulary

When your output names a domain concept (issue title, proposal, hypothesis, test name),
use the approved term from the terminology register or `GLOSSARY.md`. Do not rename code
identifiers as a side effect (`AGENTS.md` §1).

If a concept you need has no approved term, note the gap for the founder rather than
inventing one.

## Reporting contradictions

If your output, the code or another document contradicts a founder decision or an ADR,
report it neutrally with evidence, for example:

> _Conflicts with FD-012: <what conflicts>, evidence <file:line>._

Do not recommend reopening or revisiting a founder decision unless the founder asks.
The founder decides what happens next.
