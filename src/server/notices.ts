import "server-only";
import { and, count, desc, eq, gt, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { getDb } from "@/db";
import { clientLogins, members, notices, users, workspaces } from "@/db/schema";
import type { Section } from "@/lib/labels";
import type { Viewer } from "./accounts";

type Notice = { workspaceId: string; section: Section | "billing"; title: string; detail?: string; href: string; topic?: string };

/** Tells the owner, plus the given team members who can open that section. Never the person who did it. Billing news is for the owner alone. */
export async function notify(actor: Viewer, notice: Notice, alsoTell: "everyone" | string[]): Promise<void> {
  const { section } = notice;
  const db = await getDb();
  const owners = await db.select({ id: users.id }).from(users)
    .where(and(eq(users.orgId, actor.orgId), eq(users.role, "owner"), isNull(users.disabledAt)));
  const team = section === "billing" || (alsoTell !== "everyone" && !alsoTell.length) ? [] : await db.select({ id: users.id }).from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(and(
      eq(members.workspaceId, notice.workspaceId), eq(members[section], true), isNull(users.disabledAt),
      alsoTell === "everyone" ? undefined : inArray(users.id, alsoTell),
    ));
  const to = new Set([...owners, ...team].map((u) => u.id));
  to.delete(actor.id);
  if (to.size) await db.insert(notices).values([...to].map((userId) => ({ ...notice, userId })));
}

/** Tells a client's login. Only for things the client can see, and never with a team member's name in it. */
export async function tellClient(actor: Viewer, notice: Omit<Notice, "section"> & { section: "documents" | "details" | "vault" | "billing"; topic?: string }): Promise<void> {
  const db = await getDb();
  const [client] = await db.select({ id: users.id }).from(clientLogins).innerJoin(users, eq(users.id, clientLogins.userId))
    .where(and(eq(clientLogins.workspaceId, notice.workspaceId), isNull(users.disabledAt)));
  if (!client || client.id === actor.id) return;
  if (notice.topic) await forget(client.id, notice.topic, notice.workspaceId);
  await db.insert(notices).values({ ...notice, userId: client.id });
}

/** Drops unread news that is no longer true. */
export async function forget(userId: string, topic: string, workspaceId?: string): Promise<void> {
  const db = await getDb();
  await db.delete(notices).where(and(eq(notices.userId, userId), eq(notices.topic, topic), isNull(notices.readAt), workspaceId ? eq(notices.workspaceId, workspaceId) : undefined));
}
export async function forgetForClient(workspaceId: string, topic: string): Promise<void> {
  const db = await getDb();
  await db.delete(notices).where(and(eq(notices.workspaceId, workspaceId), eq(notices.topic, topic), isNull(notices.readAt)));
}

/** Hides notices about sections the person can no longer open. Needs users, or the viewer's role, and members joined. */
export const stillAllowed = () => or(
  eq(users.role, "owner"),
  // Clients only ever get notices written for them, by tellClient below.
  eq(users.role, "client"),
  and(eq(notices.section, "tasks"), eq(members.tasks, true)),
  and(eq(notices.section, "documents"), eq(members.documents, true)),
  and(eq(notices.section, "details"), eq(members.details, true)),
  and(eq(notices.section, "vault"), eq(members.vault, true)),
  inArray(notices.section, ["attendance", "reports", "team"]),
);
/** Notices from archived clients stay hidden. Team news has no client. */
export const stillThere = or(isNull(notices.workspaceId), and(isNotNull(workspaces.id), isNull(workspaces.archivedAt)));

export async function inbox(viewer: Viewer) {
  const db = await getDb();
  return db.select({
    id: notices.id, title: notices.title, detail: notices.detail, href: notices.href, readAt: notices.readAt,
    createdAt: notices.createdAt, client: workspaces.name, colour: workspaces.colour,
  }).from(notices).innerJoin(users, eq(users.id, notices.userId))
    .leftJoin(workspaces, eq(workspaces.id, notices.workspaceId))
    .leftJoin(members, and(eq(members.workspaceId, notices.workspaceId), eq(members.userId, viewer.id)))
    .where(and(eq(notices.userId, viewer.id), stillThere, stillAllowed()))
    .orderBy(desc(notices.createdAt)).limit(100);
}

export async function unreadCount(viewer: Viewer): Promise<number> {
  const db = await getDb();
  const [row] = await db.select({ n: count() }).from(notices).innerJoin(users, eq(users.id, notices.userId))
    .leftJoin(workspaces, eq(workspaces.id, notices.workspaceId))
    .leftJoin(members, and(eq(members.workspaceId, notices.workspaceId), eq(members.userId, viewer.id)))
    .where(and(eq(notices.userId, viewer.id), isNull(notices.readAt), stillThere, stillAllowed()));
  return row?.n ?? 0;
}

export async function markRead(viewer: Viewer, id?: string): Promise<void> {
  const db = await getDb();
  await db.update(notices).set({ readAt: new Date() })
    .where(and(eq(notices.userId, viewer.id), isNull(notices.readAt), id ? eq(notices.id, id) : undefined));
}

/** News about shifts, reports and the team from the last few minutes, to pop up on whatever page the person has open. */
export async function freshNews(viewer: Viewer) {
  const db = await getDb();
  const latest = await db.select({ id: notices.id, title: notices.title, detail: notices.detail, href: notices.href }).from(notices)
    .where(and(eq(notices.userId, viewer.id), inArray(notices.section, ["attendance", "reports", "team"]), isNull(notices.readAt), gt(notices.createdAt, new Date(Date.now() - 15 * 60_000))))
    .orderBy(desc(notices.createdAt)).limit(5);
  return latest.reverse();
}
