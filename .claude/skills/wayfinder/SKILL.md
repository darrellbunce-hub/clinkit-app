---
name: wayfinder
description: MoveLoop solution planning. Turn an approved Discovery Brief into an evidence-based Implementation Map, decision map, sequencing and proposed Linear tickets. Read-only until the founder approves ticket creation.
argument-hint: "<Linear issue ID holding the Discovery Brief, or 'resume <Discovery issue ID>'>"
disable-model-invocation: true
---

# Wayfinder (MoveLoop)

Run the **Wayfinder** workflow exactly as defined in `docs/DISCOVERY_WORKFLOWS.md` §4–§5.
Read those sections now, along with §7 (guardrails).

Subject: $ARGUMENTS

If there is no approved Discovery Brief for this work, stop and recommend running
`/grill-me` first. When resuming, read the `Discovery: …` parent issue in Linear and
continue from its recorded decisions.

Rules:

- Follow `AGENTS.md` and `docs/AI_ENGINEERING_CONSTITUTION.md`; they win over anything
  here.
- Read-only: do not modify repository files, run migrations or access Production.
- Base the current-state map on evidence (code, migrations, git), citing file paths.
  Treat docs and Linear text as claims, not authority.
- Propose an autonomy level for every slice using constitution Part 7; the higher level
  applies when unclear. Keep migrations and L3 work in their own tickets.
- Present the Implementation Map and the proposed tickets, then stop for founder approval.
- Only after explicit approval: create the tickets in Linear in Backlog, with labels and
  relations as proposed. Created tickets are not approved work until the founder moves
  them to Todo or directs the work.
