import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { generateRequestDetails, generateVAPIDKeys, sendNotification } from "web-push";
import { getDb } from "@/db";
import { activity, attendance, holidays, notices, organisations, pushDevices, reports, requests, saidOnce, sessions, shifts, tasks } from "@/db/schema";
import { addDays, addMonths, fromLocal, monthDays, monthLabel, weekOf } from "@/lib/dates";
import { asText, summary } from "@/lib/reports";
import { signOut, startSession, type Viewer } from "@/server/accounts";
import { addHoliday, attendanceMonth, attendanceWeek, clockIn, clockOut, closeShifts, comingHolidays, myClock, remindLate, removeHoliday, setDay, setShift, setTimes } from "@/server/attendance";
import { upload } from "@/server/documents";
import { reportEmail } from "@/server/emails";
import { NotFoundError } from "@/server/errors";
import { inbox, markRead } from "@/server/notices";
import { setRemoved, setSwitch } from "@/server/people";
import { addDevice, pushKey, removeDevice, sendPushes, sendTestPush } from "@/server/push";
import { canWrite, myReport, remindToReport, reportSettings, saveReportSettings, sendReports, teamReport, writeReport } from "@/server/reports";
import { answer, askLeave, askTimes, listRequests, takeBack } from "@/server/requests";
import { commentOnTask, createTask, moveTask } from "@/server/tasks";
import { agency, file } from "./setup";

vi.mock("web-push", async (original) => ({ ...(await original<typeof import("web-push")>()), sendNotification: vi.fn() }));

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
  for (const table of [shifts, attendance, notices, holidays, requests, reports, saidOnce, pushDevices, tasks, activity]) await db.delete(table);
  await db.update(organisations).set({ reportsOn: true, reportsAt: "20:00" });
  await setShift(a.owner, a.ekansh.id, office, at("08:00"));
  await db.delete(notices);
});
const cell = async (who: Viewer, now: Date, day = DAY) => (await attendanceWeek(a.owner, weekOf(day), now)).find((p) => p.id === who.id)!.cells.find((c) => c.day === day)!;
const titles = async (who: Viewer) => (await inbox(who)).map((n) => n.title);
/** Everything the tasks and files did happens "now", so it's moved to the day under test. */
async function moveTo(time: Date) {
  const db = await getDb();
  await db.update(activity).set({ at: time });
  await db.update(tasks).set({ doneAt: time }).where(eq(tasks.status, "done"));
}
const task = (title: string, who = a.ekansh, status = "todo") => createTask(a.owner, a.ralvon.id, { title, status, assignees: [who.id] });

describe("someone who is late", () => {
  it("is reminded once, and so is the owner", async () => {
    await setShift(a.owner, a.ashutosh.id, office, at("08:00"));
    await (await getDb()).delete(notices);
    await clockIn(a.ashutosh, at("10:05"));
    expect(await remindLate(at("10:10"))).toBe(0);
    await Promise.all([remindLate(at("10:11")), remindLate(at("10:11"))]);
    expect(await remindLate(at("10:12"))).toBe(0);
    expect(await titles(a.ekansh)).toEqual(["You haven’t clocked in yet"]);
    expect(await titles(a.owner)).toEqual(["Not clocked in yet: Ekansh"]);
    expect(await titles(a.ashutosh)).toEqual([]);
    expect(await titles(other.owner)).toEqual([]);
    await clockIn(a.ekansh, at("10:20"));
    expect(await titles(a.ekansh)).toEqual([]);
  });

  it("isn't, on leave, on a holiday, hours later, or when the shift was only just given", async () => {
    await setDay(a.owner, a.ekansh.id, DAY, "leave", at("09:00"));
    expect(await remindLate(at("10:30"))).toBe(0);
    await setDay(a.owner, a.ekansh.id, DAY, "clocked", at("09:00"));
    expect(await remindLate(at("14:00"))).toBe(0);
    await addHoliday(a.owner, { day: DAY, name: "Holi" }, at("09:00"));
    expect(await remindLate(at("10:30"))).toBe(0);
    await removeHoliday(a.owner, DAY, at("09:00"));
    await setShift(a.owner, a.ekansh.id, office, at("10:20"));
    expect(await remindLate(at("10:40"))).toBe(0);
  });
});

