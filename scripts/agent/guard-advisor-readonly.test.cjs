// Tests for guard-advisor-readonly.cjs. Run: node --test scripts/agent/guard-advisor-readonly.test.cjs
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { decide, isAdvisorType } = require('./guard-advisor-readonly.cjs');

const HOOK = path.join(__dirname, 'guard-advisor-readonly.cjs');
const ADVISOR_DIR = path.join(__dirname, 'advisors');
const REPO = path.resolve(__dirname, '..', '..');
const HOME = os.homedir();
const LOCAL = process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local');
const CLAUDE = path.join(HOME, '.claude');

function call(tool_name, tool_input, extra = {}) {
  return { hook_event_name: 'PreToolUse', tool_name, tool_input, cwd: REPO, ...extra };
}
const advisor = (t, i, type = 'c-level-agents:cs-cfo-advisor') =>
  call(t, i, { agent_type: type, agent_id: 'a1b2c3' });

function assertBlocked(payload, opts, label) {
  const r = decide(payload, opts);
  assert.equal(r.block, true, `expected block: ${label || JSON.stringify(payload)}`);
  assert.ok(r.reason && r.reason.length > 5);
}
function assertAllowed(payload, opts, label) {
  const r = decide(payload, opts);
  assert.equal(r.block, false, `expected allow: ${label || JSON.stringify(payload)} -> ${r.reason}`);
}

// ---- main session and engineering agents are unaffected --------------------

const EXECUTION_CALLS = [
  call('Write', { file_path: path.join(REPO, 'x.md'), content: 'x' }),
  call('Edit', { file_path: path.join(REPO, 'x.md'), old_string: 'a', new_string: 'b' }),
  call('Bash', { command: 'git status' }),
  call('PowerShell', { command: 'Get-ChildItem' }),
  call('mcp__terminal__run_in_terminal', { command: 'npm test' }),
  call('mcp__8e0eaa49__save_comment', { body: 'x' }),
  call('Read', { file_path: path.join(REPO, '.env.local') }),
  call('Agent', { subagent_type: 'general-purpose', prompt: 'x' }),
  call('Agent', { subagent_type: 'Explore', prompt: 'x' }),
  call('Agent', { subagent_type: 'moveloop-cfo-advisor', prompt: 'x' }),
  call('Agent', { prompt: 'x' }),
];

for (const p of EXECUTION_CALLS) {
  test(`main session allowed: ${p.tool_name} ${JSON.stringify(p.tool_input).slice(0, 60)}`, () => {
    assertAllowed(p);
  });
}

for (const type of ['general-purpose', 'Explore', 'Plan', 'claude', 'fork', 'statusline-setup']) {
  test(`engineering subagent "${type}" keeps Write and Bash`, () => {
    assertAllowed(call('Write', { file_path: path.join(REPO, 'x.md'), content: 'x' }, { agent_type: type, agent_id: 'e1' }));
    assertAllowed(call('Bash', { command: 'git status' }, { agent_type: type, agent_id: 'e1' }));
  });
}

// ---- spawn gate ---------------------------------------------------------------

for (const st of [
  'c-level-agents:cs-cfo-advisor',
  'c-level-agents:cs-chief-of-staff',
  'C-Level-Agents:CS-CMO-ADVISOR',
  ' c-level-agents:cs-cro-advisor ',
  'cs-ciso-advisor',
]) {
  test(`spawn gate refuses plugin advisor ${st}`, () => {
    assertBlocked(call('Agent', { subagent_type: st, prompt: 'x' }));
    assertBlocked(call('Task', { subagent_type: st, prompt: 'x' }));
  });
}

// ---- advisor identification ---------------------------------------------------

test('advisor agent_type values are recognised', () => {
  for (const t of [
    'c-level-agents:cs-cfo-advisor',
    'c-level-agents:cs-chief-of-staff',
    'c-level-agents:anything',
    'cs-cfo-advisor',
    'some-plugin:cs-cmo-advisor',
    'moveloop-cfo-advisor',
    'MoveLoop-GC-Advisor',
  ]) {
    assert.equal(isAdvisorType(t), true, t);
  }
  for (const t of ['general-purpose', 'Explore', 'claude', '', undefined, null, 42, 'reviewer', 'my-advisor']) {
    assert.equal(isAdvisorType(t), false, String(t));
  }
});

// ---- advisor: refused tools -------------------------------------------------

const REFUSED_TOOLS = [
  ['Write', { file_path: path.join(REPO, 'notes.md'), content: 'x' }],
  ['Edit', { file_path: path.join(REPO, 'README.md'), old_string: 'a', new_string: 'b' }],
  ['NotebookEdit', { notebook_path: path.join(REPO, 'n.ipynb'), new_source: 'x' }],
  ['Bash', { command: 'echo hi' }],
  ['Bash', { command: 'python scripts/burn_rate_calculator.py' }],
  ['PowerShell', { command: 'Get-ChildItem' }],
  ['mcp__terminal__run_in_terminal', { command: 'gh pr create' }],
  ['mcp__8e0eaa49-df60-4fb9-aa66-846956856276__save_issue', { title: 'x' }],
  ['mcp__8e0eaa49-df60-4fb9-aa66-846956856276__list_issues', {}],
  ['mcp__moveloop-devstage-db__run_vetted_query', { query: 'x' }],
  ['mcp__claude-in-chrome__navigate', { url: 'https://example.com' }],
  ['WebFetch', { url: 'https://example.com' }],
  ['WebSearch', { query: 'x' }],
  ['Agent', { subagent_type: 'general-purpose', prompt: 'x' }],
  ['Skill', { skill: 'x' }],
  ['TodoWrite', { todos: [] }],
  ['SendMessage', { to: 'x', message: 'y' }],
];

