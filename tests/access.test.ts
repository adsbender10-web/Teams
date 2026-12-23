import { beforeAll, describe, expect, it } from "vitest";
import { accessTo } from "@/server/access";
import { commentOnDocument, deleteDocument, findVersion, getDocument, listDocuments, upload } from "@/server/documents";
import { NotFoundError, UserError } from "@/server/errors";
import { inbox, unreadCount } from "@/server/notices";
import { addMember, inviteMember, listTeam, newLink, removeMember, setRemoved, setSwitch, workspacePeople } from "@/server/people";
import { addRequirement, listRequirements, unplanned } from "@/server/requirements";
import { board, commentOnTask, createTask, deleteTask, getTask, moveTask, openTasks, updateTask } from "@/server/tasks";
import { archiveWorkspace, createWorkspace, listWorkspaces, setCall, setStage, setWaiting, updateDetails } from "@/server/workspaces";
import { agency, file } from "./setup";

const hidden = (p: Promise<unknown>) => expect(p).rejects.toBeInstanceOf(NotFoundError);
let a: Awaited<ReturnType<typeof agency>>;
let b: Awaited<ReturnType<typeof agency>>;
let task: string;
let doc: string;
let version: string;

beforeAll(async () => {
  a = await agency();
  b = await agency("Other");
  await addRequirement(a.ralvon.client, a.ralvon.id, "Pay with UPI");
  const [need] = await listRequirements(a.owner, a.ralvon.id);
  task = await createTask(a.owner, a.ralvon.id, { title: "Secret internal task", assignees: [a.ekansh.id], requirementId: need!.id });
  doc = await upload(a.ralvon.client, a.ralvon.id, file("Brief.pdf"));
  version = (await getDocument(a.owner, a.ralvon.id, doc)).versions[0]!.id;
});

describe("clients", () => {
  it("never reach tasks, by any route", async () => {
    const c = a.ralvon.client;
    expect((await accessTo(c, a.ralvon.id))!.can.tasks).toBe(false);
    await hidden(board(c, a.ralvon.id));
    await hidden(getTask(c, a.ralvon.id, task));
    await hidden(openTasks(c));
    await hidden(commentOnTask(c, task, "hi"));
    await hidden(moveTask(c, task, "done"));
    await hidden(updateTask(c, task, { title: "x" }));
    await hidden(deleteTask(c, task));
    await hidden(createTask(c, a.ralvon.id, { title: "x" }));
  });

  it("learn that a requirement is planned, but not the tasks or people behind it", async () => {
    const seen = await listRequirements(a.ralvon.client, a.ralvon.id);
    expect(seen[0]).toMatchObject({ planned: true, progress: null });
    expect(JSON.stringify(seen)).not.toMatch(/Secret|Ekansh|task/);
  });

  it("see the agency's name instead of team members'", async () => {
    const id = await upload(a.ekansh, a.ralvon.id, file("Design.png"));
    await commentOnDocument(a.ekansh, id, "First draft");
    const seen = JSON.stringify([await listDocuments(a.ralvon.client, a.ralvon.id), await getDocument(a.ralvon.client, a.ralvon.id, id)]);
    expect(seen).not.toMatch(/Ekansh/);
    expect(seen).toContain(a.owner.orgName);
    expect(JSON.stringify(await getDocument(a.owner, a.ralvon.id, id))).toContain("Ekansh");
  });

  it("cannot reach another client of the same agency", async () => {
    const c = a.kite.client;
    expect(await accessTo(c, a.ralvon.id)).toBeNull();
    expect((await listWorkspaces(c)).map((w) => w.id)).toEqual([a.kite.id]);
    await hidden(listDocuments(c, a.ralvon.id));
    await hidden(getDocument(c, a.kite.id, doc));
    await hidden(findVersion(c, version));
    await hidden(upload(c, a.ralvon.id, file("x.txt")));
    await hidden(upload(c, a.kite.id, { ...file("x.txt"), documentId: doc }));
    await hidden(commentOnDocument(c, doc, "hi"));
    await hidden(listRequirements(c, a.ralvon.id));
    await hidden(addRequirement(c, a.ralvon.id, "hi"));
  });
});

describe("only the owner", () => {
  it("can manage people, clients and tasks", async () => {
    for (const who of [a.ekansh, a.ralvon.client]) {
      const w = a.ralvon.id;
      await hidden(createWorkspace(who, { name: "x", project: "x", colour: "#2F5FE3" }));
      await hidden(updateDetails(who, w, { name: "x", project: "x" }));
      await hidden(setStage(who, w, "live"));
      await hidden(setCall(who, w, { meetUrl: "" }));
      await hidden(setWaiting(who, w, "x"));
      await hidden(archiveWorkspace(who, w));
      await hidden(workspacePeople(who, w));
      await hidden(listTeam(who));
      await hidden(inviteMember(who, { name: "x", email: "x@x.example" }));
      await hidden(addMember(who, a.kite.id, a.ekansh.id));
      await hidden(setSwitch(who, w, a.ekansh.id, "details", true));
      await hidden(removeMember(who, w, a.ashutosh.id));
      await hidden(newLink(who, a.ashutosh.id));
      await hidden(setRemoved(who, a.ashutosh.id, true));
      await hidden(deleteDocument(who, doc));
      await hidden(createTask(who, w, { title: "x" }));
      await hidden(updateTask(who, task, { title: "x" }));
      await hidden(deleteTask(who, task));
      await hidden(unplanned(who));
    }
  });
});