describe("holidays", () => {
  it("leave nobody absent, and only the owner decides them", async () => {
    await hidden(addHoliday(a.ekansh, { day: DAY, name: "Mine" }, at("09:00")));
    await hidden(comingHolidays(a.ralvon.client));
    await refused(addHoliday(a.owner, { day: "2025-01-01", name: "Old" }, at("09:00")), /last month/);
    await addHoliday(a.owner, { day: DAY, name: "Holi" }, at("09:00"));
    expect(await comingHolidays(a.ekansh, at("09:00"))).toEqual([{ day: DAY, name: "Holi" }]);
    expect(await comingHolidays(other.owner, at("09:00"))).toEqual([]);
    expect(await titles(a.ekansh)).toEqual(["Holi: 2 March is a holiday"]);
    await refused(clockIn(a.ekansh, at("10:00")), /30 minutes before/);
    expect((await myClock(a.ekansh, at("11:00"))).state).toBe("off");
    expect(await closeShifts(at("19:00"))).toBe(0);
    expect(await cell(a.ekansh, at("20:00"))).toMatchObject({ state: "off", holiday: "Holi", shift: null });
    await refused(removeHoliday(a.owner, DAY, at("09:00", "2026-03-03")), /is over/);
  });

  it("added afterwards takes absences back, and keeps hours that were worked", async () => {
    await setShift(a.owner, a.ashutosh.id, office, at("08:00"));
    await clockIn(a.ashutosh, at("10:00"));
    await closeShifts(at("19:00"));
    await addHoliday(a.owner, { day: DAY, name: "Holi" }, at("20:00"));
    expect(await cell(a.ekansh, at("20:00"))).toMatchObject({ state: "off" });
    expect(await cell(a.ashutosh, at("20:00"))).toMatchObject({ state: "full", minutes: 540 });
    await closeShifts(at("21:00"));
    expect(await cell(a.ekansh, at("21:00"))).toMatchObject({ state: "off" });
  });
});

describe("asking for leave", () => {
  const ask = (from: string, to = "", who = a.ekansh) => askLeave(who, { from, to, reason: "Family" }, at("09:00"));
  it("changes nothing until the owner says yes, and then every working day in it", async () => {
    await ask("2026-03-05", "2026-03-10");
    await refused(ask("2026-03-06"), /already asked/);
    expect(await titles(a.owner)).toEqual(["Ekansh asks for leave, 5 March to 10 March"]);
    expect((await cell(a.ekansh, at("09:00"), "2026-03-05")).state).toBe("due");
    const [request] = await listRequests(a.owner, at("09:00"));
    expect(request).toMatchObject({ name: "Ekansh", kind: "leave", reason: "Family" });
    await hidden(answer(a.ashutosh, request!.id, true, "", at("09:10")));
    await hidden(answer(other.owner, request!.id, true, "", at("09:10")));
    expect(await listRequests(other.owner, at("09:00"))).toEqual([]);
    expect(await listRequests(a.ashutosh, at("09:00"))).toEqual([]);

    await answer(a.owner, request!.id, true, "Enjoy", at("09:30"));
    await refused(answer(a.owner, request!.id, false, "", at("09:31")), /answered already/);
    expect((await inbox(a.ekansh)).map((n) => [n.title, n.detail])).toEqual([["Atul approved your leave, 5 March to 10 March", "Enjoy"]]);
    expect(await titles(a.owner)).toEqual([]);
    const week = async (day: string) => (await attendanceWeek(a.owner, weekOf(day), at("09:30"))).find((p) => p.id === a.ekansh.id)!.cells.map((c) => c.state);
    expect(await week("2026-03-05")).toEqual(["due", "due", "due", "leave", "leave", "off", "off"]);
    expect(await week("2026-03-10")).toEqual(["leave", "leave", "due", "due", "due", "off", "off"]);
  });

  it("can be declined or taken back, and has to make sense", async () => {
    await refused(ask("2026-03-07"), /don’t have a shift/);
    await refused(ask("2026-03-05", "2026-03-04"), /before the first/);
    await refused(ask("2025-12-01"), /too long ago/);
    await refused(ask("2026-03-02", "2026-08-02"), /60 days/);
    await refused(ask("2026-03-05", "", a.ashutosh), /don’t have a shift/);
    await hidden(ask("2026-03-05", "", a.owner));
    await hidden(ask("2026-03-05", "", a.ralvon.client));
    await ask("2026-03-05");
    const id = (await listRequests(a.ekansh, at("09:00")))[0]!.id;
    await refused(takeBack(a.ashutosh, id));
    await takeBack(a.ekansh, id);
    expect(await titles(a.owner)).toEqual([]);
    await ask("2026-03-05");
    await answer(a.owner, (await listRequests(a.owner, at("09:00")))[0]!.id, false, "Launch week", at("09:30"));
    expect((await listRequests(a.ekansh, at("10:00")))[0]).toMatchObject({ status: "declined", answer: "Launch week" });
    expect((await cell(a.ekansh, at("10:00"), "2026-03-05")).state).toBe("due");
  });
});

