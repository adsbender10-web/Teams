import { beforeAll, describe, expect, it } from "vitest";
import { filterTasks, readFilters, NOBODY, type Filters } from "@/lib/filters";
import { marked, snippet, wordsIn } from "@/lib/search";
import { upload } from "@/server/documents";
import { NotFoundError } from "@/server/errors";
import { removeMember, setSwitch } from "@/server/people";
import { addRequirement } from "@/server/requirements";
import { MOST_FOUND, quickFind, search } from "@/server/search";
import { createTask, doneTasks, moveTask, openTasks } from "@/server/tasks";
import { archiveWorkspace, updateDetails } from "@/server/workspaces";
import type { Viewer } from "@/server/accounts";
import { agency, file } from "./setup";

let a: Awaited<ReturnType<typeof agency>>;
let b: Awaited<ReturnType<typeof agency>>;
let login: string;
const names = async (viewer: Viewer, typed: string) => {
  const f = (await search(viewer, typed))!;
  return { clients: f.clients.items.map((c) => c.client), tasks: f.tasks.items.map((t) => t.title), files: f.files.items.map((d) => d.name), requests: f.requests.items.map((r) => r.body) };
};
const NOTHING = { clients: [], tasks: [], files: [], requests: [] };

beforeAll(async () => {
  [a, b] = [await agency(), await agency("Other")];
  login = await createTask(a.owner, a.ralvon.id, { title: "Build the Login page", description: "With a one-time code by SMS", assignees: [a.ekansh.id] });
  await createTask(a.owner, a.kite.id, { title: "Login for Kite", assignees: [] });
  const id = await upload(a.ralvon.client, a.ralvon.id, file("Login flow.pdf"));
  await upload(a.owner, a.ralvon.id, { ...file("Signed-off 100%_final.pdf"), documentId: id });
  await addRequirement(a.ralvon.client, a.ralvon.id, "Customers login with their phone");
  await updateDetails(a.owner, a.ralvon.id, { name: "ralvon", project: "App", contactName: "Priya Shah", contactEmail: "priya@ralvon.example" });
});

describe("search", () => {
  it("finds things in any case and word order, with the client's name to narrow it", async () => {
    expect(await names(a.owner, "LOGIN")).toMatchObject({ tasks: expect.arrayContaining(["Build the Login page", "Login for Kite"]), files: ["Login flow.pdf"], requests: ["Customers login with their phone"] });
    expect((await names(a.owner, "page login")).tasks).toEqual(["Build the Login page"]);
    expect((await names(a.owner, "ralvon login")).tasks).toEqual(["Build the Login page"]);
    expect((await names(a.owner, "one-time sms")).tasks).toEqual(["Build the Login page"]);
    expect(await names(a.owner, "ralvon")).toEqual({ ...NOTHING, clients: ["ralvon"] });
    expect(await names(a.owner, "login zebra")).toEqual(NOTHING);
  });

  it("finds a file by the name of any version, and treats % and _ as plain characters", async () => {
    expect((await names(a.owner, "signed-off")).files).toEqual(["Login flow.pdf"]);
    expect((await names(a.owner, "100%_f")).files).toEqual(["Login flow.pdf"]);
    for (const typed of ["%", "_", "\\", "'; drop table tasks; --"]) expect((await names(a.owner, typed)).tasks).toEqual([]);
  });

  it("asks for words before it looks", async () => {
    expect(await search(a.owner, "   ")).toBeNull();
    expect(await search(a.owner, undefined)).toBeNull();
  });

  it("shows a team member only their clients, and only what is switched on", async () => {
    const e = a.ekansh;
    const w = a.ralvon.id;
    expect(await names(e, "login")).toEqual({ clients: [], tasks: ["Build the Login page"], files: ["Login flow.pdf"], requests: [] });
    expect(await names(e, "kite")).toEqual(NOTHING);
    // Contact details belong to Details, so without it they can't even be guessed at.
    expect(await names(e, "priya")).toEqual(NOTHING);
    expect(JSON.stringify(await search(e, "ralvon"))).not.toMatch(/priya/i);

    await setSwitch(a.owner, w, e.id, "details", true);
    expect(await names(e, "priya")).toMatchObject({ clients: ["ralvon"] });
    expect((await names(e, "login")).requests).toHaveLength(1);
    await setSwitch(a.owner, w, e.id, "details", false);

    await setSwitch(a.owner, w, e.id, "tasks", false);
    await setSwitch(a.owner, w, e.id, "documents", false);
    expect(await names(e, "login")).toEqual(NOTHING);
    await setSwitch(a.owner, w, e.id, "tasks", true);
    await setSwitch(a.owner, w, e.id, "documents", true);
  });

  it("follows the same rules while someone is still typing", async () => {
    const found = async (viewer: Viewer, typed: string) => (await quickFind(viewer, typed)).map((h) => h.title).sort();
    expect(await found(a.owner, "login")).toEqual(["Build the Login page", "Login flow.pdf", "Login for Kite"]);
    expect(await found(a.ekansh, "login")).toEqual(["Build the Login page", "Login flow.pdf"]);
    expect(await found(b.owner, "login")).toEqual([]);
    expect(await quickFind(a.owner, " ")).toEqual([]);
    await setSwitch(a.owner, a.ralvon.id, a.ekansh.id, "tasks", false);
    expect(await found(a.ekansh, "login")).toEqual(["Login flow.pdf"]);
    await setSwitch(a.owner, a.ralvon.id, a.ekansh.id, "tasks", true);
    await expect(quickFind(a.ralvon.client, "login")).rejects.toThrow(NotFoundError);
  });

  it("is closed to clients, other agencies and people taken off a client", async () => {
    await expect(search(a.ralvon.client, "login")).rejects.toBeInstanceOf(NotFoundError);
    expect(await names(b.owner, "login")).toEqual(NOTHING);
    await removeMember(a.owner, a.ralvon.id, a.ashutosh.id);
    expect(await names(a.ashutosh, "login")).toEqual(NOTHING);
    expect(await names(a.ashutosh, "ralvon")).toEqual(NOTHING);
  });

  it("says when there is more than it shows, puts finished work last, and forgets archived clients", async () => {
    for (let i = 0; i <= MOST_FOUND; i++) await createTask(b.owner, b.kite.id, { title: `Repeat ${i}`, status: i ? "todo" : "done", assignees: [] });
    const { tasks } = (await search(b.owner, "repeat"))!;
    expect(tasks).toMatchObject({ more: true });
    expect(tasks.items).toHaveLength(MOST_FOUND);
    expect(tasks.items.some((t) => t.status === "done")).toBe(false);
    await archiveWorkspace(b.owner, b.kite.id);
    expect(await names(b.owner, "repeat")).toEqual(NOTHING);
    expect(await names(b.owner, "kite")).toEqual(NOTHING);
  });
});

