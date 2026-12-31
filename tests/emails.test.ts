import { createServer, type Server, type Socket } from "node:net";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "@/db";
import { emails, invites, notices, users } from "@/db/schema";
import { samePlace } from "@/lib/hosted";
import { acceptInvite, countReset, readInvite, signIn, viewerForToken } from "@/server/accounts";
import { closeShifts, setShift } from "@/server/attendance";
import { commentOnDocument, upload } from "@/server/documents";
import { emailInvite, emailReset, mailSettings, newsEmail, queueNews, sendQueued, sendTest, setMail } from "@/server/emails";
import { NotFoundError } from "@/server/errors";
import { canReach, mailReady } from "@/server/mail";
import { markRead } from "@/server/notices";
import { inviteMember, newLink, setRemoved, setSwitch } from "@/server/people";
import { sendReports, writeReport } from "@/server/reports";
import { addRequirement } from "@/server/requirements";
import { commentOnTask, createTask } from "@/server/tasks";
import { setCall, setStage, setWaiting } from "@/server/workspaces";
import { agency, file, PASSWORD } from "./setup";

/** A tiny real mail server, so these tests go over the wire. */
type Got = { to: string; raw: string; text: string };
const got: Got[] = [];
let refuse = false;
let server: Server;
const words = (raw: string) => raw.replace(/=\r\n/g, "").replace(/(?:=[0-9A-F]{2})+/g, (m) => Buffer.from(m.replace(/=/g, ""), "hex").toString("utf8"));
const listen = (socket: Socket) => {
  let to = ""; let data = ""; let reading = false; let rest = "";
  const say = (line: string) => socket.write(`${line}\r\n`);
  say("220 test");
  socket.on("error", () => {});
  socket.on("data", (chunk) => {
    rest += chunk.toString("utf8");
    for (let end = rest.indexOf("\r\n"); end >= 0; end = rest.indexOf("\r\n")) {
      const line = rest.slice(0, end);
      rest = rest.slice(end + 2);
      if (reading) {
        if (line !== ".") { data += `${line}\r\n`; continue; }
        reading = false;
        got.push({ to, raw: data, text: words(data) });
        data = "";
        say("250 ok");
      } else if (/^(EHLO|HELO)/i.test(line)) say("250 test");
      else if (/^RCPT TO/i.test(line)) { to = /<(.+)>/.exec(line)![1]!; say(refuse ? "550 No such mailbox" : "250 ok"); }
      else if (/^DATA/i.test(line)) { reading = true; say("354 go"); }
      else if (/^QUIT/i.test(line)) { say("221 bye"); socket.end(); }
      else say("250 ok");
    }
  });
};

