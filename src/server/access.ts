import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { clientLogins, members, workspaces } from "@/db/schema";
import { SECTIONS, type Section } from "@/lib/labels";
import type { Viewer } from "./accounts";
import { NotFoundError } from "./errors";

export type Workspace = typeof workspaces.$inferSelect;
export type Access = { workspace: Workspace; can: Record<Section, boolean> };

const allow = (...sections: Section[]) =>
  Object.fromEntries(SECTIONS.map((s) => [s, sections.includes(s)])) as Record<Section, boolean>;

/**
 * The only place that decides who sees what.
 *  - The owner sees everything in their own agency.
 *  - A team member sees the sections switched on for them, in workspaces they were added to.
 *  - A client sees their own workspace, and never tasks. There is no switch for that.
 *  - A lead, who isn't a client yet, sees none of it. Quotations and invoices have their own rules, in billing.ts.
 */
export async function accessTo(viewer: Viewer, workspaceId: string): Promise<Access | null> {
  if (!/^[0-9a-f-]{36}$/i.test(workspaceId)) return null;
  const db = await getDb();
  const [workspace] = await db.select().from(workspaces)
    .where(and(eq(workspaces.id, workspaceId), eq(workspaces.orgId, viewer.orgId), isNull(workspaces.archivedAt)));
  if (!workspace) return null;

  if (viewer.role === "owner") return { workspace, can: allow(...SECTIONS) };

  if (viewer.role === "client") {
    const [login] = await db.select().from(clientLogins)
      .where(and(eq(clientLogins.workspaceId, workspaceId), eq(clientLogins.userId, viewer.id)));
    return login ? { workspace, can: workspace.lead ? allow() : allow("documents", "details", "vault") } : null;
  }

  const [member] = await db.select().from(members)
    .where(and(eq(members.workspaceId, workspaceId), eq(members.userId, viewer.id)));
  return member ? { workspace, can: allow(...SECTIONS.filter((s) => member[s])) } : null;
}

/** Use before touching anything inside a workspace. */
export async function open(viewer: Viewer, workspaceId: string, section?: Section): Promise<Access> {
  const access = await accessTo(viewer, workspaceId);
  if (!access || (section && !access.can[section])) throw new NotFoundError();
  return access;
}

export function ownerOnly(viewer: Viewer): void {
  if (viewer.role !== "owner") throw new NotFoundError();
}
