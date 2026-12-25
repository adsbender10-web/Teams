import "server-only";
import { and, asc, count, desc, eq, gte, inArray, isNull, lte, ne, or, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb, type Db, type Tx } from "@/db";
import { assignees, comments, members, requirements, tasks, users, workspaces } from "@/db/schema";
import { STATUS_LABEL, STATUSES, type Status } from "@/lib/labels";
import type { Viewer } from "./accounts";
import { changed, record } from "./activity";
import { open, ownerOnly } from "./access";
import { NotFoundError, UserError } from "./errors";
import { parse, taskInput, text } from "./input";
import { notify } from "./notices";

export type Person = { id: string; name: string };

/** Fetches tasks with their people and comment counts. Callers must already have limited `where` to what the viewer may see. */
async function load(where: SQL | undefined) {
  const db = await getDb();
  const rows = await db.select({
    id: tasks.id, title: tasks.title, description: tasks.description, status: tasks.status, priority: tasks.priority, dueOn: tasks.dueOn,
    doneAt: tasks.doneAt, requirementId: tasks.requirementId, workspaceId: tasks.workspaceId,
    client: workspaces.name, colour: workspaces.colour, waitingFor: workspaces.waitingFor,
  }).from(tasks).innerJoin(workspaces, eq(workspaces.id, tasks.workspaceId))
    .where(and(isNull(workspaces.archivedAt), where)).orderBy(asc(tasks.dueOn), asc(tasks.createdAt));
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [people, talk] = await Promise.all([
    db.select({ taskId: assignees.taskId, id: users.id, name: users.name }).from(assignees)
      .innerJoin(users, eq(users.id, assignees.userId)).where(inArray(assignees.taskId, ids)).orderBy(asc(users.name)),
    db.select({ taskId: comments.taskId, n: count() }).from(comments).where(inArray(comments.taskId, ids)).groupBy(comments.taskId),
  ]);
  return rows.map((r) => ({
    ...r,
    people: people.filter((p) => p.taskId === r.id).map(({ id, name }): Person => ({ id, name })),
    comments: talk.find((t) => t.taskId === r.id)?.n ?? 0,
  }));
}
export type Task = Awaited<ReturnType<typeof load>>[number];

export async function board(viewer: Viewer, workspaceId: string): Promise<Task[]> {
  await open(viewer, workspaceId, "tasks");
  return load(eq(tasks.workspaceId, workspaceId));
}

/** The owner's tasks are everyone's. A team member's are only their own, where Tasks is switched on. */
async function visible(viewer: Viewer): Promise<SQL | undefined> {
  if (viewer.role === "client") throw new NotFoundError();
  if (viewer.role === "owner") return eq(workspaces.orgId, viewer.orgId);
  const db = await getDb();
  return and(
    eq(workspaces.orgId, viewer.orgId),
    inArray(tasks.workspaceId, db.select({ id: members.workspaceId }).from(members).where(and(eq(members.userId, viewer.id), eq(members.tasks, true)))),
    inArray(tasks.id, db.select({ id: assignees.taskId }).from(assignees).where(eq(assignees.userId, viewer.id))),
  );
}

/** Tasks due between two days, plus anything unfinished from before. */
export async function tasksBetween(viewer: Viewer, from: string, to: string): Promise<Task[]> {
  return load(and(await visible(viewer), lte(tasks.dueOn, to), or(gte(tasks.dueOn, from), ne(tasks.status, "done"))));
}

export async function openTasks(viewer: Viewer): Promise<Task[]> {
  return load(and(await visible(viewer), ne(tasks.status, "done")));
}

const RECENT = 90 * 86_400_000;
/** What was finished in the last 90 days, newest first. Each client's board has all of it. */
export async function doneTasks(viewer: Viewer): Promise<Task[]> {
  const list = await load(and(await visible(viewer), eq(tasks.status, "done"), gte(tasks.doneAt, new Date(Date.now() - RECENT))));
  return list.sort((a, b) => b.doneAt!.getTime() - a.doneAt!.getTime());
}

