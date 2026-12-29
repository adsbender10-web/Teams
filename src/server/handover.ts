import "server-only";
import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, type Db, type Tx } from "@/db";
import { handovers, members, notices, punches, shifts, users, vaultAccess, vaultKeys, workspaces } from "@/db/schema";
import { checkPassword, type Viewer } from "./accounts";
import { ownerOnly } from "./access";
import { recordForAll } from "./activity";
import { NotFoundError, UserError } from "./errors";
import { parse, vaultKeysInput, vaultRecoveryInput, vaultShareInput } from "./input";

/**
 * Passing the agency to someone else, in three steps, so it can't happen by accident or to the wrong person:
 *  1. The owner offers it to someone on the team.
 *  2. That person accepts. If the vault is in use, they first get their own vault password and recovery key.
 *  3. The owner confirms with their password. Their browser seals every vault's key for the new owner, because the server can't open them.
 */

const news = (userId: string, title: string, detail: string, href = "/ownership") => ({ userId, section: "team" as const, title, detail, href, topic: "ownership" });
const forgetNews = (db: Db | Tx, userId: string) => db.delete(notices).where(and(eq(notices.userId, userId), eq(notices.topic, "ownership"), isNull(notices.readAt)));

const canBeOwner = (viewer: Viewer) => and(eq(users.orgId, viewer.orgId), eq(users.role, "member"), isNull(users.disabledAt), isNotNull(users.passwordHash));

async function ownerOf(db: Db | Tx, orgId: string) {
  const [owner] = await db.select({ id: users.id, name: users.name, publicKey: vaultKeys.publicKey }).from(users)
    .leftJoin(vaultKeys, eq(vaultKeys.userId, users.id)).where(and(eq(users.orgId, orgId), eq(users.role, "owner")));
  return owner!;
}

async function offerIn(db: Db | Tx, viewer: Viewer) {
  const [offer] = await db.select({ id: users.id, name: users.name, readyAt: handovers.readyAt, publicKey: vaultKeys.publicKey, recovery: vaultKeys.recovery }).from(handovers)
    .innerJoin(users, eq(users.id, handovers.toUserId)).leftJoin(vaultKeys, eq(vaultKeys.userId, users.id))
    .where(and(eq(handovers.orgId, viewer.orgId), canBeOwner(viewer)));
  return offer ?? null;
}
/** Someone who accepted and then started their vault again has to accept again. */
const isReady = (offer: NonNullable<Awaited<ReturnType<typeof offerIn>>>, withVault: boolean) => Boolean(offer.readyAt && (!withVault || (offer.publicKey && offer.recovery)));

/** Every vault that is in use, also those of archived clients. */
const startedVaults = (db: Db | Tx, orgId: string) => db.selectDistinct({ id: workspaces.id, name: workspaces.name }).from(vaultAccess)
  .innerJoin(workspaces, eq(workspaces.id, vaultAccess.workspaceId)).where(eq(workspaces.orgId, orgId)).orderBy(asc(workspaces.name));

export async function handoverForOwner(viewer: Viewer) {
  ownerOnly(viewer);
  const db = await getDb();
  const [offer, people, vaults, [keys], sealed] = await Promise.all([
    offerIn(db, viewer),
    db.select({ id: users.id, name: users.name, jobTitle: users.jobTitle }).from(users).where(canBeOwner(viewer)).orderBy(asc(users.name)),
    startedVaults(db, viewer.orgId),
    db.select().from(vaultKeys).where(eq(vaultKeys.userId, viewer.id)),
    db.select({ workspaceId: vaultAccess.workspaceId, sealedKey: vaultAccess.sealedKey }).from(vaultAccess).where(eq(vaultAccess.userId, viewer.id)),
  ]);
  return {
    people,
    offer: offer && { id: offer.id, name: offer.name, ready: isReady(offer, Boolean(keys)), publicKey: offer.publicKey },
    keys: keys ? { publicKey: keys.publicKey, salt: keys.salt, iterations: keys.iterations, privateKey: keys.privateKey, recovery: keys.recovery } : null,
    vaults: vaults.map((v) => ({ ...v, sealedKey: sealed.find((s) => s.workspaceId === v.id)?.sealedKey ?? null })),
  };
}

