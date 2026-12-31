import "server-only";
import { and, asc, between, count, eq, gte, inArray, isNotNull, isNull, lt, lte } from "drizzle-orm";
import { z } from "zod";
import { getDb, type Db, type Tx } from "@/db";
import { attendance, holidays, notices, organisations, punches, saidOnce, shifts, users } from "@/db/schema";
import { addDays, clock, dayIn, dayWithin, fromLocal, longDate, monthDays, type Day } from "@/lib/dates";
import { daysLabel, duration, EARLY_MINUTES, LATE_MINUTES, RESULT_LABEL, RESULTS, resultFor, shiftLabel, shiftOn, type DayResult, type Shift } from "@/lib/shifts";
import type { Viewer } from "./accounts";
import { ownerOnly } from "./access";
import { NotFoundError, UserError } from "./errors";
import { holidayInput, parse, shiftInput, timesInput } from "./input";
import { forget } from "./notices";

/**
 * Times always come from the server's clock, never from the browser.
 * `now` is a parameter only so tests can move through a day.
 */
const MINUTE = 60_000;
/** After a long stop, old shifts are still recorded, but nobody is told about them hours late. */
const LOOK_BACK_DAYS = 7;
const NEWS_WITHIN = 12 * 60 * MINUTE;
/** Much later than this, "you haven’t clocked in yet" is no help any more. */
const LATE_NEWS_WITHIN = 3 * 60 * MINUTE;

type Row = typeof attendance.$inferSelect;
type Punch = typeof punches.$inferSelect;
export const news = (userId: string, title: string, detail?: string) => ({ userId, section: "attendance" as const, title, detail, href: "/attendance" });

const worked = (list: Pick<Punch, "inAt" | "outAt">[], until: Date) =>
  Math.floor(list.reduce((ms, p) => ms + Math.max(0, (p.outAt ?? until).getTime() - p.inAt.getTime()), 0) / MINUTE);

export async function member(db: Db | Tx, viewer: Viewer, userId: string) {
  const [user] = await db.select({ id: users.id, name: users.name }).from(users)
    .where(and(eq(users.id, parse(z.uuid(), userId)), eq(users.orgId, viewer.orgId), eq(users.role, "member"), isNull(users.disabledAt)));
  if (!user) throw new NotFoundError();
  return user;
}

/** Gives someone a shift, or takes it away with `null`. Days already over keep the result they had. */
export async function setShift(viewer: Viewer, userId: string, input: unknown, now = new Date()): Promise<void> {
  ownerOnly(viewer);
  const db = await getDb();
  await member(db, viewer, userId);
  await closeShifts(now); // Anything that ended under the old shift is settled first.
  await forget(userId, "shift");
  if (input === null) {
    await db.delete(shifts).where(eq(shifts.userId, userId));
    return;
  }
  const { fullHours, ...rest } = parse(shiftInput, input);
  const shift = { ...rest, fullMinutes: Math.round(fullHours * 60), setAt: now };
  await db.insert(shifts).values({ userId, ...shift }).onConflictDoUpdate({ target: shifts.userId, set: shift });
  await db.insert(notices).values({ ...news(userId, `Your shift is ${shiftLabel(shift)}, ${daysLabel(shift.days)}`, `Clock in when you start. ${duration(shift.fullMinutes)} of work counts as a full day.`), topic: "shift" });
}

/** The agency's days off between two days, by date. */
export async function holidaysBetween(db: Db | Tx, orgId: string, from: Day, to: Day): Promise<Map<Day, string>> {
  const rows = await db.select().from(holidays).where(and(eq(holidays.orgId, orgId), between(holidays.day, from, to)));
  return new Map(rows.map((h) => [h.day, h.name]));
}

