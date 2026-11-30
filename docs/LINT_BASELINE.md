# Lint Baseline — MOV-5

**Purpose:** record the current `npm run lint` result so agents and reviewers
can tell pre-existing lint problems from regressions
(`AGENTS.md` §9, constitution §9.3).
**Status:** baseline recorded. No lint problems were fixed in this task.
**Recorded:** 30 November 2026

---

## 1. Provenance

| Item | Value |
|---|---|
| Baseline commit | `f5893408f4cb2714567220ebdc106637ce0cc2c7` (`origin/staging-test`, provisional base) |
| Command | `npm run lint` (script: `eslint`, no arguments — lints the repository root) |
| Config | `eslint.config.mjs` — `eslint-config-next/core-web-vitals` + `eslint-config-next/typescript`; ignores `.next/**`, `out/**`, `build/**`, `next-env.d.ts` |
| ESLint | 9.39.4 |
| eslint-config-next / @next/eslint-plugin-next | 16.4.5 |
| typescript-eslint | 8.72.1 |
| eslint-plugin-react-hooks | 7.1.1 |
| eslint-plugin-react / jsx-a11y / import | 7.37.5 / 6.10.2 / 2.32.0 |
| TypeScript | 5.9.3 |
| Node / npm | 24.15.0 / 11.12.1 |
| Platform | Windows 11, local |

All tool versions above match `package-lock.json` at the baseline commit.
There is no `.eslintignore`, no Prettier config and no lint CI.

**Result:** exit code **1** (errors present), ~18 s.

## 2. Totals

| Files linted | Files with problems | Problems | Errors | Warnings | Auto-fixable |
|---|---|---|---|---|---|
| 624 | 53 | **82** | **26** | **56** | 4 (all `prefer-const`) |

For comparison only: `PRELAUNCH_PLATFORM_SECURITY_REMEDIATION_PHASE1.md`
(July 2026, Next 16.2.x tooling) recorded 58 problems / 22 errors / 36
warnings. That figure is historical and is superseded by this baseline.

## 3. By rule

| Rule | Errors | Warnings | Notes |
|---|---|---|---|
| `react-hooks/set-state-in-effect` | 14 | 0 | React Compiler–era rule (react-hooks v7): synchronous `setState` inside `useEffect` |
| `@typescript-eslint/no-explicit-any` | 4 | 0 | All in `context/ChainContext.tsx` |
| `prefer-const` | 4 | 0 | Auto-fixable |
| `@typescript-eslint/no-require-imports` | 2 | 0 | One verifier script |
| `react-hooks/error-boundaries` | 1 | 0 | JSX constructed inside `try/catch` |
| `prefer-rest-params` | 1 | 0 | One verifier script |
| `@typescript-eslint/no-unused-vars` | 0 | 43 | Unused imports/variables |
| `@next/next/no-location-assign-relative-destination` | 0 | 9 | `window.location` assigned a relative path |
| `jsx-a11y/role-has-required-aria-props` | 0 | 2 | Accessibility |
| `react-hooks/exhaustive-deps` | 0 | 1 | |
| `@next/next/no-img-element` | 0 | 1 | |

## 4. By area

| Area | Errors | Warnings |
|---|---|---|
| `components/` | 12 | 14 |
| `context/` | 5 | 1 |
| `app/` | 2 | 12 |
| `lib/` | 2 | 10 |
| `scripts/` (verifiers / tooling, not shipped) | 5 | 19 |

Shipped application code (`app/`, `components/`, `context/`, `lib/`)
accounts for **21 errors and 37 warnings**. Two of the component errors are
in development-only tools (`components/dev/*`, served only when
`NODE_ENV=development`).

## 5. Error inventory (all 26)

| File:line | Rule |
|---|---|
| `app/admin/privacy/page.tsx:9` | `react-hooks/error-boundaries` |
| `app/property/[propertyId]/page.tsx:285` | `react-hooks/set-state-in-effect` |
| `components/account/InviteTeamMemberDialog.tsx:46` | `react-hooks/set-state-in-effect` |
| `components/account/TeamMembersSection.tsx:116` | `react-hooks/set-state-in-effect` |
| `components/address/PropertyAddressLookup.tsx:72` | `react-hooks/set-state-in-effect` |
| `components/agent/AgentCommandCentre.tsx:54` | `react-hooks/set-state-in-effect` |
| `components/agent/commandCentre/HomeownerInvitationPanel.tsx:75` | `react-hooks/set-state-in-effect` |
| `components/dev/EmailDevWorkspace.tsx:100` | `react-hooks/set-state-in-effect` (dev-only) |
| `components/dev/EmailEventsDevWorkspace.tsx:113` | `react-hooks/set-state-in-effect` (dev-only) |
| `components/lifecycle/PropertyLifecycleDormancySection.tsx:83` | `react-hooks/set-state-in-effect` |
| `components/lifecycle/PropertyLifecycleDormancySection.tsx:97` | `react-hooks/set-state-in-effect` |
| `components/participation/ParticipationDelinkConfirmModal.tsx:45` | `react-hooks/set-state-in-effect` |
| `components/participation/ParticipationDelinkPanel.tsx:74` | `react-hooks/set-state-in-effect` |
| `components/participation/ParticipationDelinkQuickActions.tsx:58` | `react-hooks/set-state-in-effect` |
| `context/ChainContext.tsx:129` | `@typescript-eslint/no-explicit-any` |
| `context/ChainContext.tsx:189` | `@typescript-eslint/no-explicit-any` |
| `context/ChainContext.tsx:546` | `@typescript-eslint/no-explicit-any` |
| `context/ChainContext.tsx:579` | `@typescript-eslint/no-explicit-any` |
| `context/ChainContext.tsx:861` | `react-hooks/set-state-in-effect` |
| `lib/billing/eaBillingHealth.ts:242` | `prefer-const` (fixable) |
| `lib/chainIntelligenceDesign/refinedModel.ts:258` | `prefer-const` (fixable) |
| `scripts/verify-data-retention-and-activity-controls-development.ts:41` | `prefer-const` (fixable) |
| `scripts/verify-email-lookup-privacy-development.ts:131` | `@typescript-eslint/no-require-imports` |
| `scripts/verify-email-lookup-privacy-development.ts:132` | `@typescript-eslint/no-require-imports` |
| `scripts/verify-gdpr-erasure-execution.ts:87` | `prefer-const` (fixable) |
| `scripts/verify-smoke-test-cleanup.ts:29` | `prefer-rest-params` |