/** Finds a task and checks the viewer may see its board. */
async function find(viewer: Viewer, taskId: string) {
  if (!z.uuid().safeParse(taskId).success) throw new NotFoundError();
  const db = await getDb();
  const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId));
  if (!task) throw new NotFoundError();
  const access = await open(viewer, task.workspaceId, "tasks");
  return { task, access };
}

export async function getTask(viewer: Viewer, workspaceId: string, taskId: string) {
  const { task, access } = await find(viewer, taskId);
  if (task.workspaceId !== workspaceId) throw new NotFoundError();
  const db = await getDb();
  const [[full], talk, [requirement]] = await Promise.all([
    load(eq(tasks.id, taskId)),
    db.select({ id: comments.id, body: comments.body, createdAt: comments.createdAt, author: users.name })
      .from(comments).innerJoin(users, eq(users.id, comments.authorId)).where(eq(comments.taskId, taskId)).orderBy(asc(comments.createdAt)),
    task.requirementId && access.can.details
      ? db.select({ body: requirements.body }).from(requirements).where(eq(requirements.id, task.requirementId)) : Promise.resolve([]),
  ]);
  return {
    ...full!, talk, requirement: requirement?.body ?? null,
    canEdit: viewer.role === "owner",
    canMove: viewer.role === "owner" || full!.people.some((p) => p.id === viewer.id),
  };
}
export type FullTask = Awaited<ReturnType<typeof getTask>>;

/** People who can be given tasks here: the owner, and members who can open Tasks. */
export async function assignable(viewer: Viewer, workspaceId: string): Promise<Person[]> {
  await open(viewer, workspaceId, "tasks");
  const db = await getDb();
  const team = await db.select({ id: users.id, name: users.name }).from(members).innerJoin(users, eq(users.id, members.userId))
    .where(and(eq(members.workspaceId, workspaceId), eq(members.tasks, true), isNull(users.disabledAt))).orderBy(asc(users.name));
  const owners = await db.select({ id: users.id, name: users.name }).from(users)
    .where(and(eq(users.orgId, viewer.orgId), eq(users.role, "owner"), isNull(users.disabledAt)));
  return [...team, ...owners];
}

type TaskInput = z.output<typeof taskInput>;

async function check(viewer: Viewer, workspaceId: string, data: TaskInput, alreadyOn: string[] = []) {
  const allowed = new Set([...(await assignable(viewer, workspaceId)).map((p) => p.id), ...alreadyOn]);
  if (data.assignees.some((id) => !allowed.has(id))) throw new UserError("Add that person to this client, with Tasks switched on, before giving them a task.");
  if (data.requirementId) {
    const db = await getDb();
    const [found] = await db.select({ id: requirements.id }).from(requirements)
      .where(and(eq(requirements.id, data.requirementId), eq(requirements.workspaceId, workspaceId)));
    if (!found) throw new NotFoundError();
  }
}

const assign = async (tx: Db | Tx, taskId: string, people: string[]) => {
  await tx.delete(assignees).where(eq(assignees.taskId, taskId));
  if (people.length) await tx.insert(assignees).values([...new Set(people)].map((userId) => ({ taskId, userId })));
};

const recordMove = (db: Db | Tx, viewer: Viewer, task: { id: string; workspaceId: string; title: string }, status: Status) =>
  record(db, viewer, task.workspaceId, status === "done" ? "task.done" : "task.moved", { subject: task.title, detail: status === "done" ? null : STATUS_LABEL[status], itemId: task.id });

const link = (workspaceId: string, taskId: string) => `/w/${workspaceId}/tasks?task=${taskId}`;

export async function createTask(viewer: Viewer, workspaceId: string, input: unknown): Promise<string> {
  ownerOnly(viewer);
  const { workspace } = await open(viewer, workspaceId, "tasks");
  const { assignees: people, ...data } = parse(taskInput, input);
  await check(viewer, workspaceId, { assignees: people, ...data });
  const db = await getDb();
  const id = await db.transaction(async (tx) => {
    const [task] = await tx.insert(tasks).values({ ...data, workspaceId, createdBy: viewer.id, doneAt: data.status === "done" ? new Date() : null }).returning();
    await assign(tx, task!.id, people);
    await record(tx, viewer, workspaceId, "task.added", { subject: data.title, itemId: task!.id });
    return task!.id;
  });
  await notify(viewer, { workspaceId, section: "tasks", title: `${viewer.name} gave you a task`, detail: data.title, href: link(workspace.id, id) }, people);
  return id;
}

