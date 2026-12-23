/** Brings the real website's database up to date before a new version is built. Test versions never touch it. */
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { LEFT_OPEN, LOCKDOWN } from "@/db/lockdown";
import type { Tx } from "@/db";
import * as schema from "@/db/schema";
import { appUrl, databaseUrl } from "@/lib/hosted";
import { createAgency } from "@/server/accounts";

if (process.env.VERCEL_ENV !== "production") {
  console.log("Not the real website, so its database stays as it is.");
} else {
  const url = databaseUrl("direct");
  if (!url) throw new Error("Connect a Postgres database to this project first.");
  const client = postgres(url, { max: 1, onnotice: () => {} });
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  await client.unsafe(LOCKDOWN);
  const open = await client.unsafe(LEFT_OPEN);

  // A brand new website: make its first account, so nobody needs the database password on their own computer.
  const email = process.env.SETUP_OWNER_EMAIL;
  if (!open.length && email?.includes("@") && !(await db.$count(schema.organisations))) {
    const agency = { name: process.env.SETUP_AGENCY || "7DOT", owner: process.env.SETUP_OWNER || "Owner", email, timezone: process.env.SETUP_TIMEZONE || "Asia/Kolkata" };
    const token = await db.transaction((tx) => createAgency(tx as unknown as Tx, agency));
    console.log(`The owner can choose a password here (works once, for seven days):\n${appUrl()}/invite/${token}`);
  }
  await client.end();
  if (open.length) throw new Error(`Supabase's web API can still reach: ${open.map((o) => `${o.table} (${o.who})`).join(", ")}`);
  console.log("The database is up to date, and only the app can open it.");
}
