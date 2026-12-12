/**
 * PGlite regression test for MOV-13 (IMP-03):
 *
 *   supabase/migrations/20261211120000_restate_ea_companies_insert_founding_domain_check.sql
 *
 * The previous definition (20260610180000) compares the unqualified
 * `email_domain`, which resolves to profiles p inside the EXISTS subquery, so
 * the domain check always passes. This script proves, in an in-memory
 * Postgres (PGlite), that:
 *
 *   - the old policy ADMITS a company whose domain differs from the founder's;
 *   - the new migration's post-flight check REJECTS the old definition;
 *   - the new migration applies and its post-flight check passes;
 *   - the new policy REFUSES a mismatched domain and still admits a matching
 *     one (case-insensitively);
 *   - the new policy keeps refusing other bad inserts;
 *   - re-applying the new migration leaves the policy text identical.
 *
 * Both migration files are applied verbatim. The ea_companies DDL is taken
 * verbatim from 20260610150000. `profiles` and `auth.*` are created outside
 * migrations, so minimal stand-ins are defined here.
 *
 * No database connection, no env vars, no writes outside process memory.
 * PGlite is not a project dependency (adding one is an L3 change); install it
 * with --no-save at a pinned version, which leaves package.json and
 * package-lock.json unchanged.
 *
 * Usage:
 *   npm install --no-save @electric-sql/pglite@0.3.15
 *   npx tsx scripts/verify-ea-companies-insert-founding-pglite.ts
 */
import { readFileSync } from "fs";
import { join } from "path";
import { PGlite } from "@electric-sql/pglite";

const ROOT = join(import.meta.dirname, "..");
const MIGRATIONS_DIR = join(ROOT, "supabase/migrations");
const FOUNDATION = "20260610150000_phase1_ea_foundation_schema.sql";
const OLD = "20260610180000_fix_ea_companies_insert_founding_rls.sql";
const NEW = "20261211120000_restate_ea_companies_insert_founding_domain_check.sql";

const USER_A = "00000000-0000-0000-0000-00000000000a"; // estate agent, agency-a.co.uk
const USER_B = "00000000-0000-0000-0000-00000000000b"; // estate agent, agency-b.co.uk
const USER_H = "00000000-0000-0000-0000-00000000000c"; // homeowner, agency-a.co.uk
const USER_BLANK = "00000000-0000-0000-0000-00000000000d"; // estate agent, blank domain
const USER_NOPROFILE = "00000000-0000-0000-0000-00000000000e"; // no profile row

type Result = { name: string; pass: boolean; detail?: string };
const results: Result[] = [];

function record(name: string, pass: boolean, detail?: string) {
  results.push({ name, pass, detail });
  console.log(pass ? `✓ ${name}` : `✗ ${name}${detail ? `: ${detail}` : ""}`);
}

function readMigration(file: string): string {
  return readFileSync(join(MIGRATIONS_DIR, file), "utf8").replace(/\r\n/g, "\n");
}

function extract(sql: string, pattern: RegExp, label: string): string {
  const match = sql.match(pattern);
  if (!match) throw new Error(`Could not extract ${label}`);
  return match[0];
}