export async function updateTask(viewer: Viewer, taskId: string, input: unknown): Promise<void> {
  ownerOnly(viewer);
  const { task } = await find(viewer, taskId);
  const { assignees: people, ...data } = parse(taskInput, input);
  const db = await getDb();
  const before = (await db.select({ id: assignees.userId }).from(assignees).where(eq(assignees.taskId, taskId))).map((a) => a.id);
  await check(viewer, task.workspaceId, { assignees: people, ...data }, before);
  await db.transaction(async (tx) => {
    await tx.update(tasks).set({ ...data, doneAt: data.status === "done" ? (task.doneAt ?? new Date()) : null }).where(eq(tasks.id, taskId));
    await assign(tx, taskId, people);
    const same = people.length === before.length && people.every((id) => before.includes(id));
    const detail = [changed(task, data, { title: "Name", description: "Notes", dueOn: "Due date", priority: "Priority" }), !same && "People"].filter(Boolean).join(", ");
    if (detail) await record(tx, viewer, task.workspaceId, "task.edited", { subject: data.title, detail, itemId: taskId });
    if (data.status !== task.status) await recordMove(tx, viewer, { ...task, title: data.title }, data.status);
  });
  await notify(viewer, { workspaceId: task.workspaceId, section: "tasks", title: `${viewer.name} gave you a task`, detail: data.title, href: link(task.workspaceId, taskId) },
    people.filter((id) => !before.includes(id)));
}

/** The owner can move any task. A team member can move the ones given to them. */
export async function moveTask(viewer: Viewer, taskId: string, value: unknown): Promise<void> {
  const { task } = await find(viewer, taskId);
  const status: Status = parse(z.enum(STATUSES), value);
  const db = await getDb();
  if (viewer.role !== "owner") {
    const [mine] = await db.select().from(assignees).where(and(eq(assignees.taskId, taskId), eq(assignees.userId, viewer.id)));
    if (!mine) throw new UserError("Only the people on this task can move it.");
  }
  if (status === task.status) return;
  await db.update(tasks).set({ status, doneAt: status === "done" ? new Date() : null }).where(eq(tasks.id, taskId));
  await recordMove(db, viewer, task, status);
  if (status === "done") {
    await notify(viewer, { workspaceId: task.workspaceId, section: "tasks", title: `${viewer.name} finished a task`, detail: task.title, href: link(task.workspaceId, taskId) }, []);
  }
}

export async function deleteTask(viewer: Viewer, taskId: string): Promise<void> {
  ownerOnly(viewer);
  const { task } = await find(viewer, taskId);
  const db = await getDb();
  await db.transaction(async (tx) => {
    await tx.delete(tasks).where(eq(tasks.id, taskId));
    await record(tx, viewer, task.workspaceId, "task.deleted", { subject: task.title });
  });
}

export async function commentOnTask(viewer: Viewer, taskId: string, value: unknown): Promise<void> {
  const { task } = await find(viewer, taskId);
  const body = parse(text("a comment"), value);
  const db = await getDb();
  await db.insert(comments).values({ taskId, authorId: viewer.id, body });
  await record(db, viewer, task.workspaceId, "task.commented", { subject: task.title, itemId: taskId });
  const on = await db.select({ id: assignees.userId }).from(assignees).where(eq(assignees.taskId, taskId));
  await notify(viewer, { workspaceId: task.workspaceId, section: "tasks", title: `${viewer.name} commented on ${task.title}`, detail: body.slice(0, 200), href: link(task.workspaceId, taskId) }, on.map((a) => a.id));
}

/** How many tasks came from each requirement. */
export async function tasksPerRequirement(workspaceId: string) {
  const db = await getDb();
  return db.select({ requirementId: tasks.requirementId, status: tasks.status, n: count() }).from(tasks)
    .where(eq(tasks.workspaceId, workspaceId)).groupBy(tasks.requirementId, tasks.status).orderBy(desc(count()));
}