let a: Awaited<ReturnType<typeof agency>>;
const real = (name: string) => `${name}@mail-check.dev`;
beforeAll(async () => {
  server = createServer(listen);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  a = await agency();
  const db = await getDb();
  for (const [who, name] of [[a.owner, "atul"], [a.ekansh, "ekansh"], [a.ashutosh, "ashutosh"], [a.ralvon.client, "ralvon"], [a.kite.client, "kite"]] as const) {
    who.email = real(name);
    await db.update(users).set({ email: who.email }).where(eq(users.id, who.id));
  }
  await db.update(users).set({ passwordHash: "joined" }).where(eq(users.id, a.owner.id)); // People who haven't joined get no news.
});
afterAll(() => { server.close(); });
beforeEach(async () => {
  got.length = 0;
  refuse = false;
  vi.stubEnv("MAIL_FROM", "Skylvo <teams@mail-check.dev>");
  vi.stubEnv("SMTP_HOST", "127.0.0.1");
  vi.stubEnv("SMTP_PORT", String((server.address() as AddressInfo).port));
  const db = await getDb();
  await db.delete(notices);
  await db.delete(emails);
  await db.update(users).set({ mailedAt: null, mailWork: true, mailAttendance: true, disabledAt: null });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);
const send = async (minutes = 3) => { await queueNews(later(minutes)); await sendQueued(later(minutes)); return got.splice(0); };
const task = (title: string, to = a.ekansh) => createTask(a.owner, a.ralvon.id, { title, assignees: [to.id] });
const subject = (mail: Got) => { const line = /^Subject: (.*(?:\r\n[ \t].*)*)/m.exec(mail.raw)![1]!.replace(/\r\n[ \t]/g, ""); return line.replace(/\?==\?UTF-8\?Q\?/gi, "").replace(/=\?UTF-8\?Q\?(.*?)\?=/gi, (_, q: string) => words(q.replace(/_/g, " "))); };

describe("news by email", () => {
  it("waits a little, then sends one email for everything, once", async () => {
    await task("Build the page");
    await task("Fix the menu");
    expect(await send(1)).toEqual([]);
    const [mail, ...others] = await send();
    expect(others).toEqual([]);
    expect(mail!.to).toBe(real("ekansh"));
    expect(subject(mail!)).toBe("Atul gave you a task, and 1 more update");
    for (const part of ["Build the page", "Fix the menu", "\r\nralvon\r\n", `/w/${a.ralvon.id}/tasks?task=`, "/settings"]) expect(mail!.text).toContain(part);
    expect(await send(30)).toEqual([]);
    expect(await (await getDb()).select().from(emails)).toEqual([]);
  });

  it("isn't sent twice by two servers", async () => {
    await task("Once only");
    await Promise.all([queueNews(later(3)), queueNews(later(3))]);
    await Promise.all([sendQueued(later(3)), sendQueued(later(3))]);
    expect(got).toHaveLength(1);
  });

  it("keeps ten minutes between emails", async () => {
    await task("First");
    expect(await send(3)).toHaveLength(1);
    await task("Second");
    expect(await send(8)).toEqual([]);
    expect(await send(14)).toHaveLength(1);
  });

  it("skips what was read, switched off, too old, or no longer theirs", async () => {
    await task("Read in the app");
    await markRead(a.ekansh);
    expect(await send()).toEqual([]);

    await setMail(a.ekansh, "work", false);
    await task("Not wanted");
    expect(await send()).toEqual([]);
    await setMail(a.ekansh, "work", true);

    expect(await send(13 * 60)).toEqual([]);

    await setSwitch(a.owner, a.ralvon.id, a.ekansh.id, "tasks", false);
    expect(await send()).toEqual([]);
    await setSwitch(a.owner, a.ralvon.id, a.ekansh.id, "tasks", true);

    await setRemoved(a.owner, a.ekansh.id, true);
    expect(await send()).toEqual([]);
  });

  it("tells everyone when a shift ends, unless they switched it off", async () => {
    const day = "2026-03-02";
    const at = (time: string) => new Date(`${day}T${time}:00+05:30`);
    await setShift(a.owner, a.ekansh.id, { startsAt: "10:00", endsAt: "19:00", days: [1], fullHours: 8 }, at("08:00"));
    await (await getDb()).delete(notices);
    await setMail(a.ashutosh, "attendance", false);
    await closeShifts(at("19:00"));
    const mails = await send();
    expect(mails.map((m) => m.to).sort()).toEqual([real("atul"), real("ekansh")]);
    await setShift(a.owner, a.ekansh.id, null, at("20:00"));
  });

  it("sends the owner the daily report by itself and in full, unless they switched it off", async () => {
    const at = (time: string) => new Date(`2026-03-03T${time}:00+05:30`);
    await (await getDb()).delete(notices);
    await writeReport(a.ekansh, "2026-03-03", { note: "The checkout works", stuck: "The API key" }, at("18:00"));
    expect(await sendReports(at("20:00"))).toBe(1);
    const [mail, ...others] = await send();
    expect(others).toEqual([]);
    expect(mail!.to).toBe(real("atul"));
    expect(subject(mail!)).toBe("Daily report, Tuesday 3 March: 1 person needs help");
    for (const part of ["The checkout works", "Stuck: The API key", "/reports?day=2026-03-03"]) expect(mail!.text).toContain(part);

    await setMail(a.owner, "reports", false);
    await writeReport(a.ekansh, "2026-03-04", { note: "Quiet day" }, new Date("2026-03-04T18:00:00+05:30"));
    expect(await sendReports(new Date("2026-03-04T20:00:00+05:30"))).toBe(1);
    expect(await send(60)).toEqual([]);
    await setMail(a.owner, "reports", true);
  });
});

describe("clients", () => {
  const forClient = async () => (await send()).filter((m) => m.to === real("ralvon"));

  it("hear about their project, with no team names and nothing about tasks", async () => {
    await setStage(a.owner, a.ralvon.id, "development");
    await setWaiting(a.owner, a.ralvon.id, "Your logo");
    await setCall(a.owner, a.ralvon.id, { meetUrl: "", nextCall: "2030-01-07T15:00" });
    const id = await upload(a.ekansh, a.ralvon.id, file("Plan.txt"));
    await commentOnDocument(a.ekansh, id, "Please check page two.");
    const taskId = await createTask(a.owner, a.ralvon.id, { title: "Secret internal task", assignees: [a.ekansh.id] });
    await commentOnTask(a.ekansh, taskId, "Internal remark");
    const mails = await forClient();
    expect(mails).toHaveLength(1);
    for (const part of ["Your app is in development", "Atul is waiting for something from you", "Your logo", "Monday, 7 January 2030 at 15:00", `${a.owner.orgName} shared a file`, "Plan.txt", "Please check page two.", "/home/settings"]) expect(mails[0]!.text).toContain(part);
    for (const part of ["Ekansh", "Secret internal", "Internal remark", "/w/"]) expect(mails[0]!.text).not.toContain(part);
  });

  it("only get the latest status, and nothing that was taken back", async () => {
    await setStage(a.owner, a.ralvon.id, "live");
    await setStage(a.owner, a.ralvon.id, "review");
    await setWaiting(a.owner, a.ralvon.id, "Something");
    await setWaiting(a.owner, a.ralvon.id, "");
    const [mail] = await forClient();
    expect(subject(mail!)).toBe("Your app is ready for you to review");
    expect(mail!.text).not.toContain("is live");
    expect(mail!.text).not.toContain("waiting");
  });

  it("never hear about their own actions or other clients", async () => {
    await addRequirement(a.ralvon.client, a.ralvon.id, "Pay with UPI");
    await setStage(a.owner, a.kite.id, "review");
    expect((await send()).map((m) => m.to)).not.toContain(real("ralvon"));
  });
});

describe("invites", () => {
  it("are emailed at once, and the secret link is never stored", async () => {
    const token = await inviteMember(a.owner, { name: "Nila", email: real("nila"), jobTitle: "" });
    expect(await emailInvite(a.owner, token, `https://app.dev/invite/${token}`)).toEqual({ emailed: real("nila") });
    expect(got[0]!.to).toBe(real("nila"));
    expect(got[0]!.text).toContain(`https://app.dev/invite/${token}`);
    expect(got[0]!.raw).toMatch(new RegExp(`^Reply-To: ${real("atul")}`, "m"));
    expect(JSON.stringify(await (await getDb()).select().from(emails))).not.toContain(token);
  });

  it("say so when the email fails, and only the owner can send them", async () => {
    refuse = true;
    const token = await newLink(a.owner, a.ekansh.id);
    expect(await emailInvite(a.owner, token, "https://app.dev/x")).toEqual({ notEmailed: expect.stringContaining("No such mailbox") });
    await expect(emailInvite(a.ekansh, token, "https://app.dev/x")).rejects.toBeInstanceOf(NotFoundError);
    const other = await agency("Other");
    expect(await emailInvite(other.owner, token, "https://app.dev/x")).toEqual({});
  });
});

describe("when something is wrong", () => {
  it("tries again, shows the owner why, and gives up in the end", async () => {
    refuse = true;
    await task("Hard to deliver");
    await send();
    expect((await mailSettings(a.owner)).problems).toEqual([expect.objectContaining({ name: "Ekansh", problem: expect.stringContaining("No such mailbox"), gaveUpAt: null })]);
    expect((await mailSettings(a.ekansh)).problems).toEqual([]);
    await sendQueued(later(3.5));
    refuse = false;
    expect(await sendQueued(later(4.5))).toBe(1);
    expect((await mailSettings(a.owner)).problems).toEqual([]);

    refuse = true;
    await task("Never delivered");
    await queueNews(later(30));
    for (const m of [30, 60, 120, 400, 900, 1500]) await sendQueued(later(m));
    expect((await mailSettings(a.owner)).problems[0]!.gaveUpAt).toBeInstanceOf(Date);
    refuse = false;
    expect(await sendQueued(later(3000))).toBe(0);
  });

  it("does nothing until email is set up", async () => {
    vi.stubEnv("SMTP_HOST", "");
    expect(mailReady()).toBe(false);
    await task("Quiet");
    expect(await queueNews(later(3))).toBe(0);
    await expect(sendTest(a.owner)).rejects.toThrow("Email isn’t set up");
  });

  it("never writes to example addresses, unless everything goes to a test inbox", async () => {
    expect(["a@demo.example", "a@x.test", "a@example.com", "a@test.dev"].map(canReach)).toEqual([false, false, false, true]);
    vi.stubEnv("MAIL_TEST_TO", real("me"));
    await task("Redirected");
    const [mail] = await send();
    expect(mail!.to).toBe(real("me"));
    expect(subject(mail!)).toBe(`[For ${real("ekansh")}] Atul gave you a task`);
  });
});

describe("Resend", () => {
  it("gets the same email over the web", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => { calls.push({ url, init }); return Response.json({ id: "1" }); });
    await sendTest(a.owner);
    expect(calls[0]!.url).toBe("https://api.resend.com/emails");
    expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({ from: "Skylvo <teams@mail-check.dev>", to: [real("atul")], subject: `A test from ${a.owner.orgName}` });
    vi.stubGlobal("fetch", async () => Response.json({ message: "The domain is not verified." }, { status: 403 }));
    await expect(sendTest(a.owner)).rejects.toThrow("The domain is not verified.");
  });
});

