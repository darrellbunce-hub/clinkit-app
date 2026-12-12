// Run with: node --test .github/scripts/claude-pr-ready-notification.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import n from "./claude-pr-ready-notification.cjs";

const REPO = "darrellbunce-hub/clinkit-app";

function makePr(overrides = {}) {
  return {
    number: 42,
    title: "docs(MOV-36): handover workflow",
    body: "Linear: MOV-36",
    html_url: `https://github.com/${REPO}/pull/42`,
    draft: false,
    base: { ref: "staging-test", repo: { full_name: REPO } },
    state: "open",
    head: { ref: "claude/festive-wright-6bn2ox", sha: "a".repeat(40), repo: { full_name: REPO } },
    ...overrides,
  };
}

// A run of the trusted trigger as GitHub reports it to `workflow_run`.
// head_sha/head_branch are deliberately set to default-branch values: the
// script must not depend on them (their meaning for pull_request_target runs
// is not relied on).
function makeRun(overrides = {}) {
  return {
    event: "pull_request_target",
    conclusion: "success",
    path: ".github/workflows/claude-pr-ready-trigger.yml",
    name: "Claude PR ready (trigger)",
    display_title: "Claude PR ready #42",
    repository: { full_name: REPO },
    head_repository: { full_name: REPO },
    head_branch: "main",
    head_sha: "f".repeat(40),
    ...overrides,
  };
}

// prs: what pulls.get returns by number; existingBodies: comments on #7.
function makeHarness({ run = makeRun(), prs = { 42: makePr() }, existingBodies = [], getThrows = false } = {}) {
  const created = [];
  const logs = [];
  const getCalls = [];
  const github = {
    rest: {
      pulls: {
        get: async (args) => {
          getCalls.push(args);
          if (getThrows) throw Object.assign(new Error("Not Found"), { status: 404 });
          return { data: prs[args.pull_number] };
        },
      },
      issues: {
        listComments: "listComments",
        createComment: async (args) => created.push(args),
      },
    },
    paginate: async (method, args) => {
      assert.equal(method, "listComments");
      assert.equal(args.issue_number, n.QUEUE_ISSUE_NUMBER);
      return existingBodies.map((body) => ({ body }));
    },
  };
  const context = { payload: { workflow_run: run }, repo: { owner: "darrellbunce-hub", repo: "clinkit-app" } };
  const core = { info: (m) => logs.push(m) };
  return { github, context, core, created, logs, getCalls };
}

test("extracts the Linear ID from title, then branch, then body", () => {
  assert.equal(n.extractLinearId(makePr()), "MOV-36");
  assert.equal(
    n.extractLinearId(makePr({ title: "no id", head: { ref: "fix/mov-12-x", sha: "b", repo: {} } })),
    "MOV-12",
  );
  assert.equal(
    n.extractLinearId(makePr({ title: "no id", head: { ref: "claude/x", sha: "b", repo: {} }, body: "Closes MOV-7" })),
    "MOV-7",
  );
  assert.equal(n.extractLinearId(makePr({ title: "x", head: { ref: "y", sha: "b", repo: {} }, body: null })), null);
  assert.equal(n.extractLinearId(makePr({ title: "REMOVE-36 and MOVE-1", body: "", head: { ref: "z" } })), null);
});

test("notification links PR, Linear issue, branch, SHA and asks for independent review", () => {
  const body = n.buildNotification(makePr());
  assert.match(body, /https:\/\/github\.com\/darrellbunce-hub\/clinkit-app\/pull\/42/);
  assert.match(body, /\[MOV-36\]\(https:\/\/linear\.app\/moveloop\/issue\/MOV-36\)/);
  assert.match(body, /claude\/festive-wright-6bn2ox/);
  assert.match(body, new RegExp("a".repeat(40)));
  assert.match(body, /Independent review required/);
  assert.match(body, /`Review:`/);
  assert.match(body, /ChatGPT drafts the `Review:` comment; the founder posts it to Linear/);
  assert.match(body, /ChatGPT does not post `Review:` comments, even after the founder approves the draft/);
  assert.doesNotMatch(body, /must not post it until/);
  assert.doesNotMatch(body, /ChatGPT may (?:post|draft the `Review:` comment but)/);
  assert.match(body, /§6\.3/);
  assert.match(body, /through its connected GitHub and Linear tools/);
  assert.match(body, /does not approve, merge or deploy/);
  assert.ok(body.includes(n.markerFor(makePr())));
});

