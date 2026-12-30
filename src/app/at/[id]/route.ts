import { brandOf } from "@/server/brand";
import { forgetAgency, rememberAgency } from "@/server/session";

/** An agency's own link to the sign-in page, which then carries its name and logo. "/at/other" goes back to the plain one. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  if (await brandOf(id)) await rememberAgency(id);
  else await forgetAgency();
  return new Response(null, { status: 302, headers: { location: "/sign-in", "cache-control": "no-store" } }); // Relative: behind a host, request.url is an internal address.
}
