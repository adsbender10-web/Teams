import "server-only";
import { and, asc, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { getDb, type Db, type Tx } from "@/db";
import { activity, documents, tasks, users } from "@/db/schema";
import { ACTIVITY, type ActivityKind, type ActivitySection } from "@/lib/activity";
import { SECTIONS } from "@/lib/labels";
import type { Viewer } from "./accounts";
import { open } from "./access";
import { NotFoundError } from "./errors";

const PAGE = 50;

/** Writes down what someone did. Never pass anything secret, or the text of a comment: only names of things. */
export async function record(db: Db | Tx, actor: Viewer, workspaceId: string, kind: ActivityKind, about: { subject?: string | null; detail?: string | null; itemId?: string } = {}): Promise<void> {
  await db.insert(activity).values({
    workspaceId, actorId: actor.id, kind, section: ACTIVITY[kind][0], itemId: about.itemId,
    subject: about.subject?.slice(0, 200), detail: about.detail?.slice(0, 200),
  });
}

/** Names of the fields that differ, in the order given. */
export function changed<T extends object>(before: T, after: Partial<T>, names: Partial<Record<keyof T, string>>): string {
  return (Object.keys(names) as (keyof T)[]).filter((key) => key in after && (after[key] ?? null) !== (before[key] ?? null)).map((key) => names[key]).join(", ");
}

/**
 * One client's history, newest first. People see entries only for sections they can open now, so switching one off hides its past as well.
 * Clients never see it: it names team members and tasks.
 */
export async function history(viewer: Viewer, workspaceId: string, filter: { section?: string; who?: string; before?: number } = {}) {
  if (viewer.role === "client") throw new NotFoundError();
  const { can } = await open(viewer, workspaceId);
  const sections: ActivitySection[] = [...SECTIONS.filter((s) => can[s]), ...(viewer.role === "owner" ? ["billing" as const, "people" as const] : [])];
  const mine = and(eq(activity.workspaceId, workspaceId), inArray(activity.section, sections));
  const db = await getDb();
  const people = await db.selectDistinct({ id: users.id, name: users.name }).from(activity).innerJoin(users, eq(users.id, activity.actorId)).where(mine).orderBy(asc(users.name));
  const section = sections.find((s) => s === filter.section);
  const who = people.find((p) => p.id === filter.who)?.id;
  const rows = await db.select({
    id: activity.id, kind: activity.kind, subject: activity.subject, detail: activity.detail, at: activity.at, actorId: users.id, actor: users.name,
    // Only things that still exist get a link.
    taskId: tasks.id, documentId: documents.id, billId: sql<string | null>`case when ${activity.section} = 'billing' then ${activity.itemId} end`,
  }).from(activity).innerJoin(users, eq(users.id, activity.actorId))
    .leftJoin(tasks, and(eq(activity.section, "tasks"), eq(tasks.id, activity.itemId)))
    .leftJoin(documents, and(eq(activity.section, "documents"), eq(documents.id, activity.itemId)))
    .where(and(mine, section && eq(activity.section, section), who ? eq(activity.actorId, who) : undefined, filter.before ? lt(activity.id, filter.before) : undefined))
    .orderBy(desc(activity.id)).limit(PAGE + 1);
  const items = rows.slice(0, PAGE).map(({ taskId, documentId, billId, ...r }) => ({
    ...r, href: taskId ? `/w/${workspaceId}/tasks?task=${taskId}` : documentId ? `/w/${workspaceId}/documents?file=${documentId}` : billId ? `/billing/${billId}` : null,
  }));
  return { items, older: rows.length > PAGE ? items.at(-1)!.id : null, sections, people, section, who };
}

/** The same entry in every client someone belongs to, for changes to the person rather than to one client. */
export async function recordEverywhere(tx: Tx, actor: Viewer, userId: string, kind: ActivityKind, subject: string): Promise<void> {
  await tx.execute(sql`
    insert into activity (workspace_id, actor_id, section, kind, subject)
    select workspace_id, ${actor.id}::uuid, ${ACTIVITY[kind][0]}, ${kind}, ${subject.slice(0, 200)}
    from (select workspace_id from members where user_id = ${userId}::uuid union select workspace_id from client_logins where user_id = ${userId}::uuid) places`);
}

/** The same entry in every client of the agency. */
export async function recordForAll(tx: Tx, actor: Viewer, kind: ActivityKind, subject: string): Promise<void> {
  await tx.execute(sql`
    insert into activity (workspace_id, actor_id, section, kind, subject)
    select id, ${actor.id}::uuid, ${ACTIVITY[kind][0]}, ${kind}, ${subject.slice(0, 200)} from workspaces where org_id = ${actor.orgId}::uuid`);
}
