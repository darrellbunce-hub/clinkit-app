# Production Readiness Checklist

**Status:** Reconciled (MOV-7) — replaces the July 2026 audit snapshot
**Reconciled against:** `origin/staging-test` @ `9fc81a7` and `origin/main` @ `fd46c86` (1 December 2026)
**Governing rules:** [`AGENTS.md`](../AGENTS.md) · [AI Engineering Constitution](./AI_ENGINEERING_CONSTITUTION.md)
**History:** see §15. The full July 2026 audit text is preserved at commit `6e7d319`.

---

## How to read this document

| Label | Meaning |
|-------|---------|
| **[REPO]** | Verified from git history or code at the reconciliation commits above |
| **[DOC]** | Claimed by another repository document; not re-verified here |
| **[FOUNDER]** | Requires founder verification or a decision; cannot be established from the repository |

| Status | Meaning |
|--------|---------|
| **DONE** | Complete, with the evidence cited |
| **OPEN** | Not done, or not yet evidenced |
| **DECISION** | Waiting on a founder decision |
| **HISTORICAL** | Superseded; kept only for traceability |

No item is marked DONE without evidence. Anything that depends on Production systems
is **[FOUNDER]**: agents have no Production access (constitution §6.1, §10.2).

---

## 1. Current Production state

### Application code

| Item | State | Evidence |
|------|-------|----------|
| Production branch | `main` → Vercel Production | [DOC] [ENVIRONMENTS.md](./ENVIRONMENTS.md) · [FOUNDER] confirm in Vercel |
| `main` head | `fd46c86` (11 Nov 2026) | [REPO] |
| Route authorization, middleware guards, EA platform, PR5 privacy layer | Present on `main` | [REPO] `middleware.ts`, `app/agent/`, `app/{chain,property,buyer-ready}/…/layout.tsx`, `lib/auth/chainAccess.ts`, `lib/auth/propertyAccess.ts` |
| Migration files on `main` | 117 | [REPO] |
| Commit Vercel Production is actually serving | Unknown | [FOUNDER] |
| Public launch state (launch gate on/off) | Unknown | [FOUNDER] `LAUNCH_GATE_ENABLED` |

### Database (Production Supabase)

| Item | State |
|------|-------|
| Which migrations are applied | **Unknown** — no migration ledger or CLI history in the repository [REPO] |
| RLS / grant hardening (`20260829210000`, `20260913210000`, SEC-001…104 migrations) | **Unknown** on Production — commit messages such as `cb3ad51` "Harden Production SECURITY DEFINER RPC grants" suggest Production work, but are not evidence of state [FOUNDER] |
| Production project ref | Not in the repository, by design [REPO] |

## 2. Current Development / Staging state

| Item | State | Evidence |
|------|-------|----------|
| Staging branch | `staging-test` → Vercel Preview | [DOC] [ENVIRONMENTS.md](./ENVIRONMENTS.md) |
| `staging-test` head | `9fc81a7` | [REPO] |
| Ahead of `main` | 4 application commits + MOV-5 / constitution docs; 1 migration (`20261125220000_complete_estate_agent_onboarding_atomic.sql`) | [REPO] |
| Migration files | 118 | [REPO] |
| Development Supabase | `bbbsxzxcjkmpqsfvmhbo` | [REPO] pinned in `scripts/apply-development-migration.ts` |
| Stage vs Development database | Assumed **shared** until verified | Constitution §6.5 · [FOUNDER] |
| Development security verification | Phase 1 remediated and verified on Development (25 Jul 2026) | [DOC] [PRELAUNCH_PLATFORM_SECURITY_REMEDIATION_PHASE1.md](./PRELAUNCH_PLATFORM_SECURITY_REMEDIATION_PHASE1.md) |
| Lint baseline | 82 problems (26 errors / 56 warnings) | [REPO] [LINT_BASELINE.md](./LINT_BASELINE.md) |
| Type-check / build baseline | Not recorded since 22 Jul 2026 | OPEN |

## 3. Code promotion

