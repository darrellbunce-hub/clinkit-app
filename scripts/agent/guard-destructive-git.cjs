#!/usr/bin/env node
// Claude Code PreToolUse hook: blocks destructive Git commands and PR merges.
//
// Installed at user scope (see docs/agents/safety-hooks.md). It reads the hook
// payload as JSON on stdin and checks tool_input.command for the Bash,
// PowerShell and terminal tools. A blocked command exits with code 2 and a
// reason on stderr, which Claude Code shows to the agent instead of running it.
//
// It is a backstop for the rules in AGENTS.md section 3, not a sandbox: a
// command built at run time (variables, aliases, scripts) is not seen. It
// fails closed: text inside quotes is checked as if it were a command too, and
// an unreadable payload is blocked.
'use strict';

const PROTECTED_BRANCHES = new Set(['main', 'staging-test']);
const MAX_DEPTH = 4;

// Git global options that take their value as the next token.
const GIT_GLOBAL_WITH_VALUE = new Set([
  '-c', '-C', '--git-dir', '--work-tree', '--namespace', '--config-env',
  '--super-prefix', '--exec-path', '--list-cmds', '--attr-source',
]);

const SEPARATORS = new Set([';', '|', '&', '\n', '\r', '(', ')', '{', '}', '<', '>']);

// Splits a command line into segments of tokens. Quotes are removed from the
// token value; the text that was inside quotes is also returned so it can be
// checked on its own. Backticks are dropped (a PowerShell escape, or a Bash
// command substitution whose text is then checked inline).
// Joins shell line continuations so a command split over lines is checked as
// one command: Bash "\" + newline and PowerShell "`" + newline. Trailing
// spaces or tabs before the newline are tolerated too (fail closed: the shells
// would not treat those as continuations, but joining can only add checks).
function joinContinuations(command) {
  return command.replace(/[\\`][ \t]*\r?\n/g, ' ');
}

function tokenize(rawCommand) {
  const command = joinContinuations(rawCommand);
  const segments = [];
  const quoted = [];
  let tokens = [];
  let current = null;

  const endToken = () => {
    if (current !== null) tokens.push(current);
    current = null;
  };
  const endSegment = () => {
    endToken();
    if (tokens.length) segments.push(tokens);
    tokens = [];
  };

  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (ch === "'" || ch === '"') {
      const close = command.indexOf(ch, i + 1);
      const end = close === -1 ? command.length : close;
      let inner = command.slice(i + 1, end);
      if (ch === '"') inner = inner.replace(/\\"/g, '"').replace(/`/g, '');
      quoted.push(inner);
      current = (current ?? '') + inner;
      i = end;
    } else if (ch === '`') {
      continue;
    } else if (/\s/.test(ch) && ch !== '\n' && ch !== '\r') {
      endToken();
    } else if (SEPARATORS.has(ch)) {
      endSegment();
    } else {
      current = (current ?? '') + ch;
    }
  }
  endSegment();
  return { segments, quoted };
}

function commandName(token) {
  const base = token.replace(/\\/g, '/').split('/').pop().toLowerCase();
  return base.replace(/\.(exe|cmd|bat)$/, '');
}

function isShortCluster(arg) {
  return /^-[A-Za-z]+$/.test(arg);
}

