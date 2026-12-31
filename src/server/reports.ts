import "server-only";
import { and, asc, eq, gte, inArray, isNotNull, isNull, lt } from "drizzle-orm";
import { z } from "zod";
import { getDb, type Db, type Tx } from "@/db";
import { activity, assignees, attendance, emails, members, notices, organisations, punches, reports, saidOnce, shifts, tasks, users, workspaces } from "@/db/schema";
import { sentence, type ActivityKind } from "@/lib/activity";
import { addDays, dayIn, dayLabel, dayWithin, fromLocal, weekOf, type Day } from "@/lib/dates";
import { didSomething, summary, type PersonReport, type TeamReport, type Work, type WorkItem } from "@/lib/reports";
import { duration, shiftOn, stateLabel } from "@/lib/shifts";
import type { Viewer } from "./accounts";
import { ownerOnly } from "./access";
import { attendanceWeek, type Cell } from "./attendance";
import { brandOf } from "./brand";
import { reportEmail } from "./emails";
import { NotFoundError, UserError } from "./errors";
import { parse, reportInput, reportSettingsInput } from "./input";
import { canReach, mailReady } from "./mail";
import { forget } from "./notices";

/**
 * The daily report. The app collects what each person did, they add a few words, and at a set time the owner gets everyone's day in one message.
 * Owners see everyone's. Team members only see their own, because a report names clients others may not work for.
 */
const MINUTE = 60_000;
/** After a long stop, yesterday's summary stays on its page but is no longer sent. */
const SEND_WITHIN = 6 * 60 * MINUTE;
const REMIND_BEFORE_SUMMARY = 30 * MINUTE;
const REMIND_BEFORE_END = 15 * MINUTE;

/** What counts as work, next to finishing tasks. Never the vault, people or billing. */
const ALSO: ActivityKind[] = ["task.added", "task.commented", "file.added", "file.version", "file.commented", "stage.set", "waiting.set", "call.set", "details.edited"];
const MOST_ALSO = 30;
const same = (a: WorkItem, b: WorkItem) => a.workspaceId === b.workspaceId && (a.taskId && b.taskId ? a.taskId === b.taskId : a.title === b.title);
const unique = (items: WorkItem[]) => items.filter((it, i) => items.findIndex((other) => same(it, other)) === i);
/** Two comments on one task are one thing done. */
const uniqueWords = (items: WorkItem[]) => items.filter((it, i) => items.findIndex((other) => it.workspaceId === other.workspaceId && it.title === other.title) === i);

type Place = Pick<Viewer, "orgId" | "timezone">;

/** What each of these people did on a day, from the tasks and the activity history. `doing` is always as it is now. */
async function collect(db: Db, { orgId, timezone }: Place, ids: string[], day: Day): Promise<Map<string, Work>> {
  const work = new Map(ids.map((id): [string, Work] => [id, { done: [], doing: [], also: [] }]));
  if (!ids.length) return work;
  const [from, to] = [fromLocal(`${day}T00:00`, timezone), fromLocal(`${addDays(day, 1)}T00:00`, timezone)];
  const task = { title: tasks.title, taskId: tasks.id, workspaceId: workspaces.id, client: workspaces.name };
  const given = () => db.select({ who: assignees.userId, ...task }).from(assignees).innerJoin(tasks, eq(tasks.id, assignees.taskId)).innerJoin(workspaces, eq(workspaces.id, tasks.workspaceId));
  const [done, doing, acts] = await Promise.all([
    given().where(and(eq(workspaces.orgId, orgId), inArray(assignees.userId, ids), eq(tasks.status, "done"), gte(tasks.doneAt, from), lt(tasks.doneAt, to))).orderBy(asc(tasks.doneAt)),
    given().where(and(eq(workspaces.orgId, orgId), isNull(workspaces.archivedAt), inArray(assignees.userId, ids), eq(tasks.status, "doing"))).orderBy(asc(tasks.dueOn), asc(tasks.createdAt)),
    db.select({ who: activity.actorId, kind: activity.kind, subject: activity.subject, detail: activity.detail, section: activity.section, workspaceId: workspaces.id, client: workspaces.name })
      .from(activity).innerJoin(workspaces, eq(workspaces.id, activity.workspaceId))
      .where(and(eq(workspaces.orgId, orgId), inArray(activity.actorId, ids), inArray(activity.kind, ALSO), gte(activity.at, from), lt(activity.at, to))).orderBy(asc(activity.id)),
  ]);
  for (const { who, ...t } of done) work.get(who)!.done.push({ ...t, section: "tasks" });
  for (const { who, ...t } of doing) work.get(who)!.doing.push({ ...t, section: "tasks" });
  for (const { who, kind, subject, detail, section, workspaceId, client } of acts) {
    const words = sentence(kind, subject, detail).pieces.map((p) => p.text).join("");
    work.get(who)!.also.push({ title: words[0]!.toUpperCase() + words.slice(1), client, workspaceId, section: section as WorkItem["section"] });
  }
  for (const it of work.values()) it.also = uniqueWords(it.also).slice(0, MOST_ALSO);
  return work;
}