type Current = { day: Day; start: Date; end: Date; fullMinutes: number; row: Row | null };
/** The shift someone is in now, or about to start. Just after midnight that can still be yesterday's. */
async function currentShift(db: Db | Tx, viewer: Viewer, now: Date): Promise<{ shift: typeof shifts.$inferSelect | null; current: Current | null; rows: Row[]; off: Map<Day, string> }> {
  const today = dayIn(viewer.timezone, now);
  const days = [addDays(today, -1), today, addDays(today, 1)];
  const [[shift], rows, off] = await Promise.all([
    db.select().from(shifts).where(eq(shifts.userId, viewer.id)),
    db.select().from(attendance).where(and(eq(attendance.userId, viewer.id), inArray(attendance.day, days))),
    holidaysBetween(db, viewer.orgId, days[0]!, days[2]!),
  ]);
  for (const day of days) {
    const row = rows.find((r) => r.day === day) ?? null;
    const planned = shift && !off.has(day) && shiftOn(shift, day, viewer.timezone);
    const at = row ? { start: row.startsAt, end: row.endsAt } : planned;
    if (!at || now >= at.end || now.getTime() < at.start.getTime() - EARLY_MINUTES * MINUTE) continue;
    return { shift: shift ?? null, current: { day, ...at, fullMinutes: row?.fullMinutes ?? shift!.fullMinutes, row }, rows, off };
  }
  return { shift: shift ?? null, current: null, rows, off };
}

export async function clockIn(viewer: Viewer, now = new Date()): Promise<void> {
  if (viewer.role !== "member") throw new NotFoundError();
  await closeShifts(now); // An earlier shift left open would otherwise block this one.
  const db = await getDb();
  await db.transaction(async (tx) => {
    const { shift, current } = await currentShift(tx, viewer, now);
    if (!shift && !current) throw new UserError("You don’t have a shift yet.");
    if (!current) throw new UserError(`You can clock in from ${EARLY_MINUTES} minutes before your shift until it ends.`);
    const { day, start, end, fullMinutes } = current;
    await tx.insert(attendance).values({ userId: viewer.id, day, startsAt: start, endsAt: end, fullMinutes }).onConflictDoNothing();
    // Locked, so two clicks can't start two clocks and the shift can't be closed halfway through.
    const [row] = await tx.select().from(attendance).where(and(eq(attendance.userId, viewer.id), eq(attendance.day, day))).for("update");
    if (row!.result === "leave") throw new UserError("You’re marked as on leave today. Ask for that to be changed first.");
    if (row!.closedAt) throw new UserError("This shift has already ended.");
    await tx.insert(punches).values({ userId: viewer.id, day, inAt: now }).onConflictDoNothing();
  });
  await forget(viewer.id, "late");
}

export async function clockOut(viewer: Viewer, now = new Date()): Promise<void> {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const [on] = await tx.select({ id: punches.id, endsAt: attendance.endsAt }).from(punches)
      .innerJoin(attendance, and(eq(attendance.userId, punches.userId), eq(attendance.day, punches.day)))
      .where(and(eq(punches.userId, viewer.id), isNull(punches.outAt))).for("update");
    if (on) await tx.update(punches).set({ outAt: now < on.endsAt ? now : on.endsAt }).where(eq(punches.id, on.id));
  });
}

export type MyClock =
  | { state: "none" }
  | { state: "off" | "leave"; changesAt: Date | null }
  | { state: "before"; start: string; opens: string; changesAt: Date }
  | { state: "ready" | "on" | "out"; start: string; end: string; minutes: number; since: Date | null; changesAt: Date }
  | { state: "done"; result: DayResult; minutes: number; changesAt: Date | null };

/** What the clock in the menu shows. `changesAt` is when it needs looking up again. */
export async function myClock(viewer: Viewer, now = new Date()): Promise<MyClock> {
  if (viewer.role !== "member") return { state: "none" };
  const db = await getDb();
  const { shift, current, rows, off } = await currentShift(db, viewer, now);
  const time = (at: Date) => clock(at, viewer.timezone);
  if (current) {
    const list = current.row ? await db.select().from(punches).where(and(eq(punches.userId, viewer.id), eq(punches.day, current.day))) : [];
    if (current.row?.result === "leave") return { state: "leave", changesAt: current.end };
    const on = list.find((p) => !p.outAt);
    return {
      state: on ? "on" : list.length ? "out" : "ready", start: time(current.start), end: time(current.end),
      minutes: worked(list.filter((p) => p.outAt), now), since: on?.inAt ?? null, changesAt: current.end,
    };
  }
  const today = dayIn(viewer.timezone, now);
  const upcoming = shift && [0, 1].map((n) => addDays(today, n)).filter((d) => !off.has(d) && !rows.some((r) => r.day === d && (r.closedAt || r.result)))
    .map((d) => shiftOn(shift, d, viewer.timezone)).find((s) => s && s.start > now);
  const opens = upcoming ? new Date(upcoming.start.getTime() - EARLY_MINUTES * MINUTE) : null;
  // The result stays up for the rest of the day, until it's nearly time for the next shift.
  const last = rows.filter((r) => r.closedAt && r.result && now.getTime() - r.endsAt.getTime() < 8 * 60 * MINUTE).at(-1);
  if (last) return last.result === "leave" ? { state: "leave", changesAt: opens } : { state: "done", result: last.result!, minutes: last.minutes, changesAt: opens };
  if (upcoming && dayIn(viewer.timezone, upcoming.start) === today) return { state: "before", start: time(upcoming.start), opens: time(opens!), changesAt: opens! };
  return shift ? { state: "off", changesAt: opens } : { state: "none" };
}

