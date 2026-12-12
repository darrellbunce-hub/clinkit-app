// Static security checks for the PR-ready notification workflows (MOV-36).
// Run with: node --test .github/scripts/claude-pr-ready-workflows.test.mjs
//
// These are text assertions (no YAML dependency). They pin the security
// boundary documented in docs/agents/claude-chatgpt-workflow.md §6.1:
// PR-controlled code never runs with a write-capable token.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const wfDir = path.join(root, ".github/workflows");
const read = (f) => readFileSync(path.join(wfDir, f), "utf8");
const code = (text) => text.split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");

const trigger = code(read("claude-pr-ready-trigger.yml"));
const notifier = code(read("claude-pr-completion-notification.yml"));

test("trigger (PR-controlled) has no permissions, checkout, secrets or outputs", () => {
  assert.match(trigger, /^on:\n  pull_request:/m);
  assert.match(trigger, /^permissions: \{\}$/m);
  assert.doesNotMatch(trigger, /actions\/checkout|github-script|upload-artifact|secrets\.|outputs:|GITHUB_TOKEN|github\.token/);
  assert.doesNotMatch(trigger, /^ +permissions:/m, "no job-level permission grants");
  assert.doesNotMatch(trigger, /\$\{\{\s*github\.event\.pull_request\.(title|body|head\.ref)/, "no PR text in expressions");
});

test("notifier runs only on workflow_run of the trigger, never on PR events", () => {
  assert.match(notifier, /^on:\n  workflow_run:\n    workflows: \["Claude PR ready \(trigger\)"\]\n    types: \[completed\]$/m);
  assert.doesNotMatch(notifier, /pull_request_target|^ +pull_request:|issue_comment|workflow_dispatch/m);
  assert.match(read("claude-pr-ready-trigger.yml"), /^name: Claude PR ready \(trigger\)$/m);
});

test("notifier permissions are exactly contents/pull-requests read and issues write", () => {
  const block = notifier.match(/^permissions:\n((?:  .+\n)+)/m);
  assert.ok(block, "top-level permissions block");
  assert.deepEqual(block[1].trim().split("\n").map((l) => l.trim()).sort(), [
    "contents: read",
    "issues: write",
    "pull-requests: read",
  ]);
  assert.doesNotMatch(notifier, /^ {4,}permissions:/m, "no job-level overrides");
});

test("notifier executes only default-branch code and never PR head code or artifacts", () => {
  assert.match(notifier, /ref: \$\{\{ github\.sha \}\}/);
  assert.match(notifier, /persist-credentials: false/);
  assert.doesNotMatch(notifier, /ref:.*(workflow_run|pull_request|head_sha|head_ref|head_branch)/);
  assert.doesNotMatch(notifier, /download-artifact|actions\/artifacts|listWorkflowRunArtifacts/);
  assert.doesNotMatch(notifier, /secrets\./);
  assert.doesNotMatch(notifier, /^ +run:/m, "no shell steps");
  assert.match(notifier, /github\.event\.workflow_run\.event == 'pull_request'/);
  assert.match(notifier, /github\.repository == 'darrellbunce-hub\/clinkit-app'/);
});

test("no other workflow in the repo uses pull_request together with a write permission", () => {
  for (const f of readdirSync(wfDir).filter((x) => /\.ya?ml$/.test(x))) {
    const text = code(read(f));
    if (/^ +pull_request(_target)?:/m.test(text) || /^on:\s*\[?.*pull_request/m.test(text)) {
      assert.doesNotMatch(text, /:\s*write\b|write-all/, `${f} combines a PR trigger with write permission`);
    }
  }
});

test("the script never checks out or evaluates PR content", () => {
  const script = readFileSync(path.join(root, ".github/scripts/claude-pr-ready-notification.cjs"), "utf8");
  assert.doesNotMatch(script, /child_process|\beval\(|new Function|require\(\s*[^"']/);
  assert.doesNotMatch(script, /listWorkflowRunArtifacts|downloadArtifact|repos\.getContent/);
});
