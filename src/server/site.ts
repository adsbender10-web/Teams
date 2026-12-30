import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { organisations, users } from "@/db/schema";
import { ownerOnly } from "./access";
import type { Viewer } from "./accounts";
import { NotFoundError } from "./errors";
import { parse } from "./input";

/** The website itself, which one agency looks after. Its owner decides whether others may join, and never sees what is inside them. */

export async function runsSite(viewer: Viewer): Promise<boolean> {
  if (viewer.role !== "owner") return false;
  const db = await getDb();
  const [org] = await db.select({ runsSite: organisations.runsSite }).from(organisations).where(eq(organisations.id, viewer.orgId));
  return org?.runsSite ?? false;
}

export async function siteOnly(viewer: Viewer): Promise<void> {
  ownerOnly(viewer);
  if (!(await runsSite(viewer))) throw new NotFoundError();
}

export async function signUpsOpen(): Promise<boolean> {
  const db = await getDb();
  const [org] = await db.select({ open: organisations.signUpsOpen }).from(organisations).where(eq(organisations.runsSite, true));
  return org?.open ?? false;
}

export async function setSignUps(viewer: Viewer, on: boolean): Promise<void> {
  await siteOnly(viewer);
  const db = await getDb();
  await db.update(organisations).set({ signUpsOpen: parse(z.boolean(), on) }).where(eq(organisations.id, viewer.orgId));
}

/** The other agencies: who to write to and how much they use. Nothing about their clients or work, only how many. */
export async function listAgencies(viewer: Viewer) {
  await siteOnly(viewer);
  const db = await getDb();
  const number = (query: ReturnType<typeof sql>) => sql<number>`(${query})`.mapWith(Number);
  return db.select({
    id: organisations.id, name: organisations.name, owner: users.name, email: users.email, createdAt: organisations.createdAt, pausedAt: organisations.pausedAt,
    clients: number(sql`select count(*) from workspaces w where w.org_id = "organisations"."id"`),
    team: number(sql`select count(*) from users u where u.org_id = "organisations"."id" and u.role = 'member' and u.disabled_at is null`),
    files: number(sql`select coalesce(sum(v.size), 0) from versions v join documents d on d.id = v.document_id join workspaces w on w.id = d.workspace_id where w.org_id = "organisations"."id"`),
  }).from(organisations).leftJoin(users, and(eq(users.orgId, organisations.id), eq(users.role, "owner")))
    .where(eq(organisations.runsSite, false)).orderBy(asc(organisations.name));
}

/** Pausing shuts everyone in that agency out at once, and deletes nothing. */
export async function setPaused(viewer: Viewer, agencyId: string, paused: boolean): Promise<void> {
  await siteOnly(viewer);
  if (!z.uuid().safeParse(agencyId).success) throw new NotFoundError();
  const db = await getDb();
  const changed = await db.update(organisations).set({ pausedAt: paused ? new Date() : null })
    .where(and(eq(organisations.id, agencyId), eq(organisations.runsSite, false))).returning({ id: organisations.id });
  if (!changed.length) throw new NotFoundError();
}
