import "server-only";
import { and, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { getDb, type Db, type Tx } from "@/db";
import { clientLogins, invites, logos, organisations, sessions, signInAttempts, users, workspaces } from "@/db/schema";
import { NEW_AGENCY_MB } from "@/lib/labels";
import { NotFoundError, UserError } from "./errors";
import type { NewLogo } from "./input";
import { hashPassword, hashToken, newToken, verifyPassword } from "./passwords";

const DAY = 86_400_000;
export const SESSION_DAYS = 14;
const INVITE_DAYS = 7;
const TRIES = 8;
const TRY_WINDOW = 15 * 60_000;
const HOUR = 60 * 60_000;
/** Enough for a lost email, too few to flood someone’s mailbox. */
const RESETS_AN_HOUR = 3;
/** From one internet connection, whoever it is for. An office shares one, so this is roomier. */
const TRIES_FROM_ONE_PLACE = 40;
const RESETS_FROM_ONE_PLACE = 20;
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
    .where(and(eq(sessions.tokenHash, hashToken(token)), gt(sessions.expiresAt, new Date()), isNull(users.disabledAt), isNull(organisations.pausedAt)));
  return row ?? null;
}

/** Where a request comes from: the internet address, only used to slow down guessing, and the kind of device. */
export type Visitor = { ip?: string; device?: string };

export async function startSession(db: Db | Tx, userId: string, device?: string): Promise<string> {
  const token = newToken();
  await db.insert(sessions).values({ tokenHash: hashToken(token), userId, device, expiresAt: new Date(Date.now() + SESSION_DAYS * DAY) });
  return token;
}

/** Counts the try before checking the password, so parallel guesses cannot slip past the limit. */
export async function countTry(db: Db, key: string, most = TRIES, within = TRY_WINDOW): Promise<void> {
  const now = new Date();
  const resetsAt = new Date(now.getTime() + within);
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
  if (row!.count > most) {
    const minutes = Math.max(1, Math.ceil((row!.resetsAt.getTime() - now.getTime()) / 60_000));
    throw new UserError(`Too many tries. Wait ${minutes} ${minutes === 1 ? "minute" : "minutes"}, then try again.`);
  }
}

export async function signIn(email: string, password: string, from: Visitor = {}): Promise<string> {
  const db = await getDb();
  const address = email.trim().toLowerCase();
  const key = `email:${hashToken(address)}`;
  const place = from.ip && `from:${hashToken(from.ip)}`;
  // First, so someone trying one password on many accounts is stopped, and can't lock everyone else out on the way.
  if (place) await countTry(db, place, TRIES_FROM_ONE_PLACE);
  await countTry(db, key);
  const [user] = await db.select().from(users).where(eq(sql`lower(${users.email})`, address));
  const correct = await verifyPassword(password, user?.passwordHash);
  if (!user || !correct || user.disabledAt) throw new UserError("That email and password don’t match.");
  const [org] = await db.select({ pausedAt: organisations.pausedAt }).from(organisations).where(eq(organisations.id, user.orgId));
  if (org?.pausedAt) throw new UserError("Your agency’s account is paused. Nothing in it was deleted. Contact the people who run this website.");
  await db.delete(signInAttempts).where(eq(signInAttempts.key, key));
  if (place) await db.update(signInAttempts).set({ count: sql`greatest(${signInAttempts.count} - 1, 0)` }).where(eq(signInAttempts.key, place)); // Only wrong tries add up.
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
  await db.delete(signInAttempts).where(lt(signInAttempts.resetsAt, new Date()));
  return startSession(db, user.id, from.device);
}

/** Asks again before something that can't be undone, in case someone else is at the computer. */
export async function checkPassword(viewer: Viewer, password: string): Promise<void> {
  const db = await getDb();
  const key = `check:${viewer.id}`;
  await countTry(db, key);
  const [user] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, viewer.id));
  if (!(await verifyPassword(password, user?.passwordHash))) throw new UserError("That isn’t the password you sign in with.");
  await db.delete(signInAttempts).where(eq(signInAttempts.key, key));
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