describe("correcting the clock", () => {
  beforeEach(async () => { await clockIn(a.ekansh, at("12:00")); await clockOut(a.ekansh, at("13:00")); });
  const next = (time: string) => at(time, "2026-03-03");

  it("is asked for by the person and decided by the owner", async () => {
    await refused(askTimes(a.ekansh, DAY, [["10:00", "19:00"]], "", at("18:00")), /isn’t over/);
    await closeShifts(at("19:00"));
    expect(await cell(a.ekansh, at("20:00"))).toMatchObject({ state: "short", minutes: 60, clocked: [["12:00", "13:00"]] });
    await refused(askTimes(a.ekansh, DAY, [["10:00", "20:00"]], "", next("09:00")), /within the shift/);
    await refused(askTimes(a.ekansh, DAY, [["10:00", "14:00"], ["13:00", "19:00"]], "", next("09:00")), /overlap/);
    await refused(askTimes(a.ekansh, DAY, [["10:00", ""]], "", next("09:00")), /a time in and a time out/);
    await refused(askTimes(a.ekansh, DAY, [["", ""]], "", next("09:00")), /at least one/);
    await askTimes(a.ekansh, DAY, [["10:00", "13:00"], ["", ""], ["14:00", "19:00"]], "I forgot", next("09:00"));
    expect(await cell(a.ekansh, next("09:00"))).toMatchObject({ state: "short", changed: false });
    await answer(a.owner, (await listRequests(a.owner, next("09:00")))[0]!.id, true, "", next("09:30"));
    expect(await cell(a.ekansh, next("10:00"))).toMatchObject({ state: "full", minutes: 480, changed: true, decided: false, times: ["10:00 to 13:00", "14:00 to 19:00"] });
    expect((await inbox(a.ekansh))[0]).toMatchObject({ title: "Atul approved your times for yesterday", detail: "It counts as: full day." });
  });

  it("can be done by the owner straight away, only in their own agency", async () => {
    await closeShifts(at("19:00"));
    await hidden(setTimes(a.ekansh, a.ekansh.id, DAY, [["10:00", "19:00"]], next("09:00")));
    await hidden(setTimes(other.owner, a.ekansh.id, DAY, [["10:00", "19:00"]], next("09:00")));
    await setTimes(a.owner, a.ekansh.id, DAY, [["10:00", "14:30"]], next("09:00"));
    expect(await cell(a.ekansh, next("10:00"))).toMatchObject({ state: "half", minutes: 270 });
  });

  it("works past midnight", async () => {
    await setShift(a.owner, a.ashutosh.id, { ...office, startsAt: "22:00", endsAt: "06:00", fullHours: 7 }, at("08:00"));
    await closeShifts(next("06:00"));
    await setTimes(a.owner, a.ashutosh.id, DAY, [["22:00", "01:00"], ["01:30", "06:00"]], next("09:00"));
    expect(await cell(a.ashutosh, next("10:00"))).toMatchObject({ state: "full", minutes: 450 });
  });

  it("adds up in the month, for the owner alone", async () => {
    await closeShifts(at("19:00"));
    await hidden(attendanceMonth(a.ekansh, "2026-03"));
    const { people } = await attendanceMonth(a.owner, "2026-03");
    expect(people.map((p) => p.name)).toEqual(["Ashutosh", "Ekansh"]);
    expect(people[1]).toMatchObject({ minutes: 60, late: 1, results: { short: 1, full: 0 }, days: [{ day: DAY, times: "12:00 to 13:00", late: 120, result: "short" }] });
    expect((await attendanceMonth(a.owner, "2026-04")).people.every((p) => !p.days.length)).toBe(true);
    expect([monthDays("2028-02"), addMonths("2026-12", 1), addMonths("2026-01", -1), monthLabel("2026-12")]).toEqual([["2028-02-01", "2028-02-29"], "2027-01", "2025-12", "December 2026"]);
  });
});

