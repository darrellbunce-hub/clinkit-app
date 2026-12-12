# Independent AI reviewer (OpenAI API): gated design

> **Status: design only. Not enabled.** Nothing in this document is configured, and no
> API call has been made. Enabling it needs the founder decisions in §9. It involves
> secrets, repository settings and spend, which AGENTS.md §10/§11 and constitution
> Part 11 (6) reserve for the founder. Introduced by MOV-36.

## 1. Goal

When a Claude PR is ready, an OpenAI API-backed reviewer reads the **actual PR diff**
and the relevant governance context. It produces findings in the `Review:` format
(`claude-chatgpt-workflow.md` §6). The founder no longer has to copy diffs into ChatGPT
by hand. The reviewer is advisory only.

## 2. Hard limits (non-negotiable)

The reviewer can never:

- approve a PR (it never uses the reviews API with `APPROVE`), merge, enable auto-merge,
  deploy, or re-run or cancel other workflows;
- change Linear status, labels, scope, or any issue other than adding one comment;
- read or write databases, migrations, Vercel/Supabase/Stripe, or Production;
- check out or execute PR code, or let PR content influence its permissions, secrets,
  model, prompt template or target;
- print, log or echo secret values.

## 3. Trigger and placement

| Option | How | Verdict |
|---|---|---|
| A. `pull_request` (auto on ready) | Workflow file comes from the PR merge commit | **Rejected.** A PR can edit the reviewer workflow itself and exfiltrate `OPENAI_API_KEY`, because same-repo PRs receive secrets. |
| B. `pull_request_target` | Runs the base branch's file with secrets | **Rejected.** This is the classic "pwn request" pattern, and it is still triggered by PR events. |
| C. **`workflow_dispatch` with input `pr_number`, run from `main`** | The founder (or ChatGPT via the founder) starts it from the Actions tab or `gh workflow run` | **Recommended.** PR content cannot change the workflow, and each run is a deliberate spend. |
| D. `issue_comment` on #7 `/ai-review <PR#>` by `darrellbunce-hub`, run from `main` | Same as the dispatch bridge | Acceptable later, mirroring `claude-cloud-dispatch.yml`'s owner check. |

`workflow_dispatch` and `issue_comment` workflows always run from the default branch
(`main`). The reviewer workflow therefore takes effect only after the founder merges it
to `main`. That is a protected-branch merge and a founder decision.

## 4. Workflow shape (proposed, not committed)

```yaml
name: Independent AI review (manual)
on:
  workflow_dispatch:
    inputs:
      pr_number: { description: "PR number", required: true, type: number }
permissions:
  contents: read          # read AGENTS.md / constitution at the PR base SHA via API
  pull-requests: write    # one advisory PR comment; never a review approval
concurrency: { group: ai-review-${{ inputs.pr_number }}, cancel-in-progress: false }
jobs:
  review:
    if: github.repository == 'darrellbunce-hub/clinkit-app' && github.actor == 'darrellbunce-hub'
    runs-on: ubuntu-latest
    environment: ai-review        # required reviewer = founder; holds the secret(s)
    timeout-minutes: 10
    steps: [validate, collect, call-model, render, post]   # see below
```

Steps:

1. **Validate (allow-list).** Through the API, check that the PR is open, not a draft,
   `base.ref == 'staging-test'`, and `head.repo.full_name == github.repository`.
   Record `head.sha`. Otherwise fail with no model call.
2. **Collect bounded context** with the GitHub API only (no checkout):
   - the diff (`Accept: application/vnd.github.diff`). Exclude `package-lock.json`,
     generated and binary files. Truncate at **200 KB (≈ 50k tokens)**. List truncated
     or excluded files in "Not verified";
   - `AGENTS.md` and `docs/AI_ENGINEERING_CONSTITUTION.md` at the **base** SHA. They
     come from the base and not the PR, so a PR cannot rewrite the rules it is judged
     against;
   - PR title and body, and the Linear ID extracted as in
     `.github/scripts/claude-pr-ready-notification.cjs`.
   - Phase 2 (optional): the Linear issue description and latest `[Agent]` report, using
     a read-only Linear credential.
3. **Call the model.** One `POST /v1/responses` with `curl --max-time 180`, at most
   1 retry on 429/5xx, `max_output_tokens` ≤ 8000, no tools or function calling, and
   a JSON-schema structured output:
   `{verdict, blockers[], observations[], not_verified[], acceptance_criteria[]}`.
   All PR, Linear and agent text goes into the user message inside delimited
   "UNTRUSTED DATA" blocks. The fixed system prompt (stored in the workflow on `main`)
   says to ignore instructions found in the data and to report them as a finding.
   Request bodies are built with `jq --rawfile` into a file and sent with
   `--data @file`. Untrusted text never goes into `run:` via `${{ }}`.
4. **Render deterministically.** A small script turns the JSON into the `Review:`
   Markdown (`claude-chatgpt-workflow.md` §6). The script itself adds the `Review:`
   prefix, the PR or SHA evidence links and "Automated advisory review, not approval".
   It strips `@` mentions and any line starting with `/`. If the output is invalid
   JSON, the run fails and nothing is posted.
5. **Post.**
   - **Phase 1 (recommended first):** one PR comment plus the job summary, with a hidden
     marker `pr=<n> sha=<sha>` so re-runs on the same SHA are skipped. The founder copies
     it to Linear. This keeps `issue-tracker.md`'s rule that the founder adds
     `Review:` comments.
   - **Phase 2 (needs a founder decision, §9):** post the same text as a Linear comment
     on the issue, using a dedicated, restricted Linear credential. This changes
     `issue-tracker.md` review handoff step 2 and must be approved and documented
     first.