/** Records every shift that has ended, clocks out whoever is still in, and tells the team. Safe to run at any time, any number of times. */
export async function closeShifts(now = new Date()): Promise<number> {
  const db = await getDb();
  await addMissing(db, now);
  return db.transaction(async (tx) => {
    const due = await tx.select({ row: attendance, name: users.name, orgId: users.orgId, timezone: organisations.timezone }).from(attendance)
      .innerJoin(users, eq(users.id, attendance.userId)).innerJoin(organisations, eq(organisations.id, users.orgId))
      .where(and(isNull(attendance.closedAt), lte(attendance.endsAt, now))).orderBy(asc(users.name)).for("update", { of: attendance, skipLocked: true });
    if (!due.length) return 0;

    const finished = [];
    for (const { row, ...person } of due) {
      const mine = and(eq(punches.userId, row.userId), eq(punches.day, row.day));
      await tx.update(punches).set({ outAt: row.endsAt }).where(and(mine, isNull(punches.outAt)));
      const list = await tx.select().from(punches).where(mine).orderBy(asc(punches.inAt));
      const minutes = worked(list, row.endsAt);
      const result = row.result ?? resultFor(minutes, row.fullMinutes);
      await tx.update(attendance).set({ minutes, result, closedAt: now }).where(and(eq(attendance.userId, row.userId), eq(attendance.day, row.day)));
      finished.push({ ...person, userId: row.userId, day: row.day, endsAt: row.endsAt, minutes, result, list });
    }

    // People whose shifts end together share one message.
    const groups = Map.groupBy(finished.filter((f) => now.getTime() - f.endsAt.getTime() < NEWS_WITHIN), (f) => `${f.orgId} ${f.endsAt.getTime()}`);
    for (const group of groups.values()) {
      const { orgId, endsAt, timezone } = group[0]!;
      const everyone = await tx.select({ id: users.id, role: users.role }).from(users)
        .where(and(eq(users.orgId, orgId), inArray(users.role, ["owner", "member"]), isNull(users.disabledAt)));
      const summary = RESULTS.map((r) => [r, group.filter((g) => g.result === r).map((g) => g.name)] as const)
        .filter(([, names]) => names.length).map(([r, names]) => `${RESULT_LABEL[r]}: ${names.join(", ")}.`).join(" ");
      await tx.insert(notices).values(everyone.flatMap(({ id }) => {
        const own = group.find((g) => g.userId === id);
        const team = own && group.length === 1 ? [] : [news(id, `The shift ending at ${clock(endsAt, timezone)} is over`, summary)];
        if (!own || own.result === "leave") return team;
        const mine = own.result === "absent"
          ? news(id, "Your shift ended and you didn’t clock in", "It’s recorded as absent. If that’s wrong, ask for it to be corrected.")
          : news(id, `Shift complete: ${RESULT_LABEL[own.result].toLowerCase()}`, `You worked ${duration(own.minutes)}, from ${clock(own.list[0]?.inAt ?? endsAt, timezone)} to ${clock(own.list.at(-1)?.outAt ?? endsAt, timezone)}.`);
        return [...team, mine];
      }));
    }
    return finished.length;
  });
}

