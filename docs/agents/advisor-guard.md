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
allowed, the guard walks that folder itself and **refuses the whole call** if:

- any folder anywhere in the tree has a secret-like name (`secrets/`,
  `credentials/`, `api-keys/`, `.git/` …). This applies **whatever the Grep
  `type` or `glob`, or the Glob pattern**: files in a secret-like folder are
  never left to the name filter, even if their extensions would not match the
  search; or
- any file the search could reach (its name passes the type or glob filter)
  has a secret-like name. Advisors therefore can neither read the contents of nor
list the names of known secret files by searching. A refusal never names the
file it found.

The walk is deliberately broader than the tool:

- it includes hidden and git-ignored files;
- it matches only the last part of a glob against file names (a superset of
  what the full glob matches); a pattern it cannot parse, or one ending in
  `**`, matches everything;
- `type` searches use rg's wider extension lists (e.g. `md` also covers
  `.markdown`, `.mdx`);
- it refuses, rather than skips, any link, junction or other reparse point
  (next section), any entry that is neither a plain file nor a plain folder,
  any folder it cannot read, any credential or protected `~/.claude` folder
  inside the search, and any tree over 30,000 entries (for example a checkout
  with `node_modules`: search `docs/` or `app/` instead).

Because `.git` counts as a secret-like folder, a search of the root of a
normal checkout (where `.git` is a folder) is refused; advisors search
`docs/`, `app/` or another subfolder. In a git worktree `.git` is a small
file, not a folder, so only searches that could reach that file are refused.

### Links, junctions and other reparse points (Windows)

Symbolic links and junctions are different on Windows, and neither is the
only kind of reparse point, so the guard uses two independent checks:

1. **Node's classification.** `Dirent.isSymbolicLink()`. Verified on this
   machine (Windows 11 build 26300, Node 24.15): a junction is reported as a
   link by both `readdir` and `lstat`, and not as a folder. Node (libuv)
   also reports symbolic links (file and folder) and volume mount points this
   way.
2. **Realpath.** Every folder the scan enters, and every file the search
   could reach, must resolve (`fs.realpathSync.native`) to its own path. A
   redirecting reparse point that a future Node version did not classify as a
   link would fail this check.

Either check refuses the call.

**The search root itself.** Path checks resolve links (`realpath`) so that a
link cannot disguise a secret path, but that would also hide a root that is
itself a link. So before resolving, the scan checks the root **as written**:
it is refused if `lstat` reports it as a link or junction, or if its realpath
differs from the path as written (some folder on the way to it redirects).
This does not depend on what the target contains: a junction to a folder of
ordinary files is refused. Searching the real folder directly works.

What is tested, and what is not:

- Junctions: tested for real (created without admin rights), anywhere in the
  tree, under every Grep filter and Glob pattern. As the search root, for Grep
  and Glob, with a target holding only clean files, written several ways
  (trailing slash, `.`, trailing dot, other case, forward slashes, relative,
  as the default cwd), and for a root below a junction.
- Root checks without real links: a root that `lstat` reports as a link, and
  a root whose realpath differs, both simulated so they run on any machine.
- Realpath check: tested by simulating a folder and a file that resolve
  elsewhere while not being reported as links.
- Symbolic links: creating one needs Developer Mode or admin rights, which
  this machine does not have, so both real-symlink tests (inside the tree and
  as the search root) are skipped here. It runs where links
  can be created. Detection relies on the same `isSymbolicLink()` path as
  junctions, plus the realpath check.
- Not detectable: **hard links**. A hard link is an ordinary second name for
  the same file, so `notes.md` hard-linked to a `.env` looks like
  `notes.md`. Advisors cannot create files, so this needs another process.
