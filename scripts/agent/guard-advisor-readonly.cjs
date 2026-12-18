#!/usr/bin/env node
// MoveLoop advisor read-only guard: a Claude Code PreToolUse hook.
//
// Keeps C-level advisor agents advisory-only. See docs/agents/advisor-guard.md.
//
// Three layers, so that no single piece of Claude Code metadata is a single
// point of failure:
//   1. Spawn gate (main session): refuses the Agent/Task tool when it would
//      start a plugin advisor (subagent_type "c-level-agents:..."), whose tool
//      list includes Write and Bash. Use the read-only moveloop-*-advisor
//      agents instead.
//   2. Agent-scoped hook: the moveloop-*-advisor agent files register this
//      script with --advisor, so every call inside them is treated as an
//      advisor call without relying on agent_type. (Their `tools:` list is
//      already Read, Grep, Glob; Claude Code enforces that list itself.)
//   3. Global check: any call whose agent_type names an advisor, or that comes
//      from a subagent with no agent_type, is limited to Read/Grep/Glob.
//
// For advisor calls: only Read, Grep and Glob are allowed, and never on
// secret or credential paths. Everything else is refused.
//
// Exit 0 = allow. Exit 2 + stderr = block. Any error = block (fail closed).
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const READ_TOOLS = new Set(['Read', 'Grep', 'Glob']);
const SPAWN_TOOLS = new Set(['Agent', 'Task']);

// Grep over a directory must be narrowed to these file types, so that it
// cannot sweep up .env, .json or key files whose names it never sees.
const SAFE_EXTENSIONS = new Set([
  'md', 'mdx', 'txt', 'ts', 'tsx', 'js', 'jsx', 'cjs', 'mjs', 'sql', 'css',
  'scss', 'html', 'py', 'csv',
]);
const SAFE_GREP_TYPES = new Set([
  'md', 'markdown', 'ts', 'js', 'sql', 'css', 'html', 'py', 'txt',
]);

const SECRET_WORDS = /(env|credential|secret|token|passw|\.pem|\.key|mcp|settings|private|id_rsa|id_ed25519|\.p12|\.pfx)/i;

function isAdvisorType(agentType) {
  if (typeof agentType !== 'string' || agentType.trim() === '') return false;
  const t = agentType.trim().toLowerCase();
  if (t.startsWith('c-level-agents:')) return true;
  const name = t.includes(':') ? t.slice(t.lastIndexOf(':') + 1) : t;
  return /^cs-[a-z0-9-]+$/.test(name) || /^moveloop-[a-z0-9-]+-advisor$/.test(name);
}

function isPluginAdvisorSpawn(toolName, toolInput) {
  if (!SPAWN_TOOLS.has(toolName)) return false;
  const st = toolInput && toolInput.subagent_type;
  if (typeof st !== 'string') return false;
  const t = st.trim().toLowerCase();
  return t.startsWith('c-level-agents:') || /^cs-[a-z0-9-]+$/.test(t);
}

// ---- paths ---------------------------------------------------------------

function env(name, fallback) {
  const v = process.env[name];
  return typeof v === 'string' && v.trim() !== '' ? v : fallback;
}

// The absolute path as written (no links resolved), with Windows' trailing
// dot/space stripping applied, original case kept. Throws on refused forms.
function expandPath(p, cwd) {
  let s = String(p).trim();
  if (s === '') throw new Error('empty path');
  if (/[\x00-\x1f]/.test(s)) throw new Error('control character in path');
  // NTFS alternate data streams (file:stream, file::$DATA) and device paths:
  // a colon anywhere after the drive letter is refused.
  if (s.slice(2).includes(':') || /^\\\\[?.]\\/.test(s)) throw new Error('unsupported path form');
  // Git Bash style /c/Users/... -> c:/Users/...
  const gitBash = /^\/([a-zA-Z])(\/|$)/.exec(s);
  if (gitBash) s = `${gitBash[1]}:/${s.slice(3)}`;
  if (s === '~' || s.startsWith('~/') || s.startsWith('~\\')) s = path.join(os.homedir(), s.slice(1));
  s = s.replace(/%([a-z_]+)%/gi, (m, v) => env(v.toUpperCase(), m));
  const base = typeof cwd === 'string' && cwd.trim() !== '' ? cwd : process.cwd();
  return path
    .resolve(base, s)
    .replace(/\\/g, '/')
    .split('/')
    .map((seg, i) => (i === 0 ? seg : seg.replace(/[. ]+$/, '')))
    .join('/');
}