## 6. Warning hotspots

Files with more than one warning:

| File | Warnings | Rule(s) |
|---|---|---|
| `scripts/verify-smoke-test-cleanup.ts` | 5 | unused vars |
| `app/property/[propertyId]/page.tsx` | 4 | unused vars |
| `components/ChainNode.tsx` | 3 | unused vars |
| `app/account/page.tsx` | 2 | relative `location` assign |
| `app/estate-agents/onboarding/page.tsx` | 2 | relative `location` assign |
| `components/Navbar.tsx` | 2 | relative `location` assign |
| `components/agent/commandCentre/HomeownerInvitationPanel.tsx` | 2 | unused var, exhaustive-deps |
| `lib/propertyPermissions.ts` | 2 | unused vars |
| `scripts/verify-operational-permissions.ts` | 2 | unused vars |
| `scripts/verify-platform-security-development.ts` | 2 | unused vars |

The remaining 30 warnings are single occurrences across 30 files:
24 `no-unused-vars`, 3 `no-location-assign-relative-destination`,
2 `jsx-a11y/role-has-required-aria-props`, 1 `no-img-element`.

## 7. Assessment

- **No finding indicates a security or privacy defect.** No rule in the
  current config targets security; this baseline is not a security review.
- **`react-hooks/set-state-in-effect` (14 errors) is the dominant issue.**
  It flags effects that synchronously set state — a render-performance and
  correctness smell, not a confirmed bug. Several sit in sensitive flows
  (participation de-link, lifecycle dormancy, team management, `ChainContext`),
  so fixes there are behavioural changes needing L2 planning and testing,
  not mechanical edits.
- **`context/ChainContext.tsx`** carries 4 `any` errors plus one effect error;
  it is the browser's main write path to Supabase, so typing changes there
  should be planned (L2).
- **Low-risk candidates** (L1 if separately approved): auto-fixable
  `prefer-const`, unused imports/variables, and the verifier-script errors.
  Exception: the `prefer-const` in `lib/billing/eaBillingHealth.ts` is in
  billing code, which the constitution classes as L3 regardless of size.
- **`no-location-assign-relative-destination` (9 warnings)**: navigation via
  `window.location` with relative paths; worth reviewing with routing, not
  changed here.
- `npm run lint` currently exits non-zero, so it cannot yet be a passing CI
  gate without either fixing errors or a documented baseline comparison.

## 8. How to use this baseline

1. Run `npm run lint` on your branch and compare with this report (or rerun
   at the base commit in a separate worktree).
2. A problem is **pre-existing** if the same rule fires at the same location
   (allowing for line shifts) here. Report it as pre-existing; do not fix it
   in passing.
3. Any problem **not** listed here, or any increase in a file's count, is a
   **regression** introduced by the branch and must be reported.
4. When a task fixes baseline items, update this file in the same PR.
5. Re-record the baseline when lint tooling (`eslint`, `eslint-config-next`,
   `typescript-eslint`, `eslint-plugin-react-hooks`) changes version.

To reproduce the categorised data:

```
npx eslint --format json --output-file lint.json
```

(Write the output outside the repository or delete it afterwards.)

## 9. Method and scope notes

- Run read-only (`eslint` without `--fix` or `--cache`); no source,
  configuration or dependency was modified.
- Lint was executed in an existing local worktree checked out at the
  baseline commit whose installed lint tooling exactly matched the
  lockfile, to avoid installing dependencies. That worktree's only local
  difference from the commit is an uncommitted `AGENTS.md` change, which
  ESLint does not lint; its ignored files are excluded by the lint config
  or are not lintable. Its state was verified unchanged after the run.
- `npx tsc --noEmit` and `npm run build` were **not** run; they are outside
  MOV-5's lint scope. Type-check and build baselines remain to be recorded.
- Acceptance criteria assumed for MOV-5 (the Linear issue was not readable
  from the agent session): record the command, configuration, tool
  versions and commit; report totals and categorised findings; distinguish
  production code from scripts; explain how to use the baseline to separate
  pre-existing failures from regressions; make no fixes.