/** Everyone with a shift, in every agency, and the holidays since a day as "<agency> <day>". */
async function everyShift(db: Db, since: Day) {
  const plans = await db.select({ shift: shifts, name: users.name, orgId: users.orgId, timezone: organisations.timezone }).from(shifts)
    .innerJoin(users, eq(users.id, shifts.userId)).innerJoin(organisations, eq(organisations.id, users.orgId))
    .where(and(isNull(users.disabledAt), isNotNull(users.passwordHash), isNull(organisations.pausedAt))).orderBy(asc(users.name));
  const off = plans.length ? await db.select().from(holidays).where(and(inArray(holidays.orgId, [...new Set(plans.map((p) => p.orgId))]), gte(holidays.day, since))) : [];
  return { plans, free: new Set(off.map((h) => `${h.orgId} ${h.day}`)) };
}

/** Tells whoever should have started by now, and their owner. Once for each shift. */
export async function remindLate(now = new Date()): Promise<number> {
  const db = await getDb();
  const { plans, free } = await everyShift(db, addDays(dayIn("UTC", now), -2));
  const late = plans.flatMap(({ shift, name, orgId, timezone }) => {
    const today = dayIn(timezone, now);
    return [addDays(today, -1), today].flatMap((day) => {
      const at = shiftOn(shift, day, timezone);
      const since = at ? now.getTime() - at.start.getTime() : 0;
      if (!at || since <= LATE_MINUTES * MINUTE || since > LATE_NEWS_WITHIN || at.end <= now || at.start < shift.setAt || free.has(`${orgId} ${day}`)) return [];
      return [{ key: `late:${shift.userId}:${day}`, userId: shift.userId, name, orgId, day, start: at.start, started: clock(at.start, timezone) }];
    });
  });
  if (!late.length) return 0;
  const ids = late.map((l) => l.userId);
  const [said, rows] = await Promise.all([
    db.select({ key: saidOnce.key }).from(saidOnce).where(inArray(saidOnce.key, late.map((l) => l.key))),
    // A row is there once they clocked in, or when they're on leave.
    db.select({ userId: attendance.userId, day: attendance.day }).from(attendance).where(and(inArray(attendance.userId, ids), inArray(attendance.day, late.map((l) => l.day)))),
  ]);
  const left = late.filter((l) => !said.some((s) => s.key === l.key) && !rows.some((r) => r.userId === l.userId && r.day === l.day));
  if (!left.length) return 0;
  return db.transaction(async (tx) => {
    const mine = await tx.insert(saidOnce).values(left.map(({ key }) => ({ key, at: now }))).onConflictDoNothing().returning({ key: saidOnce.key });
    const tell = left.filter((l) => mine.some((m) => m.key === l.key));
    if (!tell.length) return 0;
    await tx.insert(notices).values(tell.map((l) => ({ ...news(l.userId, "You haven’t clocked in yet", `Your shift started at ${l.started}.`), topic: "late" })));
    const owners = await tx.select({ id: users.id, orgId: users.orgId }).from(users).where(and(inArray(users.orgId, tell.map((l) => l.orgId)), eq(users.role, "owner"), isNull(users.disabledAt)));
    for (const group of Map.groupBy(tell, (l) => `${l.orgId} ${l.start.getTime()}`).values()) {
      const owner = owners.find((o) => o.orgId === group[0]!.orgId);
      if (owner) await tx.insert(notices).values(news(owner.id, `Not clocked in yet: ${group.map((g) => g.name).join(", ")}`, `The shift started at ${group[0]!.started}.`));
    }
    return tell.length;
  });
}

/** Someone who never clocked in has no row yet, so make one for each shift they missed. */
async function addMissing(db: Db, now: Date): Promise<void> {
  const since = addDays(dayIn("UTC", now), -LOOK_BACK_DAYS - 2);
  const { plans, free } = await everyShift(db, since);
  if (!plans.length) return;
  const known = new Set((await db.select({ userId: attendance.userId, day: attendance.day }).from(attendance)
    .where(and(inArray(attendance.userId, plans.map((p) => p.shift.userId)), gte(attendance.day, since)))).map((r) => `${r.userId} ${r.day}`));
  const missed = plans.flatMap(({ shift, orgId, timezone }) => {
    const today = dayIn(timezone, now);
    return Array.from({ length: LOOK_BACK_DAYS + 1 }, (_, i) => addDays(today, -i)).flatMap((day) => {
      const at = shiftOn(shift, day, timezone);
      // A shift given partway through a day doesn't make that day an absence.
      if (!at || at.end > now || at.start < shift.setAt || known.has(`${shift.userId} ${day}`) || free.has(`${orgId} ${day}`)) return [];
      return [{ userId: shift.userId, day, startsAt: at.start, endsAt: at.end, fullMinutes: shift.fullMinutes }];
    });
  });
  if (missed.length) await db.insert(attendance).values(missed).onConflictDoNothing();
}

