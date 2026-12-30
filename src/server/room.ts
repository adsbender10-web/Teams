import "server-only";
import { and, eq, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { type Db, getDb, type Tx } from "@/db";
import { documents, notices, organisations, uploads, users, versions, workspaces } from "@/db/schema";
import { fileSize, LIMITS_MB, MAX_FILE_BYTES, MB, NEARLY_FULL } from "@/lib/labels";
import { open, ownerOnly, type Workspace } from "./access";
import type { Viewer } from "./accounts";
import { record } from "./activity";
import { NotFoundError, UserError } from "./errors";
import { parse } from "./input";
import { forgetForClient, notify } from "./notices";
import { ownerName } from "./people";
import { inBlobStore, removeFile, tooLarge } from "./storage";

/** Vercel's free plan has 1 GB, and shuts away every file for 30 days once that is passed. So stop well before. */
const FREE_BLOB_MB = 900;

/** What all files together may take, or null for no limit. FILES_LIMIT_MB changes it, and 0 switches it off. */
export function totalLimit(): number | null {
  const set = process.env.FILES_LIMIT_MB?.trim();
  if (set && Number(set) >= 0) return Number(set) * MB || null;
  return inBlobStore() ? FREE_BLOB_MB * MB : null;
}

/** Counts every version, and what is still arriving. Without a workspace or agency: everything stored. Archived clients count too.
 * One query, because an upload that finishes between two would be in neither. */
async function used(db: Db | Tx, of: { workspaceId?: string; orgId?: string } = {}): Promise<number> {
  const mine = and(of.workspaceId ? eq(workspaces.id, of.workspaceId) : undefined, of.orgId ? eq(workspaces.orgId, of.orgId) : undefined);
  const arriving = db.select({ n: sql`coalesce(sum(${uploads.size}), 0)` }).from(uploads).innerJoin(workspaces, eq(workspaces.id, uploads.workspaceId)).where(mine);
  const [all] = await db.select({ n: sql<number>`coalesce(sum(${versions.size}), 0) + (${arriving})`.mapWith(Number) })
    .from(versions).innerJoin(documents, eq(documents.id, versions.documentId)).innerJoin(workspaces, eq(workspaces.id, documents.workspaceId)).where(mine);
  return all!.n;
}

/** What one agency's files may take, or null when only the website's own limit counts for it. */
async function agencyLimit(db: Db | Tx, orgId: string): Promise<number | null> {
  const [org] = await db.select({ mb: organisations.storageLimitMb }).from(organisations).where(eq(organisations.id, orgId));
  return org?.mb ? org.mb * MB : null;
}

/** Never more than the whole agency may have, so nobody counts on room that isn't there. */
const limitOf = (workspace: Pick<Workspace, "storageLimitMb">, agency: number | null) => Math.min(workspace.storageLimitMb * MB, agency ?? Infinity);

/** What the Documents page shows. Only the owner sees anything about other clients' files. */
export async function storageOf(viewer: Viewer, workspaceId: string) {
  const { workspace } = await open(viewer, workspaceId, "documents");
  const db = await getDb();
  const agency = await agencyLimit(db, viewer.orgId);
  const total = agency ?? totalLimit();
  return {
    used: await used(db, { workspaceId }), limit: limitOf(workspace, agency), limitMb: workspace.storageLimitMb,
    // An agency with its own limit hears only about its own files. Otherwise it's the one that runs the website.
    everyone: viewer.role === "owner" ? { used: await used(db, agency ? { orgId: viewer.orgId } : {}), limit: total } : null,
    choices: LIMITS_MB.filter((mb) => mb === workspace.storageLimitMb || !total || mb * MB <= total),
  };
}

export async function setStorageLimit(viewer: Viewer, workspaceId: string, value: unknown): Promise<void> {
  ownerOnly(viewer);
  const { workspace } = await open(viewer, workspaceId);
  const storageLimitMb = parse(z.coerce.number().refine((mb) => (LIMITS_MB as readonly number[]).includes(mb), "Choose one of the sizes."), value);
  if (storageLimitMb === workspace.storageLimitMb) return;
  const db = await getDb();
  await db.update(workspaces).set({ storageLimitMb }).where(eq(workspaces.id, workspaceId));
  await record(db, viewer, workspaceId, "storage.set", { detail: fileSize(storageLimitMb * MB) });
  if (await used(db, { workspaceId }) < storageLimitMb * MB * NEARLY_FULL) await forgetForClient(workspaceId, "storage");
}

type Piece = { workspaceId: string; key: string; index: number; bytes: number; whole?: number };

/**
 * Sets room aside before anything is stored, one upload at a time, so files arriving together can't share the last space.
 * `whole` is the size the browser says the file has, only used to refuse a hopeless one early.
 */
export async function reserve(viewer: Viewer, { workspaceId, key, index, bytes, whole = 0 }: Piece): Promise<void> {
  const db = await getDb();
  try {
    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(7307, 1)`);
      const mine = and(eq(uploads.key, key), eq(uploads.userId, viewer.id), eq(uploads.workspaceId, workspaceId));
      const [upload] = index === 0 ? [{ size: 0 }] : await tx.select({ size: uploads.size }).from(uploads).where(mine);
      if (!upload) throw new NotFoundError(); // Never started, already finished, or someone else's.
      if (upload.size + bytes > MAX_FILE_BYTES) throw tooLarge();
      await refuseIfFull(tx, viewer, workspaceId, Math.max(bytes, index === 0 && whole <= MAX_FILE_BYTES ? whole : 0));
      if (index === 0) await tx.insert(uploads).values({ key, workspaceId, userId: viewer.id, size: bytes });
      else await tx.update(uploads).set({ size: upload.size + bytes }).where(mine);
    });
  } catch (error) {
    if (error instanceof UserError) await discard(key); // The parts before this one are no use now.
    throw error;
  }
}

async function refuseIfFull(tx: Tx, viewer: Viewer, workspaceId: string, bytes: number): Promise<void> {
  const [workspace] = await tx.select({ storageLimitMb: workspaces.storageLimitMb }).from(workspaces).where(eq(workspaces.id, workspaceId));
  if (!workspace) throw new NotFoundError();
  const owner = viewer.role === "owner";
  const agency = await agencyLimit(tx, viewer.orgId);
  if (agency && bytes > agency - await used(tx, { orgId: viewer.orgId })) {
    throw new UserError(owner
      ? `All your clients’ files together have reached ${fileSize(agency)}, the most your agency can keep. Delete files you don’t need.`
      : `There’s no room for it right now. Ask ${await ownerName(viewer, tx)} to make some.`);
  }
  const left = limitOf(workspace, null) - await used(tx, { workspaceId });
  if (bytes > left) {
    const room = left > 0 ? `There’s only room for ${fileSize(left)} more.` : "There’s no room left for files here.";
    throw new UserError(`${room} ${owner ? "Raise the limit, or delete files you don’t need." : `Ask ${await ownerName(viewer, tx)} for more room.`}`);
  }
  const total = totalLimit();
  if (total && bytes > total - await used(tx)) {
    if (agency) throw new UserError("This website has no room for more files right now. Try again later.");
    throw new UserError(owner
      ? `All clients’ files together have reached ${fileSize(total)}, the most this website can keep. Delete files you don’t need, or get more storage.`
      : `There’s no room for it right now. Ask ${await ownerName(viewer, tx)} to make some.`);
  }
}

/** The upload became a real file, so it is counted there from now on. */
export async function finished(tx: Tx, key: string): Promise<void> {
  const gone = await tx.delete(uploads).where(eq(uploads.key, key)).returning({ key: uploads.key });
  if (!gone.length) throw new NotFoundError();
}

/** Throws away what arrived of an upload. Does nothing once it is finished, so a real file is never removed. */
export async function discard(key: string): Promise<void> {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const gone = await tx.delete(uploads).where(eq(uploads.key, key)).returning({ key: uploads.key });
    if (gone.length) await removeFile(key); // If this fails, the upload stays listed and is tried again.
  });
}

/** Uploads nobody finished, for example because the page was closed. They take up room until this runs. */
export async function clearUnfinished(now = new Date()): Promise<void> {
  const db = await getDb();
  const old = await db.select({ key: uploads.key }).from(uploads).where(lt(uploads.createdAt, new Date(now.getTime() - 3_600_000))).limit(20);
  for (const { key } of old) await discard(key);
}

/** Tells the owner once, as an upload takes a client, or all of them together, past nine tenths. Whoever runs the website hears when all of it fills up. */
export async function warnIfNearlyFull(viewer: Viewer, workspace: Workspace, added: number): Promise<void> {
  const db = await getDb();
  const passed = (now: number, limit: number | null) => limit !== null && now >= limit * NEARLY_FULL && now - added < limit * NEARLY_FULL;
  const [agency, total] = [await agencyLimit(db, viewer.orgId), totalLimit()];
  const [here, ours, everywhere, limit] = [await used(db, { workspaceId: workspace.id }), agency ? await used(db, { orgId: viewer.orgId }) : 0, await used(db), limitOf(workspace, null)];
  const news = { workspaceId: workspace.id, section: "documents", topic: "storage", href: `/w/${workspace.id}/documents` } as const;
  if (passed(ours, agency)) await notify(viewer, { ...news, title: "Storage for all clients is almost full", detail: `${fileSize(ours)} of ${fileSize(agency!)} used. Once it’s full, nobody can add files.` }, []);
  if (passed(everywhere, total) && agency) {
    const [boss] = await db.select({ id: users.id }).from(users).innerJoin(organisations, eq(organisations.id, users.orgId)).where(and(eq(organisations.runsSite, true), eq(users.role, "owner")));
    if (boss) await db.insert(notices).values({ userId: boss.id, section: "team", topic: "site-storage", href: "/settings", title: "The website’s file storage is almost full", detail: `${fileSize(everywhere)} of ${fileSize(total!)} used by all agencies. Once it’s full, nobody can add files.` });
  } else if (passed(everywhere, total)) await notify(viewer, { ...news, title: "Storage for all clients is almost full", detail: `${fileSize(everywhere)} of ${fileSize(total!)} used. Once it’s full, nobody can add files.` }, []);
  if (passed(here, limit)) await notify(viewer, { ...news, title: `${workspace.name}’s storage is almost full`, detail: `${fileSize(here)} of ${fileSize(limit)} used.` }, []);
}
