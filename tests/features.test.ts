import { readdir } from "node:fs/promises";
import { beforeAll, describe, expect, it } from "vitest";
import { addDays, dayIn, fromLocal, longDate, shortDate, toLocal, weekOf, weekRange } from "@/lib/dates";
import { MAX_FILE_BYTES } from "@/lib/labels";
import { acceptInvite, readInvite, signIn, signOut, viewerForToken } from "@/server/accounts";
import { accessTo } from "@/server/access";
import { deleteDocument, findVersion, getDocument, listDocuments, upload, uploadPart } from "@/server/documents";
import { NotFoundError, UserError } from "@/server/errors";
import { inviteClient, inviteMember, newLink, setRemoved, setSwitch } from "@/server/people";
import { readFile } from "@/server/storage";
import { createTask, getTask, moveTask, tasksBetween } from "@/server/tasks";
import { createWorkspace, setCall, setStage, timeline } from "@/server/workspaces";
import { agency, file, PASSWORD } from "./setup";

const refused = (p: Promise<unknown>, message: RegExp) => expect(p).rejects.toThrow(message);
let a: Awaited<ReturnType<typeof agency>>;
beforeAll(async () => { a = await agency(); });

describe("signing in", () => {
  it("accepts the right password and refuses the wrong one", async () => {
    const token = await signIn(` ${a.ekansh.email.toUpperCase()} `, PASSWORD);
    expect((await viewerForToken(token))!.id).toBe(a.ekansh.id);
    await refused(signIn(a.ekansh.email, "wrong password!"), /don’t match/);
    await refused(signIn("nobody@test.example", PASSWORD), /don’t match/);
    await signOut(token);
    expect(await viewerForToken(token)).toBeNull();
  });

  it("stops after too many tries, even with the right password", async () => {
    await Promise.all(Array.from({ length: 8 }, () => signIn(a.kite.client.email, "guess guess guess").catch(() => null)));
    await refused(signIn(a.kite.client.email, PASSWORD), /Too many tries/);
  });

  it("uses each invite once, and a new link cancels the old one", async () => {
    const first = await inviteMember(a.owner, { name: "Meera", email: "meera@test.example" });
    const { userId } = (await readInvite(first))!;
    const second = await newLink(a.owner, userId);
    expect(await readInvite(first)).toBeNull();
    await refused(acceptInvite(second, "short"), /12 characters/);
    await acceptInvite(second, PASSWORD);
    await expect(acceptInvite(second, PASSWORD)).rejects.toThrow();
  });

  it("signs people out everywhere when they are removed", async () => {
    const token = await signIn(a.ashutosh.email, PASSWORD);
    await setRemoved(a.owner, a.ashutosh.id, true);
    expect(await viewerForToken(token)).toBeNull();
    await refused(signIn(a.ashutosh.email, PASSWORD), /don’t match/);
    await setRemoved(a.owner, a.ashutosh.id, false);
    expect(await signIn(a.ashutosh.email, PASSWORD)).toBeTruthy();
  });

  it("allows one login per client, and one account per email", async () => {
    await refused(inviteClient(a.owner, a.ralvon.id, "second@test.example"), /already has a login/);
    const { id } = await createWorkspace(a.owner, { name: "Arden", project: "Site", colour: "#CB4257" });
    await refused(inviteClient(a.owner, id, a.ekansh.email), /already uses that email/);
    const both = await Promise.allSettled([inviteClient(a.owner, id, "a1@test.example"), inviteClient(a.owner, id, "a2@test.example")]);
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });
});

describe("documents", () => {
  it("keeps every version, in order, even when two arrive together", async () => {
    const id = await upload(a.ralvon.client, a.ralvon.id, file("Brief.pdf", "one"));
    await Promise.all([upload(a.ekansh, a.ralvon.id, { ...file("Brief v2.pdf", "two!"), documentId: id }), upload(a.owner, a.ralvon.id, { ...file("Brief v3.pdf", "three"), documentId: id })]);
    const doc = await getDocument(a.owner, a.ralvon.id, id);
    expect(doc.versions.map((v) => v.number)).toEqual([3, 2, 1]);
    expect((await findVersion(a.owner, doc.versions[2]!.id)).size).toBe(3);
    await deleteDocument(a.owner, id);
    expect(await listDocuments(a.owner, a.ralvon.id)).toHaveLength(0);
  });

  it("refuses files over 25 MB and leaves nothing behind", async () => {
    const count = async () => (await readdir(".data/test-files")).length;
    const before = await count();
    await refused(upload(a.owner, a.ralvon.id, file("big.zip", new Uint8Array(MAX_FILE_BYTES + 1))), /25 MB/);
    await refused(upload(a.owner, a.ralvon.id, file("empty.txt", "")), /empty/);
    expect(await count()).toBe(before);
    const id = await upload(a.owner, a.ralvon.id, file("exact.bin", new Uint8Array(MAX_FILE_BYTES)));
    await deleteDocument(a.owner, id);
  });

  it("puts big files back together, and refuses pieces that don't add up", async () => {
    const send = (index: number, words: string, key?: string, who = a.owner, count = 3) => ({ who, file: { ...file("big.txt", words), part: { index, count, key } } });
    const part = ({ who, file: f }: ReturnType<typeof send>) => uploadPart(who, a.ralvon.id, f);
    const last = ({ who, file: f }: ReturnType<typeof send>) => upload(who, a.ralvon.id, f);
    const key = await part(send(0, "one "));
    expect(await part(send(1, "two ", key))).toBe(key);
    const id = await last(send(2, "three", key));
    const [version] = (await getDocument(a.owner, a.ralvon.id, id)).versions;
    expect(version!.size).toBe(13);
    const found = await findVersion(a.owner, version!.id);
    expect(await new Response(await readFile(found.key)).text()).toBe("one two three");
    await expect(last(send(2, "again", key))).rejects.toThrow(); // Never overwrites, or removes, a finished file.
    expect(await new Response(await readFile(found.key)).text()).toBe("one two three");
    await deleteDocument(a.owner, id);

    const count = async () => (await readdir(".data/test-files")).length;
    const before = await count();
    await refused(last(send(2, "end", await part(send(0, "start")))), /didn’t arrive/);
    expect(await count()).toBe(before);
    await expect(part(send(1, "x", "../../etc/passwd"))).rejects.toBeInstanceOf(NotFoundError);
    await expect(part(send(0, "x", undefined, a.owner, 99))).rejects.toBeInstanceOf(NotFoundError);
    await expect(part(send(0, "x", undefined, a.kite.client))).rejects.toBeInstanceOf(NotFoundError);
  });

  it("ignores folders and hidden characters in file names", async () => {
    const id = await upload(a.owner, a.ralvon.id, file("..\\..\\etc/pass\u0000wd\u202e.txt"));
    expect((await getDocument(a.owner, a.ralvon.id, id)).name).toBe("passwd.txt");
    await deleteDocument(a.owner, id);
  });
});

