import "server-only";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { getDb, type Db, type Tx } from "@/db";
import { assignees, clientLogins, handovers, invites, members, punches, sessions, shifts, tasks, users, vaultAccess, vaultKeys, workspaces } from "@/db/schema";
import { SECTION_LABEL, SECTIONS, type Section } from "@/lib/labels";
import { createInvite, type Viewer } from "./accounts";
import { open, ownerOnly, type Workspace } from "./access";
import { record, recordEverywhere } from "./activity";
import { NotFoundError, UserError } from "./errors";
import { email as emailInput, parse, personInput } from "./input";
import { notify } from "./notices";

const status = (u: { passwordHash: string | null; disabledAt: Date | null }) =>
  u.disabledAt ? "removed" as const : u.passwordHash ? "active" as const : "invited" as const;

export async function refuseIfTaken(tx: Db | Tx, email: string, except?: string): Promise<void> {
  const [taken] = await tx.select({ id: users.id }).from(users).where(eq(sql`lower(${users.email})`, email));
  if (taken && taken.id !== except) throw new UserError("Someone already uses that email on 7DOT Teams. Every account needs its own.");
}

async function createPerson(tx: Db | Tx, viewer: Viewer, person: { name: string; email: string; role: "member" | "client"; jobTitle?: string | null }) {
  await refuseIfTaken(tx, person.email);
  const [user] = await tx.insert(users).values({ ...person, orgId: viewer.orgId }).returning();
  return { user: user!, token: await createInvite(tx, user!.id) };
}

export async function inviteClientLogin(tx: Db | Tx, viewer: Viewer, workspace: Workspace, email: string): Promise<string> {
  ownerOnly(viewer);
  const { user, token } = await createPerson(tx, viewer, { name: workspace.name, email, role: "client" });
  await tx.insert(clientLogins).values({ workspaceId: workspace.id, userId: user.id });
  await record(tx, viewer, workspace.id, "client.invited", { subject: email });
  return token;
}

export async function inviteClient(viewer: Viewer, workspaceId: string, email: unknown): Promise<string> {
  ownerOnly(viewer);
  const { workspace } = await open(viewer, workspaceId);
  const address = parse(emailInput, email);
  const db = await getDb();
  return db.transaction(async (tx) => {
    // Lock the workspace row so two quick clicks cannot create two logins.
    await tx.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, workspaceId)).for("update");
    const [existing] = await tx.select().from(clientLogins).where(eq(clientLogins.workspaceId, workspaceId));
    if (existing) throw new UserError(`${workspace.name} already has a login.`);
    return inviteClientLogin(tx, viewer, workspace, address);
  });
}

export async function workspacePeople(viewer: Viewer, workspaceId: string) {
  ownerOnly(viewer);
  await open(viewer, workspaceId);
  const db = await getDb();
  const person = { id: users.id, name: users.name, email: users.email, jobTitle: users.jobTitle, passwordHash: users.passwordHash, disabledAt: users.disabledAt };
  const team = await db.select({ ...person, tasks: members.tasks, documents: members.documents, details: members.details, vault: members.vault, letIn: sql<boolean>`${vaultAccess.userId} is not null` })
    .from(members).innerJoin(users, eq(users.id, members.userId))
    .leftJoin(vaultAccess, and(eq(vaultAccess.workspaceId, members.workspaceId), eq(vaultAccess.userId, members.userId)))
    .where(and(eq(members.workspaceId, workspaceId), isNull(users.disabledAt))).orderBy(asc(users.name));
  const [client] = await db.select(person).from(clientLogins).innerJoin(users, eq(users.id, clientLogins.userId)).where(eq(clientLogins.workspaceId, workspaceId));
  const others = await db.select({ id: users.id, name: users.name, jobTitle: users.jobTitle }).from(users)
    .where(and(eq(users.orgId, viewer.orgId), eq(users.role, "member"), isNull(users.disabledAt))).orderBy(asc(users.name));
  // Password hashes stop here. Pages only learn whether the invite was accepted.
  const safe = <T extends { passwordHash: string | null; disabledAt: Date | null }>({ passwordHash, disabledAt, ...rest }: T) =>
    ({ ...rest, status: status({ passwordHash, disabledAt }) });
  return {
    team: team.map(safe),
    client: client ? safe(client) : null,
    available: others.filter((o) => !team.some((m) => m.id === o.id)),
  };
}

