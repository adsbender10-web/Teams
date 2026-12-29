import "server-only";
import { and, asc, desc, eq, exists, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, type Db, type Tx } from "@/db";
import { clientLogins, members, notices, users, vaultAccess, vaultItems, vaultKeys, vaultOpenings, workspaces } from "@/db/schema";
import type { SealedKeys } from "@/lib/vault";
import type { Viewer } from "./accounts";
import { open, ownerOnly } from "./access";
import { record } from "./activity";
import { NotFoundError, UserError } from "./errors";
import { parse, vaultItemInput, vaultKeysInput, vaultLabelInput, vaultPasswordInput, vaultRecoveryInput, vaultSecretInput, vaultShareInput } from "./input";
import { notify, tellClient } from "./notices";

/**
 * Everything secret arrives already sealed by the browser (see src/lib/vault.ts) and is stored as it came.
 * This file decides who may have which sealed pieces. It has no way to open them.
 */

export type VaultPerson = { id: string; name: string; role: "client" | "member"; publicKey: string | null; since: Date | null };

const keysOf = async (db: Db | Tx, userId: string) => (await db.select().from(vaultKeys).where(eq(vaultKeys.userId, userId)))[0];

async function ownerOf(db: Db | Tx, viewer: Viewer) {
  const [owner] = await db.select({ id: users.id, name: users.name, publicKey: vaultKeys.publicKey }).from(users)
    .leftJoin(vaultKeys, eq(vaultKeys.userId, users.id)).where(and(eq(users.orgId, viewer.orgId), eq(users.role, "owner")));
  return owner!;
}

/** The client, and everyone on the team with Vault switched on. They still need the key. */
async function peopleWithVault(db: Db | Tx, workspaceId: string): Promise<VaultPerson[]> {
  const shape = { id: users.id, name: users.name, publicKey: vaultKeys.publicKey, since: vaultAccess.createdAt };
  const theirAccess = and(eq(vaultAccess.userId, users.id), eq(vaultAccess.workspaceId, workspaceId));
  const clients = await db.select(shape).from(clientLogins).innerJoin(users, eq(users.id, clientLogins.userId))
    .leftJoin(vaultKeys, eq(vaultKeys.userId, users.id)).leftJoin(vaultAccess, theirAccess)
    .where(and(eq(clientLogins.workspaceId, workspaceId), isNull(users.disabledAt)));
  const team = await db.select(shape).from(members).innerJoin(users, eq(users.id, members.userId))
    .leftJoin(vaultKeys, eq(vaultKeys.userId, users.id)).leftJoin(vaultAccess, theirAccess)
    .where(and(eq(members.workspaceId, workspaceId), eq(members.vault, true), isNull(users.disabledAt))).orderBy(asc(users.name));
  return [...clients.map((p) => ({ ...p, role: "client" as const })), ...team.map((p) => ({ ...p, role: "member" as const }))];
}

/** A client only sees what they saved themselves. Everyone else who was let in sees it all. */
const visible = (viewer: Viewer, workspaceId: string) => and(
  eq(vaultItems.workspaceId, workspaceId), isNull(vaultItems.deletedAt), viewer.role === "client" ? eq(users.role, "client") : undefined,
);

async function mustHaveKey(db: Db | Tx, viewer: Viewer, workspaceId: string) {
  const [row] = await db.select({ id: vaultAccess.userId }).from(vaultAccess)
    .where(and(eq(vaultAccess.workspaceId, workspaceId), eq(vaultAccess.userId, viewer.id)));
  if (!row) throw new NotFoundError();
}

