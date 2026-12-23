import { and, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/db";
import { attendance, notices, shifts } from "@/db/schema";
import { addDays, dayIn, fromLocal, weekOf } from "@/lib/dates";
import { daysLabel, duration, resultFor, shiftOn } from "@/lib/shifts";
import type { Viewer } from "@/server/accounts";
import { attendanceWeek, clockIn, clockOut, closeShifts, myClock, setDay, setShift } from "@/server/attendance";
import { NotFoundError, UserError } from "@/server/errors";
import { inbox, unreadCount } from "@/server/notices";
import { setRemoved } from "@/server/people";
import { agency } from "./setup";

const hidden = (p: Promise<unknown>) => expect(p).rejects.toBeInstanceOf(NotFoundError);
const refused = (p: Promise<unknown>, message = /./) => expect(p).rejects.toThrow(message);
const TZ = "Asia/Kolkata";
const DAY = "2026-03-02"; // A Monday.
const at = (time: string, day = DAY) => fromLocal(`${day}T${time}`, TZ);
const office = { startsAt: "10:00", endsAt: "19:00", days: [1, 2, 3, 4, 5], fullHours: 8 };

let a: Awaited<ReturnType<typeof agency>>;
let other: Awaited<ReturnType<typeof agency>>;
beforeAll(async () => { a = await agency(); other = await agency("Other"); });
beforeEach(async () => {
  const db = await getDb();
  for (const table of [shifts, attendance, notices]) await db.delete(table);
  await setShift(a.owner, a.ekansh.id, office, at("08:00"));
});
const cell = async (who: Viewer, now: Date, day = DAY) => (await attendanceWeek(a.owner, weekOf(day), now)).find((p) => p.id === who.id)!.cells.find((c) => c.day === day)!;
const told = async (who: Viewer) => (await inbox(who)).filter((n) => !n.title.startsWith("Your shift is")).map((n) => `${n.title}. ${n.detail ?? ""}`);

describe("shift rules", () => {
  it("work out full, half, short and absent", () => {
    expect([480, 479, 240, 239, 1, 0].map((m) => resultFor(m, 480))).toEqual(["full", "half", "half", "short", "short", "absent"]);
  });
  it("handle nights and days off", () => {
    const night = { startsAt: "22:00", endsAt: "06:00", days: [1], fullMinutes: 420 };
    expect(shiftOn(night, DAY, TZ)).toEqual({ start: at("22:00"), end: at("06:00", "2026-03-03") });
    expect(shiftOn(night, "2026-03-03", TZ)).toBeNull();
  });
  it("read well", () => {
    expect([485, 480, 45, 0].map(duration)).toEqual(["8 h 5 min", "8 h", "45 min", "0 min"]);
    expect([[1, 2, 3, 4, 5, 6], [1, 3, 5], [7], [1, 2, 3, 4, 5, 6, 7]].map(daysLabel)).toEqual(["Mon to Sat", "Mon, Wed and Fri", "Sun", "every day"]);
  });
});

describe("clocking in", () => {
  it("only works around your own shift", async () => {
    await refused(clockIn(a.ekansh, at("09:29")), /30 minutes before/);
    await refused(clockIn(a.ashutosh, at("10:00")), /don’t have a shift/);
    await hidden(clockIn(a.owner, at("10:00")));
    await hidden(clockIn(a.ralvon.client, at("10:00")));
    await clockIn(a.ekansh, at("09:30"));
    expect(await myClock(a.ekansh, at("09:45"))).toMatchObject({ state: "on", since: at("09:30") });
    await refused(clockIn(a.ekansh, at("19:00")), /30 minutes before/);
    await refused(clockIn(a.ekansh, at("10:00", "2026-03-07")), /30 minutes before/);
  });

  it("counts two clicks once, and adds up the parts of a day", async () => {
    await Promise.all([clockIn(a.ekansh, at("10:00")), clockIn(a.ekansh, at("10:00"))]);
    await clockOut(a.ekansh, at("13:00"));
    await clockOut(a.ekansh, at("13:05"));
    expect(await myClock(a.ekansh, at("13:30"))).toMatchObject({ state: "out", minutes: 180 });
    await clockIn(a.ekansh, at("14:00"));
    expect(await cell(a.ekansh, at("15:00"))).toMatchObject({ state: "on", minutes: 240, late: 0, times: ["10:00 to 13:00", "14:00 to now"] });
  });
});

describe("the end of a shift", () => {
  it("clocks out whoever is still in and tells everyone, once", async () => {
    await setShift(a.owner, a.ashutosh.id, office, at("08:00"));
    await clockIn(a.ekansh, at("10:25"));
    await clockIn(a.ashutosh, at("10:00"));
    await clockOut(a.ashutosh, at("14:30"));
    expect(await closeShifts(at("18:59"))).toBe(0);
    await Promise.all([closeShifts(at("19:00")), closeShifts(at("19:00"))]);
    await closeShifts(at("19:01"));

    const summary = "The shift ending at 19:00 is over. Full day: Ekansh. Half day: Ashutosh.";
    expect(await told(a.owner)).toEqual([summary]);
    expect((await told(a.ekansh)).sort()).toEqual(["Shift complete: full day. You worked 8 h 35 min, from 10:25 to 19:00.", summary]);
    expect((await told(a.ashutosh)).sort()).toEqual(["Shift complete: half day. You worked 4 h 30 min, from 10:00 to 14:30.", summary]);
    expect(await told(a.ralvon.client)).toEqual([]);
    expect(await unreadCount(a.owner)).toBe(1);
    expect(await cell(a.ekansh, at("20:00"))).toMatchObject({ state: "full", late: 25, over: true });
    expect(await myClock(a.ekansh, at("19:01"))).toMatchObject({ state: "done", result: "full", minutes: 515 });
    await refused(clockIn(a.ekansh, at("19:01")));
  });

  it("keeps different shift times and other agencies apart", async () => {
    await setShift(other.owner, other.ekansh.id, office, at("08:00"));
    await setShift(a.owner, a.ashutosh.id, { ...office, endsAt: "20:00" }, at("08:00"));
    await clockIn(a.ekansh, at("10:00"));
    await closeShifts(at("19:00"));
    expect(await told(a.owner)).toEqual(["The shift ending at 19:00 is over. Full day: Ekansh."]);
    expect(await told(other.owner)).toEqual(["The shift ending at 19:00 is over. Absent: Ekansh."]);
    await closeShifts(at("20:00"));
    expect(await told(a.owner)).toHaveLength(2);
  });

  it("records missed shifts after a stop, without late news", async () => {
    expect(await closeShifts(at("12:00", "2026-03-05"))).toBe(3);
    for (const day of [DAY, "2026-03-03", "2026-03-04"]) expect((await cell(a.ekansh, at("12:00", "2026-03-05"), day)).state).toBe("absent");
    expect(await told(a.owner)).toEqual([]);
  });

  it("works for a night shift, on the day it started", async () => {
    await setShift(a.owner, a.ekansh.id, { startsAt: "22:00", endsAt: "06:00", days: [1], fullHours: 7 }, at("09:00"));
    await clockIn(a.ekansh, at("00:30", "2026-03-03"));
    await closeShifts(at("06:00", "2026-03-03"));
    expect(await cell(a.ekansh, at("06:01", "2026-03-03"))).toMatchObject({ state: "half", minutes: 330, late: 150 });
  });

  it("doesn't count someone absent on a day they were given a shift halfway through", async () => {
    await setShift(a.owner, a.ashutosh.id, office, at("15:00"));
    await clockIn(a.ekansh, at("15:00"));
    await closeShifts(at("19:00"));
    expect((await cell(a.ashutosh, at("19:01"))).state).toBe("off");
  });
});

describe("the owner", () => {
  it("is the only one who sets shifts or changes days", async () => {
    for (const who of [a.ekansh, a.ralvon.client]) {
      await hidden(setShift(who, a.ekansh.id, office));
      await hidden(setDay(who, a.ekansh.id, DAY, "full", at("20:00")));
    }
    await hidden(setShift(other.owner, a.ekansh.id, office));
    await hidden(setDay(other.owner, a.ekansh.id, DAY, "full", at("20:00")));
    await hidden(setShift(a.owner, a.ralvon.client.id, office));
    await hidden(attendanceWeek(a.ralvon.client, weekOf(DAY)));
    expect((await attendanceWeek(a.ekansh, weekOf(DAY))).map((p) => p.name)).toEqual(["Ekansh"]);
  });

  it("can't save a shift that makes no sense", async () => {
    for (const bad of [{ endsAt: "10:00" }, { days: [] }, { fullHours: 10 }, { startsAt: "25:00" }, { days: [8] }]) {
      await expect(setShift(a.owner, a.ekansh.id, { ...office, ...bad }, at("08:00"))).rejects.toBeInstanceOf(UserError);
    }
  });

  it("marks leave ahead, which stops clocking in", async () => {
    await setDay(a.owner, a.ekansh.id, DAY, "leave", at("08:30"));
    await refused(clockIn(a.ekansh, at("10:00")), /on leave/);
    await closeShifts(at("19:00"));
    expect(await told(a.owner)).toEqual(["The shift ending at 19:00 is over. On leave: Ekansh."]);
    expect(await told(a.ekansh)).toEqual(["Atul marked today as on leave. "]);
    await refused(setDay(a.owner, a.ekansh.id, "2026-03-07", "leave", at("20:00")), /working days/);
  });

  it("takes leave back, and the day follows a new shift", async () => {
    await setDay(a.owner, a.ekansh.id, DAY, "leave", at("08:30"));
    await setDay(a.owner, a.ekansh.id, DAY, "clocked", at("08:40"));
    await setShift(a.owner, a.ekansh.id, { ...office, startsAt: "11:00" }, at("08:50"));
    expect(await cell(a.ekansh, at("11:05"))).toMatchObject({ state: "due", missing: false, shift: "11:00 to 19:00" });
    expect(await cell(a.ekansh, at("11:20"))).toMatchObject({ state: "due", missing: true });
    await clockIn(a.ekansh, at("11:20"));
    expect(await cell(a.ekansh, at("11:21"))).toMatchObject({ state: "on", late: 20 });
  });

  it("corrects a finished day, tells the person, and can go back to the clock", async () => {
    await refused(setDay(a.owner, a.ekansh.id, DAY, "full", at("12:00")), /isn’t over/);
    await clockIn(a.ekansh, at("10:00"));
    await clockOut(a.ekansh, at("15:00"));
    await closeShifts(at("19:00"));
    await setDay(a.owner, a.ekansh.id, DAY, "full", at("20:00"));
    expect(await cell(a.ekansh, at("20:00"))).toMatchObject({ state: "full", changed: true, minutes: 300 });
    expect((await told(a.ekansh))[0]).toBe("Atul marked today as full day. ");
    await setDay(a.owner, a.ekansh.id, DAY, "clocked", at("20:00"));
    expect(await cell(a.ekansh, at("20:00"))).toMatchObject({ state: "half", changed: false });
  });

  it("leaves only the newest shift message unread", async () => {
    await setShift(a.owner, a.ekansh.id, { ...office, startsAt: "11:00" }, at("08:10"));
    expect((await inbox(a.ekansh)).map((n) => n.title)).toEqual(["Your shift is 11:00 to 19:00, Mon to Fri"]);
  });

  it("changes a shift without rewriting the past", async () => {
    await closeShifts(at("20:00"));
    await setShift(a.owner, a.ekansh.id, { ...office, startsAt: "12:00", endsAt: "20:00", fullHours: 7 }, at("09:00", "2026-03-03"));
    expect((await cell(a.ekansh, at("09:00", "2026-03-03"))).shift).toBe("10:00 to 19:00");
    expect((await cell(a.ekansh, at("09:00", "2026-03-03"), "2026-03-03")).shift).toBe("12:00 to 20:00");
  });

  it("counts only days in the month shown", async () => {
    const db = await getDb();
    const week = weekOf("2026-02-26");
    await db.insert(attendance).values(["2026-01-31", "2026-02-01", "2026-02-28", "2026-03-01"].map((day) => ({ userId: a.ekansh.id, day, startsAt: at("10:00", day), endsAt: at("19:00", day), fullMinutes: 480, minutes: 480, result: "full" as const, closedAt: at("19:00", day) })));
    expect((await attendanceWeek(a.owner, week, at("09:00")))[0]).toBeDefined();
    expect((await attendanceWeek(a.owner, week, at("09:00"))).find((p) => p.id === a.ekansh.id)!.month.full).toBe(2);
  });

  it("removing someone ends their shift and stops the clock", async () => {
    const today = dayIn(TZ);
    await setShift(a.owner, a.ekansh.id, null, at("08:00")); // Otherwise yesterday's shift counts as missed.
    await setShift(a.owner, a.ekansh.id, { startsAt: "00:00", endsAt: "23:59", days: [1, 2, 3, 4, 5, 6, 7], fullHours: 8 });
    await clockIn(a.ekansh);
    await setRemoved(a.owner, a.ekansh.id, true);
    await setRemoved(a.owner, a.ekansh.id, false);
    expect((await myClock(a.ekansh)).state).not.toBe("on");
    expect(await closeShifts(at("12:00", addDays(today, 3)))).toBe(1);
    const db = await getDb();
    expect((await db.select().from(notices).where(and(eq(notices.userId, a.owner.id), eq(notices.section, "attendance")))).length).toBe(0);
  });
});
