/** Moves the real website to the database in MOVE_TO_DATABASE_URL. Runs after the build, so the site can't save for only a few seconds. See "Moving the database" in README.md. */
import { drizzle } from "drizzle-orm/node-postgres";
import type { Db } from "@/db";
import { moveDatabase } from "@/db/move";
import { poolFor } from "@/db/pool";
import * as schema from "@/db/schema";
import { databaseUrl, movingTo } from "@/lib/hosted";

const [from, to] = [databaseUrl("direct", "old"), databaseUrl("direct")];
if (process.env.VERCEL_ENV === "production" && movingTo() && from && to) {
  const pools = [poolFor(from, 1), poolFor(to, 1)] as const;
  const [old, next] = pools.map((pool) => drizzle(pool, { schema }) as unknown as Db) as [Db, Db];
  try {
    const result = await moveDatabase(old, next);
    const [there, here] = [new URL(from).hostname, new URL(to).hostname];
    console.log(result === "moved" ? `Moved everything from ${there} to ${here}. The old database can only be read now.` : `The website uses ${here}, and its data is already there.`);
  } finally {
    await Promise.all(pools.map((pool) => pool.end()));
  }
}