| Item | Status |
|------|--------|
| Normal path: feature PR → `staging-test` → Stage acceptance → `main` | Observed in push history [REPO]; formal adoption pending (constitution §2.2) [FOUNDER] |
| Hotfix path: pushed to `main` first, then merged back (e.g. `6708f9a`) | Observed once [REPO]; needs documenting as an approved exception [FOUNDER] |
| `staging-test` commits not yet on `main` | 4 application commits (rebrand / legal identity, trial onboarding, VAT wording, soft-launch readiness) — OPEN |
| Release PR describes migrations in apply order | Required (constitution §10.3) |

## 4. Database migration parity

| Item | Status |
|------|--------|
| Migration ledger: which migrations are applied on each environment | **OPEN** — none exists [REPO]. Required before any further Production apply |
| Dashboard-created core tables (`properties`, `chains`, `profiles`, `activities`, `property_members`) | Not in migrations [REPO]; live definitions must be read from each catalog |
| Migrations renamed in `7d41097` (5 files, now `20261108*`) | Filenames do not prove application state [REPO] |
| Pending promotion | `20261125220000_complete_estate_agent_onboarding_atomic.sql` [REPO] |
| Production apply method | Human-only (SQL Editor or equivalent); agents never apply to Production (constitution §6.1–6.2) |

## 5. RLS, grants and security parity

Run **by a human** against each environment's catalog. Agents may prepare and review
the queries but must not connect to Production.

| Check | Tool | Development | Production |
|-------|------|-------------|------------|
| No permissive (`USING (true)` / `public` / `anon`) policies on core tables | `scripts/verify-rls-security-catalog.sql` | [DOC] verified after `20260829210000` | [FOUNDER] |
| Grant and policy inventory | `scripts/verify-platform-security-catalog.sql` | [DOC] | [FOUNDER] |
| `SECURITY DEFINER` execute grants match the allow-list | `scripts/verify-secdef-acl-remediation.sql`, `scripts/secdef-user-rpc-allowlist.json` | [DOC] | [FOUNDER] |
| Operational authority policies present (`properties_update_operator`, `activities_insert_operator`, `chain_nodes_update_owner`, …) | Catalog query | [REPO] defined in `20261005120000` | [FOUNDER] |
| Stranger cannot read peer property / chain / activity | `scripts/verify-platform-security-development.ts --execute` (Development only) | [DOC] PASS 25 Jul 2026 | Manual two-account test [FOUNDER] |

The July policy names (`properties_update_member`, `activities_insert_participant`,
`chain_nodes_update_participant`, `property_members_insert_own`) are **HISTORICAL** —
replaced by `20261005120000` [REPO].

## 6. Functions, RPCs and views

| Item | Status |
|------|--------|
| Atomic RPCs relied on by current app (`start_move_create_property`, `complete_estate_agent_onboarding` on `staging-test`) | Present in repo [REPO]; Production presence [FOUNDER] |
| `chain_nodes` own view (`20261108140000_chain_nodes_own_view.sql`) | In repo [REPO]; Production [FOUNDER] |
| Anonymous execute revoked on EA product RPCs (`20260913210000`) | In repo [REPO]; Production [FOUNDER] |

## 7. Scheduled jobs

| Job | Schedule (`vercel.json`) | Status |
|-----|--------------------------|--------|
| `/api/cron/billing-health` | 04:00 UTC daily | Scheduled [REPO] |
| `/api/cron/data-retention` | 03:30 UTC daily | Scheduled [REPO] |
| `/api/cron/chain-intelligence` | 05:30 UTC daily | Scheduled [REPO] — the July "not scheduled" P1 is resolved |
| `/api/cron/property-lifecycle` | Not scheduled | **DECISION** — also gated by `LIFECYCLE_CRON_ENABLED` [REPO] |
| `CRON_SECRET` set in Production | — | [FOUNDER] |

## 8. Billing and Stripe Production readiness

Current model [REPO] (`lib/billing/eaBranchPricing.ts`, [EA_BILLING_STAGE2_ARCHITECTURE.md](./EA_BILLING_STAGE2_ARCHITECTURE.md)):
£129/month per branch, 30-day trial (card required, one per branch). The £99 founding
offer was never launched and is retired.

