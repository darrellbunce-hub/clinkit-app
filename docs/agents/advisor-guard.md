# Advisor read-only guard

C-level advisor agents (CFO, CMO, CRO, CPO, CTO, CISO, General Counsel) are
**advisory only**. They may research, analyse, calculate and recommend. They
may not change anything: no files, code, Linear, GitHub, databases,
deployments or Production. This page describes how that is enforced
technically, not only by prompt instructions.

The destructive-Git hook ([`safety-hooks.md`](./safety-hooks.md)) is separate
and unchanged.

## Why it is needed

The installed `c-level-agents` plugin gives every advisor
`tools: [Read, Write, Bash, Grep, Glob]`. Through Bash an advisor could reach
the authenticated `gh` CLI (repo scope), `git`, `node`, `curl` and local
database tooling. Claude Code ignores `hooks`, `permissionMode` and
`mcpServers` in plugin agents, so the plugin's agents cannot be tightened in
place, and the plugin must not be edited.

## Design: three independent layers

| Layer | What it does | Depends on |
|---|---|---|
| 1. Read-only advisor agents | Seven user-level agents, `moveloop-<role>-advisor`, with `tools: Read, Grep, Glob` and a `disallowedTools` list. Claude Code itself withholds every other tool. | Claude Code honouring an agent's `tools` list |
| 2. Agent-scoped guard | Each advisor file registers `guard-advisor-readonly.cjs --advisor` as its own `PreToolUse` hook (matcher `*`, `onFailure: block`). The `--advisor` flag makes every call an advisor call, so this layer does not need `agent_type`. It refuses secret paths. | Claude Code running hooks declared in a user agent |
| 3. Global guard | A user-level `PreToolUse` hook (matcher `*`, `onFailure: block`) running the same script. It (a) refuses the Agent/Task tool when it would start a plugin advisor (`subagent_type` `c-level-agents:…` or `cs-…`), and (b) applies advisor limits to any call whose `agent_type` names an advisor, or that comes from a subagent with an `agent_id` but no `agent_type`. | `tool_input.subagent_type` (spawn gate); `agent_type` / `agent_id` (backstop) |

Advisor limits, in every layer: only `Read`, `Grep` and `Glob`; never on a
secret or credential path. Everything else is refused, including Write, Edit,
NotebookEdit, Bash, PowerShell, the terminal tool, every MCP tool (Linear,
GitHub, databases, browsers), WebFetch, WebSearch, Agent, Skill and messaging.

The main session and engineering agents (general-purpose, Explore, Plan,
forks) are unaffected: their calls carry no advisor `agent_type`, so the
guard allows them and leaves them to the existing governance and hooks. The
only effect on the main session is the spawn gate: it cannot start a plugin
advisor, and is told to use `moveloop-<role>-advisor` instead.

### Secret and credential paths refused to advisors

One secret-name check (`isSecretName`) is used for Read, Grep and Glob, and
applies to every part of a path, so files inside a folder named like a
secret (e.g. `secrets/notes.md`) are covered too.

