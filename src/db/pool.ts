import { Pool } from "pg";

/**
 * Connections to a real Postgres server. One question at a time on each: shared connections, such as Supabase's, lose answers otherwise.
 * Every wait has an end, so a lost connection shows an error and never a page that loads for minutes.
 */
export function poolFor(address: string, max: number, closeAfter = 5_000): Pool {
  const url = new URL(address);
  const mode = url.searchParams.get("sslmode");
  url.searchParams.delete("sslmode"); // Said below instead, because pg reads "require" more strictly than Postgres does.
  const pool = new Pool({
    connectionString: url.toString(), max,
    ssl: mode && mode !== "disable" ? { rejectUnauthorized: mode.startsWith("verify") } : undefined,
    connectionTimeoutMillis: 10_000, query_timeout: 25_000, idleTimeoutMillis: closeAfter, keepAlive: true,
  });
  pool.on("error", (error) => console.error("An idle database connection was lost:", error.message)); // The next question opens a new one.
  return pool;
}
