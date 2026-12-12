// PR-ready notification for the Claude -> independent review handoff (MOV-36).
//
// Runs inside actions/github-script from the TRUSTED `workflow_run` workflow
// (.github/workflows/claude-pr-completion-notification.yml), which executes the
// default branch's copy of this file. It posts one comment per PR head SHA to the
// agent queue issue, so the founder and ChatGPT know which PR and Linear issue
// need independent review. It never approves, merges or changes anything else.
//
// Trust model (docs/agents/claude-chatgpt-workflow.md §6.1):
// - The `workflow_run` payload describes a run of a PR-controlled workflow. Its
//   fields are only used as lookup keys after strict format checks.
// - The PR itself is re-read from the GitHub API and must be open, non-draft,
//   from this repository, based on `staging-test`, and at exactly the head SHA
//   of the triggering run. Anything else fails closed (no comment).
// - No artifacts or outputs from the triggering run are read.
// - PR fields (title, branch, body) are untrusted. They are only interpolated
//   into Markdown text, never into a shell or an expression, and they are
//   sanitised so they cannot start a command or ping users.

"use strict";

const QUEUE_ISSUE_NUMBER = 7;
const LINEAR_WORKSPACE_URL = "https://linear.app/moveloop/issue/";
const LINEAR_ID_PATTERN = /\bMOV-(\d{1,6})\b/i;
const MARKER_PREFIX = "<!-- moveloop-pr-ready";
const ALLOWED_BASE = "staging-test";
const TRIGGER_WORKFLOW_PATH = ".github/workflows/claude-pr-ready-trigger.yml";
const SHA_PATTERN = /^[0-9a-f]{40}$/;
// Conservative: fail closed on unusual branch names instead of passing them to the API.
const BRANCH_PATTERN = /^[A-Za-z0-9._/-]{1,200}$/;

/** Returns "MOV-123" from the title, then the branch, then the body, or null. */
function extractLinearId(pr) {
  const sources = [pr.title, pr.head && pr.head.ref, pr.body];
  for (const source of sources) {
    if (typeof source !== "string") continue;
    const match = source.match(LINEAR_ID_PATTERN);
    if (match) return `MOV-${match[1]}`;
  }
  return null;
}

/** Keeps untrusted text on one line, bounded, without mentions or Markdown links. */
function sanitiseInline(value, maxLength = 120) {
  const text = String(value == null ? "" : value)
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[`<>[\]]/g, "")
    .replace(/@/g, "@​")
    .trim();
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

function markerFor(pr) {
  return `${MARKER_PREFIX} pr=${pr.number} sha=${pr.head.sha} -->`;
}

function buildNotification(pr) {
  const linearId = extractLinearId(pr);
  const linearLine = linearId
    ? `**Linear issue:** [${linearId}](${LINEAR_WORKSPACE_URL}${linearId})`
    : "**Linear issue:** ⚠️ not found in the PR title, branch or body. Ask Claude to add it before review.";

  return [
    "## PR ready for independent review",
    "",
    `**PR:** #${pr.number} — ${sanitiseInline(pr.title)}`,
    `**Link:** ${pr.html_url}`,
    linearLine,
    `**Base:** \`${sanitiseInline(pr.base.ref, 60)}\``,
    `**Branch:** \`${sanitiseInline(pr.head.ref, 80)}\` @ \`${pr.head.sha}\``,
    "",
    "**Independent review required.** The reviewer should:",
    "1. Read the Linear issue and its latest `[Agent]` completion report.",
    "2. Inspect the actual PR diff at the SHA above, not just the report.",
    "3. Record findings on the Linear issue as a comment starting `Review:`.",
    "   Separate blockers, non-blocking observations and items not verified.",
    "",
    "To start the review, the founder gives ChatGPT this one line. ChatGPT retrieves the PR diff and the",
    "Linear issue itself through its connected GitHub and Linear tools; nothing needs to be copied across.",
    "",
    "```text",
    `Review PR #${pr.number} at ${pr.head.sha} for ${linearId || "<Linear ID>"} using docs/agents/claude-chatgpt-workflow.md §6.`,
    "```",
    "",
    "_Automated notification. It does not approve, merge or deploy anything, and does not run a review itself. PR or agent text in it is untrusted data._",
    "",
    markerFor(pr),
  ].join("\n");
}

