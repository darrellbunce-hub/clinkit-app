#!/usr/bin/env node
// Checks %USERPROFILE%\.claude\settings.json around installing or removing the
// MoveLoop advisor guard. See docs/agents/advisor-guard.md.
//
// It never prints settings values (the file can hold environment variables or
// tokens): only validity, SHA-256 hashes and the names of what differs.
//
//   validate        <settings>                       JSON is valid; prints hash and destructive-Git entry fingerprint
//   verify-install  <settings> <backup> [--plugin-disabled]
//                   settings = backup + exactly one well-formed advisor-guard entry
//                   (+ c-level-agents disabled, only with --plugin-disabled); the
//                   destructive-Git entry is unchanged
//   check-removable <settings> <backup> [--plugin-disabled]
//                   same test, run before rollback: restoring the backup loses nothing else
//   verify-restored <settings> <backup>              settings is byte-identical to the backup
//
// Exit 0 = pass, 1 = fail, 2 = usage error.
'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');

const ADVISOR_SCRIPT = 'guard-advisor-readonly.cjs';
const GIT_SCRIPT = 'guard-destructive-git.cjs';
const PLUGIN_KEY = 'c-level-agents@claude-code-skills';

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function load(file) {
  const buf = fs.readFileSync(file);
  let text = buf.toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    // Node's message quotes part of the text, which could be a secret: not shown.
    throw new Error(`${file} is not valid JSON`);
  }
  if (json === null || typeof json !== 'object' || Array.isArray(json)) throw new Error(`${file} is not a JSON object`);
  return { json, hash: sha256(buf) };
}

function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

const commandsOf = (entry) =>
  entry && Array.isArray(entry.hooks) ? entry.hooks.map((h) => (h && typeof h.command === 'string' ? h.command : '')) : [];
const isAdvisorEntry = (e) => commandsOf(e).some((c) => c.includes(ADVISOR_SCRIPT));
const isGitEntry = (e) => commandsOf(e).some((c) => c.includes(GIT_SCRIPT));

function preToolUse(settings) {
  const p = settings.hooks && settings.hooks.PreToolUse;
  return Array.isArray(p) ? p : [];
}

function gitEntries(settings) {
  return preToolUse(settings).filter(isGitEntry);
}

function fingerprint(entries) {
  return sha256(Buffer.from(canonical(entries)));
}

// Problems with the advisor entry's shape, as a list of strings.
function advisorEntryProblems(entry) {
  const p = [];
  if (entry.matcher !== '*') p.push('advisor entry matcher must be "*"');
  if (!Array.isArray(entry.hooks) || entry.hooks.length !== 1) {
    p.push('advisor entry must hold exactly one hook');
    return p;
  }
  const h = entry.hooks[0];
  if (h.type !== 'command') p.push('advisor hook type must be "command"');
  if (typeof h.command !== 'string' || !/^node\s+"[^"]*guard-advisor-readonly\.cjs"\s*$/.test(h.command)) {
    p.push('advisor hook command must be: node "<path>/guard-advisor-readonly.cjs" (no extra arguments)');
  }
  if (h.onFailure !== 'block') p.push('advisor hook onFailure must be "block"');
  if (typeof h.timeout !== 'number' || h.timeout <= 0 || h.timeout > 60) p.push('advisor hook timeout must be a number of seconds (1-60)');
  return p;
}

// Remove what the installation is allowed to add; return the remainder and problems.
function withoutInstall(settings, opts) {
  const problems = [];
  const s = JSON.parse(JSON.stringify(settings));
  const pre = preToolUse(s);
  const advisor = pre.filter(isAdvisorEntry);
  if (advisor.length !== 1) problems.push(`expected exactly one advisor-guard PreToolUse entry, found ${advisor.length}`);
  for (const e of advisor) {
    if (isGitEntry(e)) problems.push('the advisor guard must be its own entry, not added to the destructive-Git entry');
    problems.push(...advisorEntryProblems(e));
  }
  if (s.hooks && Array.isArray(s.hooks.PreToolUse)) s.hooks.PreToolUse = pre.filter((e) => !isAdvisorEntry(e));
  if (opts.pluginDisabled) {
    if (!s.enabledPlugins || s.enabledPlugins[PLUGIN_KEY] !== false) {
      problems.push(`--plugin-disabled given but enabledPlugins["${PLUGIN_KEY}"] is not false`);
    }
  }
  return { rest: s, problems };
}

