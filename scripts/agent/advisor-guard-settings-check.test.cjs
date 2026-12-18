// Tests for advisor-guard-settings-check.cjs. Run: node --test scripts/agent/advisor-guard-settings-check.test.cjs
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const TOOL = path.join(__dirname, 'advisor-guard-settings-check.cjs');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'advisor-settings-check-'));
test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));

const GIT_ENTRY = {
  matcher: 'Bash|PowerShell|mcp__terminal__run_in_terminal',
  hooks: [{ type: 'command', command: 'node "C:/Users/u/.claude/hooks/guard-destructive-git.cjs"', timeout: 15, onFailure: 'block', statusMessage: 'Checking' }],
};
const ADVISOR_ENTRY = {
  matcher: '*',
  hooks: [{ type: 'command', command: 'node "C:/Users/u/.claude/hooks/guard-advisor-readonly.cjs"', timeout: 15, onFailure: 'block', statusMessage: 'MoveLoop advisor guard' }],
};
const SECRET_VALUE = 'sk-THIS-MUST-NEVER-BE-PRINTED';
const BACKUP = {
  env: { SOME_TOKEN: SECRET_VALUE },
  enabledPlugins: { 'c-level-agents@claude-code-skills': true, 'c-level-skills@claude-code-skills': true },
  hooks: { PreToolUse: [GIT_ENTRY] },
  deniedMcpServers: [{ serverName: 'moveloop-production-db' }],
};

let n = 0;
function file(obj, raw) {
  const p = path.join(DIR, `s${n++}.json`);
  fs.writeFileSync(p, raw !== undefined ? raw : JSON.stringify(obj, null, 2));
  return p;
}
const clone = (o) => JSON.parse(JSON.stringify(o));
const installed = () => {
  const s = clone(BACKUP);
  s.hooks.PreToolUse.push(clone(ADVISOR_ENTRY));
  return s;
};
function run(...args) {
  const r = spawnSync(process.execPath, [TOOL, ...args], { encoding: 'utf8' });
  assert.ok(!`${r.stdout}${r.stderr}`.includes(SECRET_VALUE), 'must never print settings values');
  return r;
}

test('validate: good file passes and reports one destructive-Git entry', () => {
  const r = run('validate', file(BACKUP));
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /valid JSON/);
  assert.match(r.stdout, /destructive-Git entries: 1/);
});

test('validate: UTF-8 BOM is accepted', () => {
  assert.equal(run('validate', file(null, `\ufeff${JSON.stringify(BACKUP)}`)).status, 0);
});

test('validate: invalid JSON fails without quoting the content', () => {
  const r = run('validate', file(null, `{"env": {"SOME_TOKEN": "${SECRET_VALUE}"`));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /not valid JSON/);
});

test('validate: a JSON array or a missing Git entry fails', () => {
  assert.equal(run('validate', file([1, 2])).status, 1);
  assert.equal(run('validate', file({ hooks: {} })).status, 1);
});

test('verify-install: backup + one advisor entry passes', () => {
  const r = run('verify-install', file(installed()), file(BACKUP));
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /PASS/);
});

test('verify-install: entry order does not matter', () => {
  const s = installed();
  s.hooks.PreToolUse.reverse();
  assert.equal(run('verify-install', file(s), file(BACKUP)).status, 0);
});

test('verify-install: fails when nothing was added', () => {
  const r = run('verify-install', file(BACKUP), file(BACKUP));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /exactly one advisor-guard/);
});

test('verify-install: fails on a duplicate advisor entry', () => {
  const s = installed();
  s.hooks.PreToolUse.push(clone(ADVISOR_ENTRY));
  assert.equal(run('verify-install', file(s), file(BACKUP)).status, 1);
});

for (const [label, mutate] of [
  ['git matcher changed', (s) => { s.hooks.PreToolUse[0].matcher = 'Bash'; }],
  ['git onFailure removed', (s) => { delete s.hooks.PreToolUse[0].hooks[0].onFailure; }],
  ['git command changed', (s) => { s.hooks.PreToolUse[0].hooks[0].command = 'node "x.cjs"'; }],
  ['git entry removed', (s) => { s.hooks.PreToolUse.splice(0, 1); }],
  ['advisor merged into git entry', (s) => { s.hooks.PreToolUse.pop(); s.hooks.PreToolUse[0].hooks.push(clone(ADVISOR_ENTRY.hooks[0])); }],
]) {
  test(`verify-install: detects destructive-Git entry change (${label})`, () => {
    const s = installed();
    mutate(s);
    const r = run('verify-install', file(s), file(BACKUP));
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, /FAIL/);
  });
}

