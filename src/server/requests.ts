import "server-only";
import { and, asc, desc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { z } from "zod";
import { getDb, type Db, type Tx } from "@/db";
import { attendance, notices, requests, shifts, users } from "@/db/schema";
import { addDays, dayIn, daysBetween, dayWithin, longDate, type Day } from "@/lib/dates";
import { RESULT_LABEL, shiftOn } from "@/lib/shifts";
import type { Viewer } from "./accounts";
import { ownerOnly } from "./access";
import { checkTimes, closeShifts, decide, holidaysBetween, news, replaceTimes } from "./attendance";
import { NotFoundError, UserError } from "./errors";
import { leaveInput, parse, reasonInput, timesInput } from "./input";

/** What a team member asks about their attendance, and the owner's answer. Nothing changes until the owner says yes. */

/** How far back something can still be put right. */
export const BACK_DAYS = 31;
const MOST_DAYS = 60;
const MOST_WAITING = 10;

const topic = (id: string) => `request:${id}`;
/** "24 December", or "24 December to 2 January". */
export const span = (from: Day, to: Day, today: Day) => from === to ? longDate(from, today) : `${longDate(from, today)} to ${longDate(to, today)}`;

/** The days in between on which they'd have to work. */
async function workingDays(db: Db | Tx, viewer: Pick<Viewer, "id" | "orgId" | "timezone">, from: Day, to: Day): Promise<Day[]> {
  // One after another, because a transaction has a single connection.
  const [shift] = await db.select().from(shifts).where(eq(shifts.userId, viewer.id));
  const off = await holidaysBetween(db, viewer.orgId, from, to);
  const rows = await db.select({ day: attendance.day }).from(attendance).where(and(eq(attendance.userId, viewer.id), gte(attendance.day, from), lte(attendance.day, to)));
  return Array.from({ length: daysBetween(from, to) + 1 }, (_, i) => addDays(from, i))
    .filter((day) => rows.some((r) => r.day === day) || (shift && !off.has(day) && shiftOn(shift, day, viewer.timezone)));
}

async function ask(viewer: Viewer, request: Pick<typeof requests.$inferInsert, "kind" | "fromDay" | "toDay" | "times" | "reason">, title: string): Promise<void> {
  const db = await getDb();
  await db.transaction(async (tx) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, viewer.id)).for("update"); // So two clicks don't ask twice.
    const waiting = await tx.select().from(requests).where(and(eq(requests.userId, viewer.id), eq(requests.status, "waiting")));
    if (waiting.some((r) => r.kind === request.kind && r.fromDay <= request.toDay && r.toDay >= request.fromDay)) throw new UserError("You’ve already asked about these days. Take that back first to ask again.");
    if (waiting.length >= MOST_WAITING) throw new UserError("Wait for an answer to what you’ve asked already.");
    const [made] = await tx.insert(requests).values({ ...request, userId: viewer.id }).returning({ id: requests.id });
    const owners = await tx.select({ id: users.id }).from(users).where(and(eq(users.orgId, viewer.orgId), eq(users.role, "owner"), isNull(users.disabledAt)));
    if (owners.length) await tx.insert(notices).values(owners.map(({ id }) => ({ ...news(id, title, request.reason ?? undefined), topic: topic(made!.id) })));
  });
}

export async function askLeave(viewer: Viewer, input: unknown, now = new Date()): Promise<void> {
  if (viewer.role !== "member") throw new NotFoundError();
  const { from, to, reason } = parse(leaveInput, input);
  const today = dayIn(viewer.timezone, now);
  if (from < addDays(today, -BACK_DAYS)) throw new UserError("That’s too long ago. You can ask up to a month back.");
  if (to > addDays(today, 366)) throw new UserError("Ask for leave at most a year ahead.");
  if (daysBetween(from, to) >= MOST_DAYS) throw new UserError(`Ask for at most ${MOST_DAYS} days at once.`);
  if (!(await workingDays(await getDb(), viewer, from, to)).length) throw new UserError("You don’t have a shift on those days.");
  await ask(viewer, { kind: "leave", fromDay: from, toDay: to, reason }, `${viewer.name} asks for leave, ${span(from, to, today)}`);
}