it("escapes what people typed", () => {
  const mail = newsEmail([{ title: `<img src=x onerror="a">`, detail: "<b>&", href: `/w/1"><script>` }], "member", null);
  expect(mail.html).not.toMatch(/<img|<script|<b>&/);
});

it("only returns to pages of this app after signing in", () => {
  expect(["/w/1/tasks?task=2", "//evil.dev", "/\\evil.dev", "https://evil.dev", "/\t/evil.dev", undefined, ""].map(samePlace)).toEqual(["/w/1/tasks?task=2", "/", "/", "/", "/", "/", "/"]);
});

describe("a forgotten password", () => {
  const url = (token: string) => `https://teams.test/invite/${token}`;
  const ask = async (email: string) => {
    got.length = 0;
    await emailReset(email, url);
    return got.map((m) => ({ to: m.to, token: /invite\/([\w-]+)/.exec(m.text)![1]! }));
  };

  it("emails a link that sets a new password once, and signs out everywhere else", async () => {
    const before = await signIn(a.kite.client.email, PASSWORD);
    const [mail] = await ask(` ${a.kite.client.email.toUpperCase()} `);
    expect(mail!.to).toBe(a.kite.client.email);
    expect(await signIn(a.kite.client.email, PASSWORD)).toBeTruthy(); // Asking alone changes nothing.
    const after = await acceptInvite(mail!.token, "a brand new password");
    expect((await viewerForToken(after))!.id).toBe(a.kite.client.id);
    expect(await viewerForToken(before)).toBeNull();
    await expect(signIn(a.kite.client.email, PASSWORD)).rejects.toThrow(/don’t match/);
    await expect(acceptInvite(mail!.token, "yet another password")).rejects.toThrow();
  });

  it("lasts an hour, keeps the owner's link working, and ends every link once one is used", async () => {
    const fromOwner = await newLink(a.owner, a.ekansh.id);
    const [first] = await ask(a.ekansh.email);
    const [second] = await ask(a.ekansh.email);
    expect(await readInvite(fromOwner)).toBeTruthy();
    const ends = (await (await getDb()).select().from(invites).where(eq(invites.userId, a.ekansh.id))).map((i) => i.expiresAt.getTime() - Date.now()).sort((x, y) => x - y);
    expect(ends).toHaveLength(3);
    expect(ends[1]).toBeLessThanOrEqual(3_600_000);
    await acceptInvite(second!.token, PASSWORD);
    expect(await readInvite(first!.token)).toBeNull();
    expect(await readInvite(fromOwner)).toBeNull();
  });

  it("sends nothing to strangers or removed people, and nothing while email is off", async () => {
    expect(await ask("nobody@mail-check.dev")).toEqual([]);
    expect(await ask("")).toEqual([]);
    await setRemoved(a.owner, a.ashutosh.id, true);
    expect(await ask(a.ashutosh.email)).toEqual([]);
    await setRemoved(a.owner, a.ashutosh.id, false);
    vi.stubEnv("SMTP_HOST", "");
    expect(await ask(a.ashutosh.email)).toEqual([]);
  });

  it("stops after three an hour, the same for a stranger's address", async () => {
    for (const email of [a.owner.email, "stranger@mail-check.dev"]) {
      const tries = await Promise.allSettled(Array.from({ length: 5 }, () => countReset(email)));
      expect(tries.filter((t) => t.status === "fulfilled")).toHaveLength(3);
      await expect(countReset(email.toUpperCase())).rejects.toThrow(/Too many tries. Wait (59|60) minutes/);
    }
  });

  it("lets someone back in who was locked out by wrong guesses", async () => {
    await Promise.all(Array.from({ length: 9 }, () => signIn(a.ashutosh.email, "guess guess guess").catch(() => null)));
    await expect(signIn(a.ashutosh.email, PASSWORD)).rejects.toThrow(/Too many tries/);
    const [mail] = await ask(a.ashutosh.email);
    await acceptInvite(mail!.token, PASSWORD);
    expect(await signIn(a.ashutosh.email, PASSWORD)).toBeTruthy();
  });

  it("keeps quiet towards the person asking when the mail server refuses", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    refuse = true;
    await emailReset(a.owner.email, url);
    expect(log.mock.calls.flat().join(" ")).not.toContain("invite/");
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });
});
