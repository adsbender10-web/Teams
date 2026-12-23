/** True on the real website, false on someone's own computer. */
export const isHosted = () => process.env.NODE_ENV === "production" && !process.env.APP_URL?.startsWith("http://localhost");

/** Vercel tells the app its own address, so there APP_URL is only for a domain of your own. */
const siteUrl = () => process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL && `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`);

/** Where people reach the app, for links in emails. */
export const appUrl = () => (siteUrl() || "http://localhost:3000").replace(/\/$/, "");

/** Supabase and Neon each name it their own way. "direct" skips their connection sharing, for changes to the tables. */
export function databaseUrl(kind: "shared" | "direct" = "shared"): string | undefined {
  const env = process.env;
  const direct = env.DATABASE_URL_UNPOOLED || env.POSTGRES_URL_NON_POOLING;
  const found = ((kind === "direct" && direct) || env.DATABASE_URL || env.POSTGRES_URL)?.trim();
  if (!found || !URL.canParse(found)) return found || undefined;
  const url = new URL(found);
  url.searchParams.delete("supa"); // A note for Supabase's own tools, which Postgres doesn't know.
  if (/\.supabase\.(com|co)$/.test(url.hostname)) {
    if (!url.searchParams.has("sslmode")) url.searchParams.set("sslmode", "require"); // It also accepts unprotected connections, so insist.
    if (kind === "direct" && url.port === "6543") url.port = "5432"; // Same address, without the sharing.
  }
  return url.toString();
}

/** Hosts wipe their own disk at every update, so refuse to run rather than lose what people saved. */
export function needsSetting(name: "DATABASE_URL" | "FILES_DIR" | "APP_URL"): void {
  if (isHosted() && !(name === "APP_URL" ? siteUrl() : name === "DATABASE_URL" ? databaseUrl() : process.env[name])) throw new Error(`Set ${name} before running the website. See "Put it online" in README.md.`);
}

/** Where to go after signing in. Only a page of this app, so a crafted link can't send anyone elsewhere. */
export function samePlace(to: string | undefined): string {
  if (!to?.startsWith("/")) return "/";
  try {
    const url = new URL(to, "http://here.invalid");
    return url.host === "here.invalid" ? url.pathname + url.search : "/";
  } catch {
    return "/";
  }
}
