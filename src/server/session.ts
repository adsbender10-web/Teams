import "server-only";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { isHosted, samePlace } from "@/lib/hosted";
import type { Section } from "@/lib/labels";
import { SESSION_DAYS, viewerForToken, type Viewer } from "./accounts";
import { accessTo, type Access } from "./access";
import { NotFoundError } from "./errors";

const COOKIE = "session";

export const currentViewer = cache(async (): Promise<Viewer | null> => viewerForToken((await cookies()).get(COOKIE)?.value));
export const sessionToken = async () => (await cookies()).get(COOKIE)?.value;

export async function setSessionCookie(token: string): Promise<void> {
  (await cookies()).set(COOKIE, token, { httpOnly: true, secure: isHosted(), sameSite: "lax", path: "/", maxAge: SESSION_DAYS * 86_400 });
}
export const clearSessionCookie = async () => { (await cookies()).delete(COOKIE); };

async function toSignIn(): Promise<never> {
  const to = samePlace((await headers()).get("x-page") ?? undefined);
  redirect(to === "/" ? "/sign-in" : `/sign-in?to=${encodeURIComponent(to)}`);
}

/** Every page checks for itself. Layouts do not run again when moving between pages, so they cannot be relied on. */
export async function requireTeam(): Promise<Viewer> {
  const viewer = await currentViewer();
  if (!viewer) return toSignIn();
  if (viewer.role === "client") redirect("/home");
  return viewer;
}

export async function requireOwner(): Promise<Viewer> {
  const viewer = await requireTeam();
  if (viewer.role !== "owner") notFound();
  return viewer;
}

export async function requireClient(): Promise<Viewer> {
  const viewer = await currentViewer();
  if (!viewer) return toSignIn();
  if (viewer.role !== "client") redirect("/week");
  return viewer;
}

const cachedAccess = cache(accessTo);

export async function requireSection(viewer: Viewer, workspaceId: string, section?: Section): Promise<Access> {
  const access = await cachedAccess(viewer, workspaceId);
  if (!access || (section && !access.can[section])) notFound();
  return access;
}

/** Shows the normal "not found" page when data is missing or not theirs. */
export async function orNotFound<T>(promise: Promise<T>): Promise<T> {
  try {
    return await promise;
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }
}
