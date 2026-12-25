import "server-only";
import { and, asc, count, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { comments, documents, users, versions } from "@/db/schema";
import type { Viewer } from "./accounts";
import { record } from "./activity";
import { open, ownerOnly } from "./access";
import { NotFoundError, UserError } from "./errors";
import { parse, text } from "./input";
import { MAX_FILE_BYTES } from "@/lib/labels";
import { notify, tellClient } from "./notices";
import { discard, finished, reserve, warnIfNearlyFull } from "./room";
import { type Part, receive, removeFile, sizeOf, tooLarge } from "./storage";

/** Clients see the agency's name instead of which team member did something. */
const shownAs = (viewer: Viewer, person: { id: string; name: string; role: string }) =>
  viewer.role !== "client" ? person.name : person.id === viewer.id ? "You" : person.role === "member" ? viewer.orgName : person.name;

/** The name a client reads in an email about this person. */
const nameForClient = (viewer: Viewer) => viewer.role === "owner" ? viewer.name : viewer.orgName;

const who = { id: users.id, name: users.name, role: users.role };

export async function listDocuments(viewer: Viewer, workspaceId: string) {
  await open(viewer, workspaceId, "documents");
  const db = await getDb();
  const docs = await db.select().from(documents).where(eq(documents.workspaceId, workspaceId));
  if (!docs.length) return [];
  const ids = docs.map((d) => d.id);
  const [all, talk] = await Promise.all([
    db.select({ documentId: versions.documentId, number: versions.number, size: versions.size, createdAt: versions.createdAt, who })
      .from(versions).innerJoin(users, eq(users.id, versions.uploadedBy)).where(inArray(versions.documentId, ids)).orderBy(desc(versions.number)),
    db.select({ documentId: comments.documentId, n: count() }).from(comments).where(inArray(comments.documentId, ids)).groupBy(comments.documentId),
  ]);
  return docs.flatMap((d) => {
    const latest = all.find((v) => v.documentId === d.id);
    return latest ? [{
      id: d.id, name: d.name, version: latest.number, size: latest.size, changedAt: latest.createdAt, by: shownAs(viewer, latest.who),
      mine: latest.who.id === viewer.id, comments: talk.find((t) => t.documentId === d.id)?.n ?? 0,
    }] : [];
  }).sort((a, b) => b.changedAt.getTime() - a.changedAt.getTime());
}

async function find(viewer: Viewer, documentId: string) {
  if (!z.uuid().safeParse(documentId).success) throw new NotFoundError();
  const db = await getDb();
  const [doc] = await db.select().from(documents).where(eq(documents.id, documentId));
  if (!doc) throw new NotFoundError();
  const access = await open(viewer, doc.workspaceId, "documents");
  return { doc, access };
}

export async function getDocument(viewer: Viewer, workspaceId: string, documentId: string) {
  const { doc } = await find(viewer, documentId);
  if (doc.workspaceId !== workspaceId) throw new NotFoundError();
  const db = await getDb();
  const [all, talk] = await Promise.all([
    db.select({ id: versions.id, number: versions.number, size: versions.size, createdAt: versions.createdAt, who })
      .from(versions).innerJoin(users, eq(users.id, versions.uploadedBy)).where(eq(versions.documentId, documentId)).orderBy(desc(versions.number)),
    db.select({ id: comments.id, body: comments.body, createdAt: comments.createdAt, who })
      .from(comments).innerJoin(users, eq(users.id, comments.authorId)).where(eq(comments.documentId, documentId)).orderBy(asc(comments.createdAt)),
  ]);
  return {
    id: doc.id, name: doc.name, canDelete: viewer.role === "owner",
    versions: all.map(({ who: by, ...v }) => ({ ...v, by: shownAs(viewer, by) })),
    talk: talk.map(({ who: by, ...c }) => ({ ...c, author: shownAs(viewer, by) })),
  };
}
export type FullDocument = Awaited<ReturnType<typeof getDocument>>;

function cleanName(raw: string): string {
  // eslint-disable-next-line no-control-regex
  const name = raw.replace(/^.*[\\/]/, "").replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, 180);
  if (!name) throw new UserError("That file has no name. Rename it, then try again.");
  return name;
}

/** `whole` is the size of the complete file, as the browser says. */
type Incoming = { name: string; body: ReadableStream<Uint8Array>; documentId?: string; part?: Part; whole?: number };

async function mayAdd(viewer: Viewer, workspaceId: string, documentId?: string) {
  const { workspace } = await open(viewer, workspaceId, "documents");
  if (documentId && (await find(viewer, documentId)).doc.workspaceId !== workspaceId) throw new NotFoundError();
  return workspace;
}

/** Stores a file, or a part of one, once there is room for it. */
async function store(viewer: Viewer, workspaceId: string, file: Incoming): Promise<string> {
  const { key, index, bytes, save } = await receive(file.body, file.part);
  await reserve(viewer, { workspaceId, key, index, bytes, whole: file.whole });
  try {
    await save();
  } catch (error) {
    await discard(key);
    throw error;
  }
  return key;
}