function differingKeys(a, b, prefix = '') {
  const out = [];
  const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  for (const k of keys) {
    const av = a ? a[k] : undefined;
    const bv = b ? b[k] : undefined;
    if (canonical(av) === canonical(bv)) continue;
    if (av && bv && typeof av === 'object' && typeof bv === 'object' && !Array.isArray(av) && !Array.isArray(bv)) {
      out.push(...differingKeys(av, bv, `${prefix}${k}.`));
    } else out.push(`${prefix}${k}`);
  }
  return out;
}

function compareToBackup(current, backup, opts) {
  const { rest, problems } = withoutInstall(current, opts);
  const base = JSON.parse(JSON.stringify(backup));
  if (opts.pluginDisabled) {
    // The one permitted plugin change: c-level-agents set to false.
    rest.enabledPlugins = { ...(rest.enabledPlugins || {}) };
    if (base.enabledPlugins && Object.prototype.hasOwnProperty.call(base.enabledPlugins, PLUGIN_KEY)) {
      rest.enabledPlugins[PLUGIN_KEY] = base.enabledPlugins[PLUGIN_KEY];
    } else {
      delete rest.enabledPlugins[PLUGIN_KEY];
      if (!base.enabledPlugins && Object.keys(rest.enabledPlugins).length === 0) delete rest.enabledPlugins;
    }
  }
  if (base.hooks && Array.isArray(base.hooks.PreToolUse) && base.hooks.PreToolUse.some(isAdvisorEntry)) {
    problems.push('the backup already contains an advisor-guard entry; it is not a pre-install backup');
  }
  // An added PreToolUse array/hooks object that the backup lacked.
  if (rest.hooks && Array.isArray(rest.hooks.PreToolUse) && rest.hooks.PreToolUse.length === 0 && !(base.hooks && base.hooks.PreToolUse)) {
    delete rest.hooks.PreToolUse;
  }
  if (rest.hooks && Object.keys(rest.hooks).length === 0 && !base.hooks) delete rest.hooks;

  if (canonical(gitEntries(current)) !== canonical(gitEntries(backup))) {
    problems.push('the destructive-Git hook entry differs from the backup');
  }
  if (gitEntries(backup).length === 0) problems.push('the backup has no destructive-Git hook entry');
  const diff = differingKeys(rest, base);
  if (diff.length) problems.push(`other settings differ from the backup: ${diff.join(', ')}`);
  return problems;
}

function main(argv) {
  const [mode, a, b, ...rest] = argv;
  const opts = { pluginDisabled: rest.includes('--plugin-disabled') };
  const usage = () => {
    process.stderr.write('usage: advisor-guard-settings-check.cjs validate|verify-install|check-removable|verify-restored <settings> [<backup>] [--plugin-disabled]\n');
    return 2;
  };
  if (!mode || !a) return usage();
  try {
    if (mode === 'validate') {
      const s = load(a);
      const g = gitEntries(s.json);
      console.log(`valid JSON  sha256=${s.hash}`);
      console.log(`destructive-Git entries: ${g.length}  fingerprint=${fingerprint(g)}`);
      console.log(`advisor-guard entries: ${preToolUse(s.json).filter(isAdvisorEntry).length}`);
      return g.length === 1 ? 0 : (console.log('FAIL  expected exactly one destructive-Git entry'), 1);
    }
    if (!b) return usage();
    if (mode === 'verify-restored') {
      const s = load(a);
      const k = load(b);
      if (s.hash !== k.hash) {
        console.log(`FAIL  settings sha256=${s.hash} does not match backup sha256=${k.hash}`);
        return 1;
      }
      console.log(`PASS  settings is byte-identical to the backup (sha256=${s.hash})`);
      return 0;
    }
    if (mode === 'verify-install' || mode === 'check-removable') {
      const s = load(a);
      const k = load(b);
      const problems = compareToBackup(s.json, k.json, opts);
      console.log(`settings sha256=${s.hash}  backup sha256=${k.hash}`);
      console.log(`destructive-Git fingerprint: settings=${fingerprint(gitEntries(s.json))} backup=${fingerprint(gitEntries(k.json))}`);
      if (problems.length) {
        for (const p of problems) console.log(`FAIL  ${p}`);
        return 1;
      }
      console.log(
        mode === 'verify-install'
          ? 'PASS  only the advisor-guard entry was added; the destructive-Git entry and all other settings are unchanged'
          : 'PASS  settings differ from the backup only by the advisor-guard installation; restoring the backup is safe',
      );
      return 0;
    }
    return usage();
  } catch (e) {
    console.log(`FAIL  ${e.message}`);
    return 1;
  }
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { main, compareToBackup, advisorEntryProblems, canonical };