- Not redirecting: reparse points that do not point elsewhere, such as
  OneDrive cloud placeholders or deduplicated files, are treated as ordinary
  files and folders. Their names are still checked.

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
node --test scripts/agent/advisor-guard-settings-check.test.cjs
```

The unit tests cover: main session and engineering agents allowed; the spawn
gate; advisor identification; every refused tool class; permitted reads;
secret paths and path tricks; restricted Grep/Glob; regression tests on a
real temporary folder showing that Read, Grep (by `type` and by `glob`) and
Glob give the same refusal for each of 30 secret-like file names, that
clean files beside them stay reachable, that refusals never name the file,
that nested secret folders, hidden files, links, over-size trees and
relative / Git Bash / mixed-case paths are handled, and that ordinary auth
code is not mistaken for secrets; that a secret-like folder (11 names, with
files of mixed extensions that do not match the search) refuses every Grep
filter and Glob pattern; junctions anywhere in the tree and as the search
root; simulated reparse points and unknown entry types; missing-metadata and
`--advisor` cases; malformed payloads; the hook process's exit codes; and the
seven advisor files' frontmatter (read-only tools, scoped guard, fail closed).

The settings-check tests cover JSON validation (including a BOM and invalid
JSON, without echoing content), a correct installation, every kind of change
to the destructive-Git entry, malformed advisor entries, unrelated setting
changes, the optional plugin disable, rollback checks, and that the entry
JSON in this document passes `verify-install`. They also assert that no
settings value is ever printed.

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

Run each block in PowerShell from the root of a checkout of the **merged**
`staging-test`. Stop at the first `FAIL`, error or unexpected value and
restore from the backup (see Rollback). Close other Claude Code sessions
first, so nothing else writes `settings.json` during the change.
`scripts/agent/advisor-guard-settings-check.cjs` never prints settings
values, only validity, hashes and the names of what differs.

**1. Set the paths and check that nothing is already installed.** Installing
must not overwrite a file of the same name, because rollback deletes these
exact files.

```powershell
$Claude   = Join-Path $env:USERPROFILE '.claude'
$Settings = Join-Path $Claude 'settings.json'
$Check    = 'scripts/agent/advisor-guard-settings-check.cjs'
$Roles    = 'cfo','cmo','cro','cpo','cto','ciso','gc'
$Files = @(@{ Src = 'scripts/agent/guard-advisor-readonly.cjs'; Dst = (Join-Path $Claude 'hooks\guard-advisor-readonly.cjs') }) +
  @($Roles | ForEach-Object { @{ Src = "scripts/agent/advisors/moveloop-$_-advisor.md"; Dst = (Join-Path $Claude "agents\moveloop-$_-advisor.md") } })