export async function askTimes(viewer: Viewer, day: string, input: unknown, why: unknown, now = new Date()): Promise<void> {
  if (viewer.role !== "member") throw new NotFoundError();
  parse(z.iso.date(), day);
  const [times, reason] = [parse(timesInput, input), parse(reasonInput, why)];
  const today = dayIn(viewer.timezone, now);
  if (day < addDays(today, -BACK_DAYS)) throw new UserError("That’s too long ago. You can ask up to a month back.");
  await checkTimes(viewer, day, times, now);
  await ask(viewer, { kind: "times", fromDay: day, toDay: day, times, reason }, `${viewer.name} asks to correct ${dayWithin(day, today)}: ${times.map(([a, b]) => `${a} to ${b}`).join(", ")}`);
}

export async function takeBack(viewer: Viewer, id: string): Promise<void> {
  parse(z.uuid(), id);
  const db = await getDb();
  await db.transaction(async (tx) => {
    const gone = await tx.delete(requests).where(and(eq(requests.id, id), eq(requests.userId, viewer.id), eq(requests.status, "waiting"))).returning({ id: requests.id });
    if (!gone.length) throw new UserError("That has been answered already.");
    await tx.delete(notices).where(and(eq(notices.topic, topic(id)), isNull(notices.readAt)));
  });
}

export async function answer(viewer: Viewer, id: string, yes: boolean, why: unknown, now = new Date()): Promise<void> {
  ownerOnly(viewer);
  parse(z.uuid(), id);
  const words = parse(reasonInput, why);
  await closeShifts(now);
  const db = await getDb();
  await db.transaction(async (tx) => {
    const [found] = await tx.select({ request: requests }).from(requests).innerJoin(users, eq(users.id, requests.userId))
      .where(and(eq(requests.id, id), eq(users.orgId, viewer.orgId), eq(users.role, "member"), isNull(users.disabledAt))).for("update", { of: requests });
    if (!found) throw new NotFoundError();
    const { request } = found;
    if (request.status !== "waiting") throw new UserError("That has been answered already.");
    const today = dayIn(viewer.timezone, now);
    let outcome = words ?? undefined;
    if (yes && request.kind === "leave") {
      const days = await workingDays(tx, { id: request.userId, orgId: viewer.orgId, timezone: viewer.timezone }, request.fromDay, request.toDay);
      const done = await tx.select({ day: attendance.day, minutes: attendance.minutes }).from(attendance).where(and(eq(attendance.userId, request.userId), inArray(attendance.day, days.length ? days : ["1970-01-01"])));
      // Days they did work stay as they were worked.
      for (const day of days.filter((d) => !done.some((r) => r.day === d && r.minutes > 0))) await decide(tx, viewer.orgId, viewer.timezone, request.userId, day, "leave", now);
    }
    if (yes && request.kind === "times") {
      const result = await replaceTimes(tx, viewer.orgId, viewer.timezone, request.userId, request.fromDay, request.times!, now);
      outcome = [`It counts as: ${RESULT_LABEL[result].toLowerCase()}.`, words].filter(Boolean).join(" ");
    }
    await tx.update(requests).set({ status: yes ? "approved" : "declined", answer: words, answeredAt: now }).where(eq(requests.id, id));
    await tx.delete(notices).where(and(eq(notices.topic, topic(id)), isNull(notices.readAt)));
    const about = request.kind === "leave" ? `your leave, ${span(request.fromDay, request.toDay, today)}` : `your times for ${dayWithin(request.fromDay, today)}`;
    await tx.insert(notices).values(news(request.userId, `${viewer.name} ${yes ? "approved" : "declined"} ${about}`, outcome));
  });
}

const columns = {
  id: requests.id, kind: requests.kind, fromDay: requests.fromDay, toDay: requests.toDay, times: requests.times, reason: requests.reason,
  status: requests.status, answer: requests.answer, name: users.name,
};
/** For the owner, everything waiting for an answer. For a team member, their own from lately. */
export async function listRequests(viewer: Viewer, now = new Date()) {
  if (viewer.role === "client") throw new NotFoundError();
  const db = await getDb();
  const from = db.select(columns).from(requests).innerJoin(users, eq(users.id, requests.userId));
  return viewer.role === "owner"
    ? from.where(and(eq(users.orgId, viewer.orgId), eq(requests.status, "waiting"), eq(users.role, "member"), isNull(users.disabledAt))).orderBy(asc(requests.fromDay)).limit(100)
    : from.where(and(eq(users.id, viewer.id), gte(requests.toDay, addDays(dayIn(viewer.timezone, now), -BACK_DAYS)))).orderBy(desc(requests.createdAt)).limit(10);
}
export type Asked = Awaited<ReturnType<typeof listRequests>>[number];