| Item | Status |
|------|--------|
| Checkout, Portal, webhooks, trial, cancellation lifecycle | DONE in repo (Sandbox) [REPO] |
| Customer billing emails (6 templates) | Wired [REPO] `lib/billing/eaBillingCustomerEmails.ts` |
| Live keys and `STRIPE_API_MODE=live` in Production only | [FOUNDER] — code refuses live mode outside `VERCEL_ENV=production` [REPO] |
| Live `STRIPE_EA_STANDARD_PRICE_ID` (£129 GBP monthly) | [FOUNDER] |
| Live webhook endpoint + `STRIPE_WEBHOOK_SECRET` | [FOUNDER] |
| Customer Portal: cancel at period end, plan switching **off** | [FOUNDER] |
| Stripe receipts / invoice emails | [FOUNDER] |
| Refund, cancellation and dispute procedures | OPEN |
| Entitlement enforcement (`EA_BILLING_ENTITLEMENT_ENFORCEMENT_ENABLED`) | **DECISION** — currently `false` [REPO] |
| VAT wording | **DECISION** [DOC] |

## 9. Release order

1. **Pre-flight (human):** confirm backup / point-in-time recovery; record the Production
   migration ledger (§4); run the §5 catalog checks.
2. **Stage first:** the release candidate is accepted on Stage (`staging-test` Preview)
   before Production (constitution §10.3).
3. **Database (human, maintenance window):** apply missing migrations in ledger order;
   re-run §5 checks.
4. **Application:** promote to `main`; Vercel deploys Production.
5. **Post-deploy:** smoke test — participant chain access, non-participant `/chain/{id}`
   → 404, homeowner Start Move / Join, EA onboarding and billing return, `/api/health`
   (`status: healthy`, `database: ok`).

Never point a local `.env.local` at Production credentials to run verifiers.
The July instruction to do so is **HISTORICAL** and conflicts with the constitution.

## 10. Rollback

| Failure | Action |
|---------|--------|
| App deploy breaks UX | Vercel instant rollback to the previous Production deployment |
| Migration causes errors | Fix forward with a new migration; restore from backup only as a last resort [FOUNDER] |
| RLS blocks legitimate reads | Fix the policy. **Never disable RLS** (constitution §5.3) |
| Constraint blocks a legacy app path | Roll back the app first; do not drop integrity constraints |

The July rollback snippets that disabled RLS are **HISTORICAL** and must not be used.

## 11. Production readiness gate summary

| Gate | Status |
|------|--------|
| Application security code on `main` | DONE [REPO] |
| `staging-test` changes accepted on Stage and promoted | OPEN (4 commits, 1 migration) |
| Production migration ledger recorded | OPEN [FOUNDER] |
| Production RLS / grants verified (§5) | OPEN [FOUNDER] |
| Production environment variables and secrets reviewed | OPEN [FOUNDER] |
| Domain, Supabase Auth URLs and email templates (§13) | OPEN [FOUNDER] |
| Transactional email Production checks (§13) | OPEN [FOUNDER] |
| Legal publication approval, FD-004, privacy@ (§14.2) | OPEN [FOUNDER] |
| GDPR Production items ([GDPR_LAUNCH_CHECKLIST.md](./GDPR_LAUNCH_CHECKLIST.md)) | OPEN [FOUNDER] |
| Observability: Production Sentry, uptime, alerts (§14.3 A) | OPEN [FOUNDER] |
| Stripe live configuration (§8) — before public charging | OPEN [FOUNDER] |
| Vercel Production plan, backup restore drill (§14.8) | OPEN [FOUNDER] |

**Verdict:** not evidenced as Production-ready. The repository cannot show Production
state; every gate marked [FOUNDER] needs founder verification before launch.

## 12. Environment reference

| Environment | Git branch | Hosting | Supabase | Agent access |
|-------------|------------|---------|----------|--------------|
| Local | task branch | `next dev` | Development via `.env.local` | Yes |
| Stage | `staging-test` | Vercel Preview | Development `bbbsxzxcjkmpqsfvmhbo` (assumed shared) | Observe only |
| Production | `main` | Vercel Production | Production (ref not in repo) | None |

Mapping per [ENVIRONMENTS.md](./ENVIRONMENTS.md) [DOC]; Vercel settings not verified [FOUNDER].

## 13. Transactional email & communications

Secret values must never be written in documentation.

### 13.1 Application origin (`NEXT_PUBLIC_APP_URL`)

