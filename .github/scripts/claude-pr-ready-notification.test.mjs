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
    base: { ref: "staging-test" },
    state: "open",
    head: { ref: "claude/festive-wright-6bn2ox", sha: "a".repeat(40), repo: { full_name: REPO } },
    ...overrides,
  };
}

function makeRun(overrides = {}) {
  return {
    event: "pull_request",
    conclusion: "success",
    path: ".github/workflows/claude-pr-ready-trigger.yml",
    head_sha: "a".repeat(40),
    head_branch: "claude/festive-wright-6bn2ox",
    head_repository: { full_name: REPO },
    ...overrides,
  };
}

// openPrs: what the API returns for pulls.list; existingBodies: comments on #7.
function makeHarness({ run = makeRun(), openPrs = [makePr()], existingBodies = [] } = {}) {
  const created = [];
  const logs = [];
  const listCalls = [];
  const github = {
    rest: {
      pulls: { list: "pulls.list" },
      issues: {
        listComments: "listComments",
        createComment: async (args) => created.push(args),
      },
    },
    paginate: async (method, args) => {
      if (method === "pulls.list") {
        listCalls.push(args);
        return openPrs;
      }
      assert.equal(method, "listComments");
      assert.equal(args.issue_number, n.QUEUE_ISSUE_NUMBER);
      return existingBodies.map((body) => ({ body }));
    },
  };
  const context = { payload: { workflow_run: run }, repo: { owner: "darrellbunce-hub", repo: "clinkit-app" } };
  const core = { info: (m) => logs.push(m) };
  return { github, context, core, created, logs, listCalls };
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

test("validateWorkflowRun fails closed on untrusted or unexpected run payloads", () => {
  assert.equal(n.validateWorkflowRun(makeRun(), REPO).ok, true);
  const bad = [
    undefined,
    makeRun({ event: "push" }),
    makeRun({ event: "pull_request_target" }),
    makeRun({ conclusion: "failure" }),
    makeRun({ path: ".github/workflows/evil.yml" }),
    makeRun({ head_repository: { full_name: "someone/fork" } }),
    makeRun({ head_repository: null }),
    makeRun({ head_sha: "abc" }),
    makeRun({ head_sha: "A".repeat(40) }),
    makeRun({ head_branch: "x$(id)" }),
    makeRun({ head_branch: "a b" }),
    makeRun({ head_branch: "" }),
  ];
  for (const r of bad) assert.equal(n.validateWorkflowRun(r, REPO).ok, false, JSON.stringify(r));
});

test("shouldNotify re-checks the API PR: open, non-draft, staging-test, same repo, same SHA", () => {
  const sha = "a".repeat(40);
  assert.equal(n.shouldNotify(makePr(), REPO, sha).notify, true);
  assert.equal(n.shouldNotify(makePr({ draft: true }), REPO, sha).notify, false);
  assert.equal(n.shouldNotify(makePr({ state: "closed" }), REPO, sha).notify, false);
  assert.equal(n.shouldNotify(makePr({ base: { ref: "main" } }), REPO, sha).notify, false);
  const fork = makePr({ head: { ref: "f", sha, repo: { full_name: "someone/fork" } } });
  assert.equal(n.shouldNotify(fork, REPO, sha).notify, false);
  assert.equal(n.shouldNotify(makePr({ head: { ref: "f", sha, repo: null } }), REPO, sha).notify, false);
  assert.equal(n.shouldNotify(makePr(), REPO, "b".repeat(40)).notify, false);
  assert.equal(n.shouldNotify(undefined, REPO, sha).notify, false);
});

test("run looks the PR up by API with fixed base and owner-scoped head", async () => {
  const h = makeHarness();
  await n.run(h);
  assert.equal(h.listCalls.length, 1);
  assert.deepEqual(
    { state: h.listCalls[0].state, base: h.listCalls[0].base, head: h.listCalls[0].head },
    { state: "open", base: "staging-test", head: "darrellbunce-hub:claude/festive-wright-6bn2ox" },
  );
  assert.equal(h.created.length, 1);
  assert.equal(h.created[0].issue_number, 7);
});

test("run posts nothing when the run payload is invalid (no API lookup either)", async () => {
  const h = makeHarness({ run: makeRun({ path: ".github/workflows/other.yml" }) });
  await n.run(h);
  assert.equal(h.listCalls.length, 0);
  assert.equal(h.created.length, 0);
});

test("run posts nothing when no single open PR matches the run head SHA", async () => {
  for (const openPrs of [[], [makePr({ head: { ...makePr().head, sha: "c".repeat(40) } })], [makePr(), makePr({ number: 43 })]]) {
    const h = makeHarness({ openPrs });
    await n.run(h);
    assert.equal(h.created.length, 0);
    assert.match(h.logs.join("\n"), /no single open PR/);
  }
});

test("run posts nothing for a draft PR or a PR not based on staging-test", async () => {
  for (const pr of [makePr({ draft: true }), makePr({ base: { ref: "main" } })]) {
    const h = makeHarness({ openPrs: [pr] });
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
    run: makeRun({ head_sha: sha }),
    openPrs: [makePr({ head: { ...makePr().head, sha } })],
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
