import "server-only";
import { and, desc, eq, inArray, isNull, notExists } from "drizzle-orm";
import { getDb } from "@/db";
import { requirements, tasks, users, workspaces } from "@/db/schema";
import { count } from "@/lib/labels";
import type { Viewer } from "./accounts";
import { record } from "./activity";
import { open, ownerOnly } from "./access";
import { NotFoundError } from "./errors";
import { parse, text } from "./input";
import { notify } from "./notices";
import { tasksPerRequirement } from "./tasks";

export type Requirement = { id: string; body: string; createdAt: Date; by: string; planned: boolean; progress: string | null };

export async function listRequirements(viewer: Viewer, workspaceId: string): Promise<Requirement[]> {
  const { can } = await open(viewer, workspaceId, "details");
  const db = await getDb();
  const [rows, counts] = await Promise.all([
    db.select({ id: requirements.id, body: requirements.body, createdAt: requirements.createdAt, by: users.name, byId: users.id })
      .from(requirements).innerJoin(users, eq(users.id, requirements.createdBy))
      .where(eq(requirements.workspaceId, workspaceId)).orderBy(desc(requirements.createdAt)),
    tasksPerRequirement(workspaceId),
  ]);
  return rows.map(({ byId, ...r }) => {
    const mine = counts.filter((c) => c.requirementId === r.id);
    const total = mine.reduce((n, c) => n + c.n, 0);
    const done = mine.find((c) => c.status === "done")?.n ?? 0;
    // Clients and people without Tasks only learn that it was planned, never how or by whom.
    const progress = !can.tasks || !total ? null : `${count(total, "task")}${done === total ? ", all done" : done ? `, ${done} done` : ""}`;
    return { ...r, by: byId === viewer.id ? "You" : r.by, planned: total > 0, progress };
  });
}

export async function addRequirement(viewer: Viewer, workspaceId: string, value: unknown): Promise<void> {
  if (viewer.role === "member") throw new NotFoundError();
  const { workspace } = await open(viewer, workspaceId, "details");
  const body = parse(text("what you need"), value);
  const db = await getDb();
  await db.insert(requirements).values({ workspaceId, body, createdBy: viewer.id });
  await record(db, viewer, workspaceId, "request.added", { detail: body });
  await notify(viewer, { workspaceId, section: "details", title: `${viewer.role === "client" ? workspace.name : viewer.name} added a requirement`, detail: body.slice(0, 200), href: `/w/${workspaceId}/details` }, "everyone");
}

export async function getRequirement(viewer: Viewer, workspaceId: string, id: string) {
  return (await listRequirements(viewer, workspaceId)).find((r) => r.id === id) ?? null;
}

/** Requirements nobody has turned into tasks yet, across all clients. */
export async function unplanned(viewer: Viewer) {
  ownerOnly(viewer);
  const db = await getDb();
  const mine = db.select({ id: workspaces.id }).from(workspaces).where(and(eq(workspaces.orgId, viewer.orgId), isNull(workspaces.archivedAt)));
  return db.select({ id: requirements.id, body: requirements.body, workspaceId: requirements.workspaceId, client: workspaces.name })
    .from(requirements).innerJoin(workspaces, eq(workspaces.id, requirements.workspaceId))
    .where(and(inArray(requirements.workspaceId, mine), notExists(db.select({ id: tasks.id }).from(tasks).where(eq(tasks.requirementId, requirements.id)))))
    .orderBy(desc(requirements.createdAt));
}
