import "server-only";
import { and, asc, desc, eq, exists, ilike, inArray, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { getDb } from "@/db";
import { documents, requirements, tasks, versions, workspaces } from "@/db/schema";
import type { Section } from "@/lib/labels";
import { wordsIn } from "@/lib/search";
import type { Viewer } from "./accounts";
import { NotFoundError } from "./errors";
import { listWorkspaces } from "./workspaces";

/** Shown in each group. More than this means the search needs another word. */
export const MOST_FOUND = 20;

const has = (text: SQLWrapper, word: string) => ilike(sql`${text}`, `%${word.replace(/[\\%_]/g, "\\$&")}%`);
const joined = (...parts: SQLWrapper[]) => sql`concat_ws(' ', ${sql.join(parts, sql`, `)})`;

/** Every word must be in the thing or its client's name, and at least one in the thing itself. So "ralvon login" works, and "ralvon" doesn't list everything of theirs. */
const found = (words: string[], inIt: (word: string) => SQL | undefined): SQL | undefined =>
  and(...words.map((w) => or(inIt(w), has(workspaces.name, w))), or(...words.map(inIt)));

function group<T>(rows: T[]) {
  return { items: rows.slice(0, MOST_FOUND), more: rows.length > MOST_FOUND };
}

/**
 * Finds clients, tasks, files and requests for the team. Each is only looked for in workspaces where this person can open that section,
 * so a search never shows, or hints at, anything their pages don't. The vault is left out: its names are sealed, even from this server.
 */
export async function search(viewer: Viewer, typed: string | undefined) {
  if (viewer.role === "client") throw new NotFoundError();
  const words = wordsIn(typed);
  if (!words.length) return null;
  const mine = await listWorkspaces(viewer);
  const where = (section: Section) => mine.filter((w) => w.can[section]).map((w) => w.id);
  const db = await getDb();
  const client = { workspaceId: workspaces.id, client: workspaces.name, colour: workspaces.colour };
  const limit = MOST_FOUND + 1;

  const everyWord = (text: SQL) => and(...words.map((w) => has(text, w)));
  const [clients, foundTasks, files, requests] = await Promise.all([
    db.select({ ...client, project: workspaces.project, contactName: workspaces.contactName, contactEmail: workspaces.contactEmail }).from(workspaces)
      .where(or(
        and(inArray(workspaces.id, mine.map((w) => w.id)), everyWord(joined(workspaces.name, workspaces.project))),
        // Contact details belong to the Details section.
        and(inArray(workspaces.id, where("details")), everyWord(joined(workspaces.name, workspaces.project, workspaces.contactName, workspaces.contactEmail))),
      )).orderBy(asc(workspaces.name)).limit(limit),
    db.select({ ...client, id: tasks.id, title: tasks.title, description: tasks.description, status: tasks.status, priority: tasks.priority, dueOn: tasks.dueOn })
      .from(tasks).innerJoin(workspaces, eq(workspaces.id, tasks.workspaceId))
      .where(and(inArray(tasks.workspaceId, where("tasks")), found(words, (w) => has(joined(tasks.title, tasks.description), w))))
      .orderBy(sql`${tasks.status} = 'done'`, asc(tasks.dueOn), desc(tasks.createdAt)).limit(limit),
    db.select({ ...client, id: documents.id, name: documents.name }).from(documents).innerJoin(workspaces, eq(workspaces.id, documents.workspaceId))
      .where(and(inArray(documents.workspaceId, where("documents")), found(words, (w) => or(
        has(documents.name, w),
        exists(db.select({ one: sql`1` }).from(versions).where(and(eq(versions.documentId, documents.id), has(versions.fileName, w)))),
      )))).orderBy(desc(documents.createdAt)).limit(limit),
    db.select({ ...client, id: requirements.id, body: requirements.body }).from(requirements).innerJoin(workspaces, eq(workspaces.id, requirements.workspaceId))
      .where(and(inArray(requirements.workspaceId, where("details")), found(words, (w) => has(requirements.body, w))))
      .orderBy(desc(requirements.createdAt)).limit(limit),
  ]);
  const details = new Set(where("details"));
  const shown = clients.map(({ contactName, contactEmail, ...c }) => ({ ...c, contact: details.has(c.workspaceId) ? [contactName, contactEmail].filter(Boolean).join(", ") || null : null }));
  return { words, clients: group(shown), tasks: group(foundTasks), files: group(files), requests: group(requests) };
}

export type Hit = { kind: "task" | "file"; href: string; title: string; client: string };

/** The first few tasks and files, by the same rules as the search page. */
export async function quickFind(viewer: Viewer, typed: string | undefined): Promise<Hit[]> {
  const all = await search(viewer, typed);
  if (!all) return [];
  return [
    ...all.tasks.items.slice(0, 6).map((t): Hit => ({ kind: "task", href: `/w/${t.workspaceId}/tasks?task=${t.id}`, title: t.title, client: t.client })),
    ...all.files.items.slice(0, 4).map((f): Hit => ({ kind: "file", href: `/w/${f.workspaceId}/documents?file=${f.id}`, title: f.name, client: f.client })),
  ];
}
