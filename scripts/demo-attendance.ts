import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { attendance, notices, punches, reports, workspaces } from "@/db/schema";
import { addDays, dayIn, fromLocal, weekOf } from "@/lib/dates";
import { resultFor, shiftOn, type DayResult } from "@/lib/shifts";
import type { Viewer } from "@/server/accounts";
import { addHoliday, setShift } from "@/server/attendance";
import { askLeave } from "@/server/requests";

/** Gives the example team shifts, and a record of last week and this week up to yesterday. */
export async function demoAttendance(owner: Viewer, [ekansh, ashutosh, meera]: readonly [Pick<Viewer, "id">, Pick<Viewer, "id">, Pick<Viewer, "id">]) {
  const db = await getDb();
  const today = dayIn(owner.timezone);
  const first = addDays(weekOf(today)[0]!, -7);
  const office = { startsAt: "10:00", endsAt: "19:00", days: [1, 2, 3, 4, 5], fullHours: 8 };
  /** Clocked times, used in turn for each working day. */
  const people = [
    [ekansh, office, ["9:52-13:30 14:10-19:00", "10:04-13:15 14:00-19:00", "10:24-13:30 14:05-19:00", "9:58-14:20", "9:55-13:30 14:15-19:00"]],
    [ashutosh, office, ["10:01-13:45 14:20-19:00", "9:49-13:30 14:00-19:00", "leave", "10:03-13:30 14:10-19:00", "absent"]],
    [meera, { startsAt: "11:00", endsAt: "17:00", days: [1, 2, 3, 4, 5, 6], fullHours: 5 }, ["10:55-13:30 14:00-17:00", "11:02-13:00 13:30-17:00", "11:00-14:10", "10:58-13:30 14:00-17:00", "11:05-13:10 13:40-17:00", "10:57-13:00 13:30-17:00"]],
  ] as const;
  for (const [person, shift, pattern] of people) {
    await setShift(owner, person.id, { ...shift, days: [...shift.days] }, fromLocal(`${first}T00:00`, owner.timezone));
    const fullMinutes = shift.fullHours * 60;
    for (let day = first, turn = 0; day < today; day = addDays(day, 1)) {
      const at = shiftOn({ ...shift, days: [...shift.days], fullMinutes }, day, owner.timezone);
      if (!at) continue;
      const entry = pattern[turn++ % pattern.length]!;
      const times = entry.includes("-") ? entry.split(" ").map((part) => part.split("-").map((t) => fromLocal(`${day}T${t.padStart(5, "0")}`, owner.timezone))) : [];
      const minutes = times.reduce((sum, [a, b]) => sum + (b!.getTime() - a!.getTime()) / 60_000, 0);
      const result: DayResult = entry === "leave" ? "leave" : resultFor(minutes, fullMinutes);
      const closedAt = at.end < new Date() ? at.end : null;
      await db.insert(attendance).values({ userId: person.id, day, startsAt: at.start, endsAt: at.end, fullMinutes, minutes, result, decidedByOwner: result === "leave", closedAt });
      if (times.length) await db.insert(punches).values(times.map(([inAt, outAt]) => ({ userId: person.id, day, inAt: inAt!, outAt: outAt! })));
    }
    await db.delete(notices).where(and(eq(notices.userId, person.id), eq(notices.section, "attendance")));
  }
}

/** Yesterday's reports, one stuck on something and one not written, a holiday and a request for leave. */
export async function demoReports(owner: Viewer, [ekansh, meera]: readonly [Viewer, Viewer]) {
  const db = await getDb();
  const today = dayIn(owner.timezone);
  const day = addDays(today, -1);
  const [ralvon] = await db.select({ id: workspaces.id }).from(workspaces).where(and(eq(workspaces.orgId, owner.orgId), eq(workspaces.name, "Ralvon")));
  const item = (title: string) => ({ title, client: "Ralvon", workspaceId: ralvon!.id, section: "tasks" as const });
  const wrote = (time: string) => fromLocal(`${day}T${time}`, owner.timezone);
  await db.insert(reports).values([
    { userId: ekansh.id, day, sentAt: wrote("18:50"), note: "Card payments go through in the test shop.", stuck: "Need the live key from the payment company.", next: "A clear message when a card is refused.", work: { done: [item("Test a payment by card")], doing: [item("Connect card payments to the checkout")], also: [item("Commented on Connect card payments to the checkout")] } },
    { userId: meera.id, day, work: { done: [item("Pick the checkout icons")], doing: [], also: [] } },
  ]);
  await addHoliday(owner, { day: addDays(today, 26), name: "Republic Day" });
  await askLeave(ekansh, { from: addDays(weekOf(today)[0]!, 14), to: addDays(weekOf(today)[0]!, 15), reason: "My sister’s wedding" });
}
