import "server-only";
import { and, count, desc, eq, gt, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { getDb } from "@/db";
import { members, notices, users, workspaces } from "@/db/schema";
import type { Section } from "@/lib/labels";
import type { Viewer } from "./accounts";

type Notice = { workspaceId: string; section: Section; title: string; detail?: string; href: string };

/** Tells the owner, plus the given team members who can open that section. Never the person who did it. */
export async function notify(actor: Viewer, notice: Notice, alsoTell: "everyone" | string[]): Promise<void> {
  const db = await getDb();
  const owners = await db.select({ id: users.id }).from(users)
    .where(and(eq(users.orgId, actor.orgId), eq(users.role, "owner"), isNull(users.disabledAt)));
  const team = alsoTell !== "everyone" && !alsoTell.length ? [] : await db.select({ id: users.id }).from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(and(
      eq(members.workspaceId, notice.workspaceId), eq(members[notice.section], true), isNull(users.disabledAt),
      alsoTell === "everyone" ? undefined : inArray(users.id, alsoTell),
    ));
  const to = new Set([...owners, ...team].map((u) => u.id));
  to.delete(actor.id);
  if (to.size) await db.insert(notices).values([...to].map((userId) => ({ ...notice, userId })));
}

/** Hides notices about sections the person can no longer open. */
const stillAllowed = (viewer: Viewer) => viewer.role === "owner" ? undefined : or(
  and(eq(notices.section, "tasks"), eq(members.tasks, true)),
  and(eq(notices.section, "documents"), eq(members.documents, true)),
  and(eq(notices.section, "details"), eq(members.details, true)),
  and(eq(notices.section, "vault"), eq(members.vault, true)),
  eq(notices.section, "attendance"),
);
/** Notices from archived clients stay hidden. Team news has no client. */
const stillThere = or(isNull(notices.workspaceId), and(isNotNull(workspaces.id), isNull(workspaces.archivedAt)));

export async function inbox(viewer: Viewer) {
  const db = await getDb();
  return db.select({
    id: notices.id, title: notices.title, detail: notices.detail, href: notices.href, readAt: notices.readAt,
    createdAt: notices.createdAt, client: workspaces.name, colour: workspaces.colour,
  }).from(notices)
    .leftJoin(workspaces, eq(workspaces.id, notices.workspaceId))
    .leftJoin(members, and(eq(members.workspaceId, notices.workspaceId), eq(members.userId, viewer.id)))
    .where(and(eq(notices.userId, viewer.id), stillThere, stillAllowed(viewer)))
    .orderBy(desc(notices.createdAt)).limit(100);
}

export async function unreadCount(viewer: Viewer): Promise<number> {
  const db = await getDb();
  const [row] = await db.select({ n: count() }).from(notices)
    .leftJoin(workspaces, eq(workspaces.id, notices.workspaceId))
    .leftJoin(members, and(eq(members.workspaceId, notices.workspaceId), eq(members.userId, viewer.id)))
    .where(and(eq(notices.userId, viewer.id), isNull(notices.readAt), stillThere, stillAllowed(viewer)));
  return row?.n ?? 0;
}

export async function markRead(viewer: Viewer, id?: string): Promise<void> {
  const db = await getDb();
  await db.update(notices).set({ readAt: new Date() })
    .where(and(eq(notices.userId, viewer.id), isNull(notices.readAt), id ? eq(notices.id, id) : undefined));
}

/** Attendance news from the last few minutes, to pop up on whatever page the person has open. */
export async function freshNews(viewer: Viewer) {
  const db = await getDb();
  return db.select({ id: notices.id, title: notices.title, detail: notices.detail, href: notices.href }).from(notices)
    .where(and(eq(notices.userId, viewer.id), eq(notices.section, "attendance"), isNull(notices.readAt), gt(notices.createdAt, new Date(Date.now() - 15 * 60_000))))
    .orderBy(notices.createdAt).limit(5);
}