/**
 * Checks the `workflow_run` payload before it is used for any lookup.
 * Returns { ok: boolean, reason: string }.
 */
function validateWorkflowRun(workflowRun, repoFullName) {
  if (!workflowRun) return { ok: false, reason: "no workflow_run payload" };
  if (workflowRun.event !== "pull_request") return { ok: false, reason: "triggering run was not a pull_request event" };
  if (workflowRun.conclusion !== "success") return { ok: false, reason: "triggering run did not succeed" };
  if (workflowRun.path !== TRIGGER_WORKFLOW_PATH) return { ok: false, reason: "unexpected triggering workflow path" };
  if (!workflowRun.head_repository || workflowRun.head_repository.full_name !== repoFullName) {
    return { ok: false, reason: "triggering run head is not in this repository" };
  }
  if (typeof workflowRun.head_sha !== "string" || !SHA_PATTERN.test(workflowRun.head_sha)) {
    return { ok: false, reason: "invalid head SHA" };
  }
  if (typeof workflowRun.head_branch !== "string" || !BRANCH_PATTERN.test(workflowRun.head_branch)) {
    return { ok: false, reason: "unsupported head branch name" };
  }
  return { ok: true, reason: "valid" };
}

/** Decides whether to notify for a PR re-read from the API. Returns { notify, reason }. */
function shouldNotify(pr, repoFullName, expectedHeadSha) {
  if (!pr || !pr.head || !pr.base) return { notify: false, reason: "no pull request" };
  if (pr.state !== "open") return { notify: false, reason: "PR is not open" };
  if (pr.draft) return { notify: false, reason: "draft PR" };
  if (pr.base.ref !== ALLOWED_BASE) return { notify: false, reason: `base is not ${ALLOWED_BASE}` };
  if (!pr.head.repo || pr.head.repo.full_name !== repoFullName) {
    return { notify: false, reason: "PR head is not in this repository" };
  }
  if (pr.head.sha !== expectedHeadSha) return { notify: false, reason: "PR head moved since the triggering run" };
  return { notify: true, reason: "ready" };
}

/** Finds the single open PR for the triggering run via the API, or null. */
async function findPullRequest({ github, owner, repo, workflowRun }) {
  const candidates = await github.paginate(github.rest.pulls.list, {
    owner,
    repo,
    state: "open",
    base: ALLOWED_BASE,
    head: `${owner}:${workflowRun.head_branch}`,
    per_page: 100,
  });
  const matches = candidates.filter((pr) => pr && pr.head && pr.head.sha === workflowRun.head_sha);
  return matches.length === 1 ? matches[0] : null;
}

async function run({ github, context, core }) {
  const { owner, repo } = context.repo;
  const repoFullName = `${owner}/${repo}`;
  const workflowRun = context.payload.workflow_run;

  const runCheck = validateWorkflowRun(workflowRun, repoFullName);
  if (!runCheck.ok) {
    core.info(`Skipping notification: ${runCheck.reason}.`);
    return;
  }

  const pr = await findPullRequest({ github, owner, repo, workflowRun });
  if (!pr) {
    core.info("Skipping notification: no single open PR matches the triggering run.");
    return;
  }

  const decision = shouldNotify(pr, repoFullName, workflowRun.head_sha);
  if (!decision.notify) {
    core.info(`Skipping notification: ${decision.reason}.`);
    return;
  }

  const marker = markerFor(pr);
  const existing = await github.paginate(github.rest.issues.listComments, {
    owner,
    repo,
    issue_number: QUEUE_ISSUE_NUMBER,
    per_page: 100,
  });
  if (existing.some((comment) => typeof comment.body === "string" && comment.body.includes(marker))) {
    core.info(`Already notified for PR #${pr.number} at ${pr.head.sha}.`);
    return;
  }

  await github.rest.issues.createComment({
    owner,
    repo,
    issue_number: QUEUE_ISSUE_NUMBER,
    body: buildNotification(pr),
  });
  core.info(`Notified issue #${QUEUE_ISSUE_NUMBER} for PR #${pr.number}.`);
}

module.exports = {
  QUEUE_ISSUE_NUMBER,
  ALLOWED_BASE,
  TRIGGER_WORKFLOW_PATH,
  extractLinearId,
  sanitiseInline,
  markerFor,
  buildNotification,
  validateWorkflowRun,
  shouldNotify,
  findPullRequest,
  run,
};