/** Counts every request the same way, whether or not anyone uses the address, so this can't be used to find out who does. */
export async function countReset(email: string, from: Visitor = {}): Promise<void> {
  if (from.ip) await countTry(await getDb(), `reset-from:${hashToken(from.ip)}`, RESETS_FROM_ONE_PLACE, HOUR);
  await countTry(await getDb(), `reset:${hashToken(email.trim().toLowerCase())}`, RESETS_AN_HOUR, HOUR);
}

/**
 * A link for someone who forgot their password, for one hour. Send it only to the address it returns.
 * Anyone can ask for one, so it leaves the person's password and any link from the owner working.
 */
export async function createReset(email: string): Promise<{ token: string; email: string } | null> {
  const db = await getDb();
  const [user] = await db.select({ id: users.id, email: users.email }).from(users).where(and(eq(sql`lower(${users.email})`, email.trim().toLowerCase()), isNull(users.disabledAt)));
  if (!user) return null;
  const token = newToken();
  await db.delete(invites).where(and(eq(invites.userId, user.id), lt(invites.expiresAt, new Date())));
  await db.insert(invites).values({ tokenHash: hashToken(token), userId: user.id, expiresAt: new Date(Date.now() + HOUR) });
  return { token, email: user.email };
}

export async function readInvite(token: string) {
  const db = await getDb();
  const [row] = await db
    .select({ userId: users.id, name: users.name, email: users.email, role: users.role, orgId: users.orgId, orgName: organisations.name, returning: sql<boolean>`${users.passwordHash} is not null`,
      /** They were sent a quotation and aren’t a client yet. */
      lead: sql<boolean>`exists (select 1 from ${clientLogins} l join ${workspaces} w on w.id = l.workspace_id where l.user_id = ${users.id} and w.lead)` })
    .from(invites)
    .innerJoin(users, eq(users.id, invites.userId))
    .innerJoin(organisations, eq(organisations.id, users.orgId))
    .where(and(eq(invites.tokenHash, hashToken(token)), gt(invites.expiresAt, new Date()), isNull(users.disabledAt), isNull(organisations.pausedAt)));
  return row ?? null;
}

export function checkNewPassword(password: string): void {
  if (password.length < MIN_PASSWORD) throw new UserError(`Use at least ${MIN_PASSWORD} characters.`);
  if (password.length > 200) throw new UserError("Use fewer than 200 characters.");
}

export async function acceptInvite(token: string, password: string, from: Visitor = {}): Promise<string> {
  checkNewPassword(password);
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
    await tx.delete(invites).where(eq(invites.userId, invite.userId)); // Any other link would let someone change it again.
    await tx.delete(signInAttempts).where(eq(signInAttempts.key, `email:${hashToken(invite.email.toLowerCase())}`));
    return startSession(tx, invite.userId, from.device);
  });
}

type NewAgency = { name: string; owner: string; email: string; timezone: string; passwordHash?: string; logo?: NewLogo | null };

/** A new agency with its owner. The first one here runs the website, and the others get a limit for their files. */
export async function addAgency(tx: Tx, { name, owner, email, timezone, passwordHash, logo }: NewAgency): Promise<string> {
  const first = !(await tx.$count(organisations));
  const [org] = await tx.insert(organisations).values({ name, timezone, runsSite: first, storageLimitMb: first ? null : NEW_AGENCY_MB }).returning();
  if (logo) await tx.insert(logos).values({ orgId: org!.id, ...logo });
  const [user] = await tx.insert(users).values({ orgId: org!.id, name: owner, email: email.trim().toLowerCase(), role: "owner", passwordHash }).returning();
  return user!.id;
}

/** Returns the token for the link where the owner chooses a password. */
export const createAgency = async (tx: Tx, agency: NewAgency): Promise<string> => createInvite(tx, await addAgency(tx, agency));
