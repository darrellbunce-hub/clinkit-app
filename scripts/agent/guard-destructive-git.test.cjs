// Tests for guard-destructive-git.cjs. Run: node --test scripts/agent/
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { analyze } = require('./guard-destructive-git.cjs');

const HOOK = path.join(__dirname, 'guard-destructive-git.cjs');

const BLOCKED = [
  // push: force, delete, mirror, protected targets
  'git push --force',
  'git push -f origin feat/x',
  'git push --force-with-lease origin feat/x',
  'git push --force-with-lease=feat/x:abc origin feat/x',
  'git push --force-if-includes origin feat/x',
  'git push -fu origin feat/x',
  'git push --mirror origin',
  'git push --all origin',
  'git push --delete origin feat/x',
  'git push -d origin feat/x',
  'git push --prune origin',
  'git push origin +feat/x',
  'git push origin :feat/x',
  'git push origin main',
  'git push origin staging-test',
  'git push origin HEAD:main',
  'git push origin feat/x:refs/heads/staging-test',
  'git push -u origin HEAD:staging-test',
  'git push origin HEAD:refs/heads/Main',
  'git push origin HEAD:refs/heads/main feat/x:feat/x',
  // push: implicit or ambiguous destinations (review item 1)
  'git push',
  'git push -u',
  'git push origin',
  'git push -u origin',
  'git push origin HEAD',
  'git push origin feat/x',
  'git push -u origin docs/founder-20261210-agent-workflow',
  'git push origin --tags',
  'git push origin HEAD:',
  'git push origin HEAD:HEAD',
  'git push origin feat/x:@{upstream}',
  'git push origin a:b:c',
  'git push origin "refs/heads/*:refs/heads/*"',
  'git push origin HEAD:refs/remotes/origin/feat/x',
  'git push --repo=origin HEAD:refs/heads/feat/x',
  'git push --repo origin HEAD:refs/heads/feat/x',
  // implicit forms stay blocked with --no-follow-tags
  'git push --no-follow-tags',
  'git push --no-follow-tags origin',
  'git push --no-follow-tags origin HEAD',
  'git push --no-follow-tags origin feat/x',
  'git push --no-follow-tags origin HEAD:main',
  'git push --no-follow-tags origin HEAD:refs/heads/staging-test',
  'git push --no-follow-tags --force origin HEAD:refs/heads/feat/x',
  // tag pushes (re-review): --tags / --follow-tags, and push.followTags config
  'git push origin HEAD:refs/heads/feat/x',
  'git push -u origin HEAD:refs/heads/feat/x',
  'git push origin HEAD:refs/heads/feat/x --tags',
  'git push origin HEAD:refs/heads/feat/x --follow-tags',
  'git push --no-follow-tags origin HEAD:refs/heads/feat/x --tags',
  'git push --no-follow-tags origin HEAD:refs/heads/feat/x --follow-tags',
  'git push --follow-tags --no-follow-tags origin HEAD:refs/heads/feat/x',
  'git push --tags --no-follow-tags origin HEAD:refs/heads/feat/x',
  'git -c push.followTags=true push origin HEAD:refs/heads/feat/x',
  'git push origin v1.0.0:refs/tags/v1.0.0',
  // line continuations (review item 2)
  'git \\\n  reset --hard',
  'git \\\r\n  reset --hard',
  'git \\  \n  reset --hard',
  'git push \\\n  origin \\\n  HEAD:main',
  'git push origin \\\n  --force HEAD:refs/heads/feat/x',
  'git `\n  reset --hard',
  'git `\r\n  reset --hard',
  'git push origin `\n  --force HEAD:refs/heads/feat/x',
  'git -C ../repo `\n  stash',
  'bash -c "git \\\n reset --hard"',
  // reset / clean / restore
  'git reset --hard',
  'git reset HEAD~1',
  'git reset --soft HEAD~1',
  'git clean -fd',
  'git clean -n',
  'git restore .',
  'git restore --staged file.ts',
  // stash
  'git stash',
  'git stash pop',
  'git stash push -u -m wip',
  'git stash drop',
  'git stash apply abc123',
  'git stash clear',
  // checkout / switch
  'git checkout -- file.ts',
  'git checkout .',
  'git checkout -f main',
  'git checkout --force feat/x',
  'git checkout -B feat/x origin/main',
  'git checkout --theirs file.ts',
  'git checkout -p',
  'git switch --discard-changes feat/x',
  'git switch -f feat/x',
  'git switch -C feat/x',
  // branch / worktree
  'git branch -D feat/x',
  'git branch --delete --force feat/x',
  'git branch -df feat/x',
  'git branch -M new-name',
  'git worktree remove ../wt',
  'git worktree prune',
  'git worktree move ../wt ../wt2',
  // gh
  'gh pr merge 12',
  'gh pr merge --squash 12',
  'gh -R owner/repo pr merge 12',
  'gh api -X PUT repos/o/r/pulls/12/merge',
  // global options, executables, case
  'git -C ../other reset --hard',
  'git -c core.pager=cat reset --hard',
  'git --git-dir=.git --work-tree=. clean -fd',
  'git --no-pager stash',
  'git -c alias.x=reset x',
  'git.exe reset --hard',
  'GIT reset --hard',
  'C:/Program Files/Git/cmd/git.exe stash',
  '"C:\\Program Files\\Git\\cmd\\git.exe" reset --hard',
  '/usr/bin/git clean -fdx',
  // compound commands
  'git status && git reset --hard',
  'git status; git stash',
  'git status || git clean -fd',
  'cd ../repo && git push --force',
  'git log | git reset --hard',
  'echo hi\ngit reset --hard',
  '& git reset --hard',
  '(git reset --hard)',
  'env FOO=1 git reset --hard',
  'echo $(git stash)',
  'echo `git stash`',
  'git push `--force origin feat/x',
  // quoted text is checked too (fail closed)
  'bash -c "git reset --hard"',
  "sh -c 'git push --force'",
  'powershell -Command "git stash"',
  'cmd /c "git clean -fd"',
  'git commit -m "undo with git reset --hard"',
];

