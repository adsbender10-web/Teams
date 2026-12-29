import { sql } from "drizzle-orm";
import { copyDatabase, restoreDatabase } from "@/server/backup";
import type { Db } from "./index";
import { organisations } from "./schema";

/** Said out loud each time, because the frozen database refuses to write by default. */
const WRITE = { accessMode: "read write" } as const;

const others = sql`from pg_stat_activity where usename = current_user and datname = current_database() and pid <> pg_backend_pid()`;
/** Settings only count for new connections, so the open ones are closed. Whatever they were saving fails and says so, instead of getting lost. */
async function closeOthers(db: Db): Promise<void> {
  const { rows } = await db.execute<{ pid: number }>(sql`select pid ${others}`);
  await db.execute(sql`select pg_terminate_backend(pid) ${others}`);
  for (let i = 0; i < 50 && rows.length; i++) {
    const left = (await db.execute<{ pid: number }>(sql`select pid ${others}`)).rows;
    if (!left.some((l) => rows.some((r) => r.pid === l.pid))) return;
    await new Promise((done) => setTimeout(done, 100));
  }
  if (rows.length) throw new Error("The old database still has work going on. Nothing was moved. Try again in a moment.");
}

/** From here on the app can read but not save. */
async function freeze(db: Db): Promise<void> {
  await db.transaction((tx) => tx.execute(sql`do $$ begin execute format('alter role current_user in database %I set default_transaction_read_only = on', current_database()); end $$`), WRITE);
  await closeOthers(db);
}

export async function isFrozen(db: Db): Promise<boolean> {
  const { rows } = await db.execute(sql`
    select 1 from pg_db_role_setting s join pg_roles r on r.oid = s.setrole join pg_database d on d.oid = s.setdatabase
    where r.rolname = current_user and d.datname = current_database() and 'default_transaction_read_only=on' = any(s.setconfig)`);
  return rows.length > 0;
}

/** Lets the app save again, for a move that failed or was taken back. */
export async function thaw(db: Db): Promise<void> {
  if (!(await isFrozen(db))) return;
  await db.transaction((tx) => tx.execute(sql`do $$ begin execute format('alter role current_user in database %I reset default_transaction_read_only', current_database()); end $$`), WRITE);
  await closeOthers(db);
}

/** The old database would go on calling the website every minute. */
async function stopCalling(db: Db): Promise<void> {
  await db.transaction(async (tx) => {
    if (!(await tx.execute(sql`select 1 where to_regclass('cron.job') is not null`)).rows.length) return;
    await tx.execute(sql`select cron.unschedule(jobname) from cron.job where jobname in ('7dot-tick', '7dot-tidy')`);
  }, WRITE);
}

/**
 * Takes everything from one database to another that has the same tables and nothing in them.
 * The old one can only be read from then on, so nobody saves something there that the new one never sees. If anything fails, it goes on as before.
 */
export async function moveDatabase(from: Db, to: Db): Promise<"moved" | "already there"> {
  if (await to.$count(organisations)) return "already there";
  if (!(await from.$count(organisations))) throw new Error("The old database has no agency in it, so there is nothing to move.");
  try {
    await freeze(from);
    await restoreDatabase(await copyDatabase(new Date(), from), to);
  } catch (error) {
    await thaw(from);
    throw error;
  }
  // The data is safe by now, so this must not undo anything.
  await stopCalling(from).catch((error: unknown) => console.warn("The old database still calls the website every minute:", error instanceof Error ? error.message : error));
  return "moved";
}