function refName(ref) {
  return ref.replace(/^\+/, '').replace(/^refs\/heads\//, '');
}

const EXPLICIT_PUSH_HINT =
  'use --no-follow-tags, name the remote and an explicit source:destination refspec, e.g. ' +
  '"git push --no-follow-tags origin HEAD:refs/heads/<your-branch>"';

// Only pushes whose destinations are all visible in the command are allowed:
// an explicit remote and one or more "source:destination" refspecs whose
// destination is a plain branch or tag that is not protected. Anything Git
// would resolve from config (push.default, upstream, remote.*.push) or from
// the current branch is blocked, because it could land on a protected branch.
// Extra tag updates are excluded too: --tags and --follow-tags are blocked,
// and --no-follow-tags is required because push.followTags=true in config
// would otherwise add tags the command does not name.
function checkPush(args) {
  const positional = [];
  let noFollowTags = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--tags') return `git push --tags is blocked; ${EXPLICIT_PUSH_HINT}`;
    if (a === '--follow-tags') return `git push --follow-tags is blocked; ${EXPLICIT_PUSH_HINT}`;
    if (a === '--no-follow-tags') { noFollowTags = true; continue; }
    if (a.startsWith('--force')) return 'git push --force (any form) is blocked';
    if (a === '--mirror' || a === '--all' || a === '--branches') return `git push ${a} is blocked`;
    if (a === '--delete' || a === '--prune') return `git push ${a} is blocked`;
    if (a === '--repo' || a.startsWith('--repo=')) return `git push --repo is blocked; ${EXPLICIT_PUSH_HINT}`;
    if (isShortCluster(a) && /[fd]/.test(a.slice(1))) return `git push ${a} (force or delete) is blocked`;
    if (['-o', '--push-option', '--receive-pack', '--exec'].includes(a)) { i++; continue; }
    if (a === '--') continue;
    if (a.startsWith('-')) continue;
    positional.push(a);
  }
  if (positional.length === 0) return `git push without a remote and refspec is blocked; ${EXPLICIT_PUSH_HINT}`;
  if (positional.length === 1) return `git push without a refspec is blocked; ${EXPLICIT_PUSH_HINT}`;
  for (const spec of positional.slice(1)) {
    if (spec.startsWith('+')) return `git push with a forced refspec (${spec}) is blocked`;
    if (spec.startsWith(':')) return `git push deleting a remote branch (${spec}) is blocked`;
    if (spec.includes('*')) return `git push with a wildcard refspec (${spec}) is blocked`;
    const colon = spec.indexOf(':');
    if (colon <= 0 || colon !== spec.lastIndexOf(':') || colon === spec.length - 1) {
      return `git push refspec "${spec}" does not name an explicit destination; ${EXPLICIT_PUSH_HINT}`;
    }
    const rawDst = spec.slice(colon + 1);
    if (rawDst.startsWith('refs/') && !/^refs\/(heads|tags)\/./.test(rawDst)) {
      return `git push to ${rawDst} is blocked; only refs/heads/ and refs/tags/ destinations are allowed`;
    }
    const dst = refName(rawDst).replace(/^refs\/tags\//, '');
    if (dst.toUpperCase() === 'HEAD' || dst.startsWith('@')) {
      return `git push refspec "${spec}" does not name an explicit destination; ${EXPLICIT_PUSH_HINT}`;
    }
    if (PROTECTED_BRANCHES.has(dst.toLowerCase())) return `git push to ${dst} is blocked; open a PR instead`;
  }
  if (!noFollowTags) {
    return `git push without --no-follow-tags is blocked (push.followTags could add tags); ${EXPLICIT_PUSH_HINT}`;
  }
  return null;
}

function checkGit(args) {
  let i = 0;
  while (i < args.length && args[i].startsWith('-')) {
    const opt = args[i];
    if (opt === '-c' && /^alias\./i.test(args[i + 1] ?? '')) return 'git -c alias.* is blocked';
    if (GIT_GLOBAL_WITH_VALUE.has(opt)) i += 2; else i += 1;
  }
  const sub = (args[i] ?? '').toLowerCase();
  const rest = args.slice(i + 1);
  const has = (...flags) => rest.some((a) => flags.includes(a));

  switch (sub) {
    case 'push':
      return checkPush(rest);
    case 'reset':
      return 'git reset is blocked';
    case 'clean':
      return 'git clean is blocked';
    case 'restore':
      return 'git restore is blocked';
    case 'stash': {
      const action = (rest.find((a) => !a.startsWith('-')) ?? '').toLowerCase();
      if (action === 'list' || action === 'show') return null;
      return 'git stash is blocked (only "git stash list" and "git stash show" are allowed); use a WIP commit';
    }
    case 'checkout':
      if (has('--', '.', '-f', '--force', '-B', '--ours', '--theirs', '-p', '--patch')) {
        return 'git checkout that can discard work (--, ., -f, --force, -B, --ours, --theirs, -p) is blocked';
      }
      if (rest.some((a) => isShortCluster(a) && /[fB]/.test(a.slice(1)))) {
        return 'git checkout with -f or -B is blocked';
      }
      return null;
    case 'switch':
      if (has('--discard-changes', '-f', '--force', '-C', '--force-create')) {
        return 'git switch that can discard work (--discard-changes, -f, -C) is blocked';
      }
      if (rest.some((a) => isShortCluster(a) && /[fC]/.test(a.slice(1)))) {
        return 'git switch with -f or -C is blocked';
      }
      return null;
    case 'branch': {
      const forced = has('--force') || rest.some((a) => isShortCluster(a) && a.includes('f'));
      const deletes = has('--delete') || rest.some((a) => isShortCluster(a) && a.includes('d'));
      if (rest.some((a) => isShortCluster(a) && /[DMC]/.test(a))) return 'git branch -D/-M/-C is blocked';
      if (deletes && forced) return 'git branch --delete --force is blocked';
      return null;
    }
    case 'worktree': {
      const action = (rest.find((a) => !a.startsWith('-')) ?? '').toLowerCase();
      if (['remove', 'prune', 'move'].includes(action)) return `git worktree ${action} is blocked`;
      return null;
    }
    default:
      return null;
  }
}

function checkGh(args) {
  const words = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-R' || a === '--repo') { i++; continue; }
    if (a.startsWith('-')) continue;
    words.push(a.toLowerCase());
  }
  if (words[0] === 'pr' && words[1] === 'merge') return 'gh pr merge is blocked; merging needs founder approval';
  if (words[0] === 'api' && args.some((a) => /\/merge(\b|$)/i.test(a))) return 'gh api merge calls are blocked';
  return null;
}