function normalise(p, cwd) {
  let abs = expandPath(p, cwd);
  try {
    abs = fs.realpathSync.native(abs);
  } catch {
    /* a path that does not exist yet is checked as written */
  }
  // Windows ignores trailing dots and spaces in names: ".env." opens ".env".
  return abs
    .replace(/\\/g, '/')
    .split('/')
    .map((seg, i) => (i === 0 ? seg : seg.replace(/[. ]+$/, '')))
    .join('/')
    .toLowerCase();
}

function norm(p) {
  return path.resolve(p).replace(/\\/g, '/').toLowerCase();
}

function secretRoots() {
  const home = os.homedir();
  const local = env('LOCALAPPDATA', path.join(home, 'AppData', 'Local'));
  const roaming = env('APPDATA', path.join(home, 'AppData', 'Roaming'));
  return [
    path.join(local, 'MoveLoop'),
    path.join(home, '.ssh'),
    path.join(home, '.aws'),
    path.join(home, '.azure'),
    path.join(home, '.gnupg'),
    path.join(home, '.docker'),
    path.join(home, '.kube'),
    path.join(home, '.config', 'gh'),
    path.join(roaming, 'GitHub CLI'),
    path.join(local, 'Claude-Data'),
    path.join(roaming, 'Claude'),
  ].map(norm);
}

// Inside ~/.claude only these are readable by advisors.
function claudeAllowed() {
  const c = path.join(os.homedir(), '.claude');
  return {
    root: norm(c),
    allowed: [
      path.join(c, 'company-context.md'),
      path.join(c, 'plugins', 'cache'),
      path.join(c, 'decisions'),
      path.join(c, 'briefs'),
      path.join(c, 'boardroom'),
    ].map(norm),
  };
}

function within(p, root) {
  return p === root || p.startsWith(root.endsWith('/') ? root : `${root}/`);
}

const SECRET_NAME_PATTERNS = [
  /^\.env(\..*)?$/, // .env, .env.local, .env.example ...
  /^.*\.env$/, // production.env
  /\.credentials?$/, // database-readonly.credential
  /^\.?credentials?(\..*)?$/, // credentials.json, .credentials.json
  /\.(pem|key|p12|pfx|keystore|jks|kdbx|ppk|asc|gpg)$/,
  /^id_(rsa|dsa|ecdsa|ed25519)(\..*)?$/,
  /^\.(npmrc|netrc|pgpass|git-credentials|pypirc)$/,
  /^\.mcp\.json$/,
  /^settings(\.local)?\.json$/,
  /^secrets?(\..*)?$/,
  /\.secrets?(\..*)?$/,
  /^service[-_]?account.*\.json$/,
  /^hosts\.yml$/, // gh CLI token store
  // Secret words as a separate part of a name, in any file type:
  // credentials.md, secrets.md, private-notes.md, api-keys.txt,
  // db-password.txt, github-token.txt, recovery-codes.md ...
  /(^|[-_. ])(privkey|private[-_ ]keys?|secrets?|credentials?|creds|apikeys?|api[-_ ]keys?|recovery[-_ ]codes?|backup[-_ ]codes?|seed[-_ ]phrase|mnemonic)([-_. ]|$)/,
  /(^|[-_. ])(access|auth|api|github|gh|bearer|refresh|oauth|bot|slack|npm|pat|session)[-_ ]?tokens?([-_. ]|$)/,
  /^tokens?(\.[a-z0-9]+)?$/,
];