describe("team members", () => {
  it("see only the clients they were added to", async () => {
    expect((await listWorkspaces(a.ekansh)).map((w) => w.id)).toEqual([a.ralvon.id]);
    await hidden(board(a.ekansh, a.kite.id));
    await hidden(listDocuments(a.ekansh, a.kite.id));
  });

  it("start with details and vault off, and each switch takes effect at once", async () => {
    const w = a.ralvon.id;
    const e = a.ekansh;
    expect((await accessTo(e, w))!.can).toEqual({ tasks: true, documents: true, details: false, vault: false });
    await hidden(listRequirements(e, w));
    expect((await getTask(e, w, task)).requirement).toBeNull();
    await setSwitch(a.owner, w, e.id, "details", true);
    expect(await listRequirements(e, w)).toHaveLength(1);
    expect((await getTask(e, w, task)).requirement).toBe("Pay with UPI");

    expect(await openTasks(e)).toHaveLength(1);
    await setSwitch(a.owner, w, e.id, "tasks", false);
    await hidden(board(e, w));
    await hidden(getTask(e, w, task));
    await hidden(moveTask(e, task, "done"));
    await hidden(commentOnTask(e, task, "hi"));
    expect(await openTasks(e)).toHaveLength(0);
    // Without Tasks they still see requirements, but not how they were split up.
    expect((await listRequirements(e, w))[0]!.progress).toBeNull();
    await setSwitch(a.owner, w, e.id, "tasks", true);

    await setSwitch(a.owner, w, e.id, "documents", false);
    await hidden(listDocuments(e, w));
    await hidden(getDocument(e, w, doc));
    await hidden(findVersion(e, version));
    await hidden(upload(e, w, file("x.txt")));
    await setSwitch(a.owner, w, e.id, "documents", true);
    await setSwitch(a.owner, w, e.id, "details", false);
  });

  it("can move only the tasks given to them", async () => {
    await expect(moveTask(a.ashutosh, task, "done")).rejects.toBeInstanceOf(UserError);
    await moveTask(a.ekansh, task, "doing");
    expect((await getTask(a.owner, a.ralvon.id, task)).status).toBe("doing");
  });

  it("lose notices about a section when it is switched off", async () => {
    const before = await unreadCount(a.ekansh);
    expect(before).toBeGreaterThan(0);
    await setSwitch(a.owner, a.ralvon.id, a.ekansh.id, "tasks", false);
    expect(JSON.stringify(await inbox(a.ekansh))).not.toContain("Secret internal task");
    expect(await unreadCount(a.ekansh)).toBeLessThan(before);
    await setSwitch(a.owner, a.ralvon.id, a.ekansh.id, "tasks", true);
  });

  it("lose everything when taken off a client", async () => {
    await removeMember(a.owner, a.ralvon.id, a.ekansh.id);
    expect(await accessTo(a.ekansh, a.ralvon.id)).toBeNull();
    expect(await inbox(a.ekansh)).toHaveLength(0);
    expect((await getTask(a.owner, a.ralvon.id, task)).people).toHaveLength(0);
    await addMember(a.owner, a.ralvon.id, a.ekansh.id);
  });
});

describe("another agency", () => {
  it("cannot be reached by its neighbour's owner", async () => {
    const w = a.ralvon.id;
    const o = b.owner;
    await hidden(board(o, w));
    await hidden(getTask(o, w, task));
    await hidden(updateTask(o, task, { title: "x" }));
    await hidden(findVersion(o, version));
    await hidden(deleteDocument(o, doc));
    await hidden(setStage(o, w, "live"));
    await hidden(workspacePeople(o, w));
    await hidden(newLink(o, a.ekansh.id));
    await hidden(setRemoved(o, a.ekansh.id, true));
    await hidden(addMember(o, b.ralvon.id, a.ekansh.id));
    expect((await listTeam(o)).some((p) => p.id === a.ekansh.id)).toBe(false);
    expect(JSON.stringify(await openTasks(o))).not.toContain("Secret");
  });
});

it("never hands password hashes to a page", async () => {
  expect(JSON.stringify([await workspacePeople(a.owner, a.ralvon.id), await listTeam(a.owner)])).not.toMatch(/scrypt|passwordHash/);
});