describe("the daily report", () => {
  it("collects what someone did, and never the vault", async () => {
    const [done, both] = [await task("Fix the menu"), await task("Write the emails", a.ekansh, "doing")];
    await task("Not started");
    await task("Someone else’s", a.ashutosh);
    await moveTask(a.ekansh, done, "done");
    await commentOnTask(a.ekansh, both, "Half way");
    await commentOnTask(a.ekansh, both, "Nearly");
    await setSwitch(a.owner, a.ralvon.id, a.ekansh.id, "documents", true);
    await upload(a.ekansh, a.ralvon.id, file("Plan.txt"));
    await moveTo(at("15:00"));
    const { work } = await myReport(a.ekansh, DAY, at("16:00"));
    expect([work.done, work.doing, work.also].map((l) => l.map((t) => t.title))).toEqual([["Fix the menu"], ["Write the emails"], ["Commented on Write the emails", "Added the file Plan.txt"]]);
    expect((await myReport(a.ekansh, addDays(DAY, -1), at("16:00"))).work.done).toEqual([]);
    // What they can no longer open is no longer in their own report, but still in the owner's.
    await setSwitch(a.owner, a.ralvon.id, a.ekansh.id, "documents", false);
    expect((await myReport(a.ekansh, DAY, at("16:00"))).work.also).toHaveLength(1);
    expect((await teamReport(a.owner, DAY, at("16:00"))).people[0]!.work.also).toHaveLength(2);
  });

  it("is private: the owner sees everyone's, others only their own", async () => {
    await writeReport(a.ekansh, DAY, { note: "Good day" }, at("18:00"));
    await hidden(teamReport(a.ekansh, DAY));
    await hidden(teamReport(a.ralvon.client, DAY));
    await hidden(myReport(a.ralvon.client, DAY));
    await hidden(writeReport(a.ralvon.client, DAY, { note: "x" }, at("18:00")));
    expect((await myReport(a.ashutosh, DAY, at("18:00"))).note).toBeNull();
    expect((await teamReport(other.owner, DAY, at("18:00"))).people).toEqual([]);
    expect((await teamReport(a.owner, DAY, at("18:00"))).people).toMatchObject([{ name: "Ekansh", note: "Good day" }]);
  });

  it("can be written today and yesterday, and changed", async () => {
    await refused(writeReport(a.ekansh, DAY, {}, at("18:00")), /few words/);
    await refused(writeReport(a.ekansh, addDays(DAY, 1), { note: "x" }, at("18:00")), /today or yesterday/);
    await refused(writeReport(a.ekansh, addDays(DAY, -2), { note: "x" }, at("18:00")), /today or yesterday/);
    expect(canWrite(addDays(DAY, -1), DAY)).toBe(true);
    await writeReport(a.ekansh, DAY, { note: "First", stuck: "The API key" }, at("18:00"));
    await writeReport(a.ekansh, DAY, { note: "Second" }, at("18:30"));
    expect(await myReport(a.ekansh, DAY, at("19:00"))).toMatchObject({ note: "Second", stuck: null, sentAt: at("18:00") });
    expect(await titles(a.owner)).toEqual([]);
  });

  it("goes to the owner once, at the time they chose", async () => {
    await setShift(a.owner, a.ashutosh.id, office, at("08:00"));
    await clockIn(a.ekansh, at("10:00"));
    await moveTask(a.ekansh, await task("Fix the menu"), "done");
    await task("Write the emails", a.ekansh, "doing");
    await moveTo(at("15:00"));
    await writeReport(a.ekansh, DAY, { note: "Good day", stuck: "The API key", next: "Emails" }, at("18:50"));
    await closeShifts(at("19:00"));
    const db = await getDb();
    await db.delete(notices);
    expect(await sendReports(at("19:59"))).toBe(0);
    await Promise.all([sendReports(at("20:00")), sendReports(at("20:00"))]);
    expect(await sendReports(at("20:01"))).toBe(0);
    expect((await inbox(a.owner)).map((n) => [n.title, n.detail, n.href])).toEqual([["Daily report: 1 of 1 wrote one", "1 task finished. Stuck: Ekansh.", `/reports?day=${DAY}`]]);
    expect([await titles(a.ekansh), await titles(other.owner)]).toEqual([[], []]);

    // It keeps what was in progress that day, whatever happens to the task afterwards.
    await db.delete(tasks);
    const report = await teamReport(a.owner, DAY, at("12:00", "2026-03-04"));
    expect(report.away).toBe("Absent: Ashutosh.");
    expect(report.people).toMatchObject([{ status: "Full day, 9 h", work: { done: [{ title: "Fix the menu" }], doing: [{ title: "Write the emails" }] } }]);
    expect(summary(report)).toBe("1 task finished. Stuck: Ekansh.");
    expect(asText(report)).toContain("Ekansh (Full day, 9 h)\nGood day\nStuck: The API key\nFinished:\n- Fix the menu (ralvon)\nIn progress: Write the emails\nNext: Emails");
  });

  it("tells the owner about one written after the summary", async () => {
    await clockIn(a.ekansh, at("10:00"));
    await sendReports(at("20:00"));
    await (await getDb()).delete(notices);
    await writeReport(a.ekansh, DAY, { note: "Sorry, late" }, at("21:00"));
    await writeReport(a.ekansh, DAY, { note: "Changed" }, at("21:05"));
    expect((await inbox(a.owner)).map((n) => [n.title, n.detail])).toEqual([["Ekansh wrote their report for today", "Sorry, late"]]);
  });

  it("says nothing on a day off, when it's switched off, or long after", async () => {
    await task("Still going", a.ekansh, "doing");
    await moveTo(at("10:00", "2026-02-01"));
    expect(await sendReports(at("20:00", "2026-03-08"))).toBe(0);
    await writeReport(a.ekansh, DAY, { note: "Good" }, at("18:00"));
    await hidden(saveReportSettings(a.ekansh, { on: "yes", at: "18:00" }));
    await saveReportSettings(a.owner, { at: "18:00" });
    expect(await reportSettings(a.owner)).toEqual({ on: false, at: "18:00" });
    expect(await sendReports(at("18:30"))).toBe(0);
    await saveReportSettings(a.owner, { on: "yes", at: "18:00" });
    expect(await sendReports(at("00:30", "2026-03-03"))).toBe(0);
    expect(await sendReports(at("23:30"))).toBe(1);
  });

  it("reminds whoever worked, before their shift ends, once", async () => {
    await setShift(a.owner, a.ashutosh.id, office, at("08:00")); // Never clocks in.
    await clockIn(a.ekansh, at("10:00"));
    await (await getDb()).delete(notices);
    expect(await remindToReport(at("18:44"))).toBe(0);
    expect(await remindToReport(at("18:45"))).toBe(1);
    expect(await remindToReport(at("18:46"))).toBe(0);
    expect(await titles(a.ekansh)).toEqual(["Write your daily report"]);
    expect(await titles(a.ashutosh)).toEqual([]);
    await writeReport(a.ekansh, DAY, { note: "Done" }, at("18:50"));
    expect(await titles(a.ekansh)).toEqual([]);
  });

  it("reminds someone without a shift only if they did something, and nobody who wrote theirs", async () => {
    await setShift(a.owner, a.ekansh.id, null, at("08:00"));
    expect(await remindToReport(at("19:30"))).toBe(0);
    await moveTask(a.ashutosh, await task("A small fix", a.ashutosh), "done");
    await moveTo(at("15:00"));
    expect(await remindToReport(at("19:29"))).toBe(0);
    expect(await remindToReport(at("19:30"))).toBe(1);
    await (await getDb()).delete(saidOnce);
    await writeReport(a.ashutosh, DAY, {}, at("19:35"));
    expect(await remindToReport(at("19:36"))).toBe(0);
  });

  it("keeps the report of someone who left", async () => {
    await writeReport(a.ashutosh, DAY, { note: "My last day" }, at("18:00"));
    await setRemoved(a.owner, a.ashutosh.id, true);
    expect((await teamReport(a.owner, DAY, at("18:00", "2026-03-05"))).people.map((p) => p.name)).toEqual(["Ashutosh"]);
    await setRemoved(a.owner, a.ashutosh.id, false);
  });

  it("escapes what people typed in the email", async () => {
    await writeReport(a.ekansh, DAY, { note: "<img src=x>\nTwo", stuck: "<b>" }, at("18:00"));
    const mail = reportEmail(await teamReport(a.owner, DAY, at("18:00")), null);
    expect(mail.subject).toBe("Daily report, Monday 2 March: 1 person needs help");
    expect(mail.html).not.toMatch(/<img src=x>|<b>/);
    expect(mail.html).toContain("&#60;img src=x&#62;<br>Two");
    expect(mail.body).toContain(`/reports?day=${DAY}`);
  });
});