/** A past day keeps what was saved then, and adds what happened after that. */
const together = (saved: Work | undefined, live: Work, past: boolean): Work => !past ? live
  : { done: unique([...(saved?.done ?? []), ...live.done]), also: uniqueWords([...(saved?.also ?? []), ...live.also]), doing: (saved?.doing ?? []).filter((d) => !live.done.some((t) => same(t, d))) };

const byTheClock = (cell: Cell | undefined) => cell && cell.state !== "off" ? [stateLabel(cell), cell.minutes > 0 && duration(cell.minutes)].filter(Boolean).join(", ") : null;
const wasThere = (cell: Cell | undefined) => Boolean(cell && ["on", "out", "full", "half", "short"].includes(cell.state));

/** Everyone's day, for the owner. */
export async function teamReport(viewer: Viewer, day: Day, now = new Date()): Promise<TeamReport> {
  ownerOnly(viewer);
  parse(z.iso.date(), day);
  const db = await getDb();
  const [saved, week] = await Promise.all([
    db.select({ report: reports, name: users.name }).from(reports).innerJoin(users, eq(users.id, reports.userId)).where(and(eq(users.orgId, viewer.orgId), eq(users.role, "member"), eq(reports.day, day))),
    attendanceWeek(viewer, weekOf(day), now),
  ]);
  // Also whoever has left since, if they have a report.
  const people = new Map([...saved.map((s) => [s.report.userId, s.name] as const), ...week.map((p) => [p.id, p.name] as const)]);
  const live = await collect(db, viewer, [...people.keys()], day);
  const past = day < dayIn(viewer.timezone, now);
  const all = [...people].map(([id, name]) => {
    const row = saved.find((s) => s.report.userId === id)?.report;
    const cell = week.find((p) => p.id === id)?.cells.find((c) => c.day === day);
    const person: PersonReport = { id, name, sentAt: row?.sentAt ?? null, note: row?.note ?? null, stuck: row?.stuck ?? null, next: row?.next ?? null, work: together(row?.work, live.get(id)!, past), status: byTheClock(cell) };
    return { person, cell, there: person.sentAt !== null || didSomething(person.work) || wasThere(cell) };
  }).sort((a, b) => a.person.name.localeCompare(b.person.name));
  const away = Map.groupBy(all.filter((p) => !p.there && p.cell && p.cell.state !== "off"), (p) => stateLabel(p.cell!));
  return {
    day, label: dayLabel(day), people: all.filter((p) => p.there).map((p) => p.person),
    away: [...away].map(([label, list]) => `${label}: ${list.map((p) => p.person.name).join(", ")}.`).join(" ") || null,
  };
}

/** People can write today's report, and yesterday's for whoever works past midnight or forgot. */
export const canWrite = (day: Day, today: Day) => day === today || day === addDays(today, -1);

/** Someone's own day. Clients they no longer work for are left out of it. */
export async function myReport(viewer: Viewer, day: Day, now = new Date()): Promise<PersonReport> {
  if (viewer.role !== "member") throw new NotFoundError();
  parse(z.iso.date(), day);
  const db = await getDb();
  const [[row], live, access, week] = await Promise.all([
    db.select().from(reports).where(and(eq(reports.userId, viewer.id), eq(reports.day, day))),
    collect(db, viewer, [viewer.id], day),
    db.select().from(members).where(eq(members.userId, viewer.id)),
    attendanceWeek(viewer, weekOf(day), now),
  ]);
  const work = together(row?.work, live.get(viewer.id)!, day < dayIn(viewer.timezone, now));
  const mine = (items: WorkItem[]) => items.filter((it) => access.some((m) => m.workspaceId === it.workspaceId && m[it.section]));
  return {
    id: viewer.id, name: viewer.name, sentAt: row?.sentAt ?? null, note: row?.note ?? null, stuck: row?.stuck ?? null, next: row?.next ?? null,
    work: { done: mine(work.done), doing: mine(work.doing), also: mine(work.also) }, status: byTheClock(week[0]?.cells.find((c) => c.day === day)),
  };
}

