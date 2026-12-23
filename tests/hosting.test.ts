import { sql } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { getDb } from "@/db";
import { LEFT_OPEN, LOCKDOWN } from "@/db/lockdown";
import { databaseUrl } from "@/lib/hosted";
import { agency } from "./setup";

beforeAll(async () => { await getDb(); });
afterEach(() => { vi.unstubAllEnvs(); });

describe("on Supabase", () => {
  it("its public web API can't open any table, now or later, and the app still can", async () => {
    const db = await getDb();
    const run = (words: string) => db.execute(sql.raw(words));
    await run(LOCKDOWN); // Changes nothing where those roles don't exist.
    await run("create role anon"); await run("create role authenticated"); await run("create role service_role bypassrls");
    await run("grant usage on schema public to anon, authenticated, service_role");
    await run("grant all on all tables in schema public to anon, authenticated, service_role");
    await run("alter default privileges in schema public grant all on tables to anon, authenticated, service_role");
    expect((await run(LEFT_OPEN)).rows.length).toBeGreaterThan(0);

    await run(LOCKDOWN);
    expect((await run(LEFT_OPEN)).rows).toEqual([]);
    for (const role of ["anon", "authenticated", "service_role"]) {
      await run(`set role ${role}`);
      await expect(run("select * from public.users")).rejects.toThrow();
      await run("reset role");
    }
    await run("create table public.later (id int)");
    expect((await run("select has_table_privilege('anon', 'public.later', 'select') as open")).rows).toEqual([{ open: false }]);
    await run("drop table public.later");
    expect((await agency()).ekansh.name).toBe("Ekansh");
  });

  it("finds the database under any provider's name", () => {
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("POSTGRES_URL", "postgres://u:p@h:6543/postgres?sslmode=require&supa=base-pooler.x");
    vi.stubEnv("POSTGRES_URL_NON_POOLING", "postgres://u:p@h:5432/postgres?supa=x&sslmode=require");
    expect(databaseUrl()).toBe("postgres://u:p@h:6543/postgres?sslmode=require");
    expect(databaseUrl("direct")).toBe("postgres://u:p@h:5432/postgres?sslmode=require");
  });

  it("needs only the shared address, and always connects securely", () => {
    vi.stubEnv("DATABASE_URL", " postgresql://postgres.abc:p@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres\n");
    expect(databaseUrl()).toBe("postgresql://postgres.abc:p@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres?sslmode=require");
    expect(databaseUrl("direct")).toBe("postgresql://postgres.abc:p@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres?sslmode=require");
  });
});