/** The day's row, locked. Made from the shift when there is none yet. */
async function dayRow(tx: Tx, orgId: string, timezone: string, userId: string, day: Day, now: Date): Promise<Row> {
  const [[shift], off] = [await tx.select().from(shifts).where(eq(shifts.userId, userId)), await holidaysBetween(tx, orgId, day, day)];
  const at = shift && !off.has(day) && shiftOn(shift, day, timezone);
  if (at) await tx.insert(attendance).values({ userId, day, startsAt: at.start, endsAt: at.end, fullMinutes: shift.fullMinutes, ...(at.end <= now ? { closedAt: now } : {}) }).onConflictDoNothing();
  const [row] = await tx.select().from(attendance).where(and(eq(attendance.userId, userId), eq(attendance.day, day))).for("update");
  if (!row) throw new UserError("That isn’t one of their working days.");
  return row;
}

/** Counts a day as something. Gives back what it counts as now, or undefined when nothing changed. */
export async function decide(tx: Tx, orgId: string, timezone: string, userId: string, day: Day, choice: DayResult | "clocked", now: Date): Promise<DayResult | null | undefined> {
  const row = await dayRow(tx, orgId, timezone, userId, day, now);
  const mine = and(eq(attendance.userId, userId), eq(attendance.day, day));
  const over = row.closedAt !== null;
  if (!over && choice !== "leave" && choice !== "clocked") throw new UserError("That shift isn’t over yet. For now you can only mark it as leave.");
  if (!over && choice === "leave") await tx.update(punches).set({ outAt: now }).where(and(eq(punches.userId, userId), eq(punches.day, day), isNull(punches.outAt)));
  if (choice === "leave") await tx.delete(notices).where(and(eq(notices.userId, userId), eq(notices.topic, "late"), isNull(notices.readAt)));
  const result = choice !== "clocked" ? choice : over ? resultFor(row.minutes, row.fullMinutes) : null;
  if (result === row.result) return undefined;
  // Taken off leave before the shift: forget the day, so it follows whatever shift they have by then.
  const started = await tx.$count(punches, and(eq(punches.userId, userId), eq(punches.day, day)));
  if (!result && !started) await tx.delete(attendance).where(mine);
  await tx.update(attendance).set({ result, decidedByOwner: choice !== "clocked" }).where(mine);
  return result;
}

/** The owner's correction. "clocked" goes back to what the clock says. Leave can be marked ahead of time. */
export async function setDay(viewer: Viewer, userId: string, day: string, value: unknown, now = new Date()): Promise<void> {
  ownerOnly(viewer);
  const db = await getDb();
  await member(db, viewer, userId);
  parse(z.iso.date(), day);
  const choice = parse(z.enum([...RESULTS, "clocked"]), value);
  await closeShifts(now);
  await db.transaction(async (tx) => {
    const result = await decide(tx, viewer.orgId, viewer.timezone, userId, day, choice, now);
    if (result === undefined) return;
    const when = dayWithin(day, dayIn(viewer.timezone, now));
    await tx.insert(notices).values(news(userId, result ? `${viewer.name} marked ${when} as ${RESULT_LABEL[result].toLowerCase()}` : `${viewer.name} took you off leave for ${when}`));
  });
}

/** Turns "10:00" to "13:30" into exact moments of that shift, and refuses times that can't be right. */
function readTimes(times: [string, string][], row: Pick<Row, "startsAt" | "endsAt">, day: Day, timezone: string, now: Date): { inAt: Date; outAt: Date }[] {
  const opens = new Date(row.startsAt.getTime() - EARLY_MINUTES * MINUTE);
  const at = (time: string) => {
    const same = fromLocal(`${day}T${time}`, timezone);
    return same < opens ? fromLocal(`${addDays(day, 1)}T${time}`, timezone) : same; // After midnight, in a night shift.
  };
  const list = times.map(([a, b]) => ({ inAt: at(a), outAt: at(b) })).sort((x, y) => x.inAt.getTime() - y.inAt.getTime());
  for (const [i, { inAt, outAt }] of list.entries()) {
    if (inAt < opens || outAt > row.endsAt || inAt > row.endsAt) throw new UserError(`Times have to be within the shift, from ${clock(opens, timezone)} to ${clock(row.endsAt, timezone)}.`);
    if (outAt <= inAt) throw new UserError("Each time out has to be after the time in.");
    if (list[i + 1] && list[i + 1]!.inAt < outAt) throw new UserError("Two of these times overlap.");
    if (outAt > now) throw new UserError("Those times haven’t happened yet.");
  }
  return list;
}