const ALLOWED = [
  'git status',
  'git status --short',
  'git diff',
  'git diff --stat origin/staging-test...HEAD',
  'git log --oneline -5',
  'git fetch origin',
  'git add docs/agents/README.md AGENTS.md',
  'git commit -F C:/tmp/msg.txt',
  'git commit -m "docs: update agent workflow"',
  'git push --no-follow-tags -u origin HEAD:refs/heads/docs/founder-20261210-agent-workflow',
  'git push --no-follow-tags origin HEAD:refs/heads/feat/x',
  'git push --no-follow-tags origin HEAD:feat/x',
  'git push --no-follow-tags origin feat/x:feat/x',
  'git push --no-follow-tags origin refs/heads/feat/x:refs/heads/feat/x',
  'git push --no-follow-tags origin HEAD:refs/heads/feat/main-cleanup',
  'git push --no-follow-tags origin HEAD:refs/heads/feat/x HEAD:refs/heads/feat/y',
  'git push --no-follow-tags origin v1.0.0:refs/tags/v1.0.0',
  'git push origin `\n  HEAD:refs/heads/feat/x --no-follow-tags',
  'git push origin \\\n  HEAD:refs/heads/feat/x --no-follow-tags',
  'git log \\\n  --oneline -5',
  'git log `\n  --oneline -5',
  'git stash list',
  'git stash show -p stash@{0}',
  'git checkout -b feat/x',
  'git checkout feat/x',
  'git switch feat/x',
  'git switch -c feat/x',
  'git branch --show-current',
  'git branch -d merged-branch',
  'git branch -vv',
  'git worktree list',
  'git worktree add --no-track -b feat/x ../wt origin/staging-test',
  'git -C ../other status',
  'git rev-parse HEAD',
  'gh pr view 12',
  'gh pr create --base staging-test',
  'gh pr list',
  'npm test',
  'node --test scripts/agent/',
  'Get-FileHash -Algorithm SHA256 file.txt',
  'echo resetting the cache',
  'ls digit reset',
];

for (const cmd of BLOCKED) {
  test(`blocks: ${JSON.stringify(cmd)}`, () => {
    assert.ok(analyze(cmd), `expected a block reason for ${cmd}`);
  });
}

for (const cmd of ALLOWED) {
  test(`allows: ${JSON.stringify(cmd)}`, () => {
    assert.equal(analyze(cmd), null);
  });
}

