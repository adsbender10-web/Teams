import "server-only";
import { and, desc, eq, gt, ne } from "drizzle-orm";
import { getDb } from "@/db";
import { invites, organisations, sessions, users } from "@/db/schema";
import { ownerOnly } from "./access";
import { checkNewPassword, checkPassword, type Viewer } from "./accounts";
import { NotFoundError, UserError } from "./errors";
import { agencyName, email as emailInput, ownName, parse } from "./input";
import { hashPassword, hashToken } from "./passwords";
import { refuseIfTaken } from "./people";

/** What people change about their own account. */

/** Where they are signed in, this device first. Nothing here could be used to sign in. */
export async function devices(viewer: Viewer, token: string) {
  const db = await getDb();
  const rows = await db.select({ hash: sessions.tokenHash, device: sessions.device, since: sessions.createdAt }).from(sessions)
    .where(and(eq(sessions.userId, viewer.id), gt(sessions.expiresAt, new Date()))).orderBy(desc(sessions.createdAt));
  return rows.map(({ hash, device, since }) => ({ device: device ?? "Unknown device", since, here: hash === hashToken(token) })).sort((a, b) => Number(b.here) - Number(a.here));
}

export async function signOutOthers(viewer: Viewer, token: string): Promise<void> {
  const db = await getDb();
  await db.delete(sessions).where(and(eq(sessions.userId, viewer.id), ne(sessions.tokenHash, hashToken(token))));
}

/** Signs every other device out, and ends any link that could change the password again. */
export async function changePassword(viewer: Viewer, token: string, current: string, next: string): Promise<void> {
  checkNewPassword(next);
  await checkPassword(viewer, current);
  if (next === current) throw new UserError("That’s the password you have now. Choose a different one.");
  const passwordHash = await hashPassword(next);
  const db = await getDb();
  await db.transaction(async (tx) => {
    await tx.update(users).set({ passwordHash }).where(eq(users.id, viewer.id));
    await tx.delete(sessions).where(and(eq(sessions.userId, viewer.id), ne(sessions.tokenHash, hashToken(token))));
    await tx.delete(invites).where(eq(invites.userId, viewer.id));
  });
}

/** A client goes by the name of their workspace, which the owner sets. */
export async function changeName(viewer: Viewer, value: unknown): Promise<void> {
  if (viewer.role === "client") throw new NotFoundError();
  const name = parse(ownName, value);
  const db = await getDb();
  await db.update(users).set({ name }).where(eq(users.id, viewer.id));
}

/** Everyone else asks the owner. That way nobody can use this to find out which addresses have an account. */
export async function changeOwnEmail(viewer: Viewer, password: string, value: unknown): Promise<void> {
  ownerOnly(viewer);
  const email = parse(emailInput, value);
  await checkPassword(viewer, password);
  const db = await getDb();
  await db.transaction(async (tx) => {
    await refuseIfTaken(tx, email, viewer.id);
    await tx.update(users).set({ email }).where(eq(users.id, viewer.id));
    await tx.delete(invites).where(eq(invites.userId, viewer.id)); // They went to the old address.
  });
}

export async function renameAgency(viewer: Viewer, value: unknown): Promise<void> {
  ownerOnly(viewer);
  const name = parse(agencyName, value);
  const db = await getDb();
  await db.update(organisations).set({ name }).where(eq(organisations.id, viewer.orgId));
}