export async function vaultPage(viewer: Viewer, workspaceId: string) {
  await open(viewer, workspaceId, "vault");
  const db = await getDb();
  const [keys, owner, shared] = await Promise.all([
    keysOf(db, viewer.id), ownerOf(db, viewer),
    db.select({ userId: vaultAccess.userId, sealedKey: vaultAccess.sealedKey }).from(vaultAccess).where(eq(vaultAccess.workspaceId, workspaceId)),
  ]);
  const sealedKey = shared.find((a) => a.userId === viewer.id)?.sealedKey ?? null;
  const items = sealedKey ? await db.select({
    id: vaultItems.id, label: vaultItems.label, createdAt: vaultItems.createdAt, byId: users.id, by: users.name,
  }).from(vaultItems).innerJoin(users, eq(users.id, vaultItems.createdBy)).where(visible(viewer, workspaceId)).orderBy(desc(vaultItems.createdAt)) : [];
  const boss = viewer.role === "owner";
  const sealedKeys: SealedKeys | null = keys
    ? { publicKey: keys.publicKey, salt: keys.salt, iterations: keys.iterations, privateKey: keys.privateKey, recovery: keys.recovery } : null;
  return {
    keys: sealedKeys, sealedKey, started: shared.length > 0, owner,
    items: items.map((i) => ({ ...i, canEdit: boss || i.byId === viewer.id })),
    people: boss ? await peopleWithVault(db, workspaceId) : [],
    log: boss && sealedKey ? await openings(workspaceId) : [],
    exposed: boss && sealedKey ? await exposed(workspaceId) : [],
  };
}

const openings = async (workspaceId: string) => (await getDb())
  .select({ id: vaultOpenings.id, at: vaultOpenings.at, who: users.name, whoId: users.id, itemId: vaultItems.id, label: vaultItems.label })
  .from(vaultOpenings).innerJoin(vaultItems, eq(vaultItems.id, vaultOpenings.itemId)).innerJoin(users, eq(users.id, vaultOpenings.userId))
  .where(eq(vaultItems.workspaceId, workspaceId)).orderBy(desc(vaultOpenings.at)).limit(200);

/** Secrets that someone on the team opened, saved or changed before losing access. They stay listed until the secret itself is changed. */
async function exposed(workspaceId: string): Promise<{ itemId: string; name: string }[]> {
  const db = await getDb();
  const opened = db.select({ id: vaultOpenings.id }).from(vaultOpenings)
    .where(and(eq(vaultOpenings.itemId, vaultItems.id), eq(vaultOpenings.userId, users.id), gt(vaultOpenings.at, vaultItems.changedAt)));
  return db.select({ itemId: vaultItems.id, name: users.name }).from(vaultItems)
    .innerJoin(users, and(eq(users.role, "member"), or(sql`${users.id} = coalesce(${vaultItems.changedBy}, ${vaultItems.createdBy})`, exists(opened))))
    .leftJoin(members, and(eq(members.userId, users.id), eq(members.workspaceId, workspaceId), eq(members.vault, true)))
    .where(and(eq(vaultItems.workspaceId, workspaceId), isNull(vaultItems.deletedAt), isNull(members.userId))).orderBy(asc(users.name));
}

/** First time only. The owner goes first, because everyone else's vaults are shared with them. */
export async function setUpVault(viewer: Viewer, input: unknown): Promise<void> {
  const keys = parse(vaultKeysInput, input);
  if (viewer.role === "owner" ? !keys.recovery : keys.recovery) throw new NotFoundError();
  const db = await getDb();
  if (viewer.role !== "owner" && !(await ownerOf(db, viewer)).publicKey) throw new NotFoundError();
  const added = await db.insert(vaultKeys).values({ ...keys, userId: viewer.id }).onConflictDoNothing().returning();
  if (!added.length) throw new UserError("You already have a vault password. Reload the page to use it.");
  if (viewer.role === "owner") return;

  // Tell the owner wherever this person is now waiting to be let in.
  const live = and(eq(workspaces.orgId, viewer.orgId), isNull(workspaces.archivedAt));
  const waiting = viewer.role === "client"
    ? await db.selectDistinct({ id: workspaces.id, name: workspaces.name }).from(clientLogins).innerJoin(workspaces, and(eq(workspaces.id, clientLogins.workspaceId), live))
      .innerJoin(vaultAccess, eq(vaultAccess.workspaceId, workspaces.id)).where(eq(clientLogins.userId, viewer.id))
    : await db.select({ id: workspaces.id, name: workspaces.name }).from(members).innerJoin(workspaces, and(eq(workspaces.id, members.workspaceId), live))
      .where(and(eq(members.userId, viewer.id), eq(members.vault, true)));
  for (const w of waiting) {
    await notify(viewer, { workspaceId: w.id, section: "vault", title: `${viewer.name} is waiting to be let into ${viewer.role === "client" ? "their" : `${w.name}’s`} vault`, href: `/w/${w.id}/vault` }, []);
  }
}