/** Keeps every part of a big file but the last, which goes to `upload`. */
export async function uploadPart(viewer: Viewer, workspaceId: string, file: Incoming & { part: Part }): Promise<string> {
  await mayAdd(viewer, workspaceId, file.documentId);
  return store(viewer, workspaceId, file);
}

/** Adds a new document, or a new version when `documentId` is given. Older versions are kept. */
export async function upload(viewer: Viewer, workspaceId: string, file: Incoming): Promise<string> {
  const workspace = await mayAdd(viewer, workspaceId, file.documentId);
  const fileName = cleanName(file.name);
  const key = await store(viewer, workspaceId, file);
  let id: string;
  let size: number | null;
  try {
    size = await sizeOf(key);
    if (size === null) throw new UserError("Part of that file didn’t arrive. Try again.");
    if (size > MAX_FILE_BYTES) throw tooLarge();
    if (!size) throw new UserError("That file is empty.");
    const db = await getDb();
    const bytes = size;
    id = await db.transaction(async (tx) => {
      await finished(tx, key);
      let documentId = file.documentId;
      let number = 1;
      let name = fileName;
      if (documentId) {
        // Lock the document so two uploads at once get different version numbers.
        const [locked] = await tx.select({ id: documents.id, name: documents.name }).from(documents).where(eq(documents.id, documentId)).for("update");
        if (!locked) throw new NotFoundError();
        const [last] = await tx.select({ number: versions.number }).from(versions).where(eq(versions.documentId, documentId)).orderBy(desc(versions.number)).limit(1);
        number = (last?.number ?? 0) + 1;
        name = locked.name;
      } else {
        const [doc] = await tx.insert(documents).values({ workspaceId, name: fileName }).returning();
        documentId = doc!.id;
      }
      await tx.insert(versions).values({ documentId, number, storageKey: key, fileName, size: bytes, uploadedBy: viewer.id });
      await record(tx, viewer, workspaceId, number > 1 ? "file.version" : "file.added", { subject: name, detail: number > 1 ? `Version ${number}` : null, itemId: documentId });
      return documentId;
    });
  } catch (error) {
    await discard(key);
    throw error;
  }
  const name = viewer.role === "client" ? workspace.name : viewer.name;
  await notify(viewer, {
    workspaceId, section: "documents", title: file.documentId ? `${name} added a new version` : `${name} uploaded a file`,
    detail: fileName, href: `/w/${workspaceId}/documents?file=${id}`,
  }, "everyone");
  await tellClient(viewer, { workspaceId, section: "documents", title: `${nameForClient(viewer)} ${file.documentId ? "added a new version" : "shared a file"}`, detail: fileName, href: `/home/documents?file=${id}` });
  await warnIfNearlyFull(viewer, workspace, size);
  return id;
}

export async function findVersion(viewer: Viewer, versionId: string) {
  if (!z.uuid().safeParse(versionId).success) throw new NotFoundError();
  const db = await getDb();
  const [version] = await db.select().from(versions).where(eq(versions.id, versionId));
  if (!version) throw new NotFoundError();
  await find(viewer, version.documentId);
  return { key: version.storageKey, name: version.fileName, size: version.size };
}

export async function commentOnDocument(viewer: Viewer, documentId: string, value: unknown): Promise<void> {
  const { doc, access } = await find(viewer, documentId);
  const body = parse(text("a comment"), value);
  const db = await getDb();
  await db.insert(comments).values({ documentId, authorId: viewer.id, body });
  await record(db, viewer, doc.workspaceId, "file.commented", { subject: doc.name, itemId: documentId });
  const name = viewer.role === "client" ? access.workspace.name : viewer.name;
  await notify(viewer, { workspaceId: doc.workspaceId, section: "documents", title: `${name} commented on ${doc.name}`, detail: body.slice(0, 200), href: `/w/${doc.workspaceId}/documents?file=${documentId}` }, "everyone");
  await tellClient(viewer, { workspaceId: doc.workspaceId, section: "documents", title: `${nameForClient(viewer)} commented on ${doc.name}`, detail: body.slice(0, 200), href: `/home/documents?file=${documentId}` });
}

export async function deleteDocument(viewer: Viewer, documentId: string): Promise<void> {
  ownerOnly(viewer);
  const { doc } = await find(viewer, documentId);
  const db = await getDb();
  const files = await db.select({ key: versions.storageKey }).from(versions).where(and(eq(versions.documentId, doc.id)));
  await db.transaction(async (tx) => {
    await tx.delete(documents).where(eq(documents.id, doc.id));
    await record(tx, viewer, doc.workspaceId, "file.deleted", { subject: doc.name });
  });
  await Promise.all(files.map((f) => removeFile(f.key)));
}
