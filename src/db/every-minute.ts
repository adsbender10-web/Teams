type Run = (words: string, values?: unknown[]) => Promise<{ rows: unknown[] }>;

/**
 * Vercel's free plan runs scheduled work once a day, but Supabase can call the website every minute, for free.
 * So shifts close and emails leave on time, even while nobody has the app open.
 * Other databases don't offer it. Then nothing changes, and the once-a-day schedule in vercel.json is what's left.
 */
export async function everyMinute(run: Run, site: string): Promise<boolean> {
  const { rows } = await run("select name from pg_available_extensions where name in ('pg_cron', 'pg_net')");
  if (rows.length < 2 || !site.startsWith("https://")) return false;
  try {
    await run("create extension if not exists pg_cron with schema pg_catalog");
    await run("create extension if not exists pg_net with schema extensions");
    const address = `${site}/api/tick`.replace(/'/g, "''");
    // The same name replaces the earlier job, so a new address takes over from the old one.
    await run("select cron.schedule($1, $2, $3)", ["7dot-tick", "* * * * *", `select net.http_get(url := '${address}', timeout_milliseconds := 30000)`]);
    await run("select cron.schedule($1, $2, $3)", ["7dot-tidy", "20 3 * * *", "delete from cron.job_run_details where end_time < now() - interval '2 days'"]);
    console.log("Supabase calls the website every minute.");
    return true;
  } catch (error) {
    // Worth knowing, but no reason to hold back a new version.
    console.warn("Supabase couldn’t be set to call the website every minute:", error instanceof Error ? error.message : error);
    return false;
  }
}
