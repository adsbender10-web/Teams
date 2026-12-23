import { getDb } from "@/db";
import { needsSetting } from "@/lib/hosted";
import { checkStorage } from "@/server/storage";

export const dynamic = "force-dynamic";

/** The host asks this before sending people to a new version. Reasons go to the log, not to the visitor. */
export async function GET(): Promise<Response> {
  try {
    needsSetting("APP_URL");
    await checkStorage();
    await getDb();
    return Response.json({ ok: true });
  } catch (error) {
    console.error(error);
    return Response.json({ ok: false }, { status: 503 });
  }
}
