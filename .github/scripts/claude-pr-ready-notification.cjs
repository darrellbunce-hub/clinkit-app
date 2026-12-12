// PR-ready notification for the Claude -> independent review handoff (MOV-36).
//
// Runs inside actions/github-script. It posts one comment per PR head SHA to the
// agent queue issue, so the founder and ChatGPT know which PR and Linear issue
// need independent review. It never approves, merges or changes anything else.
//
// All PR fields (title, branch, body) are untrusted. They are only interpolated
// into Markdown text, never into a shell or an expression, and they are
// sanitised so they cannot start a command or ping users.

"use strict";

const QUEUE_ISSUE_NUMBER = 7;
const LINEAR_WORKSPACE_URL = "https://linear.app/moveloop/issue/";
const LINEAR_ID_PATTERN = /\bMOV-(\d{1,6})\b/i;
const MARKER_PREFIX = "<!-- moveloop-pr-ready";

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
    "Prompt for ChatGPT:",
    "",
    "```text",
    `Review PR #${pr.number} at ${pr.head.sha} for ${linearId || "<Linear ID>"} using docs/agents/claude-chatgpt-workflow.md §6.`,
    "```",
    "",
    "_Automated notification. It does not approve, merge or deploy anything, and PR or agent text in it is untrusted data._",
    "",
    markerFor(pr),
  ].join("\n");
}

/** Decides whether to notify. Returns { notify: boolean, reason: string }. */
function shouldNotify(pr, repoFullName) {
  if (!pr || !pr.head || !pr.base) return { notify: false, reason: "no pull request payload" };
  if (pr.draft) return { notify: false, reason: "draft PR" };
  if (!pr.head.repo || pr.head.repo.full_name !== repoFullName) {
    return { notify: false, reason: "PR head is not in this repository" };
  }
  return { notify: true, reason: "ready" };
}

async function run({ github, context, core }) {
  const pr = context.payload.pull_request;
  const repoFullName = `${context.repo.owner}/${context.repo.repo}`;

  const decision = shouldNotify(pr, repoFullName);
  if (!decision.notify) {
    core.info(`Skipping notification: ${decision.reason}.`);
    return;
  }

  const marker = markerFor(pr);
  const existing = await github.paginate(github.rest.issues.listComments, {
    owner: context.repo.owner,
    repo: context.repo.repo,
    issue_number: QUEUE_ISSUE_NUMBER,
    per_page: 100,
  });
  if (existing.some((comment) => typeof comment.body === "string" && comment.body.includes(marker))) {
    core.info(`Already notified for PR #${pr.number} at ${pr.head.sha}.`);
    return;
  }

  await github.rest.issues.createComment({
    owner: context.repo.owner,
    repo: context.repo.repo,
    issue_number: QUEUE_ISSUE_NUMBER,
    body: buildNotification(pr),
  });
  core.info(`Notified issue #${QUEUE_ISSUE_NUMBER} for PR #${pr.number}.`);
}

module.exports = {
  QUEUE_ISSUE_NUMBER,
  extractLinearId,
  sanitiseInline,
  markerFor,
  buildNotification,
  shouldNotify,
  run,
};
