# Triage Labels

> Subordinate to the constitution, `AGENTS.md` and `docs/DISCOVERY_WORKFLOWS.md`.
> See [`README.md`](./README.md#precedence).

The upstream skills speak in terms of five triage roles. This file maps them to Linear
team **MoveLoop** (`MOV`). Triage labels are **completely separate from autonomy
labels**.

| Upstream role     | In Linear (MOV)              | Meaning at MoveLoop |
|-------------------|------------------------------|---------------------|
| `needs-triage`    | label `needs-triage`         | Needs evaluation |
| `needs-info`      | label `needs-info`           | Waiting for more information |
| `ready-for-agent` | label `ready-for-agent`      | Triage: specification complete, suitable for an agent. Not approval; no autonomy implication |
| `ready-for-human` | label `ready-for-human`      | Triage: specification complete, needs a human. Not approval; no autonomy implication |
| `wontfix`         | status `Canceled` (no label) | Will not be actioned |

## Rules

- Every triage write (label change, comment, agent brief, transition, closing) needs
  founder approval first; see `issue-tracker.md`.
- A triage transition swaps **triage labels only**. All other labels are preserved
  using the read, merge, write and re-read procedure in `issue-tracker.md`.
- Triage never adds, removes, changes or infers `autonomy-l1`, `autonomy-l2` or
  `autonomy-l3`. Only the founder changes them. `autonomy-l3` is never downgraded,
  removed or bypassed.
- `ready-for-agent` does not make an issue executable. Execution still needs an
  approved ticket (constitution §3.2, `DISCOVERY_WORKFLOWS.md` §5, "Creation and approval") at the autonomy
  level the founder set.
- `wontfix`: comment the reason and move to Canceled, with approval. Do not write
  `.out-of-scope/` files except within an approved task.
