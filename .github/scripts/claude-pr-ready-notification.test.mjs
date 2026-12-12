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
    head: { ref: "claude/festive-wright-6bn2ox", sha: "a".repeat(40), repo: { full_name: REPO } },
    ...overrides,
  };
}

function makeHarness(pr, existingBodies = []) {
  const created = [];
  const logs = [];
  const github = {
    rest: {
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
  const context = { payload: { pull_request: pr }, repo: { owner: "darrellbunce-hub", repo: "clinkit-app" } };
  const core = { info: (m) => logs.push(m) };
  return { github, context, core, created, logs };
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

test("skips drafts and PRs from other repositories", () => {
  assert.equal(n.shouldNotify(makePr({ draft: true }), REPO).notify, false);
  const fork = makePr({ head: { ref: "f", sha: "d", repo: { full_name: "someone/fork" } } });
  assert.equal(n.shouldNotify(fork, REPO).notify, false);
  assert.equal(n.shouldNotify(makePr({ head: { ref: "f", sha: "d", repo: null } }), REPO).notify, false);
  assert.equal(n.shouldNotify(undefined, REPO).notify, false);
  assert.equal(n.shouldNotify(makePr(), REPO).notify, true);
});

test("run posts once, then deduplicates on the same head SHA", async () => {
  const pr = makePr();
  const first = makeHarness(pr);
  await n.run(first);
  assert.equal(first.created.length, 1);
  assert.equal(first.created[0].issue_number, 7);

  const second = makeHarness(pr, ["unrelated", first.created[0].body]);
  await n.run(second);
  assert.equal(second.created.length, 0);
  assert.match(second.logs.join("\n"), /Already notified/);

  const newSha = makePr({ head: { ...pr.head, sha: "e".repeat(40) } });
  const third = makeHarness(newSha, [first.created[0].body]);
  await n.run(third);
  assert.equal(third.created.length, 1);
});

test("run does nothing for drafts", async () => {
  const h = makeHarness(makePr({ draft: true }));
  await n.run(h);
  assert.equal(h.created.length, 0);
});
