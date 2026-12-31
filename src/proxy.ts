import { NextResponse, type NextRequest } from "next/server";

/**
 * Only scripts that this server sent with this very page may run, and pages may only talk back to this server.
 * It matters most for the vault: a script slipped in from elsewhere could read secrets once they are open.
 */
export function proxy(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const dev = process.env.NODE_ENV === "development";
  const policy = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "worker-src 'self'", // The one in public/sw.js, which shows notifications.
    "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
  ].join("; ");
  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", policy); // Next.js reads the code from here and adds it to its own scripts.
  headers.set("x-page", request.nextUrl.pathname + request.nextUrl.search); // So signing in can lead back here.
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

// Downloads and logos set a stricter policy of their own.
export const config = { matcher: "/((?!files/|logo/|_next/static|_next/image).*)" };