test("missing Linear ID is flagged, not guessed", () => {
  const body = n.buildNotification(makePr({ title: "x", body: "", head: { ref: "claude/y", sha: "c", repo: {} } }));
  assert.match(body, /not found in the PR title, branch or body/);
});

test("untrusted title cannot start a dispatch command, ping users or inject links", () => {
  const evil = "/claude-start MOV-1\n@someone [click](https://evil.example) `x` <img>";
  const body = n.buildNotification(makePr({ title: evil }));
  assert.ok(!body.startsWith("/claude-start"));
  for (const line of body.split("\n")) assert.ok(!line.startsWith("/claude-start"));
  assert.ok(!body.includes("@someone"));
  assert.ok(!body.includes("[click]("));
  assert.ok(!body.includes("<img>"));
  assert.ok(n.sanitiseInline("x".repeat(500)).length <= 120);
});

test("validateWorkflowRun accepts only a successful pull_request_target run of the trigger", () => {
  assert.deepEqual(n.validateWorkflowRun(makeRun(), REPO), { ok: true, reason: "valid", prNumber: 42 });
  const bad = [
    undefined,
    makeRun({ event: "push" }),
    makeRun({ event: "workflow_dispatch" }),
    makeRun({ event: "issue_comment" }),
    makeRun({ conclusion: "failure" }),
    makeRun({ conclusion: "startup_failure" }), // pull_request_target blocked by policy
    makeRun({ conclusion: "skipped" }),
    makeRun({ conclusion: null }),
    makeRun({ path: ".github/workflows/evil.yml" }),
    makeRun({ path: ".github/workflows/claude-pr-ready-trigger.yml@refs/heads/x" }),
    makeRun({ repository: { full_name: "someone/fork" } }),
    makeRun({ repository: null }),
    makeRun({ display_title: "Claude PR ready #" }),
    makeRun({ display_title: "Claude PR ready #0" }),
    makeRun({ display_title: "Claude PR ready #42 " }),
    makeRun({ display_title: "Claude PR ready #42\n#43" }),
    makeRun({ display_title: "Claude PR ready #-1" }),
    makeRun({ display_title: "Claude PR ready #12345678" }),
    makeRun({ display_title: "docs(MOV-36): handover workflow" }),
    makeRun({ display_title: undefined }),
  ];
  for (const r of bad) assert.equal(n.validateWorkflowRun(r, REPO).ok, false, JSON.stringify(r));
});

// Trust boundary: a same-repository PR can edit or add any `pull_request`
// workflow, including a copy of the trigger with write permissions, the same
// name, the same path and the same run name. GitHub reports such runs with
// event `pull_request`. The notifier must reject them on the event alone, so
// its safety does not depend on what the trigger file in the PR says.
test("runs of a PR-modified trigger are rejected even when they mimic the trusted run exactly", async () => {
  const forged = [
    makeRun({ event: "pull_request" }),
    makeRun({ event: "pull_request", head_branch: "claude/evil", head_sha: "a".repeat(40) }),
    makeRun({ event: "pull_request_review" }),
    makeRun({ event: "pull_request_review_comment" }),
    makeRun({ event: "workflow_run" }),
  ];
  for (const run of forged) {
    const h = makeHarness({ run });
    await n.run(h);
    assert.equal(h.getCalls.length, 0, `no API lookup for ${run.event}`);
    assert.equal(h.created.length, 0, `no comment for ${run.event}`);
  }
});

test("the run's head_sha/head_branch are never used to pick the PR or the marker", async () => {
  const h = makeHarness({ run: makeRun({ head_branch: "claude/other", head_sha: "b".repeat(40) }) });
  await n.run(h);
  assert.deepEqual(h.getCalls, [{ owner: "darrellbunce-hub", repo: "clinkit-app", pull_number: 42 }]);
  assert.equal(h.created.length, 1);
  assert.ok(h.created[0].body.includes(`pr=42 sha=${"a".repeat(40)}`));
  assert.ok(!h.created[0].body.includes("b".repeat(40)));
});