for (const [label, mutate] of [
  ['matcher not *', (h, e) => { e.matcher = 'Read'; }],
  ['onFailure continue', (h) => { h.onFailure = 'continue'; }],
  ['no timeout', (h) => { delete h.timeout; }],
  ['--advisor flag in global entry', (h) => { h.command += ' --advisor'; }],
  ['extra hook in entry', (h, e) => { e.hooks.push({ type: 'command', command: 'echo' }); }],
  ['wrong type', (h) => { h.type = 'prompt'; }],
]) {
  test(`verify-install: rejects a malformed advisor entry (${label})`, () => {
    const s = installed();
    const e = s.hooks.PreToolUse[1];
    mutate(e.hooks[0], e);
    assert.equal(run('verify-install', file(s), file(BACKUP)).status, 1);
  });
}

for (const [label, mutate] of [
  ['env value changed', (s) => { s.env.SOME_TOKEN = 'other'; }],
  ['deniedMcpServers removed', (s) => { delete s.deniedMcpServers; }],
  ['plugin disabled without flag', (s) => { s.enabledPlugins['c-level-agents@claude-code-skills'] = false; }],
  ['another plugin changed', (s) => { s.enabledPlugins['c-level-skills@claude-code-skills'] = false; }],
  ['new top-level key', (s) => { s.permissions = { defaultMode: 'bypassPermissions' }; }],
  ['other hook event added', (s) => { s.hooks.Stop = []; }],
]) {
  test(`verify-install: detects an unrelated change (${label}) without printing values`, () => {
    const s = installed();
    mutate(s);
    const r = run('verify-install', file(s), file(BACKUP));
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, /FAIL/);
  });
}

test('verify-install --plugin-disabled: allows only c-level-agents set to false', () => {
  const s = installed();
  s.enabledPlugins['c-level-agents@claude-code-skills'] = false;
  assert.equal(run('verify-install', file(s), file(BACKUP), '--plugin-disabled').status, 0);
  const t2 = clone(s);
  t2.enabledPlugins['c-level-skills@claude-code-skills'] = false;
  assert.equal(run('verify-install', file(t2), file(BACKUP), '--plugin-disabled').status, 1);
  assert.equal(run('verify-install', file(installed()), file(BACKUP), '--plugin-disabled').status, 1, 'flag without the change');
});

test('verify-install: a backup that already has the advisor entry is rejected', () => {
  assert.equal(run('verify-install', file(installed()), file(installed())).status, 1);
});

test('check-removable: passes when only the installation differs, fails after other edits', () => {
  assert.equal(run('check-removable', file(installed()), file(BACKUP)).status, 0);
  const s = installed();
  s.env.NEW = 'x';
  const r = run('check-removable', file(s), file(BACKUP));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /other settings differ.*env/);
});

test('verify-restored: byte-identical passes, any byte difference fails', () => {
  const raw = JSON.stringify(BACKUP, null, 2);
  assert.equal(run('verify-restored', file(null, raw), file(null, raw)).status, 0);
  assert.equal(run('verify-restored', file(null, `${raw}\n`), file(null, raw)).status, 1);
});

test('usage errors exit 2', () => {
  assert.equal(run().status, 2);
  assert.equal(run('verify-install', file(BACKUP)).status, 2);
  assert.equal(run('bogus', file(BACKUP), file(BACKUP)).status, 2);
});

test('works against the real settings shape documented for installation', () => {
  // The JSON block in docs/agents/advisor-guard.md must pass verify-install.
  const doc = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'agents', 'advisor-guard.md'), 'utf8');
  const m = /<!-- advisor-entry -->\s*```json\s*([\s\S]*?)```/.exec(doc);
  assert.ok(m, 'doc must contain the marked advisor entry JSON block');
  const entry = JSON.parse(m[1].replace(/<user>/g, 'u'));
  const s = clone(BACKUP);
  s.hooks.PreToolUse.push(entry);
  const r = run('verify-install', file(s), file(BACKUP));
  assert.equal(r.status, 0, r.stdout);
});