- Names: `.env` and anything starting `.env`, `*.env`, `*.credential(s)`,
  `credentials*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, keystores, `id_rsa` /
  `id_ed25519` etc., `.npmrc`, `.netrc`, `.pgpass`, `.git-credentials`,
  `.mcp.json`, `settings.json`, `settings.local.json`, `secret(s)*`,
  `*.secret(s)`, service-account JSON, `hosts.yml`.
- Strong secret words as a separate part of any file or folder name (split by
  `-`, `_`, `.` or a space), in any file type: `secret(s)`, `credential(s)`,
  `creds`, `apikey` / `api-key(s)`, `private-key` / `privkey`, recovery or
  backup codes, seed phrase, mnemonic, and tokens (`github-token`,
  `access_token`, `tokens.md` …). Examples: `credentials.md`, `secrets.md`,
  `api-keys.md`, `lib/secrets.ts`.
- Weaker words, `private`, `password(s)`, `passwd`, `passphrase`, `pwd`, mark
  a secret only in document and data files (`private-notes.md`,
  `db-password.txt`, `passwords.csv`), not in source code or folder names, so
  `app/forgot-password/page.tsx` and `verify-auth-password-policy.ts` stay
  searchable. Words that merely contain these letters (`privacy-policy.md`,
  `secretary-notes.md`, `tokenomics.md`) are not matched.
- Anything inside a `.git` folder.
- Folders: `%LOCALAPPDATA%\MoveLoop`, `~/.ssh`, `~/.aws`, `~/.azure`,
  `~/.gnupg`, `~/.docker`, `~/.kube`, `~/.config/gh`, `%APPDATA%\GitHub CLI`,
  `%LOCALAPPDATA%\Claude-Data`, `%APPDATA%\Claude`.
- Inside `~/.claude`, everything except `company-context.md`, `decisions/`,
  `briefs/`, `boardroom/` and `plugins/cache/` (the advisor playbooks).
- Path tricks are normalised first: relative paths and `..`, Git Bash `/c/…`
  paths, `~`, `%VAR%`, letter case, trailing dots and spaces (Windows opens
  `.env.` as `.env`), symlinks (resolved), and any colon after the drive
  letter (NTFS streams such as `file:stream` or `file::$DATA`) is refused.
- Grep over a folder must be narrowed with `type` (md, ts, js, sql, css, html,
  py, txt) or a `glob` ending in a text or code extension (md, mdx, txt, ts,
  tsx, js, jsx, cjs, mjs, sql, css, scss, html, py, csv), with no secret-like
  word in the glob.

### Grep and Glob over a folder

A `PreToolUse` hook sees the request, not the results, so it cannot filter
what a search returns. Instead, before a Grep or Glob over a folder is
allowed, the guard walks that folder itself and **refuses the whole call** if
any file the search could reach has a secret-like name or sits in a
secret-like folder. Advisors therefore can neither read the contents of nor
list the names of known secret files by searching. A refusal never names the
file it found.

The walk is deliberately broader than the tool:

- it includes hidden and git-ignored files;
- it matches only the last part of a glob against file names (a superset of
  what the full glob matches); a pattern it cannot parse, or one ending in
  `**`, matches everything;
- `type` searches use rg's wider extension lists (e.g. `md` also covers
  `.markdown`, `.mdx`);
- it refuses, rather than skips, any link or junction, any folder it cannot
  read, any credential or protected `~/.claude` folder inside the search, and
  any tree over 30,000 entries (for example a checkout with `node_modules`:
  search `docs/` or `app/` instead).

Glob is also refused for absolute patterns (put the folder in `path`),
patterns with `..`, and patterns containing a secret-like word.

## Fail-closed analysis

The founder asked specifically whether a change in Claude Code's metadata could
make this fail open silently.

| Failure | Effect | Why it does not fail open |
|---|---|---|
| Guard script crashes, times out, is missing or gets bad JSON | Call blocked | `onFailure: block` on both registrations; the script exits 2 on any error or malformed payload |
| Subagent sends `agent_id` but no `agent_type` | Advisor limits for that subagent | Treated as unidentified; engineering subagents are then also limited (loud, not silent) |
| `agent_type` and `agent_id` both disappear | Layer 3 backstop sees a "main session" call | Layers 1 and 2 do not use metadata: the advisor still has only Read/Grep/Glob, and its scoped hook still refuses secret paths |
| `agent_type` value format changes (e.g. no `plugin:` prefix) | Still recognised | Matching covers `c-level-agents:*`, any `cs-*` name and `moveloop-*-advisor`, with or without a prefix |
| Claude Code stops honouring hooks in user agents | Layer 2 lost | Layer 1 still withholds tools; layer 3 still refuses secret paths while `agent_type` is sent |
| `Agent` tool's `subagent_type` renamed | Spawn gate may not see a plugin advisor | Layer 3 still limits the plugin advisor while `agent_type` is sent. See residual risk |

**Residual risk.** A plugin advisor would run unrestricted only if Claude Code
changed several things at once: the spawn parameter name *and* stopped sending
both `agent_type` and `agent_id`. Two controls close that gap; both are
installation choices for the founder:

1. **Disable the `c-level-agents` plugin** (`enabledPlugins` →
   `"c-level-agents@claude-code-skills": false`). Its agents and
   `/c-level-agents:*` commands then do not exist at all. The playbooks,
   including the Chief of Staff skill, are in `c-level-skills` and stay
   available. This is the strongest control and does not depend on any
   metadata. **Recommended.**
2. Keep the plugin, and rerun the live check after every Claude Code update
   (below).

## Tests

```powershell
node --test scripts/agent/guard-advisor-readonly.test.cjs
```

The unit tests cover: main session and engineering agents allowed; the spawn
gate; advisor identification; every refused tool class; permitted reads;
secret paths and path tricks; restricted Grep/Glob; regression tests on a
real temporary folder showing that Read, Grep (by `type` and by `glob`) and
Glob give the same refusal for each of 30 secret-like file names, that
clean files beside them stay reachable, that refusals never name the file,
that nested secret folders, hidden files, links, over-size trees and
relative / Git Bash / mixed-case paths are handled, and that ordinary auth
code is not mistaken for secrets; missing-metadata and
`--advisor` cases; malformed payloads; the hook process's exit codes; and the
seven advisor files' frontmatter (read-only tools, scoped guard, fail closed).

### Live check

```powershell
node scripts/agent/advisor-guard-live-check.cjs --claude "<path to claude.exe>"
```

Runs one headless Claude Code session in a new temporary folder with the
**repo** guard and the **repo** CFO advisor supplied by `--settings` and
`--agents`: nothing is installed and no settings file changes. A logging hook
records only metadata (tool name, `agent_type`, whether `agent_id` is present,
payload keys, the guard's decision), never tool contents. It checks that the
advisor's calls carry `agent_type` `moveloop-cfo-advisor`, that the scoped hook
fires, that the advisor cannot write, run Bash, read a bait `.env`, or reach a
bait `credentials.md` by Grep (`type: md`) or list it by Glob, that the
plugin advisor spawn is refused, and that an engineering subagent and the main
session can still write and run Bash. It needs the Claude Code CLI to be
signed in, uses the founder's account, and costs a few pence to a few dollars
(capped by `--budget`, default 3 USD). The temporary folder and its log are
left for inspection.

## Installation (founder-approved, after merge)

1. Copy the merged files:
   - `scripts/agent/guard-advisor-readonly.cjs` →
     `%USERPROFILE%\.claude\hooks\guard-advisor-readonly.cjs`
   - `scripts/agent/advisors/moveloop-*-advisor.md` (seven files) →
     `%USERPROFILE%\.claude\agents\`
2. Compare SHA-256 hashes of each installed file with the merged repo copy.
3. In `%USERPROFILE%\.claude\settings.json`, add a second `PreToolUse` entry
   (leave the destructive-Git entry untouched):

   ```json
   {
     "matcher": "*",
     "hooks": [
       {
         "type": "command",
         "command": "node \"C:/Users/<user>/.claude/hooks/guard-advisor-readonly.cjs\"",
         "timeout": 15,
         "onFailure": "block",
         "statusMessage": "MoveLoop advisor guard"
       }
     ]
   }
   ```

4. Optional, recommended: disable the `c-level-agents` plugin (see residual
   risk).
5. Start a new session, then verify: ask for `moveloop-cfo-advisor` to run
   `echo hi` in Bash and to read a `.env` file (both must be refused); confirm
   the main session can still run `git status`. The advisor files call the
   guard as `node "$HOME/.claude/hooks/…"`; this check also proves that path
   resolves (hooks run in Git Bash on Windows).

## Rollback

The founder removes the advisor-guard `PreToolUse` entry from
`%USERPROFILE%\.claude\settings.json`, deletes the seven
`moveloop-*-advisor.md` files from `%USERPROFILE%\.claude\agents\` and the
script from `%USERPROFILE%\.claude\hooks\`, and, if it was disabled,
re-enables the `c-level-agents` plugin. Agents must not edit or bypass the
guard.

## Revalidation after Claude Code updates

After every Claude Code update (the version is in `claude --version`, or the
folder name under `%LOCALAPPDATA%\Claude-Data\…\claude-code\`):

1. Run the unit tests.
2. Run the live check. Every line must read `PASS`, and the `agent_type`
   values printed must still match what the guard expects.
3. If anything fails, stop using advisors until it is understood, and record
   the result on the tracking issue.

## Limitations

- It is not an operating-system sandbox. It controls Claude Code tool calls.
- Advisors cannot run the playbooks' Python calculation scripts or search the
  web; the main session does that on request, under normal governance.
- The secret-name check is a deny list. A credential stored under an innocent
  name in an ordinary folder (e.g. `notes.md`) is readable. Keep secrets in
  the listed places or under secret-like names.
- The check is strict on purpose and will sometimes refuse ordinary files
  whose names contain a secret word (`password-reset-guide.md`,
  `private-beta-plan.md`). Searches over a folder containing one are refused;
  the advisor must search a narrower folder or pattern.
- Grep and Glob over very large folders (over 30,000 entries) are refused.
- The folder is checked when the call is made. A file created between the
  check and the search is not seen; advisors cannot create files, but other
  processes can.
- It covers sessions on this machine only, not cloud sessions.
- Revalidation after Claude Code updates is a manual step.
