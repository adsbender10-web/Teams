/** True on the real website, false on someone's own computer. */
export const isHosted = () => process.env.NODE_ENV === "production" && !process.env.APP_URL?.startsWith("http://localhost");

/** Vercel tells the app its own address, so there APP_URL is only for a domain of your own. */
const siteUrl = () => process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL && `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`);

/** Where people reach the app, for links in emails. */
export const appUrl = () => (siteUrl() || "http://localhost:3000").replace(/\/$/, "");

/** Set while the website moves to another database, and used instead of the old one from then on. */
export const movingTo = () => process.env.MOVE_TO_DATABASE_URL?.trim() || undefined;

/** Where `vercel.json` runs the website, in Supabase's words. A database anywhere else makes every page slow. */
const REGION = "ap-south-1";

/** What is wrong with the address to move to, in words for whoever pasted it. */
export function problemWithMove(): string | null {
  const to = movingTo();
  if (!to) return null;
  if (/YOUR-PASSWORD/i.test(to)) return "Put the database password in place of [YOUR-PASSWORD].";
  if (!URL.canParse(to) || !/^postgres(ql)?:$/.test(new URL(to).protocol) || /%(?![0-9a-f]{2})/i.test(to)) return "It has to be the whole address, starting with postgresql://. A password with characters such as @, #, % or / breaks it: reset it to one with only letters and digits.";
  if (/^db\..*\.supabase\.co$/.test(new URL(to).hostname)) return "That’s the direct address, which Vercel can’t reach. Copy the Transaction pooler address.";
  const region = /^aws-\d+-(.+)\.pooler\.supabase\.com$/.exec(new URL(to).hostname)?.[1];
  if (region && region !== REGION) return `That database is in ${region}, but the website runs in Mumbai (${REGION}). Copy the address of a project in Mumbai.`;
  const old = databaseUrl("direct", "old");
  if (!old || !URL.canParse(old)) return "DATABASE_URL has to keep the old database’s address, because the data comes from there.";
  const place = (url: URL) => `${url.username}@${url.hostname}${url.pathname}`;
  return place(new URL(old)) === place(new URL(to)) ? "That’s the address of the database in use now. Copy it from the new project." : null;
}

/** Supabase and Neon each name it their own way. "direct" skips their connection sharing, for changes to the tables. */
export function databaseUrl(kind: "shared" | "direct" = "shared", which: "current" | "old" = "current"): string | undefined {
  const env = process.env;
  const direct = env.DATABASE_URL_UNPOOLED || env.POSTGRES_URL_NON_POOLING;
  const found = (which === "current" && movingTo()) || ((kind === "direct" && direct) || env.DATABASE_URL || env.POSTGRES_URL)?.trim();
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