function errorCode(error: unknown): string | undefined {
  return (error as { code?: string } | null)?.code;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function main() {
  const db = new PGlite();
  const version = await db.query<{ v: string }>("select version() as v");
  console.log(`PGlite: ${version.rows[0].v}\n`);

  // Minimal stand-ins for Supabase objects created outside migrations.
  await db.exec(`
    create role authenticated nologin;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid
      language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated;
    grant execute on function auth.uid() to authenticated;

    create table public.profiles (
      id uuid primary key references auth.users (id),
      account_type text,
      email_domain text
    );
    grant select on public.profiles to authenticated;
  `);

  // ea_companies exactly as defined in the foundation migration.
  const foundation = readMigration(FOUNDATION);
  await db.exec(
    extract(foundation, /create table if not exists public\.ea_companies \([\s\S]*?\n\);/, "ea_companies DDL"),
  );
  await db.exec(
    extract(
      foundation,
      /create unique index if not exists ea_companies_email_domain_unique_idx[\s\S]*?;/,
      "ea_companies unique index",
    ),
  );
  await db.exec(
    extract(foundation, /alter table public\.ea_companies enable row level security;/, "enable RLS"),
  );
  await db.exec(`grant insert on public.ea_companies to authenticated;`);

  await db.exec(`
    insert into auth.users (id) values
      ('${USER_A}'), ('${USER_B}'), ('${USER_H}'), ('${USER_BLANK}'), ('${USER_NOPROFILE}');
    insert into public.profiles (id, account_type, email_domain) values
      ('${USER_A}', 'estate_agent', 'agency-a.co.uk'),
      ('${USER_B}', 'estate_agent', 'agency-b.co.uk'),
      ('${USER_H}', 'homeowner', 'agency-a.co.uk'),
      ('${USER_BLANK}', 'estate_agent', '   ');
  `);

  const oldSql = readMigration(OLD);
  const newSql = readMigration(NEW);
  const postFlight = extract(newSql, /do \$\$[\s\S]*?\nend;\n\$\$;/, "post-flight DO block");

  /** Attempt an insert as `actor`; always rolled back. Returns null or the error. */
  async function tryInsert(
    actor: string,
    createdBy: string,
    domain: string,
  ): Promise<{ ok: true } | { ok: false; code?: string; message: string }> {
    await db.exec("begin");
    try {
      await db.query("select set_config('request.jwt.claim.sub', $1, true)", [actor]);
      await db.exec("set local role authenticated");
      await db.query(
        "insert into public.ea_companies (name, email_domain, created_by_user_id) values ($1, $2, $3)",
        ["Test Agency", domain, createdBy],
      );
      return { ok: true };
    } catch (error) {
      return { ok: false, code: errorCode(error), message: errorMessage(error) };
    } finally {
      await db.exec("rollback");
    }
  }

  async function withCheck(): Promise<string | null> {
    const r = await db.query<{ with_check: string | null }>(
      `select with_check from pg_policies
       where schemaname = 'public' and tablename = 'ea_companies'
         and policyname = 'ea_companies_insert_founding'`,
    );
    return r.rows.length === 1 ? r.rows[0].with_check : null;
  }

  // Every migration runs in a transaction, as scripts/apply-development-migration.ts does.
  async function applyInTransaction(sql: string): Promise<void> {
    await db.exec("begin");
    try {
      await db.exec(sql);
      await db.exec("commit");
    } catch (error) {
      await db.exec("rollback");
      throw error;
    }
  }

  // ---- P1: old policy (defect reproduction) --------------------------------
  await applyInTransaction(oldSql);
  const oldCheck = await withCheck();
  console.log(`Old WITH CHECK:\n${oldCheck}\n`);

  const p1 = await tryInsert(USER_A, USER_A, "unrelated-domain.com");
  record("P1 old policy ADMITS a mismatched domain (defect reproduced)", p1.ok, p1.ok ? undefined : p1.message);

  const p1b = await tryInsert(USER_A, USER_A, "agency-b.co.uk");
  record("P1 old policy ADMITS another agent's domain (defect reproduced)", p1b.ok, p1b.ok ? undefined : p1b.message);

  // ---- P2: post-flight rejects the old definition ---------------------------
  let p2Error: string | null = null;
  try {
    await applyInTransaction(postFlight);
  } catch (error) {
    p2Error = errorMessage(error);
  }
  record(
    "P2 post-flight REJECTS the old definition",
    p2Error !== null && p2Error.includes("MOV-13 post-flight"),
    p2Error ?? "post-flight passed on the old definition",
  );

  // ---- P3: new migration applies, post-flight passes ------------------------
  let p3Error: string | null = null;
  try {
    await applyInTransaction(newSql);
  } catch (error) {
    p3Error = errorMessage(error);
  }
  record("P3 new migration applies and its post-flight passes", p3Error === null, p3Error ?? undefined);

  const newCheck = await withCheck();
  console.log(`\nNew WITH CHECK:\n${newCheck}\n`);
  const normalizedNew = (newCheck ?? "").replace(/\s+/g, " ").toLowerCase();
  record(
    "P3 new WITH CHECK compares lower(ea_companies.email_domain) with lower(p.email_domain)",
    normalizedNew.includes("lower(ea_companies.email_domain) = lower(p.email_domain)"),
    newCheck ?? "policy missing",
  );

  const shape = await db.query<{ cmd: string; permissive: string; roles: string }>(
    `select cmd, permissive, roles::text as roles from pg_policies
     where schemaname = 'public' and tablename = 'ea_companies'
       and policyname = 'ea_companies_insert_founding'`,
  );
  const s = shape.rows[0];
  record(
    "P3 policy is INSERT / PERMISSIVE / {authenticated}",
    s?.cmd === "INSERT" && s?.permissive === "PERMISSIVE" && s?.roles === "{authenticated}",
    JSON.stringify(s),
  );

  // ---- P4: new policy refuses a mismatched domain ---------------------------
  const p4 = await tryInsert(USER_A, USER_A, "unrelated-domain.com");
  record(
    "P4 new policy REFUSES a mismatched domain (42501)",
    !p4.ok && p4.code === "42501",
    p4.ok ? "insert was admitted" : `${p4.code}: ${p4.message}`,
  );

  // ---- P5: matching domain still admitted -----------------------------------
  const p5 = await tryInsert(USER_A, USER_A, "agency-a.co.uk");
  record("P5 new policy ADMITS the founder's own domain", p5.ok, p5.ok ? undefined : p5.message);

  const p5b = await tryInsert(USER_A, USER_A, "Agency-A.CO.UK");
  record("P5 new policy ADMITS the founder's own domain case-insensitively", p5b.ok, p5b.ok ? undefined : p5b.message);

  // ---- P6: other refusals preserved -----------------------------------------
  const refusals: Array<[string, string, string, string]> = [
    ["another user's created_by_user_id", USER_A, USER_B, "agency-a.co.uk"],
    ["another agent claiming the founder's domain", USER_B, USER_B, "agency-a.co.uk"],
    ["a non-estate-agent profile", USER_H, USER_H, "agency-a.co.uk"],
    ["a blank profile domain", USER_BLANK, USER_BLANK, "agency-a.co.uk"],
    ["a user with no profile", USER_NOPROFILE, USER_NOPROFILE, "agency-a.co.uk"],
  ];
  for (const [label, actor, createdBy, domain] of refusals) {
    const r = await tryInsert(actor, createdBy, domain);
    record(
      `P6 new policy REFUSES ${label} (42501)`,
      !r.ok && r.code === "42501",
      r.ok ? "insert was admitted" : `${r.code}: ${r.message}`,
    );
  }

  // ---- P7: idempotent re-apply ----------------------------------------------
  let p7Error: string | null = null;
  try {
    await applyInTransaction(newSql);
  } catch (error) {
    p7Error = errorMessage(error);
  }
  const reCheck = await withCheck();
  record(
    "P7 re-applying the new migration succeeds and leaves the policy text identical",
    p7Error === null && reCheck === newCheck,
    p7Error ?? (reCheck === newCheck ? undefined : `before=${newCheck} after=${reCheck}`),
  );

  await db.close();

  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
  if (failed.length > 0) process.exit(1);
}

main().catch((error) => {
  console.error(errorMessage(error));
  process.exit(1);
});
