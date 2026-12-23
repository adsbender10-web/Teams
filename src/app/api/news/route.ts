import { freshNews } from "@/server/notices";
import { currentViewer } from "@/server/session";

export async function GET(): Promise<Response> {
  const viewer = await currentViewer();
  if (!viewer) return new Response(null, { status: 401 });
  return Response.json(viewer.role === "client" ? [] : await freshNews(viewer), { headers: { "Cache-Control": "no-store" } });
}
