import type { NextRequest } from "next/server";
import { quickFind } from "@/server/search";
import { currentViewer } from "@/server/session";

/** Tasks and files for the search window, while someone is typing. */
export async function GET(request: NextRequest): Promise<Response> {
  const viewer = await currentViewer();
  if (!viewer) return new Response(null, { status: 401 });
  if (viewer.role === "client") return new Response(null, { status: 404 });
  return Response.json(await quickFind(viewer, request.nextUrl.searchParams.get("q")?.slice(0, 100)), { headers: { "Cache-Control": "no-store" } });
}