| Check | Pass criteria |
|-------|---------------|
| Production Vercel env | `NEXT_PUBLIC_APP_URL` set to the approved Production **MoveLoop** origin (HTTPS, no trailing slash) [FOUNDER] |
| Fallback awareness | Unset env falls back to `http://localhost:3000` [REPO] `lib/communications/config.ts` — must not occur in Production |
| Negative test | Rendered emails contain no `localhost`, Preview or Development hostnames |

### 13.2 Resend provider

| Check | Pass criteria |
|-------|---------------|
| `RESEND_API_KEY` | Present in Production [FOUNDER] |
| `EMAIL_SENDING_ENABLED` | Not `false` in Production unless intentional [FOUNDER] |
| `EMAIL_FROM` | Approved sender; code default is `MoveLoop <notifications@moveloop.co.uk>` [REPO] |
| Sending domain | Verified in Resend for Production [FOUNDER] |
| Delivery / bounce webhooks | Not implemented — no `app/api/webhooks/` [REPO] · OPEN |

### 13.3 Supabase Auth (manual Dashboard)

| Item | Requirement |
|------|-------------|
| Site URL and redirect allow-list | Production MoveLoop origin incl. `/auth/confirm` [FOUNDER] |
| Reset password template | TokenHash + `type=recovery`, per [AUTH_ARCHITECTURE.md](./AUTH_ARCHITECTURE.md) [FOUNDER] |
| Confirm signup template | **Required** — signup confirmation is handled in `app/auth/confirm/route.ts` [REPO]; TokenHash + `type=signup` [FOUNDER] |
| Email OTP expiry | 900 s recommended [DOC] |

### 13.4 FD-004 — invitation address exposure (legal)

| Item | Status |
|------|--------|
| Body — full property address | Founder-approved [DOC] |
| Subject — full property address | **PENDING_LEGAL_REVIEW** before Production launch [DOC] |

### 13.5 Templates

| Status | Templates |
|--------|-----------|
| Active | `homeowner-invitation` · `estate-agent-invitation` · `lifecycle-dormancy-warning` · EA billing: `ea-subscription-confirmation`, `ea-payment-failed`, `ea-subscription-cancelled`, `ea-subscription-cancellation-reversed`, `ea-grace-reminder`, `ea-grace-final-warning` [REPO] |
| Inactive (defined, never called) | `welcome` (`sendWelcomeEmail`) · `property-claimed` (`sendClaimSuccessful`) [REPO] |
| Future placeholders | e.g. `invitation-reminder`, `marketing-emails` [REPO] registry |

### 13.6 Pre-Production smoke (Development-safe)

1. `npx tsx scripts/verify-transactional-email-content.ts`
2. `/dev/emails` (local `next dev` only)
3. Confirm CTA links use the environment's `NEXT_PUBLIC_APP_URL`

## 14. Pre-Launch Operational Readiness programme

The Launch Content programme (Stages 3–6) is complete [DOC]. Pre-Launch Operational
Readiness remains in progress.

### 14.1 Launch Content programme — complete

| Stage | Status |
|-------|--------|
| Stages 3, 3.5, 4, 5, 6 | FOUNDER_APPROVED_COMPLETE [DOC] — see [LAUNCH_STAGE6_COMPLETION_REPORT.md](./LAUNCH_STAGE6_COMPLETION_REPORT.md) |

### 14.2 Requirement register