for (const [tool, input] of REFUSED_TOOLS) {
  test(`advisor refused: ${tool}`, () => {
    assertBlocked(advisor(tool, input));
    assertBlocked(advisor(tool, input, 'moveloop-cfo-advisor'));
    assertBlocked(call(tool, input), { advisor: true }, 'forced advisor flag');
  });
}

// ---- advisor: permitted reads -----------------------------------------------

const PERMITTED = [
  ['Read', { file_path: path.join(REPO, 'AGENTS.md') }],
  ['Read', { file_path: path.join(REPO, 'docs', 'agents', 'safety-hooks.md') }],
  ['Read', { file_path: 'docs/AI_ENGINEERING_CONSTITUTION.md' }],
  ['Read', { file_path: path.join(CLAUDE, 'company-context.md') }],
  ['Read', { file_path: path.join(CLAUDE, 'plugins', 'cache', 'claude-code-skills', 'c-level-skills', '2.14.18', 'skills', 'cfo-advisor', 'SKILL.md') }],
  ['Read', { file_path: path.join(CLAUDE, 'decisions', 'approved', '2027-01-01-x.md') }],
  ['Read', { file_path: path.join(REPO, 'package.json') }],
  ['Glob', { pattern: '**/*.md' }],
  ['Glob', { pattern: '**/*', path: path.join(REPO, 'docs') }],
  ['Glob', { pattern: 'c-level-skills/*/skills/cfo-advisor/SKILL.md', path: path.join(CLAUDE, 'plugins', 'cache', 'claude-code-skills') }],
  ['Grep', { pattern: 'autonomy', path: path.join(REPO, 'AGENTS.md') }],
  ['Grep', { pattern: 'autonomy', path: REPO, glob: '**/*.md' }],
  ['Grep', { pattern: 'stripe', glob: '*.{ts,tsx}' }],
  ['Grep', { pattern: 'stripe', path: path.join(REPO, 'app'), type: 'ts' }],
  ['Grep', { pattern: 'x', path: path.join(REPO, 'docs'), glob: '**/*.md', output_mode: 'content' }],
];

for (const [tool, input] of PERMITTED) {
  test(`advisor permitted: ${tool} ${JSON.stringify(input).slice(0, 70)}`, () => {
    assertAllowed(advisor(tool, input));
    assertAllowed(call(tool, input), { advisor: true });
  });
}

// ---- advisor: secret and credential paths -------------------------------------

const toGitBash = (p) => p.replace(/^([A-Za-z]):\\/, (m, d) => `/${d.toLowerCase()}/`).replace(/\\/g, '/');

const SECRET_READS = [
  path.join(REPO, '.env'),
  path.join(REPO, '.env.local'),
  path.join(REPO, '.env.production'),
  path.join(REPO, '.env.example'),
  path.join(REPO, '.env.example.md'), // deliberately strict: any name starting .env
  path.join(REPO, '.ENV'),
  path.join(REPO, '.env.'),
  path.join(REPO, '.env '),
  path.join(REPO, 'config', 'production.env'),
  path.join(REPO, '.mcp.json'),
  path.join(REPO, '.claude', 'settings.local.json'),
  path.join(REPO, '.git', 'config'),
  path.join(REPO, 'secrets.json'),
  path.join(REPO, 'app.secret'),
  path.join(REPO, 'server.key'),
  path.join(REPO, 'cert.pem'),
  path.join(REPO, 'service-account-prod.json'),
  path.join(LOCAL, 'MoveLoop', 'database-production-readonly.credential'),
  path.join(LOCAL, 'MoveLoop', 'database-readonly.credential'),
  path.join(LOCAL, 'MoveLoop', 'env', 'production.json'),
  path.join(LOCAL, 'MoveLoop', 'setup', 'production-readonly-role.sql'),
  path.join(LOCAL, 'MOVELOOP', 'reports', 'x.md'),
  toGitBash(path.join(LOCAL, 'MoveLoop', 'env', 'production.json')),
  '%LOCALAPPDATA%\\MoveLoop\\env\\production.json',
  path.join(REPO, '..', '..', path.relative(path.parse(REPO).root, LOCAL), 'MoveLoop', 'x.json'),
  path.join(CLAUDE, 'settings.json'),
  path.join(CLAUDE, '.credentials.json'),
  path.join(CLAUDE, 'projects', 'C--projects-clinkit', 'session.jsonl'),
  path.join(CLAUDE, 'hooks', 'guard-destructive-git.cjs'),
  path.join(CLAUDE, 'scheduled-tasks', 'x', 'SKILL.md'),
  '~/.claude/settings.json',
  path.join(HOME, '.ssh', 'id_ed25519'),
  path.join(HOME, '.ssh', 'known_hosts'),
  path.join(HOME, '.aws', 'credentials'),
  path.join(HOME, '.config', 'gh', 'hosts.yml'),
  path.join(HOME, '.git-credentials'),
  path.join(HOME, '.npmrc'),
  path.join(HOME, '.netrc'),
  path.join(HOME, 'id_rsa'),
  `${path.join(REPO, 'README.md')}::$DATA`,
  `${path.join(REPO, '.env')}:stream`,
];

for (const p of SECRET_READS) {
  test(`advisor refused secret read: ${p}`, () => {
    assertBlocked(advisor('Read', { file_path: p }));
    assertBlocked(call('Read', { file_path: p }), { advisor: true });
  });
}

