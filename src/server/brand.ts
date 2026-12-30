import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { logos, organisations } from "@/db/schema";
import type { Brand } from "@/lib/brand";
import { ownerOnly } from "./access";
import type { Viewer } from "./accounts";
import { UserError } from "./errors";
import { logoInput, parse } from "./input";

/** An agency's name and logo. Both are public: they're on its sign-in page and in its emails. */

export async function brandOf(orgId: string): Promise<Brand | null> {
  if (!z.uuid().safeParse(orgId).success) return null;
  const db = await getDb();
  const [row] = await db.select({ name: organisations.name, width: logos.width, height: logos.height, light: logos.light, savedAt: logos.savedAt })
    .from(organisations).leftJoin(logos, eq(logos.orgId, organisations.id)).where(and(eq(organisations.id, orgId), isNull(organisations.pausedAt)));
  if (!row) return null;
  // The address changes with the logo, so browsers can keep one for good and still show a new one at once.
  return { name: row.name, logo: row.savedAt ? { src: `/logo/${orgId}?v=${row.savedAt.getTime()}`, width: row.width!, height: row.height!, light: row.light! } : null };
}

export async function readLogo(orgId: string): Promise<{ png: Buffer<ArrayBuffer>; version: string } | null> {
  if (!z.uuid().safeParse(orgId).success) return null;
  const db = await getDb();
  const [row] = await db.select({ png: logos.png, savedAt: logos.savedAt }).from(logos).where(eq(logos.orgId, orgId));
  return row ? { png: Buffer.from(row.png, "base64"), version: String(row.savedAt.getTime()) } : null;
}

export async function saveLogo(viewer: Viewer, input: unknown): Promise<void> {
  ownerOnly(viewer);
  const { logo } = parse(logoInput, input);
  if (!logo) throw new UserError("Choose a picture first.");
  const db = await getDb();
  await db.insert(logos).values({ orgId: viewer.orgId, ...logo }).onConflictDoUpdate({ target: logos.orgId, set: { ...logo, savedAt: new Date() } });
}

export async function removeLogo(viewer: Viewer): Promise<void> {
  ownerOnly(viewer);
  const db = await getDb();
  await db.delete(logos).where(eq(logos.orgId, viewer.orgId));
}