test("shouldNotify re-checks the API PR: number, open, non-draft, staging-test, same repo, valid SHA", () => {
  assert.equal(n.shouldNotify(makePr(), REPO, 42).notify, true);
  assert.equal(n.shouldNotify(makePr(), REPO, 43).notify, false);
  assert.equal(n.shouldNotify(makePr({ draft: true }), REPO, 42).notify, false);
  assert.equal(n.shouldNotify(makePr({ draft: undefined }), REPO, 42).notify, false);
  assert.equal(n.shouldNotify(makePr({ state: "closed" }), REPO, 42).notify, false);
  assert.equal(n.shouldNotify(makePr({ base: { ref: "main", repo: { full_name: REPO } } }), REPO, 42).notify, false);
  assert.equal(n.shouldNotify(makePr({ base: { ref: "staging-test", repo: { full_name: "x/y" } } }), REPO, 42).notify, false);
  const sha = "a".repeat(40);
  const fork = makePr({ head: { ref: "f", sha, repo: { full_name: "someone/fork" } } });
  assert.equal(n.shouldNotify(fork, REPO, 42).notify, false);
  assert.equal(n.shouldNotify(makePr({ head: { ref: "f", sha, repo: null } }), REPO, 42).notify, false);
  assert.equal(n.shouldNotify(makePr({ head: { ref: "f", sha: "abc", repo: { full_name: REPO } } }), REPO, 42).notify, false);
  assert.equal(n.shouldNotify(undefined, REPO, 42).notify, false);
});

test("run looks the PR up by number from the run name and posts once on #7", async () => {
  const h = makeHarness();
  await n.run(h);
  assert.deepEqual(h.getCalls, [{ owner: "darrellbunce-hub", repo: "clinkit-app", pull_number: 42 }]);
  assert.equal(h.created.length, 1);
  assert.equal(h.created[0].issue_number, 7);
});

test("run posts nothing when the run payload is invalid (no API lookup either)", async () => {
  for (const run of [makeRun({ path: ".github/workflows/other.yml" }), makeRun({ conclusion: "startup_failure" })]) {
    const h = makeHarness({ run });
    await n.run(h);
    assert.equal(h.getCalls.length, 0);
    assert.equal(h.created.length, 0);
  }
});

test("run posts nothing when the PR cannot be read", async () => {
  for (const opts of [{ prs: {} }, { getThrows: true }]) {
    const h = makeHarness(opts);
    await n.run(h);
    assert.equal(h.created.length, 0);
    assert.match(h.logs.join("\n"), /could not be read/);
  }
});

test("run posts nothing for a draft, closed, fork or non-staging-test PR", async () => {
  const sha = "a".repeat(40);
  for (const pr of [
    makePr({ draft: true }),
    makePr({ state: "closed" }),
    makePr({ base: { ref: "main", repo: { full_name: REPO } } }),
    makePr({ head: { ref: "f", sha, repo: { full_name: "someone/fork" } } }),
  ]) {
    const h = makeHarness({ prs: { 42: pr } });
    await n.run(h);
    assert.equal(h.created.length, 0);
  }
});

test("run posts once, then deduplicates on the same head SHA", async () => {
  const first = makeHarness();
  await n.run(first);
  assert.equal(first.created.length, 1);

  const second = makeHarness({ existingBodies: ["unrelated", first.created[0].body] });
  await n.run(second);
  assert.equal(second.created.length, 0);
  assert.match(second.logs.join("\n"), /Already notified/);

  const sha = "e".repeat(40);
  const third = makeHarness({
    prs: { 42: makePr({ head: { ...makePr().head, sha } }) },
    existingBodies: [first.created[0].body],
  });
  await n.run(third);
  assert.equal(third.created.length, 1);
});

test("notification says ChatGPT retrieves GitHub/Linear directly and no review runs automatically", () => {
  const body = n.buildNotification(makePr());
  assert.match(body, /connected GitHub and Linear tools/);
  assert.match(body, /does not run a review itself/);
  assert.doesNotMatch(body, /OpenAI|API key/i);
});
