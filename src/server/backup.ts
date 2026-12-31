import "server-only";
import { gunzipSync, gzipSync } from "node:zlib";
import { and, desc, eq, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { getDb, type Db, type Tx } from "@/db";
import { backups, organisations, saidOnce } from "@/db/schema";
import { addDays, dayIn } from "@/lib/dates";
import type { Viewer } from "./accounts";
import { forgetOldProblems } from "./problems";
import { siteOnly } from "./site";
import { removeBackups, saveBackup } from "./storage";

/**
 * A copy of the whole database, once a day, kept where the files are kept. Supabase's free plan makes none.
 * Vault items are in it as they are in the database: sealed. The files themselves aren't in it.
 */
export const KEEP_DAYS = 14;
/** A try that broke off, for example because the host stopped it, may start again after this. */
const GIVE_UP_AFTER = 15 * 60_000;
/** Links, sign-ins and work in progress. After a restore people sign in again. */
const LEFT_OUT = ["sessions", "invites", "sign_ups", "sign_in_attempts", "uploads", "emails", "backups", "problems", "push_keys", "push_devices"];

/** The rows stay the text Postgres made of them, so no number or time is rounded on the way. */
type Saved = { version: 1; madeAt: string; tables: { name: string; columns: string[]; rows: string }[] };
const name = (it: string) => sql.identifier(it);

async function tables(tx: Tx): Promise<{ name: string; columns: string[] }[]> {
  const { rows } = await tx.execute<{ name: string; columns: string[] }>(sql`
    select c.relname as name, json_agg(a.attname order by a.attnum) as columns
    from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' group by c.relname order by c.relname`);
  return rows.filter((t) => !LEFT_OUT.includes(t.name));
}

/** Everything as it was at one moment, even if people are working meanwhile. */
export async function copyDatabase(now = new Date(), from?: Db): Promise<Buffer> {
  const db = from ?? await getDb();
  const saved = await db.transaction(async (tx) => {
    const all: Saved = { version: 1, madeAt: now.toISOString(), tables: [] };
    for (const table of await tables(tx)) {
      const { rows } = await tx.execute<{ rows: string }>(sql`select coalesce(json_agg(t), '[]')::text as rows from public.${name(table.name)} t`);
      all.tables.push({ ...table, rows: rows[0]!.rows });
    }
    return all;
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
  return gzipSync(JSON.stringify(saved));
}

/** Makes today's copy unless it's there already. Two servers never both make it. */
export async function makeBackup(now = new Date()): Promise<boolean> {
  const db = await getDb();
  const day = dayIn("UTC", now);
  const mine = await db.insert(backups).values({ day, startedAt: now })
    .onConflictDoUpdate({ target: backups.day, set: { startedAt: now }, setWhere: and(isNull(backups.finishedAt), lt(backups.startedAt, new Date(now.getTime() - GIVE_UP_AFTER))) })
    .returning({ day: backups.day });
  if (!mine.length) return false;
  const bytes = await copyDatabase(now);
  await saveBackup(day, bytes);
  await db.update(backups).set({ finishedAt: new Date(), size: bytes.length }).where(eq(backups.day, day));

  const old = (await db.select({ day: backups.day }).from(backups).where(lt(backups.day, addDays(day, 1 - KEEP_DAYS)))).map((b) => b.day);
  if (old.length) {
    await removeBackups(old);
    await db.delete(backups).where(inArray(backups.day, old));
  }
  await forgetOldProblems(now);
  await db.delete(saidOnce).where(lt(saidOnce.at, new Date(now.getTime() - 30 * 86_400_000)));
  return true;
}

export async function lastBackup(viewer: Viewer) {
  await siteOnly(viewer);
  const db = await getDb();
  const [last] = await db.select({ at: backups.finishedAt, size: backups.size }).from(backups).where(isNotNull(backups.finishedAt)).orderBy(desc(backups.day)).limit(1);
  return last?.at ? { at: last.at, size: last.size } : null;
}

/** Puts a copy into an empty database, all of it or nothing. The tables may be newer than the copy: columns added since get their usual value. */
export async function restoreDatabase(bytes: Uint8Array, into?: Db): Promise<{ madeAt: string; tables: number }> {
  let saved: Saved | undefined;
  try { saved = JSON.parse(gunzipSync(bytes).toString("utf8")) as Saved; } catch { /* Said below. */ }
  if (saved?.version !== 1 || !Array.isArray(saved.tables)) throw new Error("This isn’t a backup of Skylvo, or the file is damaged.");
  const db = into ?? await getDb();
  if (await db.$count(organisations)) throw new Error("This database already has an agency in it, so nothing was changed. Restore into an empty one.");
  await db.transaction(async (tx) => {
    const now = new Map((await tables(tx)).map((t) => [t.name, t.columns]));
    const { rows: links } = await tx.execute<{ from: string; to: string }>(sql`
      select distinct conrelid::regclass::text as "from", confrelid::regclass::text as "to" from pg_constraint
      where contype = 'f' and connamespace = 'public'::regnamespace and conrelid <> confrelid`);
    const waiting = new Map(saved.tables.map((t) => [t.name, t]));
    while (waiting.size) {
      // A table goes in once everything it points to is there.
      const next = [...waiting.values()].find((t) => !links.some((l) => l.from === t.name && waiting.has(l.to)));
      if (!next) throw new Error("The tables point at each other in a circle.");
      waiting.delete(next.name);
      const columns = next.columns.filter((c) => now.get(next.name)?.includes(c));
      if (columns.length !== next.columns.length) throw new Error(`This backup has something in “${next.name}” that this version of the app doesn’t know. Use the version it was made with.`);
      const list = sql.join(columns.map(name), sql`, `);
      await tx.execute(sql`insert into public.${name(next.name)} (${list}) overriding system value select ${list} from json_populate_recordset(null::public.${name(next.name)}, ${next.rows}::json)`);
      const { rows: [check] } = await tx.execute<{ whole: boolean }>(sql`select (select count(*) from public.${name(next.name)}) = json_array_length(${next.rows}::json) as whole`);
      if (!check?.whole) throw new Error(`Not everything in “${next.name}” came across, so nothing was kept.`);
    }
    // A copy from before other agencies could join doesn't say who runs the website: it was the only one.
    await tx.execute(sql`update public.organisations set runs_site = true where not exists (select 1 from public.organisations where runs_site) and id = (select id from public.organisations order by created_at, id limit 1)`);
    // The history counts on from its last entry.
    await tx.execute(sql`select setval(pg_get_serial_sequence('public.activity', 'id'), (select max(id) from public.activity)) where exists (select 1 from public.activity)`);
  });
  return { madeAt: saved.madeAt, tables: saved.tables.length };
}