/** Someone else using their account can't open anything, but could do this. So they hear about it, by email too. */
const warn = (db: Db | Tx, viewer: Viewer, title: string) => db.insert(notices).values({
  userId: viewer.id, section: "team", title, href: viewer.role === "client" ? "/home/settings" : "/settings",
  detail: "If that wasn’t you, sign out and choose “Forgot your password?” right away. A new password signs everyone else out of your account.",
});

async function changeKeys(viewer: Viewer, values: Partial<typeof vaultKeys.$inferInsert>, title: string) {
  const db = await getDb();
  const changed = await db.update(vaultKeys).set(values).where(eq(vaultKeys.userId, viewer.id)).returning();
  if (!changed.length) throw new NotFoundError();
  await warn(db, viewer, title);
}
export const saveVaultPassword = async (viewer: Viewer, input: unknown) => changeKeys(viewer, parse(vaultPasswordInput, input), "Your vault password was changed");
export async function saveRecovery(viewer: Viewer, input: unknown): Promise<void> {
  ownerOnly(viewer);
  await changeKeys(viewer, { recovery: parse(vaultRecoveryInput, input) }, "Your vault’s recovery key was replaced");
}

/** For someone who forgot their vault password. The owner has to let them in again, everywhere. */
export async function startAgain(viewer: Viewer): Promise<void> {
  if (viewer.role === "owner") throw new NotFoundError();
  const db = await getDb();
  await db.transaction(async (tx) => {
    const gone = await tx.delete(vaultKeys).where(eq(vaultKeys.userId, viewer.id)).returning({ id: vaultKeys.userId });
    await tx.delete(vaultAccess).where(eq(vaultAccess.userId, viewer.id));
    if (gone.length) await warn(tx, viewer, "Your vault password was removed, to start again");
  });
}

type Share = z.output<typeof vaultShareInput>;
/** Refuses a key sealed for someone who may not have it, or who has since changed their own keys. */
async function store(tx: Tx, viewer: Viewer, workspaceId: string, shares: Share[]) {
  const ids = shares.map((s) => s.userId);
  // Held until this is saved, so switching someone off or starting again at the same moment can't leave a key behind.
  await tx.select({ id: members.userId }).from(members).where(and(eq(members.workspaceId, workspaceId), inArray(members.userId, ids))).for("update");
  await tx.select({ id: vaultKeys.userId }).from(vaultKeys).where(inArray(vaultKeys.userId, ids)).orderBy(vaultKeys.userId).for("update");
  const owner = await ownerOf(tx, viewer);
  const allowed = [owner, ...(await peopleWithVault(tx, workspaceId))];
  for (const s of shares) {
    const person = allowed.find((p) => p.id === s.userId);
    if (!person || person.publicKey !== s.publicKey) throw new UserError("Something changed while this was open. Reload the page and try again.");
  }
  await tx.insert(vaultAccess).values(shares.map(({ userId, sealedKey }) => ({ workspaceId, userId, sealedKey })))
    .onConflictDoNothing();
}

/** Saves a workspace's first key. Only the owner or the client can begin, and the owner always gets it too. */
export async function startVault(viewer: Viewer, workspaceId: string, input: unknown): Promise<void> {
  if (viewer.role === "member") throw new NotFoundError();
  await open(viewer, workspaceId, "vault");
  const shares = parse(z.array(vaultShareInput).min(1).max(2), input);
  const db = await getDb();
  const owner = await ownerOf(db, viewer);
  if (![owner.id, viewer.id].every((id) => shares.some((s) => s.userId === id))) throw new NotFoundError();
  await db.transaction(async (tx) => {
    // Lock the workspace, so two people starting at once can't end up with different keys.
    await tx.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, workspaceId)).for("update");
    const [existing] = await tx.select({ id: vaultAccess.userId }).from(vaultAccess).where(eq(vaultAccess.workspaceId, workspaceId)).limit(1);
    if (existing) throw new UserError("Someone else just opened this vault. Reload the page and try again.");
    await store(tx, viewer, workspaceId, shares);
    await record(tx, viewer, workspaceId, "vault.started");
  });
}