| # | Requirement | Status |
|---|-------------|--------|
| 1 | Professional legal review and publication approval | OPEN [FOUNDER] — MoveLoop drafts in `docs/legal-source/` marked for legal review [DOC] |
| 2 | FD-004 invitation subject legal review | OPEN [FOUNDER] |
| 3 | privacy@ mailbox operational verification | OPEN [FOUNDER] |
| 4 | Provider / DPA verification | OPEN [FOUNDER] |
| 5 | Production environment / secrets review | OPEN [FOUNDER] |
| 6 | `NEXT_PUBLIC_APP_URL` Production verification (§13.1) | OPEN [FOUNDER] |
| 7 | Resend Production configuration (§13.2) | OPEN [FOUNDER] |
| 8 | Supabase Auth Production URLs and templates (§13.3) | OPEN [FOUNDER] |
| 9 | EA branch user access revocation | DONE on Development / Staging [DOC] [PRELAUNCH_EA_ACCESS_FOUNDER_SIGNOFF.md](./PRELAUNCH_EA_ACCESS_FOUNDER_SIGNOFF.md) |
| 10 | EA owner transfer / continuity | DONE on Development / Staging [DOC] |
| 11 | Production observability and incident alerting | IN PROGRESS — app side done [REPO]; Production config OPEN [FOUNDER] |
| 12 | Product / business operational metrics | OPEN |
| 13 | Privacy-conscious analytics decision | DECISION |
| 14 | Run-cost monitoring and unit economics | PARTIAL [DOC] |
| 15 | Stripe / billing architecture | DONE in repo (Sandbox) [REPO]; Production per §8 |
| 16 | Refund / cancellation / dispute procedures | OPEN |
| 17 | Final security review | Development remediation [DOC]; Production parity OPEN (§5) [FOUNDER] |
| 18 | Final Production launch checklist (§11) | OPEN |
| 19 | Unwired email templates (Welcome, Property connected) | DECISION — still unwired [REPO] |
| 20 | Concurrent-user / performance validation | OPEN |
| 21 | Google OAuth | OPEN — not implemented (no `/auth/callback`) [REPO] |
| 22 | UK address lookup (Ideal Postcodes) | Implemented [REPO]; DPA / Production approval OPEN [FOUNDER] |
| 23 | Favicon / browser & social brand assets | PARTIAL — icons present [REPO]; no Open Graph metadata [REPO] |
| 24 | Serverless vs containers review | OPEN (post-launch) |
| 25–28 | FD-042 to FD-045 EA invitation / UX follow-ups | OPEN [DOC] |
| 29 | EA access Production migration & parity | Migrations on `main` [REPO]; Production application [FOUNDER] |
| 30 | Production migration ledger (§4) | OPEN — new |
| 31 | Scheduled-job decisions and `CRON_SECRET` (§7) | OPEN / DECISION — new |
| 32 | Operational flags: launch gate, `PLATFORM_ADMIN_USER_IDS` unset in Production, admin TOTP | DECISION — new |
| 33 | Production rate-limit store (Upstash Redis) configured | [FOUNDER] — new; used by `lib/cache/redis.ts` [REPO] |
| 34 | Type-check and build baselines recorded | OPEN — new (lint recorded in [LINT_BASELINE.md](./LINT_BASELINE.md)) |

### 14.3 Expanded Pre-Launch scope

#### A. Monitoring / observability

| Item | Status |
|------|--------|
| `GET /api/health`, `app/error.tsx`, `app/global-error.tsx`, optional Sentry | DONE in repo [REPO] |
| Production Sentry DSN | OPEN [FOUNDER] |
| External uptime monitor (`/`, `/login`, `/api/health`) | OPEN [FOUNDER] |
| Founder alert destinations (incl. `BILLING_OPS_ALERT_EMAIL`) | OPEN [FOUNDER] |
| Resend delivery webhooks | OPEN — not implemented [REPO] |
| Chain-intelligence cron scheduled | DONE [REPO] (§7) |

Detail: [PRELAUNCH_OBSERVABILITY_AUDIT_AND_ARCHITECTURE.md](./PRELAUNCH_OBSERVABILITY_AUDIT_AND_ARCHITECTURE.md).

#### B. Cost / unit economics

Supabase usage reviewed (22 Jul 2026) [DOC]; full unit-economics model OPEN. Pricing
input is now £129/month with a 30-day trial (§8); the July £99 founding figures are
**HISTORICAL**.

#### C. Performance / scalability

OPEN — no load or concurrency testing evidenced.

#### D. Security architecture review

Phase 1 remediated and verified on Development [DOC]
([PRELAUNCH_PLATFORM_SECURITY_REMEDIATION_PHASE1.md](./PRELAUNCH_PLATFORM_SECURITY_REMEDIATION_PHASE1.md));
hardening migrations present on `main` [REPO]; Production parity OPEN (§5) [FOUNDER].

#### E. Authentication architecture

Password sign-in, TokenHash recovery and signup confirmation implemented [REPO];
Dashboard configuration per §13.3 [FOUNDER]. Session lifecycle review OPEN.