export async function addMember(viewer: Viewer, workspaceId: string, userId: string): Promise<void> {
  ownerOnly(viewer);
  await open(viewer, workspaceId);
  const { name } = await teamMember(viewer, userId);
  const db = await getDb();
  const added = await db.insert(members).values({ workspaceId, userId }).onConflictDoNothing().returning();
  if (added.length) await record(db, viewer, workspaceId, "member.added", { subject: name });
}

export async function inviteMember(viewer: Viewer, input: unknown, workspaceId?: string): Promise<string> {
  ownerOnly(viewer);
  if (workspaceId) await open(viewer, workspaceId);
  const person = parse(personInput, input);
  const db = await getDb();
  return db.transaction(async (tx) => {
    const { user, token } = await createPerson(tx, viewer, { ...person, role: "member" });
    if (workspaceId) {
      await tx.insert(members).values({ workspaceId, userId: user.id });
      await record(tx, viewer, workspaceId, "member.added", { subject: user.name });
    }
    return token;
  });
}

export async function setSwitch(viewer: Viewer, workspaceId: string, userId: string, section: Section, on: boolean): Promise<void> {
  ownerOnly(viewer);
  const { workspace } = await open(viewer, workspaceId);
  if (!SECTIONS.includes(section)) throw new NotFoundError();
  const db = await getDb();
  await db.transaction(async (tx) => {
    const theirs = and(eq(members.workspaceId, workspaceId), eq(members.userId, userId));
    const [before] = await tx.select({ on: members[section], name: users.name }).from(members).innerJoin(users, eq(users.id, members.userId)).where(theirs).for("update", { of: members });
    if (!before) throw new NotFoundError();
    await tx.update(members).set({ [section]: on }).where(theirs);
    if (before.on !== on) await record(tx, viewer, workspaceId, on ? "access.on" : "access.off", { subject: before.name, detail: SECTION_LABEL[section] });
    // Switched on, they may ask to be let in. Switched off, their key goes too.
    if (section === "vault" && !on) await tx.delete(vaultAccess).where(and(eq(vaultAccess.workspaceId, workspaceId), eq(vaultAccess.userId, userId)));
  });
  if (section !== "vault" || !on) return;
  const [ready] = await db.select({ id: vaultKeys.userId }).from(vaultKeys).where(eq(vaultKeys.userId, userId));
  if (!ready) await notify(viewer, { workspaceId, section, title: `${viewer.name} wants to let you into ${workspace.name}’s vault`, detail: "Choose a vault password first.", href: `/w/${workspaceId}/vault` }, [userId]);
}

/** Takes someone off a client and unassigns their unfinished tasks there. */
export async function removeMember(viewer: Viewer, workspaceId: string, userId: string): Promise<void> {
  ownerOnly(viewer);
  await open(viewer, workspaceId);
  const db = await getDb();
  await db.transaction(async (tx) => {
    const unfinished = tx.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.workspaceId, workspaceId), ne(tasks.status, "done")));
    await tx.delete(assignees).where(and(eq(assignees.userId, userId), inArray(assignees.taskId, unfinished)));
    const [person] = await tx.select({ name: users.name }).from(members).innerJoin(users, eq(users.id, members.userId)).where(and(eq(members.workspaceId, workspaceId), eq(members.userId, userId)));
    await tx.delete(members).where(and(eq(members.workspaceId, workspaceId), eq(members.userId, userId)));
    if (person) await record(tx, viewer, workspaceId, "member.removed", { subject: person.name });
    await tx.delete(vaultAccess).where(and(eq(vaultAccess.workspaceId, workspaceId), eq(vaultAccess.userId, userId)));
  });
}

async function teamMember(viewer: Viewer, userId: string) {
  const db = await getDb();
  const [user] = await db.select().from(users).where(and(eq(users.id, userId), eq(users.orgId, viewer.orgId), eq(users.role, "member"), isNull(users.disabledAt)));
  if (!user) throw new NotFoundError();
  return user;
}