// Weaker words that also name ordinary code (forgot-password/page.tsx,
// verify-auth-password-policy.ts). They mark a secret only in document or
// data files (private-notes.md, db-password.txt), not in source code or
// folder names.
const WEAK_SECRET_WORDS = /(^|[-_. ])(private|passwords?|passwd|passphrases?|pwd)([-_. ]|$)/;
const CODE_EXTENSIONS = new Set([
  'ts', 'tsx', 'cts', 'mts', 'js', 'jsx', 'cjs', 'mjs', 'vue', 'py', 'pyi',
  'css', 'scss', 'sass', 'less', 'html', 'htm',
]);

// The one secret-name check used for Read, Grep and Glob. Applied to every
// part of a path, so files inside a folder called "secrets" are covered too.
function isSecretName(name, opts = {}) {
  const n = String(name).toLowerCase().replace(/[. ]+$/, '');
  if (n === '.git') return true;
  if (SECRET_NAME_PATTERNS.some((re) => re.test(n))) return true;
  if (opts.isDir) return false;
  const ext = /\.([^.]+)$/.exec(n);
  if (ext && CODE_EXTENSIONS.has(ext[1])) return false;
  return WEAK_SECRET_WORDS.test(n);
}

// Returns a reason string if the path is off limits, otherwise null.
function secretReason(p, cwd) {
  let n;
  try {
    n = normalise(p, cwd);
  } catch (e) {
    return `path could not be checked (${e.message})`;
  }
  const segs = n.split('/');
  const name = segs[segs.length - 1];
  if (segs.includes('.git')) return 'paths inside .git are off limits to advisors';
  if (isSecretName(name)) return `"${name}" looks like a secret or credential file`;
  if (segs.slice(1, -1).some((s) => isSecretName(s, { isDir: true }))) return 'that path is inside a folder with a secret-like name';
  for (const root of secretRoots()) {
    if (within(n, root)) return 'that folder holds credentials or app data and is off limits to advisors';
  }
  const c = claudeAllowed();
  if (within(n, c.root) && !c.allowed.some((a) => within(n, a))) {
    return 'only company-context.md, decisions, briefs, boardroom and the plugin cache are readable inside ~/.claude';
  }
  return null;
}

// A directory search root may not contain a credential folder either.
function rootContainsSecretFolder(p, cwd) {
  let n;
  try {
    n = normalise(p, cwd);
  } catch {
    return true;
  }
  const roots = secretRoots().concat([claudeAllowed().root]);
  return roots.some((r) => within(r, n) && r !== n);
}

function isDirectory(p, cwd) {
  try {
    return fs.statSync(normalise(p, cwd)).isDirectory();
  } catch {
    return false;
  }
}

// ---- folder scans for Grep and Glob ---------------------------------------
//
// A PreToolUse hook sees the request, not the results. So before a Grep or
// Glob over a folder is allowed, the guard walks that folder itself and
// refuses the call if any file the search could reach has a secret-like name
// (or sits in a secret-like folder). The walk deliberately over-approximates
// what the tool would return: it includes hidden and git-ignored files, it
// matches only the last part of a glob against file names, and it gives up
// (refuses) on any secret-like folder, any link, junction or reparse point,
// unreadable folders or very large trees.

let MAX_SCAN_ENTRIES = 30000;
// The scan's file-system calls go through this object so tests can simulate
// a reparse point that Node does not report as a link.
let scanFs = fs;
function _setScanFsForTests(impl) {
  scanFs = impl || fs;
}
// Tests only: lower the cap so the over-cap refusal can be exercised.
function _setMaxScanEntriesForTests(n) {
  MAX_SCAN_ENTRIES = n;
}

