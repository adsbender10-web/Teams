import { gunzipSync } from "node:zlib";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { GET as health } from "@/app/api/health/route";
import { getDb } from "@/db";
import { everyMinute } from "@/db/every-minute";
import { activity, attendance, backups, bills, invites, organisations, problems, sessions, signInAttempts, users } from "@/db/schema";
import { momentWithin } from "@/lib/dates";
import { deviceName } from "@/lib/device";
import { countReset, readInvite, signIn, viewerForToken } from "@/server/accounts";
import { copyDatabase, KEEP_DAYS, lastBackup, makeBackup, restoreDatabase } from "@/server/backup";
import { upload } from "@/server/documents";
import { NotFoundError } from "@/server/errors";
import { editPerson, inviteMember, newLink } from "@/server/people";
import { noteProblem, recentProblems } from "@/server/problems";
import { changeName, changeOwnEmail, changePassword, devices, renameAgency, signOutOthers } from "@/server/profile";
import { commentOnTask, createTask } from "@/server/tasks";
import { archiveWorkspace, listClosed, listWorkspaces, reopenWorkspace } from "@/server/workspaces";
import { agency, file, join, PASSWORD } from "./setup";

let a: Awaited<ReturnType<typeof agency>>;
let b: Awaited<ReturnType<typeof agency>>;
beforeAll(async () => {
  [a, b] = [await agency(), await agency("Other")];
  await (await getDb()).update(organisations).set({ runsSite: true }).where(eq(organisations.id, a.owner.orgId));
});
const hidden = (promise: Promise<unknown>) => expect(promise).rejects.toThrow(NotFoundError);

describe("guessing from one place", () => {
  it("is stopped across many accounts, without locking out anyone elsewhere", async () => {
    const ip = "203.0.113.7";
    const db = await getDb();
    await signIn(a.ekansh.email, PASSWORD, { ip });
    expect((await db.select().from(signInAttempts)).map((t) => t.count)).toEqual([0]); // Signing in properly uses nothing up.
    await db.update(signInAttempts).set({ count: 39 });
    await expect(signIn("someone@test.example", "guess guess guess", { ip })).rejects.toThrow(/don’t match/);
    await expect(signIn(a.ekansh.email, PASSWORD, { ip })).rejects.toThrow(/Too many tries/);
    expect(await signIn(a.ekansh.email, PASSWORD, { ip: "203.0.113.8" })).toBeTruthy();
    expect(JSON.stringify(await db.select().from(signInAttempts))).not.toContain(ip);
  });

  it("can't send new-password links to a whole list of people", async () => {
    const from = { ip: "203.0.113.9" };
    for (let i = 0; i < 20; i++) await countReset(`person${i}@test.example`, from);
    await expect(countReset("person20@test.example", from)).rejects.toThrow(/Too many tries/);
    await countReset("person20@test.example");
  });
});

