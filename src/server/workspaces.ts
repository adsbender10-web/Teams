import "server-only";
import { and, asc, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { clientLogins, members, stageChanges, workspaces } from "@/db/schema";
import { clock, dayIn, fromLocal, longDate, weekday } from "@/lib/dates";
import { HEADLINE, inSentence, STAGES, STAGE_LABEL, type Section, type Stage } from "@/lib/labels";
import type { Viewer } from "./accounts";
import { changed, record } from "./activity";
import { open, ownerOnly, type Workspace } from "./access";
import { NotFoundError } from "./errors";
import { callInput, detailsInput, parse, workspaceInput } from "./input";
import { forgetForClient, tellClient } from "./notices";
import { inviteClientLogin } from "./people";

export type WorkspaceSummary = {
  id: string; name: string; project: string; colour: string; stage: Stage; waitingFor: string | null; waitingSince: string | null;
  launchOn: string | null; meetUrl: string | null; nextCallAt: Date | null; can: Record<Section, boolean>;
};

/** Every workspace this person belongs to, with what they can open in each. Leads are on the Billing page instead. */
export async function listWorkspaces(viewer: Viewer): Promise<WorkspaceSummary[]> {
  const db = await getDb();
  const columns = {
    id: workspaces.id, name: workspaces.name, project: workspaces.project, colour: workspaces.colour, stage: workspaces.stage,
    waitingFor: workspaces.waitingFor, waitingSince: workspaces.waitingSince, launchOn: workspaces.launchOn,
    meetUrl: workspaces.meetUrl, nextCallAt: workspaces.nextCallAt,
  };
  const mine = and(eq(workspaces.orgId, viewer.orgId), isNull(workspaces.archivedAt));
  if (viewer.role === "owner") {
    const rows = await db.select(columns).from(workspaces).where(and(mine, eq(workspaces.lead, false))).orderBy(asc(workspaces.createdAt));
    return rows.map((w) => ({ ...w, can: { tasks: true, documents: true, details: true, vault: true } }));
  }
  if (viewer.role === "client") {
    const rows = await db.select({ ...columns, lead: workspaces.lead }).from(workspaces)
      .innerJoin(clientLogins, and(eq(clientLogins.workspaceId, workspaces.id), eq(clientLogins.userId, viewer.id)))
      .where(mine).orderBy(asc(workspaces.createdAt));
    return rows.map(({ lead, ...w }) => ({ ...w, can: { tasks: false, documents: !lead, details: !lead, vault: !lead } }));
  }
  const rows = await db.select({ ...columns, tasks: members.tasks, documents: members.documents, details: members.details, vault: members.vault })
    .from(workspaces)
    .innerJoin(members, and(eq(members.workspaceId, workspaces.id), eq(members.userId, viewer.id)))
    .where(and(mine, eq(workspaces.lead, false))).orderBy(asc(workspaces.createdAt));
  return rows.map(({ tasks, documents, details, vault, ...w }) => ({ ...w, can: { tasks, documents, details, vault } }));
}

export async function createWorkspace(viewer: Viewer, input: unknown): Promise<{ id: string; inviteToken: string | null }> {
  ownerOnly(viewer);
  const { clientEmail, ...data } = parse(workspaceInput, input);
  const db = await getDb();
  return db.transaction(async (tx) => {
    const [workspace] = await tx.insert(workspaces)
      .values({ ...data, orgId: viewer.orgId, contactEmail: clientEmail, startedOn: dayIn(viewer.timezone) }).returning();
    await tx.insert(stageChanges).values({ workspaceId: workspace!.id, stage: "planning" });
    await record(tx, viewer, workspace!.id, "client.added");
    const inviteToken = clientEmail ? await inviteClientLogin(tx, viewer, workspace!, clientEmail) : null;
    return { id: workspace!.id, inviteToken };
  });
}

export async function updateDetails(viewer: Viewer, workspaceId: string, input: unknown): Promise<void> {
  ownerOnly(viewer);
  const { workspace } = await open(viewer, workspaceId);
  const data = parse(detailsInput, input);
  const db = await getDb();
  await db.update(workspaces).set(data).where(eq(workspaces.id, workspaceId));
  const detail = changed(workspace, data, {
    name: "Client name", project: "Project", about: "About", location: "Location", contactName: "Contact name", contactEmail: "Contact email",
    contactPhone: "Contact phone", startedOn: "Start date", launchOn: "Launch date", notes: "Notes",
  });
  if (detail) await record(db, viewer, workspaceId, "details.edited", { detail });
}

export async function setStage(viewer: Viewer, workspaceId: string, value: unknown): Promise<void> {
  ownerOnly(viewer);
  const { workspace } = await open(viewer, workspaceId);
  const stage = parse(z.enum(STAGES), value);
  if (stage === workspace.stage) return;
  const db = await getDb();
  await db.transaction(async (tx) => {
    await tx.update(workspaces).set({ stage }).where(eq(workspaces.id, workspaceId));
    await tx.insert(stageChanges).values({ workspaceId, stage });
    await record(tx, viewer, workspaceId, "stage.set", { detail: STAGE_LABEL[stage] });
  });
  await tellClient(viewer, { workspaceId, section: "details", topic: "stage", title: `Your ${inSentence(workspace.project)} ${HEADLINE[stage]}`, href: "/home" });
}

/** Marks what the client still has to send. Empty text clears it. */
export async function setWaiting(viewer: Viewer, workspaceId: string, value: unknown): Promise<void> {
  ownerOnly(viewer);
  const { workspace } = await open(viewer, workspaceId);
  const waitingFor = parse(z.string().trim().max(80, "Keep this under 80 characters."), value) || null;
  const db = await getDb();
  await db.update(workspaces).set({ waitingFor, waitingSince: waitingFor ? dayIn(viewer.timezone) : null }).where(eq(workspaces.id, workspaceId));
  if (waitingFor !== workspace.waitingFor) await record(db, viewer, workspaceId, waitingFor ? "waiting.set" : "waiting.cleared", { subject: waitingFor ?? workspace.waitingFor });
  if (!waitingFor) await forgetForClient(workspaceId, "waiting");
  else if (waitingFor !== workspace.waitingFor) await tellClient(viewer, { workspaceId, section: "details", topic: "waiting", title: `${viewer.name} is waiting for something from you`, detail: waitingFor, href: "/home" });
}

export async function setCall(viewer: Viewer, workspaceId: string, input: unknown): Promise<void> {
  ownerOnly(viewer);
  const { workspace } = await open(viewer, workspaceId);
  const { meetUrl, nextCall } = parse(callInput, input);
  const db = await getDb();
  const nextCallAt = nextCall ? fromLocal(nextCall, viewer.timezone) : null;
  await db.update(workspaces).set({ meetUrl, nextCallAt }).where(eq(workspaces.id, workspaceId));
  if (meetUrl !== workspace.meetUrl) await record(db, viewer, workspaceId, "call.link");
  if (nextCallAt?.getTime() === workspace.nextCallAt?.getTime()) return;
  const day = nextCallAt && dayIn(viewer.timezone, nextCallAt);
  const when = nextCallAt && `${weekday(day!, "long")}, ${longDate(day!, dayIn(viewer.timezone))} at ${clock(nextCallAt, viewer.timezone)}`;
  await record(db, viewer, workspaceId, when ? "call.set" : "call.cleared", { detail: when });
  if (!nextCallAt || nextCallAt < new Date()) return forgetForClient(workspaceId, "call");
  await tellClient(viewer, { workspaceId, section: "details", topic: "call", title: `Your next call with ${viewer.name} is on ${when}`, href: "/home" });
}

export async function archiveWorkspace(viewer: Viewer, workspaceId: string): Promise<void> {
  ownerOnly(viewer);
  await open(viewer, workspaceId);
  const db = await getDb();
  await db.update(workspaces).set({ archivedAt: new Date() }).where(eq(workspaces.id, workspaceId));
  await record(db, viewer, workspaceId, "client.closed");
}

/** Closed clients and leads, the latest first. */
export async function listClosed(viewer: Viewer) {
  ownerOnly(viewer);
  const db = await getDb();
  return db.select({ id: workspaces.id, name: workspaces.name, project: workspaces.project, colour: workspaces.colour, lead: workspaces.lead, archivedAt: workspaces.archivedAt })
    .from(workspaces).where(and(eq(workspaces.orgId, viewer.orgId), isNotNull(workspaces.archivedAt))).orderBy(desc(workspaces.archivedAt));
}

/** Everything comes back as it was: files, people, switches and the vault. */
export async function reopenWorkspace(viewer: Viewer, workspaceId: string): Promise<{ lead: boolean }> {
  ownerOnly(viewer);
  if (!z.uuid().safeParse(workspaceId).success) throw new NotFoundError();
  const db = await getDb();
  const [back] = await db.update(workspaces).set({ archivedAt: null })
    .where(and(eq(workspaces.id, workspaceId), eq(workspaces.orgId, viewer.orgId), isNotNull(workspaces.archivedAt))).returning({ lead: workspaces.lead });
  if (!back) throw new NotFoundError();
  await record(db, viewer, workspaceId, "client.reopened");
  return back;
}

export type TimelineStep = { stage: Stage; label: string; state: "done" | "now" | "next"; note: string };

export async function timeline(viewer: Viewer, workspace: Workspace): Promise<TimelineStep[]> {
  const db = await getDb();
  const changes = await db.select().from(stageChanges).where(eq(stageChanges.workspaceId, workspace.id)).orderBy(asc(stageChanges.at));
  const today = dayIn(viewer.timezone);
  const finished: (Date | null)[] = STAGES.map(() => null);
  let since: Date | null = null;
  for (const change of changes) {
    const index = STAGES.indexOf(change.stage);
    // Moving back reopens later stages, so their finish dates no longer count.
    finished.forEach((at, i) => { finished[i] = i < index ? (at ?? change.at) : null; });
    since = change.at;
  }
  const on = (at: Date) => longDate(dayIn(viewer.timezone, at), today);
  const current = STAGES.indexOf(workspace.stage);
  return STAGES.map((stage, i) => {
    const state = i < current ? "done" : i === current ? "now" : "next";
    let note = "";
    if (state === "done") note = finished[i] ? `Finished ${on(finished[i])}` : "Finished";
    else if (state === "now") note = since ? `Since ${on(since)}` : "Now";
    else if (stage === "live" && workspace.launchOn) note = `Planned for ${longDate(workspace.launchOn, today)}`;
    else if (i === current + 1) note = "Next";
    return { stage, label: STAGE_LABEL[stage], state, note };
  });
}

/** A call stays joinable for two hours after it starts, then drops off. */
export function upcomingCall(w: { meetUrl: string | null; nextCallAt: Date | null }) {
  if (!w.meetUrl || !w.nextCallAt || w.nextCallAt.getTime() < Date.now() - 2 * 3_600_000) return null;
  return { url: w.meetUrl, at: w.nextCallAt };
}
