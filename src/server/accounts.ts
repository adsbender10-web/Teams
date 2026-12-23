import "server-only";
import { and, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { getDb, type Db, type Tx } from "@/db";
import { invites, organisations, sessions, signInAttempts, users } from "@/db/schema";
import { NotFoundError, UserError } from "./errors";
import { hashPassword, hashToken, newToken, verifyPassword } from "./passwords";

const DAY = 86_400_000;
export const SESSION_DAYS = 14;
const INVITE_DAYS = 7;
const TRIES = 8;
const TRY_WINDOW = 15 * 60_000;
export const MIN_PASSWORD = 12;

/** The signed-in person. Passed to every function that reads or changes data. */
export type Viewer = {
  id: string; orgId: string; orgName: string; timezone: string;
  name: string; email: string; role: "owner" | "member" | "client"; jobTitle: string | null;
};

export async function viewerForToken(token: string | undefined): Promise<Viewer | null> {
  if (!token) return null;
  const db = await getDb();
  const [row] = await db
    .select({
      id: users.id, orgId: users.orgId, orgName: organisations.name, timezone: organisations.timezone,
      name: users.name, email: users.email, role: users.role, jobTitle: users.jobTitle,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .innerJoin(organisations, eq(organisations.id, users.orgId))
    .where(and(eq(sessions.tokenHash, hashToken(token)), gt(sessions.expiresAt, new Date()), isNull(users.disabledAt)));
  return row ?? null;
}

async function startSession(db: Db | Tx, userId: string): Promise<string> {
  const token = newToken();
  await db.insert(sessions).values({ tokenHash: hashToken(token), userId, expiresAt: new Date(Date.now() + SESSION_DAYS * DAY) });
  return token;
}

/** Counts the try before checking the password, so parallel guesses cannot slip past the limit. */
async function countTry(db: Db, key: string): Promise<void> {
  const now = new Date();
  const resetsAt = new Date(now.getTime() + TRY_WINDOW);
  const [row] = await db
    .insert(signInAttempts).values({ key, count: 1, resetsAt })
    .onConflictDoUpdate({
      target: signInAttempts.key,
      set: {
        count: sql`case when ${signInAttempts.resetsAt} < now() then 1 else ${signInAttempts.count} + 1 end`,
        resetsAt: sql`case when ${signInAttempts.resetsAt} < now() then excluded.resets_at else ${signInAttempts.resetsAt} end`,
      },
    })
    .returning();
  if (row!.count > TRIES) {
    const minutes = Math.max(1, Math.ceil((row!.resetsAt.getTime() - now.getTime()) / 60_000));
    throw new UserError(`Too many tries. Wait ${minutes} ${minutes === 1 ? "minute" : "minutes"}, then try again.`);
  }
}

export async function signIn(email: string, password: string): Promise<string> {
  const db = await getDb();
  const address = email.trim().toLowerCase();
  const key = `email:${hashToken(address)}`;
  await countTry(db, key);
  const [user] = await db.select().from(users).where(eq(sql`lower(${users.email})`, address));
  const correct = await verifyPassword(password, user?.passwordHash);
  if (!user || !correct || user.disabledAt) throw new UserError("That email and password don’t match.");
  await db.delete(signInAttempts).where(eq(signInAttempts.key, key));
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
  return startSession(db, user.id);
}

export async function signOut(token: string): Promise<void> {
  const db = await getDb();
  await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
}

/** Makes a fresh link and cancels any earlier one for the same person. */
export async function createInvite(db: Db | Tx, userId: string): Promise<string> {
  const token = newToken();
  await db.delete(invites).where(eq(invites.userId, userId));
  await db.insert(invites).values({ tokenHash: hashToken(token), userId, expiresAt: new Date(Date.now() + INVITE_DAYS * DAY) });
  return token;
}

export async function readInvite(token: string) {
  const db = await getDb();
  const [row] = await db
    .select({ userId: users.id, name: users.name, email: users.email, role: users.role, orgId: users.orgId, orgName: organisations.name, returning: sql<boolean>`${users.passwordHash} is not null` })
    .from(invites)
    .innerJoin(users, eq(users.id, invites.userId))
    .innerJoin(organisations, eq(organisations.id, users.orgId))
    .where(and(eq(invites.tokenHash, hashToken(token)), gt(invites.expiresAt, new Date()), isNull(users.disabledAt)));
  return row ?? null;
}

export async function acceptInvite(token: string, password: string): Promise<string> {
  if (password.length < MIN_PASSWORD) throw new UserError(`Use at least ${MIN_PASSWORD} characters.`);
  if (password.length > 200) throw new UserError("Use fewer than 200 characters.");
  const invite = await readInvite(token);
  if (!invite) throw new NotFoundError();
  const passwordHash = await hashPassword(password);
  const db = await getDb();
  return db.transaction(async (tx) => {
    // Deleting first means a link can only ever be used once, even if opened twice at the same moment.
    const used = await tx.delete(invites).where(eq(invites.tokenHash, hashToken(token))).returning();
    if (!used.length) throw new NotFoundError();
    await tx.update(users).set({ passwordHash }).where(eq(users.id, invite.userId));
    await tx.delete(sessions).where(eq(sessions.userId, invite.userId));
    return startSession(tx, invite.userId);
  });
}

/** A new agency with its owner. Returns the token for the link where the owner chooses a password. */
export async function createAgency(tx: Tx, agency: { name: string; owner: string; email: string; timezone: string }): Promise<string> {
  const [org] = await tx.insert(organisations).values({ name: agency.name, timezone: agency.timezone }).returning();
  const [owner] = await tx.insert(users).values({ orgId: org!.id, name: agency.owner, email: agency.email.trim().toLowerCase(), role: "owner" }).returning();
  return createInvite(tx, owner!.id);
}