describe("notifications", () => {
  const send = vi.mocked(sendNotification);
  const now = () => new Date();
  let token: string;
  // Real keys of a made-up device, so the encryption runs for real when it isn't replaced.
  const device = (name: string) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: generateVAPIDKeys().publicKey, auth: "AAAAAAAAAAAAAAAAAAAAAA" } });
  beforeEach(async () => {
    send.mockReset().mockResolvedValue({ statusCode: 201, body: "", headers: {} });
    token = await startSession(await getDb(), a.ekansh.id);
  });
  const sent = () => send.mock.calls.map(([to, body]) => ({ to: to.endpoint.split("/").at(-1), ...(JSON.parse(String(body)) as { title: string; body?: string; href: string }) }));

  it("only go to the browsers' own services", async () => {
    for (const endpoint of ["https://example.com/x", "http://fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.dev/x", "https://fcm.googleapis.com:8080/x", "https://localhost/x", "nonsense"])
      await refused(addDevice(a.ekansh, token, { ...device("a"), endpoint }));
    await refused(addDevice(a.ekansh, token, { endpoint: device("a").endpoint, keys: { p256dh: "short", auth: "x" } }));
    for (const endpoint of ["https://updates.push.services.mozilla.com/wpush/v2/a", "https://wns2-pn1p.notify.windows.com/w/?token=a", "https://web.push.apple.com/a"]) await addDevice(a.ekansh, token, { ...device("a"), endpoint });
  });

  it("carry the news once, to every device of that person alone", async () => {
    await addDevice(a.ekansh, token, device("phone"));
    await addDevice(a.ekansh, token, device("laptop"));
    await task("Build the page");
    await task("Not theirs", a.ashutosh);
    await Promise.all([sendPushes(now()), sendPushes(now())]);
    expect(await sendPushes(now())).toBe(0);
    expect(sent().map((s) => s.to).sort()).toEqual(["laptop", "phone"]);
    expect(sent()[0]).toMatchObject({ title: "Atul gave you a task", body: "Build the page\nralvon", href: expect.stringContaining("/tasks?task=") });
  });

  it("skip what was read, is old, or is no longer theirs, and bundle a lot of news", async () => {
    await addDevice(a.ekansh, token, device("phone"));
    await task("Read already");
    await markRead(a.ekansh);
    expect(await sendPushes(now())).toBe(0);
    await task("Old");
    expect(await sendPushes(new Date(Date.now() + 31 * 60_000))).toBe(0);
    await setSwitch(a.owner, a.ralvon.id, a.ekansh.id, "tasks", false);
    expect(await sendPushes(now())).toBe(0);
    await setSwitch(a.owner, a.ralvon.id, a.ekansh.id, "tasks", true);
    for (const n of [1, 2, 3, 4]) await task(`Task ${n}`);
    await sendPushes(now());
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({ title: "5 updates", href: "/inbox" });
  });

  it("stop with the sign-in, and when the device is gone or belongs to someone else now", async () => {
    await addDevice(a.ekansh, token, device("phone"));
    await signOut(token);
    await task("Signed out");
    expect(await sendPushes(now())).toBe(0);

    token = await startSession(await getDb(), a.ekansh.id);
    await addDevice(a.ekansh, token, device("phone"));
    await (await getDb()).update(sessions).set({ expiresAt: new Date(0) }).where(eq(sessions.userId, a.ekansh.id));
    expect(await sendPushes(now())).toBe(0);
    expect(send).not.toHaveBeenCalled();

    token = await startSession(await getDb(), a.ekansh.id);
    await addDevice(a.ekansh, token, device("phone"));
    await addDevice(a.ashutosh, await startSession(await getDb(), a.ashutosh.id), device("phone"));
    await task("Shared computer");
    expect(await sendPushes(now())).toBe(0);
    await removeDevice(a.ekansh, device("phone").endpoint);
    await hidden(sendTestPush(a.ekansh, device("phone").endpoint));
    send.mockRejectedValue(Object.assign(new Error("Gone"), { statusCode: 410 }));
    await refused(sendTestPush(a.ashutosh, device("phone").endpoint), /off and on again/);
    expect(await (await getDb()).$count(pushDevices)).toBe(0);
  });

  it("use one lasting key, and really are encrypted", async () => {
    expect(await pushKey()).toBe(await pushKey());
    const { body, headers } = generateRequestDetails(device("phone"), JSON.stringify({ title: "Secret words" }), { vapidDetails: { subject: "mailto:nobody@example.com", ...generateVAPIDKeys() } });
    expect(body.toString("latin1")).not.toContain("Secret words");
    expect(headers["Content-Encoding"]).toBe("aes128gcm");
  });
});