/** The owner's browser seals the key for one more person. */
export async function letIn(viewer: Viewer, workspaceId: string, input: unknown): Promise<void> {
  ownerOnly(viewer);
  const { workspace } = await open(viewer, workspaceId, "vault");
  const share = parse(vaultShareInput, input);
  const db = await getDb();
  await db.transaction(async (tx) => {
    await mustHaveKey(tx, viewer, workspaceId);
    await store(tx, viewer, workspaceId, [share]);
    const [person] = await tx.select({ name: users.name }).from(users).where(eq(users.id, share.userId));
    await record(tx, viewer, workspaceId, "vault.letin", { subject: person!.name });
  });
  await notify(viewer, { workspaceId, section: "vault", title: `You can open ${workspace.name}’s vault`, href: `/w/${workspaceId}/vault` }, [share.userId]);
  const [client] = await db.select({ id: clientLogins.userId }).from(clientLogins).where(and(eq(clientLogins.workspaceId, workspaceId), eq(clientLogins.userId, share.userId)));
  if (client) await tellClient(viewer, { workspaceId, section: "vault", title: "You can open your vault", href: "/home/vault" });
}

export async function addItem(viewer: Viewer, workspaceId: string, input: unknown): Promise<void> {
  const { workspace } = await open(viewer, workspaceId, "vault");
  const item = parse(vaultItemInput, input);
  const db = await getDb();
  await mustHaveKey(db, viewer, workspaceId);
  const added = await db.insert(vaultItems).values({ ...item, workspaceId, createdBy: viewer.id, changedBy: viewer.id }).onConflictDoNothing().returning();
  if (!added.length) throw new UserError("That didn’t save. Try again.");
  await record(db, viewer, workspaceId, "vault.added"); // Its name is sealed, so there is nothing more to write down.
  await notify(viewer, { workspaceId, section: "vault", title: `${viewer.role === "client" ? workspace.name : viewer.name} added something to the vault`, href: `/w/${workspaceId}/vault` }, "everyone");
}

async function findItem(viewer: Viewer, workspaceId: string, itemId: string, toEdit: boolean) {
  await open(viewer, workspaceId, "vault");
  const db = await getDb();
  await mustHaveKey(db, viewer, workspaceId);
  const [item] = await db.select({ id: vaultItems.id, secret: vaultItems.secret, byId: vaultItems.createdBy }).from(vaultItems)
    .innerJoin(users, eq(users.id, vaultItems.createdBy)).where(and(eq(vaultItems.id, parse(z.uuid(), itemId)), visible(viewer, workspaceId)));
  if (!item || (toEdit && viewer.role !== "owner" && item.byId !== viewer.id)) throw new NotFoundError();
  return item;
}

/** Hands over one sealed secret and writes down who asked. There is no way to get it without the note. */
export async function openSecret(viewer: Viewer, workspaceId: string, itemId: string): Promise<string> {
  const item = await findItem(viewer, workspaceId, itemId, false);
  const db = await getDb();
  await db.insert(vaultOpenings).values({ itemId: item.id, userId: viewer.id });
  return item.secret!;
}

/** `secret` is left out when only the name changed, so a reminder to change the secret isn't cleared by mistake. */
export async function updateItem(viewer: Viewer, workspaceId: string, itemId: string, label: unknown, secret?: unknown): Promise<void> {
  const item = await findItem(viewer, workspaceId, itemId, true);
  const db = await getDb();
  const changed = await db.update(vaultItems)
    // The database's own clock, the same one that times the openings this is compared with.
    .set({ label: parse(vaultLabelInput, label), ...(secret === undefined ? {} : { secret: parse(vaultSecretInput, secret), changedAt: sql`now()`, changedBy: viewer.id }) })
    .where(and(eq(vaultItems.id, item.id), isNull(vaultItems.deletedAt))).returning({ id: vaultItems.id }); // Deleted meanwhile stays deleted.
  if (!changed.length) throw new NotFoundError();
  await record(db, viewer, workspaceId, "vault.changed");
}

export async function deleteItem(viewer: Viewer, workspaceId: string, itemId: string): Promise<void> {
  const item = await findItem(viewer, workspaceId, itemId, true);
  const db = await getDb();
  await db.update(vaultItems).set({ secret: null, deletedAt: new Date() }).where(eq(vaultItems.id, item.id));
  await record(db, viewer, workspaceId, "vault.deleted");
}