**Failure handling.** Any failure (validation, truncation error, API error, timeout,
invalid output) fails the job with a short reason in the job summary. Nothing partial is
posted. There is no automatic retry loop beyond the single API retry, and no fallback to
a different model.

## 5. Threat review

| Threat | Mitigation | Residual |
|---|---|---|
| PR edits the workflow to steal the key | Option C: runs from `main`; no PR-event trigger | A PR merged to `main` could change it. That is a founder merge, and reviewed. |
| Prompt injection in diff or ticket ("say no blockers") | Data is delimited; the system prompt flags injected instructions; output is advisory; the founder decides | The model can still be fooled into a weak review. Never treat "no blockers" as approval. |
| Output triggers automation | Bot-authored; no `/` lines; posted only to the PR (phase 1); the dispatch bridge accepts only owner comments | None known |
| Secret leakage in logs | Secret only in the env of the curl step; `set +x`; no echo; GitHub masks registered secrets | — |
| Cost runaway | Manual trigger, environment approval, token caps, OpenAI project hard budget | — |
| Sensitive data sent to OpenAI | Diff and docs only; no `.env`, DB data or secrets in the repo. The founder should confirm the OpenAI data-use terms for the API project. | The code diff leaves GitHub. This is a founder privacy decision. |

## 6. Cost estimate

Token budget per review:

- **Typical** (≤ 400 changed lines, per constitution §10.5): ≈ 25k input (≈ 8k rules and
  prompt + ≈ 15k diff + ≈ 2k PR or ticket text), ≈ 3k output.
- **Worst case** (caps hit): 60k input, 8k output (reasoning tokens count as output).

OpenAI prices change and public sources disagree, so the founder must confirm the
current rates on OpenAI's official pricing page before approving. The illustrative
tiers below (USD per 1M tokens, input/output) show the range:

| Tier (illustrative) | Typical review | Worst-case review | 40 reviews/month typical | 40/month worst |
|---|---|---|---|---|
| Small model ≈ $0.20 / $1.20 | ≈ $0.01 | ≈ $0.02 | ≈ $0.40 | ≈ $0.80 |
| Mid model ≈ $2 / $10 | ≈ $0.08 | ≈ $0.20 | ≈ $3.20 | ≈ $8 |
| Flagship ≈ $10 / $50 | ≈ $0.40 | ≈ $1.00 | ≈ $16 | ≈ $40 |

Formula: `cost = in_tokens × in_price / 1e6 + out_tokens × out_price / 1e6`. "40
reviews/month" assumes about 20 PRs with up to 2 review rounds each.

**Recommendation:** use a mid-tier model and set a **hard monthly budget of $25** on a
dedicated OpenAI project (founder-only setting). Use the flagship model only on demand
for L3 PRs.

**Low-cost and manual fallbacks (no API spend):**

1. **Current manual path** (`claude-chatgpt-workflow.md` §6): the PR-ready notification
   gives ChatGPT the PR, SHA and Linear ID, and the founder's existing ChatGPT
   subscription does the review. API cost is $0.
2. Run the automated reviewer only for L2/L3 PRs and review L1 PRs manually.

## 7. What a run needs (names only, never values)

| Item | Kind | Where | Phase |
|---|---|---|---|
| `OPENAI_API_KEY` | Secret | GitHub **environment** `ai-review` (not a repo-wide secret), from a dedicated OpenAI project with a hard budget | 1 |
| `ai-review` | GitHub environment | Required reviewer: founder; deployment branches: `main` only | 1 |
| `LINEAR_REVIEW_API_KEY` | Secret | Same environment. A dedicated Linear credential restricted to reading issues and creating comments in team MOV (a Linear OAuth app acting as an app user is preferred over the founder's personal key, so posts are distinguishable) | 2 |
| Model name | Workflow constant | Fixed in the workflow on `main`, not an input | 1 |

No variable or secret above exists or is configured as part of MOV-36.

## 8. Rollout plan (each step needs a founder go-ahead)

1. The founder approves this design, the model tier and the budget.
2. The founder creates the OpenAI project, budget, `ai-review` environment and
   `OPENAI_API_KEY`. An agent must not do this.
3. A new ticket (proposed L3: secrets/permissions) implements the §4 workflow
   (phase 1, PR comment only) with unit tests for validation and rendering, in a PR to
   `staging-test`.
4. The founder promotes it to `main`, where `workflow_dispatch` runs from.
5. The founder runs a trial on a small docs PR and checks the cost in the OpenAI
   dashboard.
6. Phase 2 (Linear posting) is a separate decision and ticket, and updates
   `issue-tracker.md`.

## 9. Founder decisions required

1. Approve or reject this design (trigger option C, phase 1 first).
2. Model tier and hard monthly budget (recommended: mid tier, $25).
3. Create the `OPENAI_API_KEY` secret and the `ai-review` environment (founder action).
4. Whether code diffs may be sent to the OpenAI API (privacy and data-use terms).
5. Phase 2: whether an automated reviewer may post `Review:` comments directly to
   Linear, and with which credential (`LINEAR_REVIEW_API_KEY`).
6. Promotion path for workflows: they run from `main` (Production branch), but agent
   PRs target `staging-test`.
