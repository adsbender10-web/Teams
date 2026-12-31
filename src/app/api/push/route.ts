import { NotFoundError, UserError } from "@/server/errors";
import { addDevice, pushKey, removeDevice, sendTestPush } from "@/server/push";
import { currentViewer, sessionToken } from "@/server/session";

/** The switch in Settings talks to this. The sign-in cookie isn't sent along from other websites, so nobody else can. */
async function answer(run: (viewer: NonNullable<Awaited<ReturnType<typeof currentViewer>>>) => Promise<object | void>): Promise<Response> {
  const viewer = await currentViewer();
  if (!viewer) return new Response(null, { status: 401 });
  try {
    return Response.json((await run(viewer)) ?? {}, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof UserError || error instanceof NotFoundError || error instanceof SyntaxError) return Response.json({ error: error instanceof UserError ? error.message : "Switch notifications off and on again." }, { status: 400 });
    throw error;
  }
}
const endpoint = async (request: Request) => String(((await request.json()) as { endpoint?: unknown } | null)?.endpoint ?? "");

export const GET = () => answer(async () => ({ key: await pushKey() }));
export const POST = (request: Request) => answer(async (viewer) => addDevice(viewer, (await sessionToken())!, await request.json()));
export const DELETE = (request: Request) => answer(async (viewer) => removeDevice(viewer, await endpoint(request)));
export const PUT = (request: Request) => answer(async (viewer) => sendTestPush(viewer, await endpoint(request)));
