# Safety hooks

A local Claude Code hook on the founder's machine blocks the destructive Git
commands that `AGENTS.md` §3 forbids, plus PR merges. It is a backstop. The
rules in `AGENTS.md` and `docs/AI_ENGINEERING_CONSTITUTION.md` still apply in
full, including to anything the hook cannot see.

## What it blocks

| Command | Blocked forms |
|---|---|
| `git push` | `--force`, `--force-with-lease`, `--force-if-includes`, `-f`, `--mirror`, `--all`, `--delete`, `-d`, `--prune`; a `+refspec`; a `:branch` deletion; any push whose target is `main` or `staging-test` |
| `git reset` | every form |
| `git clean` | every form, including `-n` |
| `git restore` | every form |
| `git stash` | everything except `git stash list` and `git stash show` |
| `git checkout` | `--`, `.`, `-f`, `--force`, `-B`, `--ours`, `--theirs`, `-p` |
| `git switch` | `--discard-changes`, `-f`, `--force`, `-C` |
| `git branch` | `-D`, `--delete --force`, `-M`, `-C` |
| `git worktree` | `remove`, `prune`, `move` |
| `gh pr merge` | every form, and `gh api` calls to a `/merge` endpoint |

Git global options (`-C <path>`, `-c <key=value>`, `--git-dir`, …) are skipped
before the subcommand is read, and `git -c alias.*` is blocked. Compound
commands (`;`, `&&`, `||`, `|`, `&`, new lines, `$( )`, backticks, brackets) are
split and each part is checked. Text inside quotes is checked as a command too,
so `bash -c "git reset --hard"` is blocked. So is a commit message given with
`-m` that mentions a blocked command: write the message to a file and use
`git commit -F <file>` instead.

## What it does not do

- It is not a sandbox. A command assembled at run time (a variable, a shell
  alias, a script file, a Git alias defined in config) is not seen.
- `git checkout <path>` without `--` cannot be told apart from switching branch
  and is not blocked.
- It does not check file tools (Write, Edit), MCP tools other than the terminal,
  or database access. Production database access is excluded separately
  (constitution §6.1): the user settings deny the `moveloop-production-db` MCP
  server by name (`deniedMcpServers`) in every project, and no other Production
  route may be configured for agents.
- It does not ask for approval. A blocked command is not run. If the founder
  wants one run, the founder runs it.

## How it works

- Script: `scripts/agent/guard-destructive-git.cjs` (reviewed copy in this
  repo). Tests: `scripts/agent/guard-destructive-git.test.cjs`, run with
  `node --test scripts/agent/guard-destructive-git.test.cjs`.
- Installed copy: `%USERPROFILE%\.claude\hooks\guard-destructive-git.cjs`. It
  must be byte-identical to the repo copy; compare SHA-256 hashes after any
  change.
- Registration: a `PreToolUse` hook in `%USERPROFILE%\.claude\settings.json`
  with matcher `Bash|PowerShell|mcp__terminal__run_in_terminal`, command
  `node "C:/Users/<user>/.claude/hooks/guard-destructive-git.cjs"`, a 15-second
  timeout and `"onFailure": "block"`.
- The hook reads the tool call as JSON on stdin and checks
  `tool_input.command`. To block it exits with code 2 and writes the reason to
  stderr; Claude Code then skips the command and shows the reason. An unreadable
  payload, a crash or a timeout also blocks (fail closed).
- User scope means it covers every project and worktree on the machine, including
  scheduled tasks, but not cloud sessions.

## Changing it

Change the repo copy and its tests in a PR, get founder approval, then copy the
merged file over the installed copy and compare hashes. To switch it off
temporarily, the founder removes the `PreToolUse` entry from
`%USERPROFILE%\.claude\settings.json`; agents must not edit or bypass it.