/** What the person who was offered it sees. Nothing for anyone else. */
export async function handoverForMember(viewer: Viewer) {
  if (viewer.role !== "member") throw new NotFoundError();
  const db = await getDb();
  const [offer, owner, [keys]] = await Promise.all([offerIn(db, viewer), ownerOf(db, viewer.orgId), db.select().from(vaultKeys).where(eq(vaultKeys.userId, viewer.id))]);
  if (offer?.id !== viewer.id) return null;
  return {
    owner: owner.name, withVault: Boolean(owner.publicKey), ready: isReady(offer, Boolean(owner.publicKey)),
    keys: keys ? { publicKey: keys.publicKey, salt: keys.salt, iterations: keys.iterations, privateKey: keys.privateKey, recovery: keys.recovery } : null,
  };
}

export async function offerOwnership(viewer: Viewer, userId: string): Promise<void> {
  ownerOnly(viewer);
  const db = await getDb();
  await db.transaction(async (tx) => {
    const [person] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, parse(z.uuid("Choose who takes over."), userId)), canBeOwner(viewer)));
    if (!person) throw new NotFoundError();
    const [before] = await tx.select().from(handovers).where(eq(handovers.orgId, viewer.orgId)).for("update");
    if (before) await forgetNews(tx, before.toUserId);
    await tx.insert(handovers).values({ orgId: viewer.orgId, toUserId: person.id })
      .onConflictDoUpdate({ target: handovers.orgId, set: { toUserId: person.id, readyAt: null, createdAt: new Date() } });
    await tx.insert(notices).values(news(person.id, `${viewer.name} wants to make you the owner of ${viewer.orgName}`, "Read what it means, then accept or say no."));
  });
}

/** The owner takes the offer back, or the other person says no. Works until the last step. */
export async function cancelHandover(viewer: Viewer): Promise<void> {
  if (viewer.role === "client") throw new NotFoundError();
  const db = await getDb();
  await db.transaction(async (tx) => {
    const [gone] = await tx.delete(handovers).where(and(eq(handovers.orgId, viewer.orgId), viewer.role === "owner" ? undefined : eq(handovers.toUserId, viewer.id))).returning();
    if (!gone) throw new NotFoundError();
    await forgetNews(tx, gone.toUserId);
    const owner = await ownerOf(tx, viewer.orgId);
    await forgetNews(tx, owner.id);
    if (viewer.role === "member") await tx.insert(notices).values(news(owner.id, `${viewer.name} doesn’t want to be the owner`, "Nothing has changed. You can ask someone else."));
  });
}

/** `keys` for someone new to the vault, `recovery` for someone who already has a vault password. */
const acceptInput = z.object({ keys: vaultKeysInput.optional(), recovery: vaultRecoveryInput.optional() });

export async function acceptOwnership(viewer: Viewer, input: unknown): Promise<void> {
  if (viewer.role !== "member") throw new NotFoundError();
  const { keys, recovery } = parse(acceptInput, input);
  const db = await getDb();
  await db.transaction(async (tx) => {
    const [offer] = await tx.select().from(handovers).where(and(eq(handovers.orgId, viewer.orgId), eq(handovers.toUserId, viewer.id))).for("update");
    if (!offer) throw new NotFoundError();
    const owner = await ownerOf(tx, viewer.orgId);
    if (owner.publicKey) {
      if (keys ? !keys.recovery : !recovery) throw new NotFoundError();
      const saved = keys
        ? await tx.insert(vaultKeys).values({ ...keys, userId: viewer.id }).onConflictDoNothing().returning({ id: vaultKeys.userId })
        : await tx.update(vaultKeys).set({ recovery }).where(eq(vaultKeys.userId, viewer.id)).returning({ id: vaultKeys.userId });
      if (!saved.length) throw new UserError("Your vault password changed while this was open. Reload the page and try again.");
    }
    await tx.update(handovers).set({ readyAt: new Date() }).where(eq(handovers.orgId, viewer.orgId));
    await forgetNews(tx, viewer.id);
    await forgetNews(tx, owner.id);
    await tx.insert(notices).values(news(owner.id, `${viewer.name} is ready to be the owner`, "One last step from you finishes it."));
  });
}

const CHANGED = "Something changed while this was open. Nothing was handed over. Reload the page and try again.";

