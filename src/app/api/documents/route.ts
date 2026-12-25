import { revalidatePath } from "next/cache";
import { MAX_FILE_BYTES } from "@/lib/labels";
import { upload, uploadPart } from "@/server/documents";
import { NotFoundError, UserError } from "@/server/errors";
import { currentViewer } from "@/server/session";
import { tooLarge } from "@/server/storage";

const refuse = (error: string, status: number) => Response.json({ error }, { status });

/** The file, or one part of a big one, is the request body itself. */
export async function POST(request: Request): Promise<Response> {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== host) return refuse("This has to come from the app itself.", 403);

  const viewer = await currentViewer();
  if (!viewer) return refuse("You’ve been signed out. Sign in, then try again.", 401);

  const query = new URL(request.url).searchParams;
  try {
    if (Number(request.headers.get("content-length")) > MAX_FILE_BYTES) throw tooLarge();
    if (!request.body) throw new UserError("That file is empty.");
    let name = "";
    try { name = decodeURIComponent(request.headers.get("x-file-name") ?? ""); } catch { /* handled as a missing name */ }
    const count = Number(query.get("parts") ?? 1);
    const part = { index: Number(query.get("part") ?? 0), count, key: query.get("key") ?? undefined };
    const workspace = query.get("workspace") ?? "";
    const file = { name, body: request.body, documentId: query.get("document") ?? undefined, part, whole: Number(query.get("size")) || 0 };
    if (part.index < count - 1) return Response.json({ key: await uploadPart(viewer, workspace, file) });
    const id = await upload(viewer, workspace, file);
    revalidatePath("/", "layout");
    return Response.json({ id }, { status: 201 });
  } catch (error) {
    if (error instanceof UserError) return refuse(error.message, 400);
    if (error instanceof NotFoundError) return refuse("You can’t add files here any more.", 404);
    console.error(error);
    return refuse("It didn’t upload. Try again.", 500);
  }
}