/** Checks times someone suggests, without changing anything. */
export async function checkTimes(viewer: Viewer, day: Day, times: [string, string][], now: Date): Promise<void> {
  const db = await getDb();
  const [[row], [shift], off] = await Promise.all([
    db.select().from(attendance).where(and(eq(attendance.userId, viewer.id), eq(attendance.day, day))),
    db.select().from(shifts).where(eq(shifts.userId, viewer.id)),
    holidaysBetween(db, viewer.orgId, day, day),
  ]);
  const planned = shift && !off.has(day) ? shiftOn(shift, day, viewer.timezone) : null;
  const at = row ?? (planned && { startsAt: planned.start, endsAt: planned.end });
  if (!at) throw new UserError("That isn’t one of your working days.");
  if (at.endsAt > now) throw new UserError("Your shift isn’t over yet. Ask once it has ended.");
  readTimes(times, at, day, viewer.timezone, now);
}

/** Puts the right times in place of what was clocked. The day then counts by those. */
export async function replaceTimes(tx: Tx, orgId: string, timezone: string, userId: string, day: Day, times: [string, string][], now: Date): Promise<DayResult> {
  const row = await dayRow(tx, orgId, timezone, userId, day, now);
  if (!row.closedAt) throw new UserError("That shift isn’t over yet. You can correct the times once it has ended.");
  const list = readTimes(times, row, day, timezone, now);
  await tx.delete(punches).where(and(eq(punches.userId, userId), eq(punches.day, day)));
  if (list.length) await tx.insert(punches).values(list.map((p) => ({ userId, day, ...p })));
  const minutes = worked(list, row.endsAt);
  const result = resultFor(minutes, row.fullMinutes);
  await tx.update(attendance).set({ minutes, result, decidedByOwner: false, timesEdited: true }).where(and(eq(attendance.userId, userId), eq(attendance.day, day)));
  return result;
}

export async function setTimes(viewer: Viewer, userId: string, day: string, input: unknown, now = new Date()): Promise<void> {
  ownerOnly(viewer);
  const db = await getDb();
  await member(db, viewer, userId);
  parse(z.iso.date(), day);
  const times = parse(timesInput, input);
  await closeShifts(now);
  await db.transaction(async (tx) => {
    const result = await replaceTimes(tx, viewer.orgId, viewer.timezone, userId, day, times, now);
    await tx.insert(notices).values(news(userId, `${viewer.name} corrected your times for ${dayWithin(day, dayIn(viewer.timezone, now))}`, `${times.map(([a, b]) => `${a} to ${b}`).join(", ")}. It counts as: ${RESULT_LABEL[result].toLowerCase()}.`));
  });
}

/** A day off for everyone. Whoever already clocked in that day keeps their hours. */
export async function addHoliday(viewer: Viewer, input: unknown, now = new Date()): Promise<void> {
  ownerOnly(viewer);
  const { day, name } = parse(holidayInput, input);
  const today = dayIn(viewer.timezone, now);
  if (day < addDays(today, -31) || day > addDays(today, 731)) throw new UserError("Choose a day from the last month to two years ahead.");
  const db = await getDb();
  await closeShifts(now);
  await db.transaction(async (tx) => {
    await tx.insert(holidays).values({ orgId: viewer.orgId, day, name }).onConflictDoUpdate({ target: [holidays.orgId, holidays.day], set: { name } });
    // Nobody was absent, or needs leave, on a holiday.
    const team = tx.select({ id: users.id }).from(users).where(eq(users.orgId, viewer.orgId));
    const empty = await tx.select({ userId: attendance.userId }).from(attendance).leftJoin(punches, and(eq(punches.userId, attendance.userId), eq(punches.day, attendance.day)))
      .where(and(inArray(attendance.userId, team), eq(attendance.day, day), isNull(punches.id)));
    if (empty.length) await tx.delete(attendance).where(and(eq(attendance.day, day), inArray(attendance.userId, empty.map((e) => e.userId))));
    if (day < today) return;
    const people = await tx.select({ id: users.id }).from(users).where(and(eq(users.orgId, viewer.orgId), eq(users.role, "member"), isNull(users.disabledAt)));
    if (people.length) await tx.insert(notices).values(people.map(({ id }) => news(id, `${name}: ${longDate(day, today)} is a holiday`, "Nobody has a shift that day.")));
  });
}

