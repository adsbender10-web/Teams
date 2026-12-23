import "server-only";
import path from "node:path";
import type { PgliteDatabase } from "drizzle-orm/pglite";
import { databaseUrl, needsSetting } from "@/lib/hosted";
import { lock } from "./lock";
import * as schema from "./schema";

export type Db = PgliteDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const migrationsFolder = path.join(process.cwd(), "drizzle");
const store = globalThis as typeof globalThis & { __db?: Promise<Db> };

async function connect(): Promise<Db> {
  needsSetting("DATABASE_URL");
  const url = databaseUrl();
  if (url) {
    const [{ drizzle }, { default: postgres }, { migrate }] = await Promise.all([
      import("drizzle-orm/postgres-js"), import("postgres"), import("drizzle-orm/postgres-js/migrator"),
    ]);
    // Vercel runs many copies at once: each keeps few connections and lets them go. Its database was updated before the build (scripts/migrate.ts).
    const vercel = Boolean(process.env.VERCEL);
    const db = drizzle(postgres(url, vercel ? { max: 3, idle_timeout: 10, prepare: false } : {}), { schema });
    if (!vercel) await migrate(db, { migrationsFolder });
    // Both drivers share the same query API; only the raw result type differs.
    return db as unknown as Db;
  }
  const [{ drizzle }, { PGlite }, { migrate }, { mkdir }] = await Promise.all([
    import("drizzle-orm/pglite"), import("@electric-sql/pglite"), import("drizzle-orm/pglite/migrator"), import("node:fs/promises"),
  ]);
  const inMemory = process.env.DATA_DIR === "memory";
  const dir = path.join(process.cwd(), ".data", "db");
  if (!inMemory) {
    await mkdir(dir, { recursive: true });
    lock(`${dir}.lock`);
  }
  const db = drizzle(new PGlite(inMemory ? undefined : dir), { schema });
  await migrate(db, { migrationsFolder });
  return db;
}

/** One shared connection. If opening it fails, the next request tries again. */
export function getDb(): Promise<Db> {
  store.__db ??= connect().catch((error) => {
    store.__db = undefined;
    throw error;
  });
  return store.__db;
}