it("lists finished tasks to the owner and the people who had them", async () => {
  await moveTask(a.ekansh, login, "done");
  expect((await doneTasks(a.owner)).map((t) => t.id)).toEqual([login]);
  expect((await doneTasks(a.ekansh)).map((t) => t.id)).toEqual([login]);
  expect(await doneTasks(a.ashutosh)).toEqual([]);
  expect((await openTasks(a.owner)).map((t) => t.id)).not.toContain(login);
  await expect(doneTasks(a.ralvon.client)).rejects.toBeInstanceOf(NotFoundError);
});

describe("filters", () => {
  const today = "2026-12-23"; // A Wednesday.
  const t = (id: string, dueOn: string | null, extra = {}) => ({ id, dueOn, workspaceId: "w1", people: [{ id: "p1" }], priority: "normal" as const, status: "todo" as const, ...extra });
  const all = [
    t("late", "2026-12-21"), t("finished", "2026-12-21", { status: "done" }), t("today", today, { priority: "high" }), t("sunday", "2026-12-27", { people: [] }),
    t("next", "2026-12-28", { workspaceId: "w2" }), t("undated", null),
  ];
  const pick = (f: Filters) => filterTasks(all, f, today).map((x) => x.id);

  it("narrow by each thing, and all together", () => {
    expect(pick({})).toHaveLength(6);
    expect(pick({ due: "late" })).toEqual(["late"]);
    expect(pick({ due: "today" })).toEqual(["today"]);
    expect(pick({ due: "week" })).toEqual(["late", "finished", "today", "sunday"]);
    expect(pick({ due: "none" })).toEqual(["undated"]);
    expect(pick({ who: NOBODY })).toEqual(["sunday"]);
    expect(pick({ client: "w2" })).toEqual(["next"]);
    expect(pick({ status: "done" })).toEqual(["finished"]);
    expect(pick({ who: "p1", priority: "high", due: "week" })).toEqual(["today"]);
  });

  it("drop anything unknown from the address", () => {
    expect(readFilters({ client: "elsewhere", who: "p9", priority: "urgent", due: ["late", "today"], status: "done" }, { clients: ["w1"], people: ["p1"] })).toEqual({ status: "done" });
    expect(readFilters({ who: NOBODY }, {})).toEqual({});
  });
});

describe("marking matches", () => {
  it("splits words, without repeats or endless input", () => {
    expect(wordsIn("  Login  login PAGE ")).toEqual(["login", "page"]);
    expect(wordsIn("a b c d e f g h")).toHaveLength(6);
  });

  it("marks every match and changes nothing else", () => {
    const text = "Login (new) for LOGIN+";
    const pieces = marked(text, ["login", "(new)"]);
    expect(pieces.map((p) => p.text).join("")).toBe(text);
    expect(pieces.filter((p) => p.hit).map((p) => p.text)).toEqual(["Login", "(new)", "LOGIN"]);
  });

  it("shows the part of a long text that matched", () => {
    const long = `${"word ".repeat(60)}needle ${"after ".repeat(60)}`;
    const part = snippet(long, ["needle"])!;
    expect(part).toMatch(/^…word .*needle after.*…$/);
    expect(part.length).toBeLessThan(160);
    expect(snippet("nothing here", ["needle"])).toBeNull();
    expect(snippet("needle first", ["needle"])).toBe("needle first");
  });
});