const summaryKey = (orgId: string, day: Day) => `reports:${orgId}:${day}`;
/** Held while a report is saved or the summary is made, so nobody's report falls between the two. */
const lockAgency = (tx: Tx, orgId: string) => tx.select({ id: organisations.id }).from(organisations).where(eq(organisations.id, orgId)).for("no key update");

export async function writeReport(viewer: Viewer, day: string, input: unknown, now = new Date()): Promise<void> {
  if (viewer.role !== "member") throw new NotFoundError();
  parse(z.iso.date(), day);
  const words = parse(reportInput, input);
  const today = dayIn(viewer.timezone, now);
  if (!canWrite(day, today)) throw new UserError("You can write a report for today or yesterday.");
  const db = await getDb();
  const live = (await collect(db, viewer, [viewer.id], day)).get(viewer.id)!;
  await db.transaction(async (tx) => {
    await lockAgency(tx, viewer.orgId);
    const [before] = await tx.select().from(reports).where(and(eq(reports.userId, viewer.id), eq(reports.day, day)));
    const work = together(before?.work, live, day < today);
    if (!words.note && !words.stuck && !words.next && !didSomething(work)) throw new UserError("Write a few words about your day first.");
    const set = { ...words, work, sentAt: before?.sentAt ?? now };
    await tx.insert(reports).values({ userId: viewer.id, day, ...set }).onConflictDoUpdate({ target: [reports.userId, reports.day], set });
    // The summary has everyone else. Someone who writes after it gets a message of their own.
    if (before?.sentAt || !(await tx.$count(saidOnce, eq(saidOnce.key, summaryKey(viewer.orgId, day))))) return;
    const owners = await tx.select({ id: users.id }).from(users).where(and(eq(users.orgId, viewer.orgId), eq(users.role, "owner"), isNull(users.disabledAt)));
    if (owners.length) await tx.insert(notices).values(owners.map(({ id }) => ({
      userId: id, section: "reports" as const, title: `${viewer.name} wrote their report for ${dayWithin(day, today)}`, detail: (words.stuck ? `Stuck: ${words.stuck}` : words.note ?? words.next)?.slice(0, 200), href: `/reports?day=${day}`,
    })));
  });
  await forget(viewer.id, `write:${day}`);
}

export async function reportSettings(viewer: Viewer): Promise<{ on: boolean; at: string }> {
  if (viewer.role === "client") throw new NotFoundError();
  const db = await getDb();
  const [org] = await db.select({ on: organisations.reportsOn, at: organisations.reportsAt }).from(organisations).where(eq(organisations.id, viewer.orgId));
  return org!;
}

export async function saveReportSettings(viewer: Viewer, input: unknown): Promise<void> {
  ownerOnly(viewer);
  const { on, at } = parse(reportSettingsInput, input);
  const db = await getDb();
  await db.update(organisations).set({ reportsOn: on, reportsAt: at }).where(eq(organisations.id, viewer.orgId));
}

/** Asks people to write theirs, shortly before their shift ends or the summary goes out. Once a day, and not on a day off. */
export async function remindToReport(now = new Date()): Promise<number> {
  const db = await getDb();
  const everyone = await db.select({ id: users.id, orgId: users.orgId, timezone: organisations.timezone, at: organisations.reportsAt, shift: shifts }).from(users)
    .innerJoin(organisations, eq(organisations.id, users.orgId)).leftJoin(shifts, eq(shifts.userId, users.id))
    .where(and(eq(users.role, "member"), isNull(users.disabledAt), isNotNull(users.passwordHash), eq(organisations.reportsOn, true), isNull(organisations.pausedAt)));
  const due = everyone.flatMap((p) => {
    const day = dayIn(p.timezone, now);
    const summaryAt = fromLocal(`${day}T${p.at}`, p.timezone).getTime();
    const ends = p.shift && shiftOn(p.shift, day, p.timezone)?.end.getTime();
    const from = Math.min(summaryAt - REMIND_BEFORE_SUMMARY, ends ? ends - REMIND_BEFORE_END : Infinity);
    return now.getTime() >= from && now.getTime() < summaryAt ? [{ ...p, day, key: `write:${p.id}:${day}` }] : [];
  });
  if (!due.length) return 0;
  const [ids, days] = [due.map((p) => p.id), [...new Set(due.map((p) => p.day))]];
  const [said, written, rows, clocked] = await Promise.all([
    db.select({ key: saidOnce.key }).from(saidOnce).where(inArray(saidOnce.key, due.map((p) => p.key))),
    db.select({ id: reports.userId, day: reports.day }).from(reports).where(and(inArray(reports.userId, ids), inArray(reports.day, days), isNotNull(reports.sentAt))),
    db.select({ id: attendance.userId, day: attendance.day, result: attendance.result }).from(attendance).where(and(inArray(attendance.userId, ids), inArray(attendance.day, days))),
    db.selectDistinct({ id: punches.userId, day: punches.day }).from(punches).where(and(inArray(punches.userId, ids), inArray(punches.day, days))),
  ]);
  const has = (list: { id: string; day: Day }[], p: (typeof due)[number]) => list.some((it) => it.id === p.id && it.day === p.day);
  const open = due.filter((p) => !said.some((s) => s.key === p.key) && !has(written, p) && !has(rows.filter((r) => r.result === "leave"), p));
  let told = 0;
  for (const p of open) {
    if (!has(clocked, p) && !didSomething((await collect(db, p, [p.id], p.day)).get(p.id)!)) continue; // Not at work today, as far as anyone can tell.
    told += await db.transaction(async (tx) => {
      const mine = await tx.insert(saidOnce).values({ key: p.key, at: now }).onConflictDoNothing().returning({ key: saidOnce.key });
      if (mine.length) await tx.insert(notices).values({ userId: p.id, section: "reports", title: "Write your daily report", detail: "What you finished is already in it. Add a few words before you go.", href: "/reports", topic: `write:${p.day}` });
      return mine.length;
    });
  }
  return told;
}

