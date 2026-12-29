import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { getDb, type Db } from "@/db";
import { isFrozen, moveDatabase, thaw } from "@/db/move";
import { poolFor } from "@/db/pool";
import * as schema from "@/db/schema";
import { databaseUrl, problemWithMove } from "@/lib/hosted";
import { copyDatabase } from "@/server/backup";
import { createTask } from "@/server/tasks";
import { agency } from "./setup";

/** Two databases: real ones when TEST_DATABASE_URL is set, as on the live website. */
const address = process.env.DATABASE_URL;
const pools: ReturnType<typeof poolFor>[] = [];
async function connect(name?: string): Promise<Db> {
  if (address) {
    const url = new URL(address);
    if (name) url.pathname = `${url.pathname}_${name}`;
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const pool = poolFor(url.toString(), 1);
    pools.push(pool);
    return drizzle(pool, { schema }) as unknown as Db;
  }
  if (!name) return getDb();
  const [{ PGlite }, { drizzle }] = await Promise.all([import("@electric-sql/pglite"), import("drizzle-orm/pglite")]);
  return drizzle(new PGlite(), { schema });
}
async function empty(name: string): Promise<Db> {
  if (address) await (await getDb()).execute(sql.raw(`create database "${new URL(address).pathname.slice(1)}_${name}"`));
  const db = await connect(name);
  const { migrate } = address ? await import("drizzle-orm/node-postgres/migrator") : await import("drizzle-orm/pglite/migrator");
  await migrate(db as never, { migrationsFolder: "drizzle" });
  return db;
}

let a: Awaited<ReturnType<typeof agency>>;
let from: Db;
beforeAll(async () => {
  a = await agency();
  await createTask(a.owner, a.ralvon.id, { title: "Comes along", assignees: [a.ekansh.id] });
  from = await connect();
});
afterAll(async () => { await Promise.all(pools.map((p) => p.end())); });
afterEach(() => { vi.unstubAllEnvs(); });
const add = async (db: Db) => db.insert(schema.organisations).values({ name: "Late" });

describe("moving to another database", () => {
  it("leaves everything as it was when it fails", async () => {
    const broken = await empty("broken");
    await broken.execute(sql`alter table tasks add constraint no_tasks check (title = 'never')`);
    await expect(moveDatabase(from, broken)).rejects.toThrow();
    expect(await broken.$count(schema.organisations)).toBe(0);
    expect(await isFrozen(from)).toBe(false);
    await createTask(a.owner, a.ralvon.id, { title: "Still saves", assignees: [] });
  });

  it("refuses an old database with nothing in it, which must be the wrong one", async () => {
    await expect(moveDatabase(await empty("nothing"), await empty("target"))).rejects.toThrow(/nothing to move/);
  });

  it("takes everything along once, and the old one can only be read from then on", async () => {
    const to = await empty("next");
    const before = [await from.$count(schema.users), await from.$count(schema.tasks), await from.$count(schema.activity)];
    expect(await moveDatabase(from, to)).toBe("moved");
    expect([await to.$count(schema.users), await to.$count(schema.tasks), await to.$count(schema.activity)]).toEqual(before);
    expect(await isFrozen(from)).toBe(true);
    if (address) {
      await expect(add(await connect())).rejects.toThrow();
      await expect(createTask(a.owner, a.ralvon.id, { title: "Lost?", assignees: [] })).rejects.toThrow();
    }
    await add(to); // Work goes on in the new one, and the next deploy must not touch it.
    expect(await moveDatabase(from, to)).toBe("already there");
    expect((await copyDatabase(new Date(), to)).length).toBeGreaterThan(500);

    await thaw(from);
    expect(await isFrozen(from)).toBe(false);
    await add(await connect());
  });
});

describe("the address to move to", () => {
  const old = "postgresql://postgres.old:p@aws-0-eu-west-1.pooler.supabase.com:6543/postgres";
  const next = "postgresql://postgres.new:p@aws-0-ap-south-1.pooler.supabase.com:6543/postgres";

  it("replaces the old one everywhere, which can still be reached for its data", () => {
    vi.stubEnv("DATABASE_URL", old);
    vi.stubEnv("MOVE_TO_DATABASE_URL", ` ${next}\n`);
    expect(problemWithMove()).toBeNull();
    expect(databaseUrl()).toBe(`${next}?sslmode=require`);
    expect(databaseUrl("direct")).toContain("ap-south-1.pooler.supabase.com:5432");
    expect(databaseUrl("direct", "old")).toContain("eu-west-1.pooler.supabase.com:5432");
    vi.stubEnv("MOVE_TO_DATABASE_URL", "");
    expect(databaseUrl()).toBe(`${old}?sslmode=require`);
    expect(problemWithMove()).toBeNull();
  });

  it("is checked for the usual mistakes", () => {
    vi.stubEnv("DATABASE_URL", old);
    const said = (to: string) => { vi.stubEnv("MOVE_TO_DATABASE_URL", to); return problemWithMove(); };
    expect(said(next.replace(":p@", ":[YOUR-PASSWORD]@"))).toMatch(/in place of/);
    expect(said("aws-0-ap-south-1.pooler.supabase.com")).toMatch(/whole address/);
    expect(said("postgresql://postgres:p@db.abc.supabase.co:5432/postgres")).toMatch(/direct address/);
    expect(said(old)).toMatch(/is in eu-west-1/);
    expect(said(next.replace("ap-south-1", "ap-southeast-1"))).toMatch(/is in ap-southeast-1/);
    vi.stubEnv("DATABASE_URL", next);
    expect(said(next.replace(":p@", ":other@"))).toMatch(/in use now/);
    expect(said("postgresql://u:50%off@h/x")).toMatch(/whole address|characters/);
  });
});
