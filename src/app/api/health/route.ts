import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { needsSetting } from "@/lib/hosted";
import { checkStorage } from "@/server/storage";

export const dynamic = "force-dynamic";

/** The host asks this before sending people to a new version. Reasons go to the log, not to the visitor. */
export async function GET(): Promise<Response> {
  try {
    needsSetting("APP_URL");
    await checkStorage();
    await (await getDb()).execute(sql`select 1`); // Opening it isn't enough: on Vercel nothing connects until the first question.
    return Response.json({ ok: true });
  } catch (error) {
    console.error(error);
    return Response.json({ ok: false }, { status: 503 });
  }
}