export async function removeHoliday(viewer: Viewer, day: string, now = new Date()): Promise<void> {
  ownerOnly(viewer);
  parse(z.iso.date(), day);
  // Taking an old one away would make everyone absent that day.
  if (day < dayIn(viewer.timezone, now)) throw new UserError("That holiday is over, so it stays.");
  const db = await getDb();
  await db.delete(holidays).where(and(eq(holidays.orgId, viewer.orgId), eq(holidays.day, day)));
}

export async function comingHolidays(viewer: Viewer, now = new Date()): Promise<{ day: Day; name: string }[]> {
  if (viewer.role === "client") throw new NotFoundError();
  const db = await getDb();
  return db.select({ day: holidays.day, name: holidays.name }).from(holidays)
    .where(and(eq(holidays.orgId, viewer.orgId), gte(holidays.day, dayIn(viewer.timezone, now)))).orderBy(asc(holidays.day)).limit(100);
}

export type Cell = {
  day: Day; state: DayResult | "on" | "out" | "due" | "off"; minutes: number; full: number; late: number; changed: boolean; over: boolean;
  /** The owner chose what it counts as, whatever the clock says. */
  decided: boolean;
  /** Should have started by now, but hasn't. */
  missing: boolean;
  shift: string | null; times: string[];
  /** The same times as [in, out], for putting them right. */
  clocked: [string, string][];
  holiday: string | null;
};
export type PersonWeek = { id: string; name: string; shift: Shift | null; cells: Cell[]; month: Record<DayResult, number> };

/** A week of attendance. The owner gets the whole team; a team member gets only themselves. */
export async function attendanceWeek(viewer: Viewer, week: Day[], now = new Date()): Promise<PersonWeek[]> {
  if (viewer.role === "client") throw new NotFoundError();
  const db = await getDb();
  const people = await db.select({ id: users.id, name: users.name, shift: shifts }).from(users).leftJoin(shifts, eq(shifts.userId, users.id))
    .where(and(eq(users.orgId, viewer.orgId), eq(users.role, "member"), isNull(users.disabledAt), viewer.role === "owner" ? undefined : eq(users.id, viewer.id))).orderBy(asc(users.name));
  if (!people.length) return [];
  const ids = people.map((p) => p.id);
  const month = week[3]!.slice(0, 7);
  const [off, rows, clocked, totals] = await Promise.all([
    holidaysBetween(db, viewer.orgId, week[0]!, week[6]!),
    db.select().from(attendance).where(and(inArray(attendance.userId, ids), between(attendance.day, week[0]!, week[6]!))),
    db.select().from(punches).where(and(inArray(punches.userId, ids), between(punches.day, week[0]!, week[6]!))).orderBy(asc(punches.inAt)),
    db.select({ userId: attendance.userId, result: attendance.result, n: count() }).from(attendance)
      .where(and(inArray(attendance.userId, ids), isNotNull(attendance.closedAt), gte(attendance.day, `${month}-01`), lt(attendance.day, `${addDays(`${month}-28`, 4).slice(0, 7)}-01`)))
      .groupBy(attendance.userId, attendance.result),
  ]);
  const time = (at: Date) => clock(at, viewer.timezone);
  const local = (at: Date) => time(at).padStart(5, "0");
  return people.map(({ id, name, shift }) => ({
    id, name, shift: shift && { startsAt: shift.startsAt, endsAt: shift.endsAt, days: shift.days, fullMinutes: shift.fullMinutes },
    month: Object.fromEntries(RESULTS.map((r) => [r, totals.find((t) => t.userId === id && t.result === r)?.n ?? 0])) as Record<DayResult, number>,
    cells: week.map((day): Cell => {
      const row = rows.find((r) => r.userId === id && r.day === day);
      const at = row ? { start: row.startsAt, end: row.endsAt } : shift && !off.has(day) && shiftOn(shift, day, viewer.timezone);
      const blank = { day, minutes: 0, full: row?.fullMinutes ?? shift?.fullMinutes ?? 0, late: 0, changed: false, over: false, decided: false, missing: false, shift: at ? `${time(at.start)} to ${time(at.end)}` : null, times: [], clocked: [], holiday: off.get(day) ?? null };
      const missing = Boolean(at && at.end > now && now.getTime() > at.start.getTime() + LATE_MINUTES * MINUTE);
      if (!row) return { ...blank, missing, state: at && at.end > now ? "due" : "off" };
      const list = clocked.filter((p) => p.userId === id && p.day === day);
      const late = list[0] ? Math.floor((list[0].inAt.getTime() - row.startsAt.getTime()) / MINUTE) : 0;
      return {
        ...blank, minutes: row.closedAt ? row.minutes : worked(list, now), late: late > LATE_MINUTES ? late : 0, changed: row.decidedByOwner || row.timesEdited, decided: row.decidedByOwner, over: row.closedAt !== null,
        state: row.result ?? (list.some((p) => !p.outAt) ? "on" : list.length ? "out" : "due"),
        times: list.map((p) => `${time(p.inAt)} to ${p.outAt ? time(p.outAt) : "now"}`),
        clocked: list.filter((p) => p.outAt).map((p): [string, string] => [local(p.inAt), local(p.outAt!)]),
      };
    }),
  }));
}

