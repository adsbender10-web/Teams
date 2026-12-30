import { readLogo } from "@/server/brand";

/** Open to anyone: it's on the sign-in page and in emails, where nobody has signed in. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const logo = await readLogo((await params).id);
  if (!logo) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  // An old email asks for an older logo and gets today's, so that answer mustn't be kept for long.
  const current = new URL(request.url).searchParams.get("v") === logo.version;
  return new Response(logo.png, {
    headers: {
      "content-type": "image/png",
      "content-length": String(logo.png.length),
      "content-security-policy": "default-src 'none'; sandbox",
      "x-content-type-options": "nosniff",
      "cache-control": current ? "public, max-age=31536000, immutable" : "public, max-age=300",
    },
  });
}