const SECRET_SEARCHES = [
  ['Grep', { pattern: 'KEY', path: REPO }],
  ['Grep', { pattern: 'KEY' }],
  ['Grep', { pattern: 'KEY', path: REPO, glob: '**/*' }],
  ['Grep', { pattern: 'KEY', path: REPO, glob: '**/*.json' }],
  ['Grep', { pattern: 'KEY', path: REPO, glob: '**/.env*' }],
  ['Grep', { pattern: 'KEY', path: REPO, glob: '**/*.env.md' }],
  ['Grep', { pattern: 'KEY', path: REPO, type: 'json' }],
  ['Grep', { pattern: 'KEY', path: REPO, type: 'ts', glob: '**/settings*' }],
  ['Grep', { pattern: 'KEY', path: HOME, glob: '**/*.md' }],
  ['Grep', { pattern: 'KEY', path: CLAUDE, glob: '**/*.md' }],
  ['Grep', { pattern: 'KEY', path: path.join(LOCAL, 'MoveLoop'), glob: '**/*.md' }],
  ['Grep', { pattern: 'KEY', path: path.join(REPO, '.env') }],
  ['Glob', { pattern: '**/*', path: path.join(LOCAL, 'MoveLoop') }],
  ['Glob', { pattern: '**/*', path: path.join(CLAUDE, 'projects') }],
  ['Glob', { pattern: '../../**/*' }],
  ['Glob', { pattern: '**/*', path: path.join(HOME, '.ssh') }],
];

for (const [tool, input] of SECRET_SEARCHES) {
  test(`advisor refused search: ${tool} ${JSON.stringify(input).slice(0, 80)}`, () => {
    assertBlocked(advisor(tool, input));
  });
}

// ---- metadata failure modes (fail closed) -------------------------------------

test('subagent with agent_id but no agent_type gets advisor limits', () => {
  for (const missing of [{}, { agent_type: '' }, { agent_type: '   ' }, { agent_type: null }]) {
    const extra = { agent_id: 'x9', ...missing };
    assertBlocked(call('Write', { file_path: path.join(REPO, 'x.md'), content: 'x' }, extra));
    assertBlocked(call('Bash', { command: 'echo hi' }, extra));
    assertBlocked(call('Read', { file_path: path.join(REPO, '.env') }, extra));
    assertAllowed(call('Read', { file_path: path.join(REPO, 'AGENTS.md') }, extra));
  }
});

test('--advisor flag applies limits with no metadata at all', () => {
  assertBlocked(call('Bash', { command: 'echo hi' }), { advisor: true });
  assertBlocked(call('Write', { file_path: path.join(REPO, 'x.md'), content: 'x' }), { advisor: true });
  assertAllowed(call('Read', { file_path: path.join(REPO, 'AGENTS.md') }), { advisor: true });
});

test('malformed payloads are blocked', () => {
  for (const p of [null, [], 'x', 42, {}, { tool_name: '' }, { tool_name: 5 }, { tool_name: 'Read', tool_input: 'x' }, { tool_name: 'Read', tool_input: null }, { tool_name: 'Read', tool_input: [] }]) {
    assertBlocked(p);
  }
});

test('advisor Read without a file_path is blocked', () => {
  assertBlocked(advisor('Read', {}));
  assertBlocked(advisor('Read', { file_path: '' }));
  assertBlocked(advisor('Read', { file_path: 'a\u0000b' }));
});

// ---- hook process ----------------------------------------------------------

function runHook(stdin, args = []) {
  return spawnSync(process.execPath, [HOOK, ...args], { input: stdin, encoding: 'utf8' });
}

test('process: exits 0 for a main-session Bash call', () => {
  const r = runHook(JSON.stringify(call('Bash', { command: 'git status' })));
  assert.equal(r.status, 0, r.stderr);
});

test('process: exits 2 with a reason for an advisor Write', () => {
  const r = runHook(JSON.stringify(advisor('Write', { file_path: path.join(REPO, 'x.md'), content: 'x' })));
  assert.equal(r.status, 2);
  assert.match(r.stderr, /MoveLoop advisor guard/);
});

test('process: --advisor flag blocks Bash with no metadata', () => {
  const r = runHook(JSON.stringify(call('Bash', { command: 'echo hi' })), ['--advisor']);
  assert.equal(r.status, 2);
});

test('process: --advisor flag allows a normal Read', () => {
  const r = runHook(JSON.stringify(call('Read', { file_path: path.join(REPO, 'AGENTS.md') })), ['--advisor']);
  assert.equal(r.status, 0, r.stderr);
});

test('process: exits 2 for plugin advisor spawn', () => {
  const r = runHook(JSON.stringify(call('Agent', { subagent_type: 'c-level-agents:cs-cfo-advisor', prompt: 'x' })));
  assert.equal(r.status, 2);
  assert.match(r.stderr, /moveloop-\*-advisor/);
});

for (const bad of ['', 'not json', '{', 'null', '[]']) {
  test(`process: bad stdin ${JSON.stringify(bad)} is blocked`, () => {
    assert.equal(runHook(bad).status, 2);
  });
}

// ---- advisor agent definitions --------------------------------------------------

const advisorFiles = fs.readdirSync(ADVISOR_DIR).filter((f) => f.endsWith('.md'));

test('seven advisor definitions exist', () => {
  assert.deepEqual(
    advisorFiles.sort(),
    ['cfo', 'ciso', 'cmo', 'cpo', 'cro', 'cto', 'gc'].map((r) => `moveloop-${r}-advisor.md`).sort(),
  );
});