#### F. URL / server trust boundaries

OPEN — includes `NEXT_PUBLIC_APP_URL` fallback (§13.1) and redirect allow-lists.

#### G. Google authentication

OPEN — assessment only; not implemented [REPO].

#### H. Address lookup

Implemented server-side with Ideal Postcodes [REPO]
([ADDRESS_LOOKUP_IDEAL_POSTCODES.md](./ADDRESS_LOOKUP_IDEAL_POSTCODES.md)); not
Production-approved — DPA / retention review [FOUNDER].

#### I. Browser / brand assets

Icons present (`app/favicon.ico`, `app/icon.png`, `app/apple-icon.png`) [REPO]; Open
Graph / social metadata absent [REPO] — OPEN.

#### J. Stripe / commercial readiness

See §8. Repository implementation complete for Sandbox [REPO]; live configuration,
procedures and enforcement decision OPEN.

#### K. Serverless vs containers

Retain Vercel + Supabase for launch; evidence-based review after launch — OPEN.

### 14.4 Staging smoke test

The 22 Jul 2026 Staging smoke test is **HISTORICAL** (`staging-test` @ `ca86ab2`). A
fresh Stage acceptance run is required for the current release candidate (§9).

### 14.5 Prioritised roadmap

| Priority | Items |
|----------|-------|
| **P0** | Production migration ledger and RLS / grant verification (§4–5) · promote and accept current `staging-test` (§3) · Production domain, Auth and email configuration (§13) · legal / FD-004 / privacy@ |
| **P1** | Production Sentry, uptime and alerts · Stripe live configuration and enforcement decision · Vercel Production plan · backup restore drill · type-check / build baselines |
| **P2** | Performance baseline · unit economics · Open Graph metadata · Resend webhooks · address lookup DPA · unwired templates decision |
| **P3** | Google OAuth assessment · serverless vs containers review |

### 14.6 Technical baseline

| Check | Result |
|-------|--------|
| `npm run lint` | 82 / 26 / 56 at `f5893408` [REPO] [LINT_BASELINE.md](./LINT_BASELINE.md) |
| `npx tsc --noEmit` | Not re-recorded since 22 Jul 2026 — OPEN |
| `npm run build` | Not re-recorded since 22 Jul 2026 — OPEN |

The July figures (lint 55/22/33, tsc and build PASS) are **HISTORICAL**.

### 14.7 Observability phases

Phase 1 application-side complete [DOC]; Phases 2–7 not started [DOC]. See
[PRELAUNCH_OBSERVABILITY_AUDIT_AND_ARCHITECTURE.md](./PRELAUNCH_OBSERVABILITY_AUDIT_AND_ARCHITECTURE.md).

### 14.8 Provider review — Supabase & Vercel

Recorded 22 Jul 2026 [DOC] — [PRELAUNCH_PROVIDER_REVIEW_SUPABASE_VERCEL_22JUL2026.md](./PRELAUNCH_PROVIDER_REVIEW_SUPABASE_VERCEL_22JUL2026.md).

| Item | Status |
|------|--------|
| Supabase Pro, daily backups, restore points | Verified 22 Jul 2026 [DOC] |
| Backup restore drill | NOT PERFORMED [DOC] |
| Supabase spend cap at go-live | DECISION |
| Vercel plan | Hobby; **not approved as the final Production plan** — DECISION |
| External uptime monitoring | OPEN |
| Production Sentry configuration | OPEN |

## 15. History

| Date | Commit | Event |
|------|--------|-------|
| 15 Jun – 19 Aug 2026 | `1778a55` … `6e7d319` | July 2026 audit checklist maintained (806 lines) |
| 25 Aug 2026 | `025abda` | File accidentally overwritten with a draft of migration `20260609120000_phase3a_searching_placeholder_schema.sql`; the same commit created [DEVELOPMENT_BASELINE_FREEZE.md](./DEVELOPMENT_BASELINE_FREEZE.md) |
| 1 Dec 2026 | MOV-7 | Checklist reconciled against current repository; section numbers preserved for existing references |

To read the full July audit: `git show 6e7d319:docs/PRODUCTION_READINESS_CHECKLIST.md`.
