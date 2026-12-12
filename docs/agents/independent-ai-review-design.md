# Independent review: decision record (API reviewer rejected)

> **Status: rejected by the founder on 2026-12-12.** This file replaces the earlier
> MOV-36 draft design for an OpenAI API-backed reviewer. It is kept so the decision and
> its reasons are not lost. It grants no permission. Introduced by MOV-36.

## Decision

- **No** OpenAI API reviewer, API key, new secret, GitHub environment, paid service or
  API spend. The proposed $25/month budget is rejected.
- **Adopted, zero additional cost:** Claude implements, GitHub notifies, and ChatGPT
  performs a manual independent review when the founder invokes it. ChatGPT uses the
  founder's existing ChatGPT access and its connected GitHub and Linear tools to read the
  PR and the Linear issue directly. See
  [`claude-chatgpt-workflow.md`](./claude-chatgpt-workflow.md) §6.
- ChatGPT is not an always-on background agent. No review happens until the founder asks
  for one.
- Posting a `Review:` comment to Linear stays behind a per-review founder approval gate
  (`claude-chatgpt-workflow.md` §6.3, `issue-tracker.md` review handoff step 2).

## Why the earlier draft is not active

The draft proposed a `workflow_dispatch` reviewer that ran from `main`, with
`OPENAI_API_KEY` in an `ai-review` environment and an optional
`LINEAR_REVIEW_API_KEY`. It would have:

- needed new secrets, an environment and repository settings (founder-only, AGENTS.md
  §10/§11, constitution Part 11);
- sent code diffs to a third-party API;
- added recurring spend.

The manual route meets the review need without any of these. None of these items exists
or is configured. Agents must not create them.

## If this is ever revisited

It needs a new founder-approved ticket, proposed as L3 (secrets and permissions). That
ticket must re-assess the threat model, data-use terms and current official pricing.
This file is not an approved design to build from.
