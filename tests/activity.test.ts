import { readFile } from "node:fs/promises";
import { asc, eq, sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { getDb } from "@/db";
import { activity } from "@/db/schema";
import { ACTIVITY, sentence } from "@/lib/activity";
import type { Viewer } from "@/server/accounts";
import { history, record } from "@/server/activity";
import { commentOnDocument, deleteDocument, upload } from "@/server/documents";
import { NotFoundError } from "@/server/errors";
import { inviteMember, removeMember, setRemoved, setSwitch } from "@/server/people";
import { addRequirement } from "@/server/requirements";
import { commentOnTask, createTask, deleteTask, moveTask, updateTask } from "@/server/tasks";
import { setCall, setStage, setWaiting, updateDetails } from "@/server/workspaces";
import { agency, file } from "./setup";

let a: Awaited<ReturnType<typeof agency>>;
let b: Awaited<ReturnType<typeof agency>>;
let ws: string;

/** What the page would say, newest first. */
async function read(viewer: Viewer, filter: Parameters<typeof history>[2] = {}, id = ws) {
  return (await history(viewer, id, filter)).items.map((e) => {
    const { pieces, below } = sentence(e.kind, e.subject, e.detail);
    return `${e.actor} ${pieces.map((p) => p.text).join("")}${below ? ` | ${below}` : ""}`;
  });
}
/** Only what was added while something ran, oldest first. */
async function during(run: () => Promise<unknown>) {
  const newest = (await history(a.owner, ws)).items[0]!.id;
  await run();
  const { items } = await history(a.owner, ws);
  return (await read(a.owner)).slice(0, items.filter((i) => i.id > newest).length).reverse();
}

beforeAll(async () => {
  [a, b] = [await agency(), await agency("Other")];
  ws = a.ralvon.id;
});

describe("what gets written down", () => {
  it("a new client, their login and the team", async () => {
    expect((await read(a.owner)).reverse()).toEqual([
      "Atul added this client", expect.stringMatching(/^Atul invited ralvon\d+@test\.example as the client$/),
      "Atul added Ekansh to this client", "Atul added Ashutosh to this client",
    ]);
  });

  it("tasks, from added to deleted, and nothing when nothing changed", async () => {
    const input = { title: "Checkout", assignees: [a.ekansh.id] };
    let id = "";
    expect(await during(async () => {
      id = await createTask(a.owner, ws, input);
      await updateTask(a.owner, id, { ...input, description: "", dueOn: "" });
      await updateTask(a.owner, id, { ...input, title: "Checkout page", priority: "high", assignees: [a.ekansh.id, a.ashutosh.id], status: "doing" });
      await moveTask(a.ekansh, id, "doing");
      await moveTask(a.ekansh, id, "done");
      await commentOnTask(a.ekansh, id, "The secret words of a comment");
      await deleteTask(a.owner, id);
    })).toEqual([
      "Atul added the task Checkout", "Atul edited Checkout page | Name, Priority, People", "Atul moved Checkout page to In progress",
      "Ekansh finished Checkout page", "Ekansh commented on Checkout page", "Atul deleted the task Checkout page",
    ]);
    const db = await getDb();
    expect(JSON.stringify(await db.select().from(activity))).not.toContain("secret words");
  });

  it("files, versions and comments, and only links to what is still there", async () => {
    let id = "";
    expect(await during(async () => {
      id = await upload(a.ralvon.client, ws, file("Brief.pdf"));
      await upload(a.owner, ws, { ...file("Brief final.pdf"), documentId: id });
      await commentOnDocument(a.ralvon.client, id, "Hello");
    })).toEqual(["ralvon added the file Brief.pdf", "Atul added a new version of Brief.pdf | Version 2", "ralvon commented on Brief.pdf"]);
    expect((await history(a.owner, ws)).items[0]!.href).toBe(`/w/${ws}/documents?file=${id}`);
    expect(await during(() => deleteDocument(a.owner, id))).toEqual(["Atul deleted the file Brief.pdf"]);
    expect((await history(a.owner, ws)).items.slice(0, 4).map((i) => i.href)).toEqual([null, null, null, null]);
  });

  it("status, details, calls and requests", async () => {
    const details = { name: "ralvon", project: "App", location: "Mumbai" };
    expect(await during(async () => {
      await setStage(a.owner, ws, "development");
      await setStage(a.owner, ws, "development");
      await updateDetails(a.owner, ws, { ...details, notes: "Private words" });
      await updateDetails(a.owner, ws, { ...details, notes: "Private words" });
      await setWaiting(a.owner, ws, "Logo files");
      await setWaiting(a.owner, ws, "Logo files");
      await setWaiting(a.owner, ws, "");
      await setCall(a.owner, ws, { meetUrl: "meet.google.com/abc-defg-hij", nextCall: "" });
      await setCall(a.owner, ws, { meetUrl: "meet.google.com/xyz-abcd-efg", nextCall: "2099-01-29T15:00" });
      await setCall(a.owner, ws, { meetUrl: "meet.google.com/xyz-abcd-efg", nextCall: "" });
      await addRequirement(a.ralvon.client, ws, "Pay with UPI");
    })).toEqual([
      "Atul changed the status to In development", "Atul edited the details | Location, Contact email, Start date, Notes", "Atul asked the client for Logo files", "Atul stopped waiting for Logo files",
      "Atul changed the call link", "Atul changed the call link", "Atul set the next call for Thursday, 29 January 2099 at 15:00", "Atul cleared the next call", "ralvon added a request | Pay with UPI",
    ]);
  });

  it("who was let in or taken off, in every client they belong to", async () => {
    const before = (await read(a.owner, {}, a.kite.id)).length;
    expect(await during(async () => {
      await setSwitch(a.owner, ws, a.ashutosh.id, "details", true);
      await setSwitch(a.owner, ws, a.ashutosh.id, "details", true);
      await setSwitch(a.owner, ws, a.ashutosh.id, "details", false);
      await inviteMember(a.owner, { name: "Meera", email: `meera-${ws}@test.example` }, ws);
      await setRemoved(a.owner, a.ashutosh.id, true);
      await setRemoved(a.owner, a.ashutosh.id, false);
      await removeMember(a.owner, ws, a.ashutosh.id);
      await removeMember(a.owner, ws, a.ashutosh.id);
    })).toEqual([
      "Atul switched on Details for Ashutosh", "Atul switched off Details for Ashutosh", "Atul added Meera to this client",
      "Atul removed Ashutosh’s account", "Atul gave Ashutosh their account back", "Atul took Ashutosh off this client",
    ]);
    expect(await read(a.owner, {}, a.kite.id)).toHaveLength(before);
  });
});

describe("who can read it", () => {
  it("never clients or outsiders", async () => {
    for (const who of [a.ralvon.client, a.kite.client, b.owner, b.ekansh, a.ashutosh]) await expect(history(who, ws)).rejects.toBeInstanceOf(NotFoundError);
    await expect(history(a.owner, "not-an-id")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("team members only for the sections that are on right now, and never about access", async () => {
    const kinds = async (filter = {}) => [...new Set((await history(a.ekansh, ws, filter)).items.map((i) => ACTIVITY[i.kind as keyof typeof ACTIVITY][0]))].sort();
    expect(await kinds()).toEqual(["documents", "tasks"]);
    // Asking for a section they can't open doesn't open it.
    for (const section of ["people", "details", "vault"]) expect(await kinds({ section })).toEqual(["documents", "tasks"]);
    await setSwitch(a.owner, ws, a.ekansh.id, "tasks", false);
    expect(await kinds()).toEqual(["documents"]);
    await setSwitch(a.owner, ws, a.ekansh.id, "documents", false);
    expect(await history(a.ekansh, ws)).toMatchObject({ items: [], people: [], sections: [] });
    await setSwitch(a.owner, ws, a.ekansh.id, "tasks", true);
    await setSwitch(a.owner, ws, a.ekansh.id, "documents", true);
  });
});

describe("finding something", () => {
  it("filters by kind and person, and ignores nonsense", async () => {
    expect((await read(a.owner, { section: "tasks", who: a.ekansh.id }))).toEqual(["Ekansh commented on Checkout page", "Ekansh finished Checkout page"]);
    expect(await read(a.owner, { section: "nope", who: b.owner.id })).toEqual(await read(a.owner));
  });

  it("goes back page by page without gaps or repeats", async () => {
    const db = await getDb();
    for (let i = 0; i < 101; i++) await record(db, a.owner, a.kite.id, "task.added", { subject: `Task ${i}` });
    const seen: number[] = [];
    let before: number | undefined;
    let pages = 0;
    do {
      const page = await history(a.owner, a.kite.id, { section: "tasks", before });
      seen.push(...page.items.map((i) => i.id));
      before = page.older ?? undefined;
      pages++;
    } while (before);
    expect(pages).toBe(3);
    expect(new Set(seen).size).toBe(101);
    expect(seen).toEqual([...seen].sort((x, y) => y - x));
  });
});

it("fills in the past for websites that were already in use", async () => {
  const c = await agency("Old");
  const db = await getDb();
  const w = c.ralvon.id;
  const task = await createTask(c.owner, w, { title: "T".repeat(160), assignees: [] });
  await commentOnTask(c.owner, task, "Hi");
  const doc = await upload(c.ralvon.client, w, file("Brief.pdf"));
  await upload(c.owner, w, { ...file("Brief 2.pdf"), documentId: doc });
  await commentOnDocument(c.owner, doc, "Hi");
  await addRequirement(c.ralvon.client, w, "Long ".repeat(100));
  await setStage(c.owner, w, "review");
  const rows = () => db.select({ actorId: activity.actorId, section: activity.section, kind: activity.kind, subject: activity.subject, detail: activity.detail, itemId: activity.itemId })
    .from(activity).where(eq(activity.workspaceId, w)).orderBy(asc(activity.id));
  const written = (await rows()).filter((r) => r.section !== "people");
  await db.delete(activity);
  await db.execute(sql.raw((await readFile("drizzle/0004_activity.sql", "utf8")).split("--> statement-breakpoint").at(-1)!));
  expect(await rows()).toEqual(written);
});