// Regex for one glob segment (no slashes), case-insensitive, dotfiles included.
function segmentRegex(seg) {
  let out = '';
  for (let i = 0; i < seg.length; i++) {
    const c = seg[i];
    if (c === '*') out += '.*';
    else if (c === '?') out += '.';
    else if (c === '{') {
      const end = seg.indexOf('}', i);
      if (end === -1) return null;
      const alts = seg.slice(i + 1, end).split(',').map((a) => {
        const r = segmentRegex(a);
        return r === null ? null : r.source.slice(1, -1);
      });
      if (alts.includes(null)) return null;
      out += `(?:${alts.join('|')})`;
      i = end;
    } else if (c === '[') {
      const end = seg.indexOf(']', i);
      if (end === -1) return null;
      out += `[${seg.slice(i + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`;
      i = end;
    } else out += c.replace(/[.+^$()|\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`, 'i');
}

// A predicate over file names that is true for every name the pattern could
// match (and possibly more). Anything it cannot parse matches everything.
function nameMatcher(pattern) {
  if (typeof pattern !== 'string' || pattern.trim() === '') return () => true;
  const p = pattern.trim().replace(/\\/g, '/');
  if (/\{[^}]*\//.test(p)) return () => true; // braces spanning folders
  const last = p.split('/').pop();
  if (last === '' || last.includes('**')) return () => true;
  const re = segmentRegex(last);
  return re ? (name) => re.test(name) : () => true;
}

const TYPE_EXTENSIONS = {
  md: ['md', 'markdown', 'mdown', 'mdwn', 'mkd', 'mkdn', 'mdx'],
  markdown: ['md', 'markdown', 'mdown', 'mdwn', 'mkd', 'mkdn', 'mdx'],
  ts: ['ts', 'tsx', 'cts', 'mts'],
  js: ['js', 'jsx', 'cjs', 'mjs', 'vue'],
  sql: ['sql', 'psql'],
  css: ['css', 'scss', 'sass', 'less'],
  html: ['html', 'htm', 'xhtml', 'ejs'],
  py: ['py', 'pyi', 'pyw'],
  txt: ['txt'],
};

function typeMatcher(type) {
  const exts = TYPE_EXTENSIONS[type.trim().toLowerCase()];
  if (!exts) return () => true;
  return (name) => {
    const m = /\.([^.]+)$/.exec(name.toLowerCase());
    return !!m && exts.includes(m[1]);
  };
}

// Walk a folder; returns null if no reachable file is secret, else a reason.
// The reason never names the file, so a refusal does not leak names either.
//
// Rules, all fail closed:
// - A folder with a secret-like name (secrets/, credentials/, .git/ ...)
//   anywhere in the tree refuses the call outright, whatever the Grep type,
//   glob or Glob pattern. Files in it are never left to the name filter.
// - A file with a secret-like name refuses the call if the search could
//   reach it (its name passes the type/glob filter, which over-approximates).
// - Any link or reparse point refuses the call. Two independent checks:
//   Node's own classification (Dirent.isSymbolicLink, which on Windows also
//   reports junctions and volume mount points), and realpath: every folder
//   entered, and every file the search could reach, must resolve to its own
//   path. The second catches a redirecting reparse point that Node does not
//   classify as a link.
// - Entries that are neither a plain file nor a plain folder refuse the call.
function samePath(a, b) {
  return a.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() === b.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function resolvesToItself(p) {
  try {
    return samePath(scanFs.realpathSync.native(p), p);
  } catch {
    return false;
  }
}

function scanReason(root, cwd, matches) {
  const LINK = 'that folder contains a link, junction or other reparse point that cannot be checked for secret files; search a narrower folder';
  let start;
  let asWritten;
  try {
    asWritten = expandPath(root, cwd);
    start = normalise(root, cwd);
  } catch (e) {
    return `the folder could not be checked (${e.message})`;
  }
  // The search root itself, checked as written, before realpath hides it:
  // refused if it is a link or junction, or if any part of the path leading to
  // it redirects elsewhere (its realpath differs from the path as written).
  try {
    if (scanFs.lstatSync(asWritten).isSymbolicLink()) {
      return 'the search folder is itself a link, junction or other reparse point; search the real folder instead';
    }
  } catch {
    return 'the search folder could not be checked; search a narrower folder';
  }
  if (!resolvesToItself(asWritten)) {
    return 'the path to the search folder goes through a link, junction or other reparse point; search the real folder instead';
  }
  const roots = secretRoots();
  const claude = claudeAllowed();
  const SECRET_DIR = 'that folder contains a folder with a secret-like name; search a narrower folder';
  const stack = [start];
  let seen = 0;
  let hits = 0;
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = scanFs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
      return 'part of that folder could not be read to check it for secret files; search a narrower folder';
    }
    for (const ent of entries) {
      if (++seen > MAX_SCAN_ENTRIES) {
        return `that folder is too large to check for secret files (over ${MAX_SCAN_ENTRIES} entries); search a narrower folder`;
      }
      const full = `${dir}/${ent.name}`;
      if (ent.isSymbolicLink()) return LINK;
      if (ent.isDirectory()) {
        if (isSecretName(ent.name, { isDir: true })) return SECRET_DIR;
        const n = full.toLowerCase();
        if (roots.some((r) => within(n, r)) || (within(n, claude.root) && !claude.allowed.some((a) => within(n, a) || within(a, n)))) {
          // A credential folder or protected part of ~/.claude inside the search.
          return 'that folder contains a credential or protected ~/.claude folder; search a narrower folder';
        }
        if (!resolvesToItself(full)) return LINK;
        stack.push(full);
      } else if (ent.isFile()) {
        if (!matches(ent.name)) continue; // the search cannot reach this file
        if (isSecretName(ent.name)) hits++;
        else if (!resolvesToItself(full)) return LINK;
      } else {
        return 'that folder contains an entry that is neither a plain file nor a folder; search a narrower folder';
      }
    }
  }
  return hits > 0
    ? `the search would reach ${hits} file(s) with secret-like names; search a narrower folder or pattern`
    : null;
}

function globExtensions(glob) {
  const g = glob.trim();
  const brace = /\.\{([a-z0-9,]+)\}$/i.exec(g);
  if (brace) return brace[1].toLowerCase().split(',');
  const one = /\.([a-z0-9]+)$/i.exec(g);
  return one ? [one[1].toLowerCase()] : null;
}

// ---- decision ------------------------------------------------------------

function checkAdvisorCall(toolName, ti, cwd) {
  if (!READ_TOOLS.has(toolName)) {
    return `advisor agents are advisory-only and may use Read, Grep and Glob, not ${toolName}`;
  }
  if (toolName === 'Read') {
    if (typeof ti.file_path !== 'string' || ti.file_path.trim() === '') return 'Read needs a file_path';
    return secretReason(ti.file_path, cwd);
  }
  const root = typeof ti.path === 'string' && ti.path.trim() !== '' ? ti.path : cwd || process.cwd();
  if (toolName === 'Glob') {
    const r = secretReason(root, cwd);
    if (r) return r;
    const pattern = typeof ti.pattern === 'string' ? ti.pattern : '';
    if (/(^|[\\/])\.\.([\\/]|$)/.test(pattern)) {
      return 'Glob patterns may not climb out of the search folder with ..';
    }
    if (/^([a-z]:|[\\/~%])/i.test(pattern.trim())) {
      return 'Glob patterns must be relative; put the folder in path';
    }
    if (SECRET_WORDS.test(pattern)) return 'that Glob pattern targets secret-like files';
    if (!isDirectory(root, cwd)) return null;
    return scanReason(root, cwd, nameMatcher(pattern));
  }
  // Grep
  const r = secretReason(root, cwd);
  if (r) return r;
  if (!isDirectory(root, cwd)) return null; // a single, non-secret file
  if (rootContainsSecretFolder(root, cwd)) {
    return 'Grep may not search a folder that contains a credential or ~/.claude folder; search a narrower folder';
  }
  if (typeof ti.type === 'string' && ti.type.trim() !== '') {
    if (!SAFE_GREP_TYPES.has(ti.type.trim().toLowerCase())) return `Grep type "${ti.type}" is not on the advisor list`;
    if (typeof ti.glob === 'string' && SECRET_WORDS.test(ti.glob)) return 'that Grep glob targets secret-like files';
    return scanReason(root, cwd, typeMatcher(ti.type));
  }
  if (typeof ti.glob === 'string' && ti.glob.trim() !== '') {
    if (SECRET_WORDS.test(ti.glob)) return 'that Grep glob targets secret-like files';
    const exts = globExtensions(ti.glob);
    if (!exts || !exts.every((e) => SAFE_EXTENSIONS.has(e))) {
      return 'Grep over a folder must be limited to text or code files, e.g. glob "**/*.md" or type "ts"';
    }
    return scanReason(root, cwd, nameMatcher(ti.glob));
  }
  return 'Grep over a folder must be limited with glob (e.g. "**/*.md") or type (e.g. "ts")';
}

// Returns { block: false } or { block: true, reason }.
function decide(payload, opts = {}) {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    return { block: true, reason: 'the hook payload was not a JSON object' };
  }
  const toolName = payload.tool_name;
  if (typeof toolName !== 'string' || toolName.trim() === '') {
    return { block: true, reason: 'the hook payload had no tool_name' };
  }
  const ti = payload.tool_input;
  if (ti !== undefined && (ti === null || typeof ti !== 'object' || Array.isArray(ti))) {
    return { block: true, reason: 'tool_input was not an object' };
  }
  const input = ti || {};
  const cwd = payload.cwd;

  const hasAgentId = typeof payload.agent_id === 'string' && payload.agent_id.trim() !== '';
  const hasAgentType = typeof payload.agent_type === 'string' && payload.agent_type.trim() !== '';
  const advisor = opts.advisor === true || isAdvisorType(payload.agent_type);
  // A subagent that Claude Code identifies by id but not by type cannot be
  // shown not to be an advisor, so it gets advisor limits (fail closed).
  const unidentified = !advisor && hasAgentId && !hasAgentType;

  if (!advisor && !unidentified) {
    if (isPluginAdvisorSpawn(toolName, input)) {
      return {
        block: true,
        reason: `plugin advisor "${input.subagent_type}" has Write and Bash; use the read-only moveloop-*-advisor agents (e.g. moveloop-cfo-advisor)`,
      };
    }
    return { block: false };
  }

  const r = checkAdvisorCall(toolName, input, cwd);
  if (!r) return { block: false };
  return {
    block: true,
    reason: unidentified ? `${r} (this subagent did not report agent_type, so advisor limits apply)` : r,
  };
}

function main() {
  const opts = { advisor: process.argv.includes('--advisor') };
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => (raw += c));
  process.stdin.on('end', () => {
    let result;
    try {
      result = decide(JSON.parse(raw), opts);
    } catch (e) {
      result = { block: true, reason: `the advisor guard could not read the tool call (${e.message})` };
    }
    if (result.block) {
      process.stderr.write(
        `Blocked by the MoveLoop advisor guard: ${result.reason}. See docs/agents/advisor-guard.md.\n`,
      );
      process.exit(2);
    }
    process.exit(0);
  });
}

if (require.main === module) {
  try {
    main();
  } catch (e) {
    process.stderr.write(`Blocked by the MoveLoop advisor guard: internal error (${e.message}).\n`);
    process.exit(2);
  }
}

module.exports = { decide, isAdvisorType, isPluginAdvisorSpawn, isSecretName, nameMatcher, secretReason, normalise, _setMaxScanEntriesForTests, _setScanFsForTests };