describe("tasks", () => {
  it("can only be given to people who can open Tasks there", async () => {
    await refused(createTask(a.owner, a.kite.id, { title: "x", assignees: [a.ekansh.id] }), /Add that person/);
    await setSwitch(a.owner, a.ralvon.id, a.ekansh.id, "tasks", false);
    await refused(createTask(a.owner, a.ralvon.id, { title: "x", assignees: [a.ekansh.id] }), /Add that person/);
    await setSwitch(a.owner, a.ralvon.id, a.ekansh.id, "tasks", true);
    expect(await createTask(a.owner, a.ralvon.id, { title: "Mine", assignees: [a.owner.id] })).toBeTruthy();
    await refused(createTask(a.owner, a.ralvon.id, { title: "  " }), /Add a task name/);
  });

  it("show in the right week, and late ones stay until done", async () => {
    const late = await createTask(a.owner, a.ralvon.id, { title: "Late", dueOn: "2026-12-10", assignees: [a.ekansh.id] });
    const now = await createTask(a.owner, a.ralvon.id, { title: "Now", dueOn: "2026-12-23", assignees: [a.ashutosh.id] });
    const week = async (who = a.owner) => (await tasksBetween(who, "2026-12-21", "2026-12-27")).map((t) => t.title);
    expect(await week()).toEqual(["Late", "Now"]);
    expect(await week(a.ekansh)).toEqual(["Late"]);
    await moveTask(a.owner, late, "done");
    await moveTask(a.owner, now, "done");
    expect(await week()).toEqual(["Now"]);
    expect((await getTask(a.owner, a.ralvon.id, now)).doneAt).toBeInstanceOf(Date);
  });
});

it("tracks project stages, including moving back", async () => {
  const states = async () => (await timeline(a.owner, (await accessTo(a.owner, a.kite.id))!.workspace)).map((s) => s.state);
  await setStage(a.owner, a.kite.id, "review");
  expect(await states()).toEqual(["done", "done", "now", "next"]);
  await setStage(a.owner, a.kite.id, "development");
  expect(await states()).toEqual(["done", "now", "next", "next"]);
});

it("accepts only Google Meet links", async () => {
  await setCall(a.owner, a.ralvon.id, { meetUrl: "meet.google.com/abc-defg-hij", nextCall: "2026-12-24T11:30" });
  expect((await accessTo(a.owner, a.ralvon.id))!.workspace).toMatchObject({ meetUrl: "https://meet.google.com/abc-defg-hij", nextCallAt: new Date("2026-12-24T06:00:00Z") });
  for (const bad of ["https://zoom.us/j/1", "javascript:alert(1)", "https://meet.google.com.evil.example/a", "https://evil.example/meet.google.com"]) {
    await expect(setCall(a.owner, a.ralvon.id, { meetUrl: bad })).rejects.toBeInstanceOf(UserError);
  }
});

describe("dates", () => {
  it("uses the agency's day, not the server's", () => {
    expect(dayIn("Asia/Kolkata", new Date("2026-12-22T19:00:00Z"))).toBe("2026-12-23");
    expect(weekOf("2026-12-27")[0]).toBe("2026-12-21");
    expect(weekOf("2026-12-21")[0]).toBe("2026-12-21");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
  it("reads naturally", () => {
    expect(weekRange(weekOf("2026-12-23"))).toBe("21 to 27 December");
    expect(weekRange(weekOf("2026-12-30"))).toBe("28 December to 3 January");
    expect(shortDate("2026-12-24", "2026-12-22")).toBe("Thu 24 Dec");
    expect(shortDate("2026-12-23", "2026-12-22")).toBe("Tomorrow");
    expect(longDate("2027-01-29", "2026-12-22")).toBe("29 January");
  });
  it("converts typed times both ways, including where clocks change", () => {
    expect(fromLocal("2026-12-24T11:30", "Asia/Kolkata").toISOString()).toBe("2026-12-24T06:00:00.000Z");
    expect(fromLocal("2026-07-01T09:00", "Europe/London").toISOString()).toBe("2026-07-01T08:00:00.000Z");
    expect(toLocal(new Date("2026-12-24T06:00:00Z"), "Asia/Kolkata")).toBe("2026-12-24T11:30");
  });
});