/** The swap itself. Everything happens together or not at all, so there is always exactly one owner who can open every vault. */
export async function finishHandover(viewer: Viewer, password: unknown, input: unknown): Promise<void> {
  ownerOnly(viewer);
  const shares = parse(z.array(vaultShareInput.extend({ workspaceId: z.uuid() })).max(5000), input);
  await checkPassword(viewer, String(password ?? ""));
  const db = await getDb();
  await db.transaction(async (tx) => {
    const [offer] = await tx.select().from(handovers).where(eq(handovers.orgId, viewer.orgId)).for("update");
    if (!offer) throw new UserError(CHANGED);
    const both = await tx.select().from(users).where(inArray(users.id, [viewer.id, offer.toUserId])).orderBy(users.id).for("update");
    const next = both.find((u) => u.id === offer.toUserId);
    if (both.find((u) => u.id === viewer.id)?.role !== "owner") throw new NotFoundError();
    if (!next || next.role !== "member" || next.disabledAt || !next.passwordHash) throw new UserError(CHANGED);

    // Locked, so nobody can start another vault for the old owner while this runs.
    const all = await tx.select({ id: workspaces.id, archivedAt: workspaces.archivedAt, lead: workspaces.lead }).from(workspaces).where(eq(workspaces.orgId, viewer.orgId)).orderBy(workspaces.id).for("update");
    await tx.select({ id: members.userId }).from(members).where(eq(members.userId, next.id)).orderBy(members.workspaceId).for("update");
    const keys = await tx.select().from(vaultKeys).where(inArray(vaultKeys.userId, [viewer.id, next.id])).orderBy(vaultKeys.userId).for("update");
    const withVault = keys.some((k) => k.userId === viewer.id);
    const theirs = keys.find((k) => k.userId === next.id);
    if (!isReady({ id: next.id, name: next.name, readyAt: offer.readyAt, publicKey: theirs?.publicKey ?? null, recovery: theirs?.recovery ?? null }, withVault)) throw new UserError(CHANGED);

    // One key for every vault in use, sealed for exactly this person. One missing and its secrets would be out of reach for good.
    const vaults = await startedVaults(tx, viewer.orgId);
    const fits = shares.length === vaults.length && vaults.every((v) => shares.some((s) => s.workspaceId === v.id))
      && shares.every((s) => s.userId === next.id && s.publicKey === theirs?.publicKey);
    if (!fits) throw new UserError(CHANGED);
    if (shares.length) {
      await tx.insert(vaultAccess).values(shares.map(({ workspaceId, userId, sealedKey }) => ({ workspaceId, userId, sealedKey })))
        .onConflictDoUpdate({ target: [vaultAccess.workspaceId, vaultAccess.userId], set: { sealedKey: sql`excluded.sealed_key` } });
    }

    // The new owner sees everything without switches, and owners have no shift.
    await tx.delete(members).where(eq(members.userId, next.id));
    await tx.delete(shifts).where(eq(shifts.userId, next.id));
    await tx.update(punches).set({ outAt: new Date() }).where(and(eq(punches.userId, next.id), isNull(punches.outAt)));

    await tx.update(users).set({ role: "member" }).where(eq(users.id, viewer.id));
    await tx.update(users).set({ role: "owner" }).where(eq(users.id, next.id));

    // The old owner keeps working on every client as a team member. Letting them back into a vault is up to the new owner.
    const live = all.filter((w) => !w.archivedAt && !w.lead);
    if (live.length) await tx.insert(members).values(live.map((w) => ({ workspaceId: w.id, userId: viewer.id, tasks: true, documents: true, details: true, vault: false }))).onConflictDoNothing();
    await tx.delete(vaultAccess).where(eq(vaultAccess.userId, viewer.id));
    await tx.update(vaultKeys).set({ recovery: null }).where(eq(vaultKeys.userId, viewer.id));

    await tx.delete(handovers).where(eq(handovers.orgId, viewer.orgId));
    await forgetNews(tx, viewer.id);
    await recordForAll(tx, viewer, "owner.changed", next.name);
    await tx.insert(notices).values(news(next.id, `You’re now the owner of ${viewer.orgName}`, `${viewer.name} is now on your team. You decide what they can open.`, "/team"));
  });
}
