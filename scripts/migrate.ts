/** Brings the real website's database up to date before a new version is built. Test versions never touch it. */
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { Db, Tx } from "@/db";
import { LEFT_OPEN, LOCKDOWN } from "@/db/lockdown";
import { poolFor } from "@/db/pool";
import { everyMinute } from "@/db/every-minute";
import { thaw } from "@/db/move";
import * as schema from "@/db/schema";
import { appUrl, databaseUrl, movingTo, problemWithMove } from "@/lib/hosted";
import { createAgency } from "@/server/accounts";

async function update(url: string) {
  const pool = poolFor(url, 1);
  const db = drizzle(pool, { schema });
  try {
    // Only after a move that was taken back: this one has been read-only since.
    await thaw(db as unknown as Db);
    await pool.query("set default_transaction_read_only = off");
    // The website is in use meanwhile. Give up quickly rather than make everyone wait behind this.
    await pool.query("set lock_timeout = '10s'");
    // A visit that broke off halfway can keep tables locked. The app never pauses inside a transaction for this long.
    await pool.query("alter role current_user set idle_in_transaction_session_timeout = '30s'");
    const { rowCount } = await pool.query("select pg_terminate_backend(pid) from pg_stat_activity where usename = current_user and pid <> pg_backend_pid() and state = 'idle in transaction' and state_change < now() - interval '30 seconds'");
    if (rowCount) console.log(`Closed ${rowCount} abandoned database connections.`);

    await migrate(db, { migrationsFolder: "drizzle" });
    if ((await pool.query(LEFT_OPEN)).rows.length) await pool.query(LOCKDOWN); // Only when a table is new, because it locks every table.
    const open = (await pool.query<{ who: string; table: string }>(LEFT_OPEN)).rows;
    if (open.length) throw new Error(`Supabase's web API can still reach: ${open.map((o) => `${o.table} (${o.who})`).join(", ")}`);

    await everyMinute((words, values) => pool.query(words, values), appUrl());

    // A brand new website: make its first account, so nobody needs the database password on their own computer.
    const email = process.env.SETUP_OWNER_EMAIL;
    if (!movingTo() && email?.includes("@") && !(await db.$count(schema.organisations))) {
      const agency = { name: process.env.SETUP_AGENCY || "7DOT", owner: process.env.SETUP_OWNER || "Owner", email, timezone: process.env.SETUP_TIMEZONE || "Asia/Kolkata" };
      const token = await db.transaction((tx) => createAgency(tx as unknown as Tx, agency));
      console.log(`The owner can choose a password here (works once, for seven days):\n${appUrl()}/invite/${token}`);
    }
  } finally {
    await pool.end();
  }
  console.log("The database is up to date, and only the app can open it.");
}

const url = databaseUrl("direct");
const wrong = problemWithMove();
if (process.env.VERCEL_ENV !== "production") console.log("Not the real website, so its database stays as it is.");
else if (!url) throw new Error("Connect a Postgres database to this project first.");
else if (wrong) throw new Error(`MOVE_TO_DATABASE_URL isn’t right. ${wrong} The website stays as it was.`);
else await update(url);
