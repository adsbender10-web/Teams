import { revalidatePath } from "next/cache";
import { MAX_FILE_BYTES } from "@/lib/labels";
import { upload } from "@/server/documents";
import { NotFoundError, UserError } from "@/server/errors";
import { currentViewer } from "@/server/session";
import { tooLarge } from "@/server/storage";

const refuse = (error: string, status: number) => Response.json({ error }, { status });

/** The file is the request body itself, so it can go straight to storage without filling memory. */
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
    const id = await upload(viewer, query.get("workspace") ?? "", { name, body: request.body, documentId: query.get("document") ?? undefined });
    revalidatePath("/", "layout");
    return Response.json({ id }, { status: 201 });
  } catch (error) {
    if (error instanceof UserError) return refuse(error.message, 400);
    if (error instanceof NotFoundError) return refuse("You can’t add files here any more.", 404);
    console.error(error);
    return refuse("It didn’t upload. Try again.", 500);
  }
}