describe("your own account", () => {
  it("changing the password needs the old one, and signs out every other device", async () => {
    const who = a.ashutosh;
    const here = await signIn(who.email, PASSWORD, { device: "Chrome on Windows" });
    const phone = await signIn(who.email, PASSWORD, { device: "Safari on iPhone" });
    await newLink(a.owner, who.id);
    await expect(changePassword(who, here, "not my password", "a much newer password")).rejects.toThrow(/isn’t the password/);
    await expect(changePassword(who, here, PASSWORD, "short")).rejects.toThrow(/12 characters/);
    await expect(changePassword(who, here, PASSWORD, PASSWORD)).rejects.toThrow(/different/);
    expect(await viewerForToken(phone)).toBeTruthy();

    await changePassword(who, here, PASSWORD, "a much newer password");
    expect(await viewerForToken(here)).toBeTruthy();
    expect(await viewerForToken(phone)).toBeNull();
    expect(await (await getDb()).select().from(invites).where(eq(invites.userId, who.id))).toEqual([]);
    await expect(signIn(who.email, PASSWORD)).rejects.toThrow(/don’t match/);
    expect(await signIn(who.email, "a much newer password")).toBeTruthy();
  });

  it("shows only your own devices, without anything that could sign in", async () => {
    const who = b.ekansh;
    await (await getDb()).delete(sessions).where(eq(sessions.userId, who.id));
    const here = await signIn(who.email, PASSWORD, { device: "Firefox on Linux" });
    await signIn(who.email, PASSWORD, { device: "Chrome on Android" });
    const list = await devices(who, here);
    expect(list.map((d) => [d.device, d.here])).toEqual([["Firefox on Linux", true], ["Chrome on Android", false]]);
    expect(Object.keys(list[0]!).sort()).toEqual(["device", "here", "since"]);
    await signOutOthers(who, here);
    expect(await devices(who, here)).toHaveLength(1);
    expect((await devices(b.owner, "")).length).toBe(0);
  });

  it("only the owner changes an email or the agency's name, and clients keep their workspace's name", async () => {
    await hidden(changeOwnEmail(a.ekansh, PASSWORD, "new@test.example"));
    await hidden(renameAgency(a.ekansh, "Mine now"));
    await hidden(renameAgency(a.ralvon.client, "Mine now"));
    await hidden(changeName(a.ralvon.client, "Someone"));
    await expect(changeName(a.ekansh, "  ")).rejects.toThrow(/Add your name/);
    const owner = await join(await (async () => { const { createInvite } = await import("@/server/accounts"); return createInvite(await getDb(), a.owner.id); })());
    await expect(changeOwnEmail(owner, "wrong password!", "boss@test.example")).rejects.toThrow(/isn’t the password/);
    await expect(changeOwnEmail(owner, PASSWORD, a.ekansh.email)).rejects.toThrow(/already uses/);
    await changeOwnEmail(owner, PASSWORD, "Boss@Test.example");
    expect(await signIn("boss@test.example", PASSWORD)).toBeTruthy();
  });

  it("says when in the middle of a sentence", () => {
    const on = (day: string) => momentWithin(new Date(`${day}T02:50:00Z`), "Asia/Kolkata", "2026-12-30");
    expect(["2026-12-30", "2026-12-29", "2026-12-24", "2026-12-22"].map(on)).toEqual(["today, 8:20", "yesterday", "Thu 24 Dec", "Tue 22 Dec"]);
  });

  it("names devices", () => {
    expect(deviceName("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36 Edg/149.0.0.0")).toBe("Edge on Windows");
    expect(deviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1")).toBe("Safari on iPhone");
    expect(deviceName("Mozilla/5.0 (Linux; Android 16; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Mobile Safari/537.36")).toBe("Chrome on Android");
    expect(deviceName(null)).toBe("Unknown device");
  });
});

describe("correcting someone's account", () => {
  it("is for the owner of that agency only, and never touches another owner", async () => {
    const to = { name: "Eve", email: "eve@test.example", jobTitle: "" };
    for (const who of [a.ashutosh, a.ralvon.client, b.owner]) await hidden(editPerson(who, a.ekansh.id, to));
    await hidden(editPerson(a.owner, a.owner.id, to));
    await expect(editPerson(a.owner, a.ekansh.id, { ...to, email: b.ekansh.email })).rejects.toThrow(/already uses/);
  });

  it("with a new email, ends links to the old one, and keeps the password", async () => {
    const reset = await newLink(b.owner, b.ashutosh.id);
    expect(await editPerson(b.owner, b.ashutosh.id, { name: "Ash", email: "ash@test.example", jobTitle: "Designer" })).toBeNull();
    expect(await readInvite(reset)).toBeNull();
    expect((await viewerForToken(await signIn("ash@test.example", PASSWORD)))!.name).toBe("Ash");
  });

  it("gives a new link to someone who hadn't joined, because the old one went to a wrong address", async () => {
    const old = await inviteMember(b.owner, { name: "Meera", email: "typo@test.example", jobTitle: "" });
    const { userId } = (await readInvite(old))!;
    const next = await editPerson(b.owner, userId, { name: "Meera", email: "meera@test.example", jobTitle: "" });
    expect(await readInvite(old)).toBeNull();
    expect((await join(next!)).email).toBe("meera@test.example");
  });

  it("changes only a client's email", async () => {
    await editPerson(b.owner, b.kite.client.id, { name: "Renamed", email: "kite-new@test.example" });
    const [kite] = await (await getDb()).select().from(users).where(eq(users.id, b.kite.client.id));
    expect([kite!.name, kite!.email]).toEqual(["kite", "kite-new@test.example"]);
  });
});

describe("a closed client", () => {
  it("comes back as it was, for the owner only", async () => {
    const id = b.ralvon.id;
    await archiveWorkspace(b.owner, id);
    expect(await listWorkspaces(b.ekansh)).toEqual([]);
    expect((await listClosed(b.owner)).map((w) => w.id)).toEqual([id]);
    for (const who of [b.ekansh, b.ralvon.client]) { await hidden(listClosed(who)); await hidden(reopenWorkspace(who, id)); }
    await hidden(reopenWorkspace(a.owner, id));
    await hidden(reopenWorkspace(b.owner, "nonsense"));
    await reopenWorkspace(b.owner, id);
    expect((await listWorkspaces(b.ekansh)).map((w) => w.id)).toEqual([id]);
    expect((await listWorkspaces(b.ralvon.client)).map((w) => w.id)).toEqual([id]);
    await hidden(reopenWorkspace(b.owner, id));
  });
});

describe("problems", () => {
  it("are counted per kind, without anything people typed", async () => {
    const failed = () => new Error("Failed query: insert into users values ($1)\nparams: secret@test.example,hunter2", { cause: new Error('invalid input syntax for type uuid: "hunter2"') });
    await noteProblem("/w/[id]/tasks", failed());
    await noteProblem("/w/[id]/tasks", failed());
    await noteProblem("/week", new Error("Couldn’t reach someone@test.example"));
    const list = await recentProblems(a.owner);
    expect(list.find((p) => p.place === "/w/[id]/tasks")).toMatchObject({ count: 2, what: "Error: invalid input syntax for type uuid: …" });
    expect(JSON.stringify(list)).not.toMatch(/hunter2|@test/);
    for (const who of [a.ekansh, b.owner]) await hidden(recentProblems(who));
  });
});

describe("the health check", () => {
  it("fails when the database doesn't answer, even if it could be opened", async () => {
    expect((await health()).status).toBe(200);
    const db = await getDb();
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const down = vi.spyOn(db, "execute").mockRejectedValue(new Error("down"));
    expect((await health()).status).toBe(503);
    down.mockRestore();
    quiet.mockRestore();
  });
});

describe("the minute-by-minute schedule", () => {
  const asked: [string, unknown[]?][] = [];
  const supabase = (fails = false) => async (words: string, values?: unknown[]) => {
    asked.push([words, values]);
    if (words.includes("pg_available_extensions")) return { rows: [{ name: "pg_cron" }, { name: "pg_net" }] };
    if (fails) throw new Error("permission denied");
    return { rows: [] };
  };

  it("is set up where the database offers it, and never stops a new version", async () => {
    const db = await getDb();
    const plain = async (words: string) => { const { sql } = await import("drizzle-orm"); return db.execute(sql.raw(words)); };
    expect(await everyMinute(plain, "https://teams.example")).toBe(false);
    asked.length = 0;
    expect(await everyMinute(supabase(), "http://localhost:3000")).toBe(false);
    expect(asked).toHaveLength(1);
    expect(await everyMinute(supabase(), "https://teams.example")).toBe(true);
    expect(asked.find(([, v]) => v?.[0] === "7dot-tick")![1]).toEqual(["7dot-tick", "* * * * *", "select net.http_get(url := 'https://teams.example/api/tick', timeout_milliseconds := 30000)"]);
    const quiet = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await everyMinute(supabase(true), "https://teams.example")).toBe(false);
    quiet.mockRestore();
  });
});