function runHook(stdin) {
  return spawnSync(process.execPath, [HOOK], { input: stdin, encoding: 'utf8' });
}

test('hook process exits 2 with a reason for a blocked Bash call', () => {
  const r = runHook(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git reset --hard' } }));
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Blocked by the MoveLoop safety hook: git reset is blocked/);
});

test('hook process exits 2 for a blocked PowerShell call', () => {
  const r = runHook(JSON.stringify({ tool_name: 'PowerShell', tool_input: { command: 'git push origin main' } }));
  assert.equal(r.status, 2);
});

test('hook process exits 2 for a blocked terminal call', () => {
  const r = runHook(JSON.stringify({ tool_name: 'mcp__terminal__run_in_terminal', tool_input: { command: 'gh pr merge 3' } }));
  assert.equal(r.status, 2);
});

test('hook process exits 0 for an allowed call', () => {
  const r = runHook(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git status' } }));
  assert.equal(r.status, 0);
  assert.equal(r.stderr, '');
});

// Review item 5: a shell tool call without a usable command is blocked.
const BAD_PAYLOADS = {
  'missing tool_input': { tool_name: 'Bash' },
  'null tool_input': { tool_name: 'Bash', tool_input: null },
  'tool_input as a string': { tool_name: 'Bash', tool_input: 'git status' },
  'missing command': { tool_name: 'Bash', tool_input: {} },
  'command under another key': { tool_name: 'PowerShell', tool_input: { cmd: 'git status' } },
  'null command': { tool_name: 'Bash', tool_input: { command: null } },
  'numeric command': { tool_name: 'Bash', tool_input: { command: 42 } },
  'array command': { tool_name: 'Bash', tool_input: { command: ['git', 'reset'] } },
  'empty command': { tool_name: 'Bash', tool_input: { command: '' } },
  'blank command': { tool_name: 'mcp__terminal__run_in_terminal', tool_input: { command: '  \n ' } },
  'payload is an array': [],
  'payload is null': null,
};

for (const [name, payload] of Object.entries(BAD_PAYLOADS)) {
  test(`hook process fails closed: ${name}`, () => {
    const r = runHook(JSON.stringify(payload));
    assert.equal(r.status, 2);
    assert.match(r.stderr, /Blocked by the MoveLoop safety hook: safety hook could not read the tool call/);
  });
}

test('hook process exits 0 for a harmless PowerShell command', () => {
  const r = runHook(JSON.stringify({ tool_name: 'PowerShell', tool_input: { command: 'Get-ChildItem' } }));
  assert.equal(r.status, 0);
  assert.equal(r.stderr, '');
});

test('hook process blocks a Bash line continuation', () => {
  const r = runHook(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git \\\n  reset --hard' } }));
  assert.equal(r.status, 2);
  assert.match(r.stderr, /git reset is blocked/);
});

test('hook process blocks a PowerShell backtick continuation', () => {
  const r = runHook(JSON.stringify({ tool_name: 'PowerShell', tool_input: { command: 'git `\r\n  reset --hard' } }));
  assert.equal(r.status, 2);
  assert.match(r.stderr, /git reset is blocked/);
});

test('hook process blocks an implicit push destination', () => {
  const r = runHook(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git push origin HEAD' } }));
  assert.equal(r.status, 2);
  assert.match(r.stderr, /explicit source:destination refspec/);
});

test('hook process blocks an explicit push without --no-follow-tags', () => {
  const r = runHook(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git push origin HEAD:refs/heads/feat/x' } }));
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--no-follow-tags/);
});

test('hook process blocks an explicit push with --tags', () => {
  const r = runHook(JSON.stringify({ tool_name: 'PowerShell', tool_input: { command: 'git push --no-follow-tags origin HEAD:refs/heads/feat/x --tags' } }));
  assert.equal(r.status, 2);
  assert.match(r.stderr, /git push --tags is blocked/);
});

test('hook process allows an explicit safe push refspec', () => {
  const r = runHook(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git push --no-follow-tags origin HEAD:refs/heads/feat/x' } }));
  assert.equal(r.status, 0);
});

test('hook process fails closed on an unreadable payload', () => {
  const r = runHook('not json');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /could not read the tool call/);
});