function analyze(command, depth = 0) {
  if (typeof command !== 'string' || command.length === 0) return null;
  if (depth > MAX_DEPTH) return 'command is nested too deeply to check';
  const { segments, quoted } = tokenize(command);
  for (const tokens of segments) {
    for (let t = 0; t < tokens.length; t++) {
      const name = commandName(tokens[t]);
      let reason = null;
      if (name === 'git') reason = checkGit(tokens.slice(t + 1));
      else if (name === 'gh') reason = checkGh(tokens.slice(t + 1));
      if (reason) return reason;
    }
  }
  for (const text of quoted) {
    const reason = analyze(text, depth + 1);
    if (reason) return `${reason} (found inside quoted text)`;
  }
  return null;
}

// The hook is registered only for shell and terminal tools, which always send
// tool_input.command as a non-empty string. Anything else is unexpected and
// blocked (fail closed) rather than treated as an empty, harmless command.
function extractCommand(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('payload is not a JSON object');
  }
  const input = payload.tool_input;
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('tool_input is missing');
  }
  if (!Object.prototype.hasOwnProperty.call(input, 'command')) {
    throw new Error('tool_input.command is missing');
  }
  const value = input.command;
  if (typeof value !== 'string') throw new Error('tool_input.command is not a string');
  if (value.trim() === '') throw new Error('tool_input.command is empty');
  return value;
}

function main() {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => { raw += chunk; });
  process.stdin.on('end', () => {
    let reason;
    try {
      reason = analyze(extractCommand(JSON.parse(raw)));
    } catch (err) {
      reason = `safety hook could not read the tool call (${err && err.message})`;
    }
    if (reason) {
      process.stderr.write(
        `Blocked by the MoveLoop safety hook: ${reason}. ` +
        'See docs/agents/safety-hooks.md. Ask the founder if this is really needed.\n',
      );
      process.exit(2);
    }
    process.exit(0);
  });
}

module.exports = { analyze, tokenize, extractCommand, joinContinuations };

if (require.main === module) main();