/** Sends each owner everyone's day, at the time they chose. Once a day, and nothing on a day nobody worked. */
export async function sendReports(now = new Date()): Promise<number> {
  const db = await getDb();
  const agencies = await db.select({ orgId: organisations.id, orgName: organisations.name, timezone: organisations.timezone, at: organisations.reportsAt }).from(organisations)
    .where(and(eq(organisations.reportsOn, true), isNull(organisations.pausedAt)));
  const due = agencies.flatMap((org) => {
    const today = dayIn(org.timezone, now);
    return [addDays(today, -1), today].flatMap((day) => {
      const since = now.getTime() - fromLocal(`${day}T${org.at}`, org.timezone).getTime();
      return since >= 0 && since < SEND_WITHIN ? [{ ...org, day, key: summaryKey(org.orgId, day) }] : [];
    });
  });
  if (!due.length) return 0;
  const said = await db.select({ key: saidOnce.key }).from(saidOnce).where(inArray(saidOnce.key, due.map((d) => d.key)));
  let sent = 0;
  for (const { key, day, ...org } of due.filter((d) => !said.some((s) => s.key === d.key))) {
    const [owner] = await db.select({ id: users.id, name: users.name, email: users.email, role: users.role, jobTitle: users.jobTitle, mail: users.mailReports }).from(users)
      .where(and(eq(users.orgId, org.orgId), eq(users.role, "owner"), isNull(users.disabledAt)));
    if (!owner) continue;
    const [brand, report] = await Promise.all([brandOf(org.orgId), teamReport({ ...owner, ...org }, day, now)]);
    sent += await db.transaction(async (tx) => {
      await lockAgency(tx, org.orgId);
      const written = await tx.select({ id: reports.userId }).from(reports).innerJoin(users, eq(users.id, reports.userId)).where(and(eq(users.orgId, org.orgId), eq(users.role, "member"), eq(reports.day, day), isNotNull(reports.sentAt)));
      if (written.some((w) => !report.people.some((p) => p.id === w.id && p.sentAt))) return 0; // Someone sent theirs just now. The next round has it.
      const mine = await tx.insert(saidOnce).values({ key, at: now }).onConflictDoNothing().returning({ key: saidOnce.key });
      if (!mine.length) return 0;
      if (!report.people.length) return 0;
      // What was in progress can't be looked up later, so it's kept as it is now.
      for (const p of report.people) await tx.insert(reports).values({ userId: p.id, day, work: p.work }).onConflictDoUpdate({ target: [reports.userId, reports.day], set: { work: p.work } });
      const byMail = owner.mail && mailReady() && canReach(owner.email);
      const wrote = report.people.filter((p) => p.sentAt).length;
      await tx.insert(notices).values({
        userId: owner.id, section: "reports", title: `Daily report: ${wrote} of ${report.people.length} wrote one`, detail: summary(report), href: `/reports?day=${day}`,
        emailedAt: byMail ? now : null, // It gets an email of its own, with everything in it.
      });
      if (byMail) await tx.insert(emails).values({ userId: owner.id, ...reportEmail(report, brand), nextTryAt: now });
      return 1;
    });
  }
  return sent;
}

/** Whether the summary of a day already went out. */
export async function summarySent(viewer: Viewer, day: Day): Promise<boolean> {
  ownerOnly(viewer);
  const db = await getDb();
  return (await db.$count(saidOnce, eq(saidOnce.key, summaryKey(viewer.orgId, day)))) > 0;
}
