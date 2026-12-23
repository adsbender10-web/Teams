import { nudge } from "@/server/clockwork";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Called on a schedule (vercel.json). It needs no password: it says nothing and only does what is already due. */
export async function GET(): Promise<Response> {
  await nudge();
  return new Response(null, { status: 204 });
}