// Last, because it swaps the database for an empty one.
describe("backups", () => {
  it("are made once a day, by one server, and old ones go", async () => {
    const at = new Date("2027-01-31T04:00:00Z");
    expect((await Promise.all([makeBackup(at), makeBackup(at)])).sort()).toEqual([false, true]);
    expect(await makeBackup(new Date("2027-01-31T23:00:00Z"))).toBe(false);
    expect(await makeBackup(new Date("2027-02-01T00:01:00Z"))).toBe(true);
    expect(await makeBackup(new Date("2027-02-14T00:01:00Z"))).toBe(true);
    expect(KEEP_DAYS).toBe(14);
    expect((await (await getDb()).select().from(backups)).map((d) => d.day).sort()).toEqual(["2027-02-01", "2027-02-14"]);
    expect((await lastBackup(a.owner))!.size).toBeGreaterThan(500);
    for (const who of [a.ekansh, b.owner]) await hidden(lastBackup(who));
  });

  it("try again after one that broke off", async () => {
    const db = await getDb();
    await db.insert(backups).values({ day: "2027-03-01", startedAt: new Date("2027-03-01T00:00:00Z") });
    expect(await makeBackup(new Date("2027-03-01T00:05:00Z"))).toBe(false);
    expect(await makeBackup(new Date("2027-03-01T00:20:00Z"))).toBe(true);
  });

  it("bring everything back into an empty database, and only there", async () => {
    const db = await getDb();
    const task = await createTask(a.owner, a.ralvon.id, { title: "Quotes ' \" and ₹ — कार्य", assignees: [a.ekansh.id], dueOn: "2027-01-05" });
    await commentOnTask(a.ekansh, task, "Two\nlines");
    await upload(a.ekansh, a.ralvon.id, file("Plan.txt"));
    await db.insert(attendance).values({ userId: a.ekansh.id, day: "2027-01-04", startsAt: new Date("2027-01-04T04:30:00.123Z"), endsAt: new Date(), fullMinutes: 480 });
    const bill = { orgId: a.owner.orgId, workspaceId: a.ralvon.id, title: "Work", lines: [], dueDays: 7, taxable: 9_007_199_254_740_991, tax: 0, total: 1 };
    const [quotation] = await db.insert(bills).values({ ...bill, kind: "quotation" }).returning();
    await db.insert(bills).values({ ...bill, kind: "invoice", quotationId: quotation!.id });

    const copy = await copyDatabase();
    const read = (bytes: Buffer) => (JSON.parse(gunzipSync(bytes).toString()) as { tables: { name: string; rows: string }[] }).tables;
    const names = read(copy).map((t) => t.name);
    for (const kept of ["users", "tasks", "vault_items", "bills", "payments"]) expect(names).toContain(kept);
    for (const left of ["sessions", "invites", "sign_ups", "emails", "problems"]) expect(names).not.toContain(left);
    await expect(restoreDatabase(copy)).rejects.toThrow(/already has an agency/);
    await expect(restoreDatabase(Buffer.from("not a backup"))).rejects.toThrow(/isn’t a backup/);

    if (process.env.DATABASE_URL) return; // The rest needs a second, empty database.
    (globalThis as { __db?: unknown }).__db = undefined;
    await restoreDatabase(copy);
    const sorted = (bytes: Buffer) => read(bytes).map((t) => [t.name, (JSON.parse(t.rows) as unknown[]).map((r) => JSON.stringify(r)).sort()]);
    expect(sorted(await copyDatabase())).toEqual(sorted(copy));

    const token = await signIn(a.ekansh.email, PASSWORD);
    const before = Math.max(...(await (await getDb()).select().from(activity)).map((x) => x.id));
    await createTask((await viewerForToken(await signIn("boss@test.example", PASSWORD)))!, a.ralvon.id, { title: "After the restore", assignees: [] });
    expect(Math.max(...(await (await getDb()).select().from(activity)).map((x) => x.id))).toBe(before + 1);
    expect(token).toBeTruthy();
    expect(await (await getDb()).select().from(problems)).toEqual([]);
  });
});
