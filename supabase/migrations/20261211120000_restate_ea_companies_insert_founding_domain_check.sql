-- MOV-13 (IMP-03): restate ea_companies_insert_founding with a qualified
-- company-domain comparison.
--
-- Defect in 20260610180000_fix_ea_companies_insert_founding_rls.sql:
--   and lower(email_domain) = lower(p.email_domain)
-- Inside the EXISTS subquery the unqualified `email_domain` resolves to the
-- nearest scope, profiles p, so the comparison is p.email_domain against
-- itself and always passes. A database built from the repository therefore
-- lets any estate agent found a company under any email domain.
--
-- Production and Dev/Stage already carry the corrected comparison
--   lower(ea_companies.email_domain) = lower(p.email_domain)
-- (applied outside the tracked history; see MOV-10 / INV-02). This migration
-- brings the repository in line. It is intended to be a no-op on both
-- environments.
--
-- Change versus 20260610180000: ONLY the qualification of the company-side
-- email_domain. Policy name, command, role, other WITH CHECK clauses and the
-- policy comment are restated unchanged.
--
-- Scope: one RLS policy. No data, grants, functions or table definitions
-- change. Existing rows are not touched (an INSERT policy is not evaluated
-- against existing rows).
--
-- Idempotency: drop if exists + create; re-running leaves the same policy.
-- The file has no own begin/commit: like the other migrations it relies on
-- the caller's transaction (scripts/apply-development-migration.ts wraps it),
-- so a failing post-flight rolls back the drop and create. Concurrency: DROP/CREATE POLICY take an ACCESS EXCLUSIVE
-- lock on public.ea_companies for the length of this short transaction.
-- Rollback / forward-fix: none expected. Reverting would re-introduce the
-- defect; any further change is a new forward migration.
-- Apply order: independent of app deploy (the app's onboarding path already
-- inserts the company with the founder's own domain).
--
-- Read-only snapshot query (run by the owner before and after applying, to
-- show the policy text is identical on each environment):
--   select policyname, cmd, permissive, roles, qual, with_check
--   from pg_policies
--   where schemaname = 'public'
--     and tablename = 'ea_companies'
--     and policyname = 'ea_companies_insert_founding';
--
-- Regression test (in-memory PGlite, no database connection):
--   scripts/verify-ea-companies-insert-founding-pglite.ts
--
-- NOT APPLIED ANYWHERE. Application follows the normal approval process.

drop policy if exists ea_companies_insert_founding
  on public.ea_companies;

create policy ea_companies_insert_founding
  on public.ea_companies
  for insert
  to authenticated
  with check (
    created_by_user_id = auth.uid()
    and exists (
      select 1
      from public.profiles p
      where p.id = auth.uid()
        and p.account_type = 'estate_agent'
        and p.email_domain is not null
        and trim(p.email_domain) <> ''
        and lower(ea_companies.email_domain) = lower(p.email_domain)
    )
  );

comment on policy ea_companies_insert_founding on public.ea_companies is
  'Founding estate agent creates their company during onboarding. Email domain must match profiles.email_domain.';

-- ---------------------------------------------------------------------------
-- Post-flight check: abort (rolling back the apply transaction) unless the policy
-- now compares the company row's domain with the founder's profile domain.
-- ---------------------------------------------------------------------------
do $$
declare
  v_count integer;
  v_cmd text;
  v_permissive text;
  v_roles name[];
  v_with_check text;
  v_normalized text;
begin
  if not exists (
    select 1
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'ea_companies'
      and c.relrowsecurity
  ) then
    raise exception 'MOV-13 post-flight: RLS is not enabled on public.ea_companies';
  end if;

  select count(*)
    into v_count
  from pg_policies
  where schemaname = 'public'
    and tablename = 'ea_companies'
    and policyname = 'ea_companies_insert_founding';

  if v_count <> 1 then
    raise exception 'MOV-13 post-flight: expected exactly one ea_companies_insert_founding policy, found %', v_count;
  end if;

  select cmd, permissive, roles, with_check
    into v_cmd, v_permissive, v_roles, v_with_check
  from pg_policies
  where schemaname = 'public'
    and tablename = 'ea_companies'
    and policyname = 'ea_companies_insert_founding';

  if v_cmd <> 'INSERT'
     or v_permissive <> 'PERMISSIVE'
     or v_roles <> array['authenticated']::name[] then
    raise exception 'MOV-13 post-flight: unexpected policy shape (cmd=%, permissive=%, roles=%)',
      v_cmd, v_permissive, v_roles;
  end if;

  v_normalized := lower(regexp_replace(coalesce(v_with_check, ''), '\s+', ' ', 'g'));

  if position('lower(ea_companies.email_domain) = lower(p.email_domain)' in v_normalized) = 0 then
    raise exception 'MOV-13 post-flight: WITH CHECK does not compare lower(ea_companies.email_domain) with lower(p.email_domain): %',
      v_with_check;
  end if;

  if position('lower(p.email_domain) = lower(p.email_domain)' in v_normalized) > 0 then
    raise exception 'MOV-13 post-flight: WITH CHECK still contains the profile self-comparison: %',
      v_with_check;
  end if;

  if position('created_by_user_id = auth.uid()' in v_normalized) = 0 then
    raise exception 'MOV-13 post-flight: WITH CHECK no longer requires created_by_user_id = auth.uid(): %',
      v_with_check;
  end if;

  if position('auth.users' in v_normalized) > 0 then
    raise exception 'MOV-13 post-flight: WITH CHECK must not reference auth.users: %',
      v_with_check;
  end if;
end;
$$;
