import "server-only";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { signUps, users } from "@/db/schema";
import { addAgency, checkNewPassword, countTry, startSession, type Visitor } from "./accounts";
import { NotFoundError, UserError } from "./errors";
import { email as emailInput, parse, signUpInput } from "./input";
import { mailReady } from "./mail";
import { hashPassword, hashToken, newToken } from "./passwords";
import { refuseIfTaken } from "./people";
import { signUpsOpen } from "./site";

/**
 * Making your own agency, in two steps: ask with an email address, then finish from the link sent there.
 * Nothing but the address is kept in between, so an account can't be made in someone else's name.
 */
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const FOR_ONE_ADDRESS = 3;
const FROM_ONE_PLACE = 10;
/** Everyone together. The mailbox can only send so many emails a day, and invites and news need them too. */
const A_DAY = 100;

/** The link has to arrive by email, so without email nobody can sign up. */
export const canSignUp = async () => mailReady() && await signUpsOpen();

/** Counts every request the same way, whether or not the address has an account. Returns the address to send to. */
export async function askToSignUp(value: unknown, from: Visitor = {}): Promise<string> {
  if (!(await canSignUp())) throw new UserError("New agencies can’t join right now.");
  const email = parse(emailInput, value);
  const db = await getDb();
  if (from.ip) await countTry(db, `sign-up-from:${hashToken(from.ip)}`, FROM_ONE_PLACE, HOUR);
  await countTry(db, `sign-up:${hashToken(email)}`, FOR_ONE_ADDRESS, HOUR);
  await countTry(db, "sign-ups", A_DAY, DAY);
  return email;
}

/** The token for the link, or null when the address already has an account. Tell only that address which. */
export async function createSignUp(address: string): Promise<string | null> {
  const email = address.trim().toLowerCase();
  const db = await getDb();
  await db.delete(signUps).where(lt(signUps.expiresAt, new Date()));
  const [taken] = await db.select({ id: users.id }).from(users).where(eq(sql`lower(${users.email})`, email));
  if (taken) return null;
  const token = newToken();
  await db.insert(signUps).values({ tokenHash: hashToken(token), email, expiresAt: new Date(Date.now() + DAY) });
  return token;
}

export async function readSignUp(token: string): Promise<{ email: string } | null> {
  if (!(await canSignUp())) return null;
  const db = await getDb();
  const [row] = await db.select({ email: signUps.email }).from(signUps).where(and(eq(signUps.tokenHash, hashToken(token)), gt(signUps.expiresAt, new Date())));
  return row ?? null;
}

/** Makes the agency and its owner, and signs them in. */
export async function finishSignUp(token: string, input: unknown, from: Visitor = {}): Promise<string> {
  const { agency, name, password, timezone, logo } = parse(signUpInput, input);
  checkNewPassword(password);
  if (!(await readSignUp(token))) throw new NotFoundError();
  const passwordHash = await hashPassword(password);
  const db = await getDb();
  return db.transaction(async (tx) => {
    // Deleting first means a link makes one agency, even if it's opened twice at the same moment.
    const [used] = await tx.delete(signUps).where(eq(signUps.tokenHash, hashToken(token))).returning({ email: signUps.email });
    if (!used) throw new NotFoundError();
    await refuseIfTaken(tx, used.email); // Someone may have invited them meanwhile.
    const owner = await addAgency(tx, { name: agency, owner: name, email: used.email, timezone, passwordHash, logo });
    await tx.delete(signUps).where(eq(signUps.email, used.email));
    return startSession(tx, owner, from.device);
  });
}