export async function listTeam(viewer: Viewer) {
  ownerOnly(viewer);
  const db = await getDb();
  const people = await db.select().from(users).where(and(eq(users.orgId, viewer.orgId), eq(users.role, "member"))).orderBy(asc(users.name));
  const places = await db.select({ userId: members.userId, id: workspaces.id, name: workspaces.name, colour: workspaces.colour })
    .from(members).innerJoin(workspaces, eq(workspaces.id, members.workspaceId))
    .where(and(eq(workspaces.orgId, viewer.orgId), isNull(workspaces.archivedAt))).orderBy(asc(workspaces.createdAt));
  return people.map((p) => ({
    id: p.id, name: p.name, email: p.email, jobTitle: p.jobTitle, status: status(p),
    clients: places.filter((c) => c.userId === p.id).map(({ id, name, colour }) => ({ id, name, colour })),
  }));
}

/** A new link to choose a password: for a lost invite, or someone locked out. */
export async function newLink(viewer: Viewer, userId: string): Promise<string> {
  ownerOnly(viewer);
  const db = await getDb();
  const [user] = await db.select().from(users).where(and(eq(users.id, userId), eq(users.orgId, viewer.orgId), ne(users.role, "owner"), isNull(users.disabledAt)));
  if (!user) throw new NotFoundError();
  return createInvite(db, userId);
}

/**
 * Corrects someone's name, email or role. A client's name is changed on their Details page, so here only the email counts.
 * A new email ends every link sent to the old one. If they hadn't joined yet, this returns the token for a new link.
 */
export async function editPerson(viewer: Viewer, userId: string, input: unknown): Promise<string | null> {
  ownerOnly(viewer);
  const db = await getDb();
  return db.transaction(async (tx) => {
    const [user] = await tx.select().from(users).where(and(eq(users.id, userId), eq(users.orgId, viewer.orgId), ne(users.role, "owner"), isNull(users.disabledAt))).for("update");
    if (!user) throw new NotFoundError();
    const data = parse(personInput, user.role === "client" ? { name: user.name, email: (input as { email?: unknown }).email } : input);
    const newEmail = data.email !== user.email.toLowerCase();
    if (!newEmail && data.name === user.name && data.jobTitle === user.jobTitle) return null;
    if (newEmail) await refuseIfTaken(tx, data.email, user.id);
    await tx.update(users).set(data).where(eq(users.id, user.id));
    await recordEverywhere(tx, viewer, user.id, "person.edited", data.name);
    if (!newEmail) return null;
    await tx.delete(invites).where(eq(invites.userId, user.id));
    return user.passwordHash ? null : createInvite(tx, user.id);
  });
}

/** Removing someone signs them out everywhere at once. Their past work stays, but they need a new shift and vault access if they return. */
export async function setRemoved(viewer: Viewer, userId: string, removed: boolean): Promise<void> {
  ownerOnly(viewer);
  const db = await getDb();
  await db.transaction(async (tx) => {
    const changed = await tx.update(users).set({ disabledAt: removed ? new Date() : null })
      .where(and(eq(users.id, userId), eq(users.orgId, viewer.orgId), ne(users.role, "owner"))).returning();
    if (!changed.length) throw new NotFoundError();
    await recordEverywhere(tx, viewer, userId, removed ? "person.removed" : "person.restored", changed[0]!.name);
    if (!removed) return;
    await tx.delete(sessions).where(eq(sessions.userId, userId));
    await tx.delete(handovers).where(eq(handovers.toUserId, userId));
    await tx.update(members).set({ vault: false }).where(eq(members.userId, userId));
    await tx.delete(vaultAccess).where(eq(vaultAccess.userId, userId));
    await tx.delete(shifts).where(eq(shifts.userId, userId));
    await tx.update(punches).set({ outAt: new Date() }).where(and(eq(punches.userId, userId), isNull(punches.outAt)));
  });
}

/** The name clients see for the person running their project. */
export async function ownerName(viewer: Viewer, tx?: Pick<Db, "select">): Promise<string> {
  const db = tx ?? await getDb();
  const [owner] = await db.select({ name: users.name }).from(users).where(and(eq(users.orgId, viewer.orgId), eq(users.role, "owner")));
  return owner?.name ?? viewer.orgName;
}