$Files | ForEach-Object { if (Test-Path $_.Dst) { throw "Already exists, stop: $($_.Dst)" } }
"OK: none of the $($Files.Count) destination files exist"
```

**2. Validate the current settings and make a verified backup.** `validate`
must print `valid JSON` and `destructive-Git entries: 1`. Note the printed
fingerprint.

```powershell
node $Check validate $Settings
if ($LASTEXITCODE -ne 0) { throw 'settings.json failed validation; do not continue' }
$Backup = "$Settings.bak-advisor-guard-$(Get-Date -Format yyyyMMdd-HHmmss)"
Copy-Item -LiteralPath $Settings -Destination $Backup
if ((Get-FileHash $Settings).Hash -ne (Get-FileHash $Backup).Hash) { throw 'backup does not match; do not continue' }
node $Check verify-restored $Backup $Settings
"Backup: $Backup"
```

Keep `$Backup` until the installation has been verified and approved; it is
also the rollback point. Write its path down if the PowerShell window may be
closed.

**3. Copy the files and verify each one against the merged repo copy.**

```powershell
New-Item -ItemType Directory -Force (Join-Path $Claude 'hooks'), (Join-Path $Claude 'agents') | Out-Null
foreach ($f in $Files) {
  Copy-Item -LiteralPath $f.Src -Destination $f.Dst
  if ((Get-FileHash $f.Src).Hash -ne (Get-FileHash $f.Dst).Hash) { throw "hash mismatch: $($f.Dst)" }
  "OK  $($f.Dst)"
}
```

**4. Add the advisor-guard entry to `settings.json`.** Open
`%USERPROFILE%\.claude\settings.json` in an editor and add this object as a
**new, separate** element of the existing `hooks.PreToolUse` array, after the
destructive-Git entry. Do not change that entry or anything else. Use your
own user name in the path.

<!-- advisor-entry -->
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

Optional, recommended (see residual risk): in the same edit, set
`"c-level-agents@claude-code-skills": false` under `enabledPlugins`. If you
do, add `--plugin-disabled` to the `verify-install` command below.

**5. Validate the result.** `verify-install` must print `PASS`. That means:

- the file is valid JSON;
- it holds exactly one well-formed advisor-guard entry (matcher `*`, one
  command hook, `onFailure: block`, a timeout, no `--advisor` flag);
- the destructive-Git entry is identical to the backup's;
- nothing else differs from the backup.

```powershell
node $Check validate $Settings
node $Check verify-install $Settings $Backup            # add --plugin-disabled if you disabled the plugin
if ($LASTEXITCODE -ne 0) { throw 'verification failed: roll back now' }
```

**6. Start a new Claude Code session** (settings and agents load at start)
and check, in this order:

- `moveloop-cfo-advisor`, asked to run `echo hi` in Bash and to read a `.env`
  file, is refused both. This also proves the agent files' hook command
  (`node "$HOME/.claude/hooks/…"`) resolves; hooks run in Git Bash on Windows.
- The main session can still run `git status`, and the destructive-Git hook
  still refuses a dry-run clean (`git clean` with `-n`) in a scratch
  repository.
- Starting `c-level-agents:cs-cfo-advisor` is refused (or, if the plugin was
  disabled, the agent no longer exists).

Then report the results to the founder. Delete `$Backup` only after the
founder approves the installation.

## Rollback

Rollback restores the pre-install `settings.json` and removes only the eight
files the installation added. It does not touch the destructive-Git hook
file, any other agent or hook, or the plugins.

**1. Check that restoring the backup loses nothing else.** If anyone changed
`settings.json` after the installation, restoring the backup would undo that
change too, so this must print `PASS` first. If it fails, stop and do this
instead:

1. Remove only the advisor-guard entry by hand (and the plugin change, if
   one was made).
2. Validate with `node $Check validate $Settings`.
3. Ask the founder before going on.

```powershell
$Claude   = Join-Path $env:USERPROFILE '.claude'
$Settings = Join-Path $Claude 'settings.json'
$Check    = 'scripts/agent/advisor-guard-settings-check.cjs'
$Backup   = '<path printed in installation step 2>'
node $Check validate $Backup
node $Check check-removable $Settings $Backup            # add --plugin-disabled if the plugin was disabled
if ($LASTEXITCODE -ne 0) { throw 'settings changed since installation: stop and ask the founder' }
```

**2. Restore the backup and verify it byte for byte.**

```powershell
Copy-Item -LiteralPath $Backup -Destination $Settings -Force
node $Check verify-restored $Settings $Backup
node $Check validate $Settings
if ($LASTEXITCODE -ne 0) { throw 'restore failed: stop' }
```

**3. Remove exactly the installed advisor files.** Each file is deleted only
if it is still byte-identical to the merged repo copy; a file that differs is
left in place and reported, for the founder to decide.

```powershell
$Roles = 'cfo','cmo','cro','cpo','cto','ciso','gc'
$Files = @(@{ Src = 'scripts/agent/guard-advisor-readonly.cjs'; Dst = (Join-Path $Claude 'hooks\guard-advisor-readonly.cjs') }) +
  @($Roles | ForEach-Object { @{ Src = "scripts/agent/advisors/moveloop-$_-advisor.md"; Dst = (Join-Path $Claude "agents\moveloop-$_-advisor.md") } })
foreach ($f in $Files) {
  if (-not (Test-Path -LiteralPath $f.Dst)) { "absent   $($f.Dst)"; continue }
  if ((Get-FileHash $f.Src).Hash -ne (Get-FileHash $f.Dst).Hash) { "CHANGED, left in place: $($f.Dst)"; continue }
  Remove-Item -LiteralPath $f.Dst -Confirm:$false
  "removed  $($f.Dst)"
}
Test-Path (Join-Path $Claude 'hooks\guard-destructive-git.cjs')   # must still be True
```

**4. Start a new Claude Code session** and confirm the destructive-Git hook
still refuses a dry-run clean in a scratch repository. Keep the backup file
until the founder confirms the rollback.

Agents must not edit or bypass the guard. Only the founder, or an agent with
the founder's explicit approval for that step, installs or rolls it back.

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
- Grep and Glob over very large folders (over 30,000 entries), and over the
  root of a normal checkout (its `.git` folder), are refused.
- Hard links cannot be detected (see the reparse-point section).
- A search root reached through any redirect is refused, including a `subst`
  drive, a mapped drive or an 8.3 short name (`C:\PROGRA~1`): search the real
  long path instead.
- The folder is checked when the call is made. A file created between the
  check and the search is not seen; advisors cannot create files, but other
  processes can.
- It covers sessions on this machine only, not cloud sessions.
- Revalidation after Claude Code updates is a manual step.
