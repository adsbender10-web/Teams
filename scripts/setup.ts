/** Creates an agency and its owner, and prints a link where the owner chooses a password. */
import { parseArgs } from "node:util";
import { getDb } from "@/db";
import { organisations, users } from "@/db/schema";
import { createInvite } from "@/server/accounts";

const { values } = parseArgs({ options: { agency: { type: "string" }, name: { type: "string" }, email: { type: "string" }, timezone: { type: "string", default: "Asia/Kolkata" } } });
if (!values.agency || !values.name || !values.email?.includes("@")) {
  console.error('Use it like this:\n  npm run setup -- --agency "Agency name" --name "Owner name" --email owner@agency.com');
  process.exit(1);
}
const { agency, name, email, timezone } = values;
const db = await getDb();
const token = await db.transaction(async (tx) => {
  const [org] = await tx.insert(organisations).values({ name: agency, timezone }).returning();
  const [owner] = await tx.insert(users).values({ orgId: org!.id, name, email: email.trim().toLowerCase(), role: "owner" }).returning();
  return createInvite(tx, owner!.id);
});
console.log(`\n${agency} is ready. ${name} can choose a password here (works once, for seven days):\n\n  ${process.env.APP_URL || "http://localhost:3000"}/invite/${token}\n`);
process.exit(0);