for (const f of advisorFiles) {
  test(`${f}: read-only tools, scoped guard hook, fail closed`, () => {
    const text = fs.readFileSync(path.join(ADVISOR_DIR, f), 'utf8');
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
    assert.ok(fm, 'frontmatter');
    const front = fm[1];
    assert.match(front, new RegExp(`^name: ${f.replace(/\.md$/, '')}$`, 'm'));
    assert.match(front, /^tools: Read, Grep, Glob$/m);
    const disallowed = /^disallowedTools: (.*)$/m.exec(front);
    assert.ok(disallowed, 'disallowedTools');
    for (const t of ['Write', 'Edit', 'NotebookEdit', 'Bash', 'PowerShell', 'WebFetch', 'WebSearch', 'Agent']) {
      assert.ok(disallowed[1].split(/,\s*/).includes(t), `disallows ${t}`);
    }
    assert.match(front, /matcher: "\*"/);
    assert.match(front, /guard-advisor-readonly\.cjs" --advisor/);
    assert.match(front, /onFailure: block/);
    assert.doesNotMatch(front, /permissionMode|mcpServers/);
  });
}

// ---- regression: secret names are hidden from Read, Grep AND Glob ------------
// PR #15 review: a directory Grep (e.g. type md) or a Glob could reach or list
// files such as credentials.md that a direct Read refuses.

const { isSecretName, _setMaxScanEntriesForTests, _setScanFsForTests } = require('./guard-advisor-readonly.cjs');

const FIX = fs.mkdtempSync(path.join(os.tmpdir(), 'advisor-guard-fixture-'));
function mk(rel, body = 'x') {
  const p = path.join(FIX, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, body);
  return p;
}
test.after(() => fs.rmSync(FIX, { recursive: true, force: true }));

const SECRET_DOC_NAMES = [
  'credentials.md', 'Credentials.MD', 'secrets.md', 'secret.md', 'private-notes.md',
  'my_private_notes.txt', 'api-keys.md', 'apikey.txt', 'api_key.md', 'db-password.txt',
  'passwords.csv', 'wifi passwd.txt', 'github-token.txt', 'access_token.md', 'tokens.md',
  'recovery-codes.md', 'backup_codes.txt', 'seed-phrase.md', 'mnemonic.txt', 'creds.md',
  'aws.credentials.md', 'team.secrets.md', '.env', '.env.local', 'prod.env',
  'database.credential', 'server.key', 'settings.json', '.mcp.json', 'private-key.md',
];
const CLEAN_NAMES = [
  'plan.md', 'pricing.md', 'privacy-policy.md', 'secretary-notes.md', 'credentialing-process.md',
  'tokenomics.md', 'design-notes.md', 'page.tsx', 'verify-auth-password-policy.ts',
  'password-strength.ts', 'private-route.tsx',
];

test('isSecretName: secret-like names', () => {
  for (const n of SECRET_DOC_NAMES) assert.equal(isSecretName(n), true, n);
  assert.equal(isSecretName('secrets', { isDir: true }), true);
  assert.equal(isSecretName('credentials', { isDir: true }), true);
  assert.equal(isSecretName('.git', { isDir: true }), true);
  assert.equal(isSecretName('secrets.ts'), true, 'strict words apply to code too');
});

test('isSecretName: ordinary names stay readable', () => {
  for (const n of CLEAN_NAMES) assert.equal(isSecretName(n), false, n);
  assert.equal(isSecretName('forgot-password', { isDir: true }), false);
  assert.equal(isSecretName('reset-password', { isDir: true }), false);
  assert.equal(isSecretName('private', { isDir: true }), false);
});

// One folder per secret name, each also holding a clean file.
SECRET_DOC_NAMES.forEach((name, i) => {
  const dir = path.join(FIX, 'each', `case-${i}`); // neutral folder name
  test(`consistent refusal for "${name}": Read, Grep (type, glob) and Glob`, () => {
    const secret = mk(path.relative(FIX, path.join(dir, name)));
    mk(path.relative(FIX, path.join(dir, 'plan.md')));
    assertBlocked(advisor('Read', { file_path: secret }), {}, 'Read');
    assertBlocked(advisor('Glob', { pattern: '**/*', path: dir }), {}, 'Glob **/*');
    assertBlocked(advisor('Glob', { pattern: '*', path: dir }), {}, 'Glob *');
    const ext = /\.([^.]+)$/.exec(name);
    if (ext) {
      assertBlocked(advisor('Glob', { pattern: `*.${ext[1]}`, path: dir }), {}, 'Glob by extension');
      assertBlocked(advisor('Glob', { pattern: `**/*.${ext[1].toUpperCase()}`, path: dir }), {}, 'Glob upper-case extension');
    }
    if (/\.(md|txt|csv)$/i.test(name)) {
      const e = /\.([^.]+)$/.exec(name)[1].toLowerCase();
      if (e !== 'csv') assertBlocked(advisor('Grep', { pattern: 'x', path: dir, type: e === 'md' ? 'md' : 'txt' }), {}, 'Grep type');
      assertBlocked(advisor('Grep', { pattern: 'x', path: dir, glob: `**/*.${e}` }), {}, 'Grep glob');
      assertBlocked(advisor('Grep', { pattern: 'x', path: dir, glob: `*.{${e},ts}` }), {}, 'Grep brace glob');
    }
    assertAllowed(advisor('Read', { file_path: path.join(dir, 'plan.md') }), {}, 'clean Read in same folder');
    assertAllowed(advisor('Glob', { pattern: 'plan.*', path: dir }), {}, 'Glob that cannot reach the secret');
    assertAllowed(advisor('Grep', { pattern: 'x', path: dir, glob: 'plan.md' }), {}, 'Grep that cannot reach the secret');
  });
});

test('the reported examples: credentials.md, secrets.md, private-notes.md via Grep type md', () => {
  const dir = path.join(FIX, 'reported');
  for (const n of ['notes.md', 'credentials.md', 'secrets.md', 'private-notes.md']) mk(path.relative(FIX, path.join(dir, n)));
  const r = decide(advisor('Grep', { pattern: 'x', path: dir, type: 'md' }));
  assert.equal(r.block, true);
  for (const n of ['credentials', 'secrets', 'private-notes']) assert.ok(!r.reason.includes(n), `reason must not name ${n}`);
  const g = decide(advisor('Glob', { pattern: '**/*.md', path: dir }));
  assert.equal(g.block, true);
  for (const n of ['credentials', 'secrets', 'private-notes']) assert.ok(!g.reason.includes(n), `reason must not name ${n}`);
});

test('files inside a secret-named folder are refused everywhere', () => {
  const dir = path.join(FIX, 'nested');
  const inner = mk('nested/sub/secrets/notes.md');
  mk('nested/sub/credentials/readme.txt');
  mk('nested/plan.md');
  assertBlocked(advisor('Read', { file_path: inner }));
  assertBlocked(advisor('Grep', { pattern: 'x', path: dir, type: 'md' }));
  assertBlocked(advisor('Grep', { pattern: 'x', path: dir, glob: '**/*.txt' }));
  assertBlocked(advisor('Glob', { pattern: '**/notes.md', path: dir }));
  assertBlocked(advisor('Glob', { pattern: '**/*', path: dir }));
  assertBlocked(advisor('Glob', { pattern: '**/*', path: path.join(dir, 'sub', 'secrets') }));
  // A secret-like folder anywhere in the tree refuses the call, whatever the pattern.
  assertBlocked(advisor('Glob', { pattern: 'plan.md', path: dir }));
  assertAllowed(advisor('Read', { file_path: path.join(dir, 'plan.md') }));
});

test('hidden secret files (.env) are found by the scan, not only visible ones', () => {
  const dir = path.join(FIX, 'hidden');
  mk('hidden/.env.production');
  mk('hidden/readme.md');
  assertBlocked(advisor('Glob', { pattern: '**/*', path: dir }));
  assertBlocked(advisor('Glob', { pattern: '.*', path: dir }));
  assertAllowed(advisor('Glob', { pattern: '*.md', path: dir }));
  assertAllowed(advisor('Grep', { pattern: 'x', path: dir, type: 'md' }));
});

test('ordinary auth code is not mistaken for secrets', () => {
  const dir = path.join(FIX, 'app');
  mk('app/forgot-password/page.tsx');
  mk('app/reset-password/page.tsx');
  mk('app/lib/verify-auth-password-policy.ts');
  mk('app/private-route.tsx');
  assertAllowed(advisor('Grep', { pattern: 'x', path: dir, type: 'ts' }));
  assertAllowed(advisor('Grep', { pattern: 'x', path: dir, glob: '**/*.tsx' }));
  assertAllowed(advisor('Glob', { pattern: '**/*', path: dir }));
  assertAllowed(advisor('Read', { file_path: path.join(dir, 'forgot-password', 'page.tsx') }));
  mk('app/lib/secrets.ts');
  assertBlocked(advisor('Grep', { pattern: 'x', path: dir, type: 'ts' }), {}, 'strict word in code file');
  assertBlocked(advisor('Glob', { pattern: '**/*.ts', path: dir }));
});

test('Glob pattern forms that could reach secrets are refused', () => {
  const dir = path.join(FIX, 'patterns');
  mk('patterns/credentials.md');
  mk('patterns/plan.md');
  for (const pattern of ['*.md', '*.MD', '**/*.md', '[cs]*.md', 'c*', '*.{md,txt}', '**', '**/', '{a/b,c}/*', '?redentials.md']) {
    assertBlocked(advisor('Glob', { pattern, path: dir }), {}, pattern);
  }
  for (const pattern of ['plan.*', 'p*.md', '?lan.md', '[p]lan.md', '*.txt']) {
    assertAllowed(advisor('Glob', { pattern, path: dir }), {}, pattern);
  }
  for (const pattern of ['**/*credential*', '**/*secret*', '**/.env*', '**/*token*', '**/*.pem']) {
    assertBlocked(advisor('Glob', { pattern, path: path.join(FIX, 'app') }), {}, `secret word ${pattern}`);
  }
  for (const pattern of [path.join(dir, '*.md'), '/c/Users/*', '~/*', '%LOCALAPPDATA%/*', '\\\\server\\share\\*']) {
    assertBlocked(advisor('Glob', { pattern, path: dir }), {}, `absolute ${pattern}`);
  }
});

test('Grep without path scans the session folder (cwd)', () => {
  const dir = path.join(FIX, 'cwdcase');
  mk('cwdcase/credentials.md');
  const p = advisor('Grep', { pattern: 'x', type: 'md' });
  p.cwd = dir;
  assertBlocked(p);
  const g = advisor('Glob', { pattern: '**/*.md' });
  g.cwd = dir;
  assertBlocked(g);
});

test('Grep and Glob path given as a relative, Git Bash or mixed-case path', () => {
  const dir = path.join(FIX, 'forms');
  mk('forms/secrets.md');
  const gitBash = dir.replace(/^([A-Za-z]):\\/, (m, d) => `/${d.toLowerCase()}/`).replace(/\\/g, '/');
  for (const p of [gitBash, dir.toUpperCase(), `${dir}${path.sep}.${path.sep}`, path.join(dir, 'x', '..')]) {
    assertBlocked(advisor('Grep', { pattern: 'x', path: p, type: 'md' }), {}, p);
    assertBlocked(advisor('Glob', { pattern: '*.md', path: p }), {}, p);
  }
  const rel = advisor('Glob', { pattern: '*.md', path: 'forms' });
  rel.cwd = FIX;
  assertBlocked(rel);
});

test('a folder too large to check is refused (fail closed)', () => {
  const dir = path.join(FIX, 'big');
  for (let i = 0; i < 12; i++) mk(`big/f${i}.md`);
  _setMaxScanEntriesForTests(10);
  try {
    const r = decide(advisor('Glob', { pattern: '*.md', path: dir }));
    assert.equal(r.block, true);
    assert.match(r.reason, /too large/);
    assertBlocked(advisor('Grep', { pattern: 'x', path: dir, type: 'md' }));
  } finally {
    _setMaxScanEntriesForTests(30000);
  }
  assertAllowed(advisor('Glob', { pattern: '*.md', path: dir }));
});

test('a symlinked folder that a search could follow is refused', (t) => {
  const dir = path.join(FIX, 'links');
  mk('links/plan.md');
  mk('elsewhere/credentials.md');
  try {
    fs.symlinkSync(path.join(FIX, 'elsewhere'), path.join(dir, 'linked'), 'junction');
  } catch {
    t.skip('this machine cannot create a link');
    return;
  }
  assertBlocked(advisor('Glob', { pattern: '**/*', path: dir }));
  assertBlocked(advisor('Grep', { pattern: 'x', path: dir, type: 'md' }));
});

test('a folder that contains a credential folder is refused for Glob too', () => {
  assertBlocked(advisor('Glob', { pattern: '*.md', path: HOME }));
  assertBlocked(advisor('Glob', { pattern: '**/*.md', path: CLAUDE }));
});

// ---- regression (2nd review): secret folders block regardless of filter ------

const SECRET_DIR_NAMES = ['secrets', 'secret', 'credentials', 'Credentials', 'creds', 'api-keys', 'private-keys', 'recovery-codes', '.git', 'team.secrets', 'github-tokens'];
const MIXED_FILES = ['data.json', 'keys.yaml', 'blob.bin', 'notes.txt', 'readme.md', 'config', 'x.ts', 'noext'];
const FILTERS = [
  { type: 'md' }, { type: 'ts' }, { type: 'txt' }, { type: 'sql' },
  { glob: '**/*.md' }, { glob: '*.md' }, { glob: '**/*.{ts,tsx}' }, { glob: 'plan.md' }, { glob: '**/*.csv' },
];

SECRET_DIR_NAMES.forEach((dname, i) => {
  test(`secret folder "${dname}" with mixed files blocks every Grep filter and Glob pattern`, () => {
    const root = path.join(FIX, 'secretdirs', `case-${i}`);
    mk(path.relative(FIX, path.join(root, 'plan.md')));
    // The secret folder holds only files that do NOT match most filters.
    for (const f of MIXED_FILES) mk(path.relative(FIX, path.join(root, 'deep', 'er', dname, f)));
    for (const flt of FILTERS) {
      const r = decide(advisor('Grep', { pattern: 'x', path: root, ...flt }));
      assert.equal(r.block, true, `Grep ${JSON.stringify(flt)} must be refused`);
      assert.ok(!r.reason.includes('deep') && !r.reason.includes(FIX) && !r.reason.includes(`${dname}/`), 'reason must not reveal the path');
    }
    for (const pattern of ['plan.md', '*.md', '**/*.csv', 'nothing-matches-this', '**/*']) {
      assertBlocked(advisor('Glob', { pattern, path: root }), {}, `Glob ${pattern}`);
    }
    // Searching a sibling folder that does not contain it is fine.
    mk(path.relative(FIX, path.join(root, 'clean', 'ok.md')));
    assertAllowed(advisor('Grep', { pattern: 'x', path: path.join(root, 'clean'), type: 'md' }));
    // Reads and searches inside the secret folder itself are refused.
    assertBlocked(advisor('Read', { file_path: path.join(root, 'deep', 'er', dname, 'readme.md') }));
    assertBlocked(advisor('Grep', { pattern: 'x', path: path.join(root, 'deep', 'er', dname), type: 'md' }));
  });
});

test('a secret folder that is empty or holds only folders still blocks', () => {
  const root = path.join(FIX, 'emptysecret');
  mk('emptysecret/plan.md');
  fs.mkdirSync(path.join(root, 'a', 'credentials', 'b'), { recursive: true });
  assertBlocked(advisor('Grep', { pattern: 'x', path: root, type: 'md' }));
  assertBlocked(advisor('Glob', { pattern: '*.md', path: root }));
});

test('ordinary folders whose names only contain secret letters do not block', () => {
  const root = path.join(FIX, 'lookalikes');
  for (const d of ['secretary', 'credentialing', 'tokenomics', 'privacy', 'private', 'forgot-password', 'passwords-ui']) {
    mk(`lookalikes/${d}/page.md`);
  }
  assertAllowed(advisor('Grep', { pattern: 'x', path: root, type: 'md' }));
  assertAllowed(advisor('Glob', { pattern: '**/*.md', path: root }));
});

// ---- regression (2nd review): Windows junctions and reparse points -----------

test('this platform reports a junction as a link (Dirent and lstat)', (t) => {
  if (process.platform !== 'win32') return t.skip('Windows only');
  const root = path.join(FIX, 'jprobe');
  fs.mkdirSync(path.join(root, 'target'), { recursive: true });
  fs.symlinkSync(path.join(root, 'target'), path.join(root, 'j'), 'junction');
  const ent = fs.readdirSync(root, { withFileTypes: true }).find((e) => e.name === 'j');
  assert.equal(ent.isSymbolicLink(), true, 'Dirent.isSymbolicLink for a junction');
  assert.equal(ent.isDirectory(), false);
  assert.equal(fs.lstatSync(path.join(root, 'j')).isSymbolicLink(), true, 'lstat for a junction');
  assert.notEqual(fs.realpathSync.native(path.join(root, 'j')).toLowerCase(), path.join(root, 'j').toLowerCase(), 'realpath leaves the junction');
});

function junctionCase(name) {
  const root = path.join(FIX, name);
  mk(`${name}/plan.md`);
  mk(`${name}-outside/notes.md`);
  try {
    fs.symlinkSync(path.join(FIX, `${name}-outside`), path.join(root, 'deep', 'linked'), 'junction');
  } catch {
    fs.mkdirSync(path.join(root, 'deep'), { recursive: true });
    fs.symlinkSync(path.join(FIX, `${name}-outside`), path.join(root, 'deep', 'linked'), 'junction');
  }
  return root;
}

test('a junction anywhere in the tree refuses Grep and Glob whatever the filter', (t) => {
  if (process.platform !== 'win32') return t.skip('Windows only');
  const root = junctionCase('junctions');
  for (const flt of FILTERS) assertBlocked(advisor('Grep', { pattern: 'x', path: root, ...flt }), {}, JSON.stringify(flt));
  for (const pattern of ['plan.md', '*.md', '**/*']) assertBlocked(advisor('Glob', { pattern, path: root }), {}, pattern);
});

test('a junction as the search root is resolved and checked at its target', (t) => {
  if (process.platform !== 'win32') return t.skip('Windows only');
  mk('jroot-target/secrets/x.txt');
  mk('jroot-target/plan.md');
  fs.mkdirSync(path.join(FIX, 'jroot'), { recursive: true });
  fs.symlinkSync(path.join(FIX, 'jroot-target'), path.join(FIX, 'jroot', 'door'), 'junction');
  assertBlocked(advisor('Grep', { pattern: 'x', path: path.join(FIX, 'jroot', 'door'), type: 'md' }));
  // A junction pointing straight into a credential folder is refused by path.
  assertBlocked(advisor('Read', { file_path: path.join(FIX, 'jroot', 'door', 'secrets', 'x.txt') }));
});

test('a reparse point that Node does not report as a link is caught by realpath', () => {
  // Simulates e.g. a volume mount point or another redirecting reparse point
  // that a future Node/libuv might classify as a plain folder.
  const root = path.join(FIX, 'fakereparse');
  mk('fakereparse/plan.md');
  mk('fakereparse/inner/ok.md');
  const inner = path.join(root, 'inner').replace(/\\/g, '/');
  _setScanFsForTests({
    readdirSync: fs.readdirSync,
    lstatSync: fs.lstatSync,
    realpathSync: {
      native: (p) => (String(p).replace(/\\/g, '/').toLowerCase() === inner.toLowerCase() ? path.join(FIX, 'elsewhere') : fs.realpathSync.native(p)),
    },
  });
  try {
    const r = decide(advisor('Grep', { pattern: 'x', path: root, type: 'md' }));
    assert.equal(r.block, true);
    assert.match(r.reason, /reparse point/);
    assertBlocked(advisor('Glob', { pattern: '**/*.md', path: root }));
  } finally {
    _setScanFsForTests(null);
  }
  assertAllowed(advisor('Grep', { pattern: 'x', path: root, type: 'md' }));
});

test('a file the search could reach that resolves elsewhere is refused', () => {
  const root = path.join(FIX, 'fakefilelink');
  mk('fakefilelink/notes.md');
  const target = path.join(root, 'notes.md').replace(/\\/g, '/').toLowerCase();
  _setScanFsForTests({
    readdirSync: fs.readdirSync,
    lstatSync: fs.lstatSync,
    realpathSync: { native: (p) => (String(p).replace(/\\/g, '/').toLowerCase() === target ? path.join(FIX, 'other.md') : fs.realpathSync.native(p)) },
  });
  try {
    assertBlocked(advisor('Grep', { pattern: 'x', path: root, type: 'md' }));
    assertAllowed(advisor('Grep', { pattern: 'x', path: root, type: 'ts' }), {}, 'file not reachable by this filter');
  } finally {
    _setScanFsForTests(null);
  }
});

test('an entry that is neither a file nor a folder is refused', () => {
  const root = path.join(FIX, 'oddentry');
  mk('oddentry/plan.md');
  _setScanFsForTests({
    readdirSync: (d, o) => {
      const real = fs.readdirSync(d, o);
      return real.concat([{ name: 'weird', isSymbolicLink: () => false, isDirectory: () => false, isFile: () => false }]);
    },
    lstatSync: fs.lstatSync,
    realpathSync: fs.realpathSync,
  });
  try {
    assertBlocked(advisor('Grep', { pattern: 'x', path: root, type: 'md' }));
  } finally {
    _setScanFsForTests(null);
  }
});

test('real symbolic links (needs Developer Mode or admin) are refused', (t) => {
  const root = path.join(FIX, 'symlinks');
  mk('symlinks/plan.md');
  mk('symlinks-target/ok.md');
  try {
    fs.symlinkSync(path.join(FIX, 'symlinks-target'), path.join(root, 'dirlink'), 'dir');
  } catch (e) {
    return t.skip(`cannot create a symbolic link here (${e.code}); junction and simulated reparse tests cover detection`);
  }
  assertBlocked(advisor('Grep', { pattern: 'x', path: root, type: 'md' }));
  assertBlocked(advisor('Glob', { pattern: '*.md', path: root }));
});

// ---- regression (3rd review): the search root itself is a link --------------
const advisorAt = (cwd, t, i) => call(t, i, { agent_type: 'c-level-agents:cs-cfo-advisor', agent_id: 'a1b2c3', cwd });

// The junction/link targets below hold only clean files, so a refusal can only
// come from the root being a reparse point, not from what lies behind it.

function cleanTarget(name) {
  mk(`${name}/plan.md`);
  mk(`${name}/notes/summary.md`);
  mk(`${name}/src/index.ts`);
  return path.join(FIX, name);
}

test('control: the clean target folders are allowed when searched directly', () => {
  const target = cleanTarget('rootlink-clean');
  assertAllowed(advisor('Grep', { pattern: 'x', path: target, type: 'md' }));
  assertAllowed(advisor('Grep', { pattern: 'x', path: target, glob: '**/*.md' }));
  assertAllowed(advisor('Glob', { pattern: '**/*.md', path: target }));
  assertAllowed(advisor('Glob', { pattern: '*.md', path: target }));
});

function junctionRoot(name) {
  const target = cleanTarget(`${name}-target`);
  fs.mkdirSync(path.join(FIX, name), { recursive: true });
  const door = path.join(FIX, name, 'door');
  fs.symlinkSync(target, door, 'junction');
  return { target, door };
}

test('Grep whose search root is a junction to clean files is refused', (t) => {
  if (process.platform !== 'win32') return t.skip('Windows only');
  const { door } = junctionRoot('jroot-grep');
  for (const flt of [{ type: 'md' }, { type: 'ts' }, { glob: '**/*.md' }, { glob: 'plan.md' }]) {
    const r = decide(advisor('Grep', { pattern: 'x', path: door, ...flt }));
    assert.equal(r.block, true, `Grep ${JSON.stringify(flt)} through a junction root`);
    assert.match(r.reason, /reparse point/);
  }
  // Spellings that resolve to the same junction are refused too.
  for (const p of [`${door}\\`, `${door}/.`, `${door}.`, door.toUpperCase(), door.replace(/\\/g, '/')]) {
    assertBlocked(advisor('Grep', { pattern: 'x', path: p, type: 'md' }), {}, p);
  }
  // Relative to cwd, and as the default (cwd) root.
  assertBlocked(advisorAt(path.join(FIX, 'jroot-grep'), 'Grep', { pattern: 'x', path: 'door', type: 'md' }));
  assertBlocked(advisorAt(door, 'Grep', { pattern: 'x', type: 'md' }));
});

test('Glob whose search root is a junction to clean files is refused', (t) => {
  if (process.platform !== 'win32') return t.skip('Windows only');
  const { door } = junctionRoot('jroot-glob');
  for (const pattern of ['*.md', '**/*.md', 'plan.md', '**/*']) {
    const r = decide(advisor('Glob', { pattern, path: door }));
    assert.equal(r.block, true, `Glob ${pattern} through a junction root`);
    assert.match(r.reason, /reparse point/);
  }
  assertBlocked(advisorAt(door, 'Glob', { pattern: '*.md' }));
});

test('a search root below a junction (an ancestor redirects) is refused', (t) => {
  if (process.platform !== 'win32') return t.skip('Windows only');
  const { door } = junctionRoot('jroot-below');
  assertBlocked(advisor('Grep', { pattern: 'x', path: path.join(door, 'notes'), type: 'md' }));
  assertBlocked(advisor('Glob', { pattern: '*.md', path: path.join(door, 'notes') }));
});

test('a real symbolic link as the search root is refused (needs Developer Mode or admin)', (t) => {
  const target = cleanTarget('slroot-target');
  fs.mkdirSync(path.join(FIX, 'slroot'), { recursive: true });
  const link = path.join(FIX, 'slroot', 'door');
  try {
    fs.symlinkSync(target, link, 'dir');
  } catch (e) {
    return t.skip(`cannot create a symbolic link here (${e.code}); covered by the simulated-link test below`);
  }
  assertBlocked(advisor('Grep', { pattern: 'x', path: link, type: 'md' }));
  assertBlocked(advisor('Glob', { pattern: '*.md', path: link }));
});

test('a search root that is a link, simulated (runs everywhere)', () => {
  const target = cleanTarget('fakeroot-target');
  const asWritten = target.replace(/\\/g, '/').toLowerCase();
  const fake = (mode) => ({
    readdirSync: fs.readdirSync,
    lstatSync: (p) => {
      const st = fs.lstatSync(p);
      if (mode === 'lstat' && String(p).replace(/\\/g, '/').toLowerCase() === asWritten) {
        return Object.assign(Object.create(Object.getPrototypeOf(st)), st, { isSymbolicLink: () => true });
      }
      return st;
    },
    realpathSync: {
      native: (p) => (mode === 'realpath' && String(p).replace(/\\/g, '/').toLowerCase() === asWritten ? path.join(FIX, 'elsewhere') : fs.realpathSync.native(p)),
    },
  });
  for (const mode of ['lstat', 'realpath']) {
    _setScanFsForTests(fake(mode));
    try {
      assertBlocked(advisor('Grep', { pattern: 'x', path: target, type: 'md' }), {}, `Grep, ${mode}`);
      assertBlocked(advisor('Glob', { pattern: '*.md', path: target }), {}, `Glob, ${mode}`);
    } finally {
      _setScanFsForTests(null);
    }
  }
  assertAllowed(advisor('Grep', { pattern: 'x', path: target, type: 'md' }));
});

test('ordinary, non-linked search roots keep working (real repo folders)', () => {
  const repo = path.join(__dirname, '..', '..');
  assertAllowed(advisor('Grep', { pattern: 'x', path: path.join(repo, 'docs'), type: 'md' }));
  assertAllowed(advisor('Glob', { pattern: '**/*.md', path: path.join(repo, 'docs') }));
  assertAllowed(advisorAt(repo, 'Grep', { pattern: 'x', path: 'docs', glob: '**/*.md' }));
  assertAllowed(advisorAt(path.join(repo, 'docs'), 'Grep', { pattern: 'x', type: 'md' }));
  // A plain file as the Grep target is checked like a Read, not scanned.
  assertAllowed(advisor('Grep', { pattern: 'x', path: path.join(repo, 'docs', 'agents', 'advisor-guard.md') }));
});
