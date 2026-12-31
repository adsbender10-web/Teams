import "server-only";
import { and, asc, eq, gt, inArray, isNotNull, isNull, notInArray, desc } from "drizzle-orm";
import { generateVAPIDKeys, sendNotification } from "web-push";
import { getDb } from "@/db";
import { members, notices, organisations, pushDevices, pushKeys, sessions, users, workspaces } from "@/db/schema";
import { appUrl } from "@/lib/hosted";
import { count } from "@/lib/labels";
import type { Viewer } from "./accounts";
import { NotFoundError, UserError } from "./errors";
import { parse, pushInput } from "./input";
import { stillAllowed, stillThere } from "./notices";
import { hashToken } from "./passwords";
import { noteProblem } from "./problems";

/**
 * Notifications on phones and computers, also while the app is closed. The browser makers pass them on for free, and can't read them:
 * each one is encrypted for the one device. Only news that is in someone's inbox anyway is sent, and only to devices where they switched it on.
 */
const MINUTE = 60_000;
const TOO_OLD = 30 * MINUTE;
/** How long the browser's service keeps trying to reach a phone that is off, in seconds. */
const KEEP_TRYING = 4 * 60 * 60;
const GIVE_UP_AFTER = 10_000;
const MOST_DEVICES = 10;
const MOST_AT_ONCE = 3;

type Device = Pick<typeof pushDevices.$inferSelect, "endpoint" | "p256dh" | "auth">;
type Note = { title: string; body?: string; href: string; tag: string };

/** Made the first time they're needed. All devices have to switch on again if they change, so they never do. */
async function keys() {
  const db = await getDb();
  const [found] = await db.select().from(pushKeys);
  if (found) return found;
  await db.insert(pushKeys).values(generateVAPIDKeys()).onConflictDoNothing();
  return (await db.select().from(pushKeys))[0]!;
}
export const pushKey = async () => (await keys()).publicKey;

export async function addDevice(viewer: Viewer, sessionToken: string, input: unknown): Promise<void> {
  const { endpoint, keys: { p256dh, auth } } = parse(pushInput, input);
  const db = await getDb();
  const device = { userId: viewer.id, session: hashToken(sessionToken), p256dh, auth };
  await db.insert(pushDevices).values({ endpoint, ...device }).onConflictDoUpdate({ target: pushDevices.endpoint, set: device });
  const newest = db.select({ endpoint: pushDevices.endpoint }).from(pushDevices).where(eq(pushDevices.userId, viewer.id)).orderBy(desc(pushDevices.createdAt)).limit(MOST_DEVICES);
  await db.delete(pushDevices).where(and(eq(pushDevices.userId, viewer.id), notInArray(pushDevices.endpoint, newest)));
}

export async function removeDevice(viewer: Viewer, endpoint: string): Promise<void> {
  const db = await getDb();
  await db.delete(pushDevices).where(and(eq(pushDevices.endpoint, endpoint), eq(pushDevices.userId, viewer.id)));
}

/** Gives back what went wrong, if anything. A device that is gone is forgotten. */
async function send(device: Device, note: Note, vapid: Awaited<ReturnType<typeof keys>>): Promise<string | null> {
  const site = appUrl();
  try {
    await sendNotification({ endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } }, JSON.stringify(note), {
      TTL: KEEP_TRYING, timeout: GIVE_UP_AFTER,
      // Who to contact about them. On someone's own computer there is no address that works.
      vapidDetails: { subject: site.startsWith("https://") ? site : "mailto:nobody@example.com", publicKey: vapid.publicKey, privateKey: vapid.privateKey },
    });
    return null;
  } catch (error) {
    const status = error && typeof error === "object" && "statusCode" in error ? Number(error.statusCode) : 0;
    const place = new URL(device.endpoint).hostname;
    if (status !== 404 && status !== 410) return status ? `${place} answered ${status}` : `${place} couldn’t be reached`;
    const db = await getDb();
    await db.delete(pushDevices).where(eq(pushDevices.endpoint, device.endpoint));
    return "This device no longer takes notifications. Switch them off and on again.";
  }
}

/** Passes unread news on to the devices of whoever it's for. Marked before it's sent, so nobody hears the same thing twice. */
export async function sendPushes(now = new Date()): Promise<number> {
  const db = await getDb();
  const waiting = await db.select({ id: notices.id, userId: notices.userId, title: notices.title, detail: notices.detail, href: notices.href, role: users.role, client: workspaces.name }).from(notices)
    .innerJoin(users, eq(users.id, notices.userId))
    .innerJoin(organisations, and(eq(organisations.id, users.orgId), isNull(organisations.pausedAt)))
    .leftJoin(workspaces, eq(workspaces.id, notices.workspaceId))
    .leftJoin(members, and(eq(members.workspaceId, notices.workspaceId), eq(members.userId, users.id)))
    .where(and(
      isNull(notices.pushedAt), isNull(notices.readAt), gt(notices.createdAt, new Date(now.getTime() - TOO_OLD)), isNull(users.disabledAt), isNotNull(users.passwordHash),
      inArray(notices.userId, db.select({ id: pushDevices.userId }).from(pushDevices)), stillThere, stillAllowed(),
    )).orderBy(asc(notices.createdAt)).limit(500);
  if (!waiting.length) return 0;
  const mine = await db.update(notices).set({ pushedAt: now }).where(and(inArray(notices.id, waiting.map((n) => n.id)), isNull(notices.pushedAt), isNull(notices.readAt))).returning({ id: notices.id });
  const news = waiting.filter((n) => mine.some((m) => m.id === n.id));
  if (!news.length) return 0;
  const [vapid, devices] = await Promise.all([keys(), db.select({ userId: pushDevices.userId, endpoint: pushDevices.endpoint, p256dh: pushDevices.p256dh, auth: pushDevices.auth }).from(pushDevices)
    .innerJoin(sessions, and(eq(sessions.tokenHash, pushDevices.session), gt(sessions.expiresAt, now))).where(inArray(pushDevices.userId, [...new Set(news.map((n) => n.userId))]))]);

  const out = [...Map.groupBy(news, (n) => n.userId)].flatMap(([userId, list]) => {
    const notes: Note[] = list.length > MOST_AT_ONCE
      ? [{ title: count(list.length, "update"), body: list.map((n) => n.title).join("\n").slice(0, 400), href: list[0]!.role === "client" ? "/home" : "/inbox", tag: list[0]!.id }]
      : list.map((n) => ({ title: n.title.slice(0, 200), body: [n.detail?.slice(0, 400), n.role !== "client" && n.client].filter(Boolean).join("\n") || undefined, href: n.href, tag: n.id }));
    return devices.filter((d) => d.userId === userId).flatMap((device) => notes.map((note) => ({ device, note })));
  });
  const problems = (await Promise.all(out.map(({ device, note }) => send(device, note, vapid)))).filter((p) => p && !p.startsWith("This device"));
  if (problems.length) await noteProblem("Couldn’t send a notification", new Error(problems[0]!));
  return out.length - problems.length;
}

export async function sendTestPush(viewer: Viewer, endpoint: string): Promise<void> {
  const db = await getDb();
  const [device] = await db.select().from(pushDevices).where(and(eq(pushDevices.endpoint, endpoint), eq(pushDevices.userId, viewer.id)));
  if (!device) throw new NotFoundError();
  const problem = await send(device, { title: "Notifications work", body: "Your news will arrive like this.", href: viewer.role === "client" ? "/home" : "/inbox", tag: "test" }, await keys());
  if (problem) throw new UserError(problem.startsWith("This device") ? problem : `The notification didn’t go out: ${problem}. Try again in a moment.`);
}
