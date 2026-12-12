// Static checks for the PR-ready notification workflows (MOV-36).
// Run with: node --test .github/scripts/claude-pr-ready-workflows.test.mjs
//
// These are text assertions (no YAML dependency). What they can and cannot prove:
// - They pin the files as they will be loaded from `main`, which is where GitHub
//   loads both `pull_request_target` and `workflow_run` definitions.
// - They do NOT prove anything about a copy of a workflow edited inside a PR:
//   a PR can change any file. The boundary against PR-edited workflows is
//   that (1) no workflow in this design runs on `pull_request`, and (2) the
//   notifier rejects any run whose event is not `pull_request_target`. (2) is
//   tested behaviourally in claude-pr-ready-notification.test.mjs.
// See docs/agents/claude-chatgpt-workflow.md §6.1.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import n from "./claude-pr-ready-notification.cjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const wfDir = path.join(root, ".github/workflows");
const read = (f) => readFileSync(path.join(wfDir, f), "utf8");
const code = (text) => text.split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");
// Drops `name:` lines (step titles are free text, e.g. "no checkout").
const steps = (text) => text.split("\n").filter((l) => !/^\s*-?\s*name:/.test(l)).join("\n");

const TRIGGER_FILE = "claude-pr-ready-trigger.yml";
const trigger = code(read(TRIGGER_FILE));
const notifier = code(read("claude-pr-completion-notification.yml"));

test("trigger runs only on pull_request_target (definition from main), never pull_request", () => {
  assert.match(
    trigger,
    /^on:\n  pull_request_target:\n    types: \[opened, reopened, ready_for_review\]\n    branches:\n      - staging-test\n\n/m,
  );
  assert.doesNotMatch(trigger, /^ +pull_request:/m);
  assert.doesNotMatch(trigger, /^ +(push|workflow_dispatch|workflow_call|issue_comment|schedule):/m);
  assert.equal(`.github/workflows/${TRIGGER_FILE}`, n.TRIGGER_WORKFLOW_PATH);
  assert.match(trigger, new RegExp(`^ +${n.TRIGGER_EVENT}:$`, "m"));
});

test("trigger has no token permissions, checkout, actions, secrets, artifacts or outputs", () => {
  assert.match(trigger, /^permissions: \{\}$/m);
  assert.doesNotMatch(trigger, /^ +permissions:/m, "no job-level permission grants");
  assert.doesNotMatch(trigger, /^\s*-?\s*uses:/m, "no actions at all");
  assert.doesNotMatch(steps(trigger), /checkout|github-script|artifact|secrets\.|outputs:|GITHUB_TOKEN|github\.token|environment:/);
  assert.doesNotMatch(trigger, /head\.sha|head\.ref|merge_commit_sha|refs\/pull/, "never references the PR head or merge ref");
});

test("trigger's only expressions are GitHub-assigned values, never PR text", () => {
  const expressions = [...trigger.matchAll(/\$\{\{([^}]*)\}\}/g)].map((m) => m[1].trim());
  assert.deepEqual(expressions, ["github.event.pull_request.number"]);
  const runSteps = trigger.split("\n").filter((l) => /^\s+run:/.test(l));
  assert.equal(runSteps.length, 1);
  assert.doesNotMatch(runSteps[0], /\$\{\{/);
});

test("trigger's run name and workflow name match what the notifier accepts", () => {
  const runName = trigger.match(/^run-name: "(.*)"$/m);
  assert.ok(runName, "run-name present");
  const rendered = runName[1].replace("${{ github.event.pull_request.number }}", "11");
  assert.match(rendered, n.RUN_NAME_PATTERN);
  assert.match(trigger, /^name: Claude PR ready \(trigger\)$/m);
  assert.match(notifier, /^    workflows: \["Claude PR ready \(trigger\)"\]$/m);
});

test("notifier runs only on workflow_run of the trigger, never on PR events", () => {
  assert.match(notifier, /^on:\n  workflow_run:\n    workflows: \["Claude PR ready \(trigger\)"\]\n    types: \[completed\]$/m);
  assert.doesNotMatch(notifier, /^ +(pull_request|pull_request_target|issue_comment|workflow_dispatch|push):/m);
});

test("notifier job is gated on a successful pull_request_target run", () => {
  assert.match(notifier, /github\.event\.workflow_run\.event == 'pull_request_target'/);
  assert.doesNotMatch(notifier, /workflow_run\.event == 'pull_request'(?!_)/);
  assert.match(notifier, /github\.event\.workflow_run\.conclusion == 'success'/);
  assert.match(notifier, /github\.repository == 'darrellbunce-hub\/clinkit-app'/);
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
});

test("no workflow in this tree pairs pull_request_target with checkout, secrets, actions or write access", () => {
  for (const f of readdirSync(wfDir).filter((x) => /\.ya?ml$/.test(x))) {
    const text = steps(code(read(f)));
    if (/pull_request_target/.test(text.split(/^jobs:/m)[0])) {
      assert.doesNotMatch(text, /:\s*write\b|write-all|read-all/, `${f}: pull_request_target with token scopes`);
      assert.doesNotMatch(text, /uses:|secrets\.|checkout/, `${f}: pull_request_target with actions/secrets/checkout`);
    }
  }
});

test("no workflow in this tree combines pull_request with a write permission", () => {
  // Limited: a PR can add or edit pull_request workflows in its own tree. This
  // only keeps the committed tree clean; see §6.1 for the repository-level gap.
  for (const f of readdirSync(wfDir).filter((x) => /\.ya?ml$/.test(x))) {
    const text = code(read(f));
    if (/^ +pull_request:/m.test(text) || /^on:\s*\[?.*\bpull_request\b(?!_)/m.test(text)) {
      assert.doesNotMatch(text, /:\s*write\b|write-all/, `${f} combines a PR trigger with write permission`);
    }
  }
});

test("the script never evaluates PR content or reads run head fields", () => {
  const script = code(readFileSync(path.join(root, ".github/scripts/claude-pr-ready-notification.cjs"), "utf8"))
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n");
  assert.doesNotMatch(script, /child_process|\beval\(|new Function|require\(\s*[^"')]/);
  assert.doesNotMatch(script, /listWorkflowRunArtifacts|downloadArtifact|repos\.getContent/);
  assert.doesNotMatch(script, /head_sha|head_branch|head_repository|pull_requests/, "run head fields are not trusted");
});

test("every action in every workflow is pinned to a full-length commit SHA (MOV-37)", () => {
  // A tag or branch ref (e.g. @v4) is mutable; a 40-hex commit SHA is not.
  // Local actions (./path) and docker:// images are not used here and are rejected too.
  for (const f of readdirSync(wfDir).filter((x) => /\.ya?ml$/.test(x))) {
    const uses = [...code(read(f)).matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)].map((m) => m[1]);
    for (const ref of uses) {
      assert.match(ref, /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+@[0-9a-f]{40}$/, `${f}: ${ref} is not pinned to a full commit SHA`);
    }
  }
});

test("notifier pins exactly the agreed action commits, with the version noted (MOV-37)", () => {
  const uses = [...read("claude-pr-completion-notification.yml").matchAll(/^\s*-?\s*uses:\s*(.+)$/gm)].map((m) => m[1].trim());
  assert.deepEqual(uses, [
    "actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4",
    "actions/github-script@f28e40c7f34bde8b3046d885e986cb6290c5673b # v7",
  ]);
});
