# Safety hooks

A local Claude Code hook on the founder's machine blocks the destructive Git
commands that `AGENTS.md` §3 forbids, plus PR merges. It is a backstop. The
rules in `AGENTS.md` and `docs/AI_ENGINEERING_CONSTITUTION.md` still apply in
full, including to anything the hook cannot see.

## What it blocks

| Command | Blocked forms |
|---|---|
| `git push` | `--force`, `--force-with-lease`, `--force-if-includes`, `-f`, `--mirror`, `--all`, `--delete`, `-d`, `--prune`, `--repo`, `--tags`, `--follow-tags`; a `+refspec`; a `:branch` deletion; a wildcard refspec; any push whose destination is `main` or `staging-test`; **any push whose destination is not written out, or without `--no-follow-tags`** (see below) |
| `git reset` | every form |
| `git clean` | every form, including `-n` |
| `git restore` | every form |
| `git stash` | everything except `git stash list` and `git stash show` |
| `git checkout` | `--`, `.`, `-f`, `--force`, `-B`, `--ours`, `--theirs`, `-p` |
| `git switch` | `--discard-changes`, `-f`, `--force`, `-C` |
| `git branch` | `-D`, `--delete --force`, `-M`, `-C` |
| `git worktree` | `remove`, `prune`, `move` |
| `gh pr merge` | every form, and `gh api` calls to a `/merge` endpoint |

### Pushes must name their destination

A push is allowed only when all of these hold:

- the remote and every destination are written in the command, as
  `source:destination` refspecs whose destination is a branch or tag other than
  `main` or `staging-test`;
- `--no-follow-tags` is given;
- `--tags` and `--follow-tags` are not given (anywhere, even before
  `--no-follow-tags`).

```
git push --no-follow-tags origin HEAD:refs/heads/<your-branch>
git push --no-follow-tags -u origin HEAD:refs/heads/<your-branch>
```

`--tags` pushes every tag and `--follow-tags` adds annotated tags, on top of the
named refspecs. `push.followTags=true` in Git config turns on `--follow-tags`
for every push without it appearing in the command; `--no-follow-tags` on the
command line overrides that setting, so it is required.

`git push`, `git push origin`, `git push origin HEAD` and
`git push origin <branch>` are blocked, because Git then picks the destination
from `push.default`, the upstream or the current branch, which the hook cannot
see and which could be a protected branch. Destinations of `HEAD`, `@{…}` or
`refs/` outside `refs/heads/` and `refs/tags/` are blocked for the same reason.
Branch names are compared without regard to case.

### Parsing

Git global options (`-C <path>`, `-c <key=value>`, `--git-dir`, …) are skipped
before the subcommand is read, and `git -c alias.*` is blocked. Line
continuations are joined first: Bash `\` and PowerShell `` ` `` at the end of a
line (also with trailing spaces), so `git \` followed by `reset --hard` on the
next line is checked as `git reset --hard`. Compound commands (`;`, `&&`, `||`,
`|`, `&`, new lines, `$( )`, backticks, brackets) are then split and each part is
checked. Text inside quotes is checked as a command too,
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
- Installed copy: `%USERPROFILE%\.claude\hooks\guard-destructive-git.cjs`. Once
  a change is merged and the founder approves the update, it must be
  byte-identical to the merged repo copy; compare SHA-256 hashes. Until then
  the installed copy stays at the last approved version.
- Registration: a `PreToolUse` hook in `%USERPROFILE%\.claude\settings.json`
  with matcher `Bash|PowerShell|mcp__terminal__run_in_terminal`, command
  `node "C:/Users/<user>/.claude/hooks/guard-destructive-git.cjs"`, a 15-second
  timeout and `"onFailure": "block"`.
- The hook reads the tool call as JSON on stdin and checks
  `tool_input.command`. To block it exits with code 2 and writes the reason to
  stderr; Claude Code then skips the command and shows the reason. It also
  blocks (fails closed) when the payload is not valid JSON, when `tool_input` or
  `tool_input.command` is missing, when the command is not a string or is
  empty, and when the hook crashes or times out.
- User scope means it covers every project and worktree on the machine, including
  scheduled tasks, but not cloud sessions.

## Changing it

Change the repo copy and its tests in a PR, get founder approval, then copy the
merged file over the installed copy and compare hashes. To switch it off
temporarily, the founder removes the `PreToolUse` entry from
`%USERPROFILE%\.claude\settings.json`; agents must not edit or bypass it.
