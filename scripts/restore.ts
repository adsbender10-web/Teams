/** Puts a daily backup into an empty database. See "Backups" in README.md. */
import { readFile } from "node:fs/promises";
import { restoreDatabase } from "@/server/backup";

const file = process.argv[2];
if (!file) {
  console.error("Use it like this:\n  npm run restore -- backup-2027-01-31.json.gz");
  process.exit(1);
}
try {
  const { madeAt, tables } = await restoreDatabase(await readFile(file));
  console.log(`Restored ${tables} tables, as they were on ${new Date(madeAt).toLocaleString("en-GB")}. Everyone signs in again with the password they had.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
process.exit(0);
