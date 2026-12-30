import "server-only";
import { desc, lt, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { problems } from "@/db/schema";
import type { Viewer } from "./accounts";
import { hashToken } from "./passwords";
import { siteOnly } from "./site";

const KEEP = 30 * 86_400_000;

/** The first line, without what people typed: a failed query's own message lists every value in it, so its cause is used instead. */
function plain(error: unknown): string {
  let e = error;
  while (e instanceof Error && e.cause instanceof Error) e = e.cause;
  const words = e instanceof Error ? `${e.name}: ${e.message}` : "Something that isn’t an error was thrown";
  return words.split("\n")[0]!.replace(/"[^"]*"|'[^']*'/g, "…").replace(/\S+@\S+/g, "…").slice(0, 200);
}

/** Never fails itself: it runs while something else is already going wrong. */
export async function noteProblem(place: string, error: unknown): Promise<void> {
  try {
    const what = plain(error);
    const db = await getDb();
    await db.insert(problems).values({ id: hashToken(`${place}\n${what}`), place: place.slice(0, 200), what })
      .onConflictDoUpdate({ target: problems.id, set: { count: sql`${problems.count} + 1`, lastAt: new Date() } });
  } catch (failure) {
    console.error("Couldn’t note a problem:", failure);
  }
}

export async function recentProblems(viewer: Viewer) {
  await siteOnly(viewer);
  const db = await getDb();
  return db.select().from(problems).orderBy(desc(problems.lastAt)).limit(10);
}

export async function forgetOldProblems(now: Date): Promise<void> {
  const db = await getDb();
  await db.delete(problems).where(lt(problems.lastAt, new Date(now.getTime() - KEEP)));
}