export type MonthPerson = { id: string; name: string; results: Record<DayResult, number>; minutes: number; late: number; days: { day: Day; shift: string; times: string; minutes: number; late: number; result: DayResult }[] };

/** Everyone's finished days in a month, such as "2026-12", for looking back and for paying people. */
export async function attendanceMonth(viewer: Viewer, month: string): Promise<{ people: MonthPerson[]; holidays: { day: Day; name: string }[] }> {
  ownerOnly(viewer);
  const [first, last] = monthDays(month);
  const db = await getDb();
  const [rows, off, team] = await Promise.all([
    db.select({ row: attendance, name: users.name }).from(attendance).innerJoin(users, eq(users.id, attendance.userId))
      .where(and(eq(users.orgId, viewer.orgId), isNotNull(attendance.closedAt), between(attendance.day, first, last))).orderBy(asc(attendance.day)),
    holidaysBetween(db, viewer.orgId, first, last),
    db.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.orgId, viewer.orgId), eq(users.role, "member"), isNull(users.disabledAt))),
  ]);
  const clocked = rows.length ? await db.select().from(punches).where(and(inArray(punches.userId, [...new Set(rows.map((r) => r.row.userId))]), between(punches.day, first, last))).orderBy(asc(punches.inAt)) : [];
  const byDay = Map.groupBy(clocked, (p) => `${p.userId} ${p.day}`);
  const time = (at: Date) => clock(at, viewer.timezone);
  const names = new Map([...team.map((t) => [t.id, t.name] as const), ...rows.map((r) => [r.row.userId, r.name] as const)]); // Also whoever left during the month.
  const people = [...names].map(([id, name]): MonthPerson => {
    const days = rows.filter((r) => r.row.userId === id).map(({ row }) => {
      const list = byDay.get(`${id} ${row.day}`) ?? [];
      const late = list[0] ? Math.floor((list[0].inAt.getTime() - row.startsAt.getTime()) / MINUTE) : 0;
      return { day: row.day, shift: `${time(row.startsAt)} to ${time(row.endsAt)}`, times: list.map((p) => `${time(p.inAt)} to ${time(p.outAt ?? row.endsAt)}`).join(", "), minutes: row.minutes, late: late > LATE_MINUTES ? late : 0, result: row.result! };
    });
    return {
      id, name, days, minutes: days.reduce((sum, d) => sum + d.minutes, 0), late: days.filter((d) => d.late).length,
      results: Object.fromEntries(RESULTS.map((r) => [r, days.filter((d) => d.result === r).length])) as Record<DayResult, number>,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
  return { people, holidays: [...off].map(([day, name]) => ({ day, name })).sort((a, b) => a.day.localeCompare(b.day)) };
}
