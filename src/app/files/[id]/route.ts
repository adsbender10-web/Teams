import { pictureType } from "@/lib/files";
import { findVersion } from "@/server/documents";
import { NotFoundError } from "@/server/errors";
import { currentViewer } from "@/server/session";
import { readFile } from "@/server/storage";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const viewer = await currentViewer();
  if (!viewer) return new Response(null, { status: 302, headers: { location: "/sign-in" } }); // Relative: behind a host, request.url is an internal address.
  try {
    const file = await findVersion(viewer, (await params).id);
    const picture = new URL(request.url).searchParams.has("view") ? pictureType(file.name) : undefined;
    return new Response(await readFile(file.key), {
      headers: {
        "content-type": picture ?? "application/octet-stream",
        "content-length": String(file.size),
        "content-disposition": `${picture ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`,
        "content-security-policy": "default-src 'none'; sandbox",
        "x-content-type-options": "nosniff",
        "cache-control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof NotFoundError) return new Response("Not found", { status: 404 });
    throw error;
  }
}
