/** Fills an empty local database with an example agency, so there is something to look at. */
import { readFile } from "node:fs/promises";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { activity, organisations, requirements, stageChanges, tasks, users, vaultItems, vaultOpenings, versions, workspaces } from "@/db/schema";
import { addDays, dayIn, fromLocal, weekOf } from "@/lib/dates";
import type { Stage, Status } from "@/lib/labels";
import { acceptInvite, createInvite, viewerForToken, type Viewer } from "@/server/accounts";
import { commentOnDocument, upload } from "@/server/documents";
import { hashPassword } from "@/server/passwords";
import { addMember, inviteMember, setSwitch } from "@/server/people";
import { addRequirement, listRequirements } from "@/server/requirements";
import { makeKeys, newRecoveryKey, newWorkspaceKey, sealItem, shareKey, type ItemLabel, type ItemSecret } from "@/lib/vault";
import { commentOnTask, createTask } from "@/server/tasks";
import { addItem, letIn, openSecret, setUpVault, startVault } from "@/server/vault";
import { createWorkspace, setCall, setWaiting, updateDetails } from "@/server/workspaces";
import { demoAttendance, demoReports } from "./demo-attendance";

/** For the demo only. Every demo account signs in with it, and Atul, Ekansh and Ralvon open the vault with it. A real vault password should be different. */
const DEMO_PASSWORD = "demo@123";

if (process.env.DATABASE_URL || process.env.NODE_ENV === "production") {
  console.error("The demo only runs on the local database.");
  process.exit(1);
}
const db = await getDb();
if ((await db.select({ id: organisations.id }).from(organisations).limit(1)).length) {
  console.error("There is already data here, so nothing was changed. To start over, stop the app, delete the .data folder and run this again.");
  process.exit(1);
}

const join = async (token: string) => (await viewerForToken(await acceptInvite(token, crypto.randomUUID())))!;
const [org] = await db.insert(organisations).values({ name: "7DOT", runsSite: true }).returning();
const [boss] = await db.insert(users).values({ orgId: org!.id, name: "Atul", email: "atul@demo.example", role: "owner" }).returning();
const atul = await join(await createInvite(db, boss!.id));
const invite = async (name: string, jobTitle: string) => join(await inviteMember(atul, { name, email: `${name.toLowerCase()}@demo.example`, jobTitle }));
const [ekansh, ashutosh, meera] = [await invite("Ekansh", "Developer"), await invite("Ashutosh", "Developer"), await invite("Meera", "Designer")] as const;

const today = dayIn(atul.timezone);
const week = weekOf(today);
const at = (day: string, time: string) => fromLocal(`${day}T${time}`, atul.timezone);
type Client = { id: string; login: Viewer };

async function client(name: string, project: string, colour: string, team: Viewer[], stages: [Stage, number][], launch: number): Promise<Client> {
  const made = await createWorkspace(atul, { name, project, colour, launchOn: addDays(today, launch), clientEmail: `${name.toLowerCase().split(" ")[0]}@demo.example` });
  const login = await join(made.inviteToken!);
  for (const person of team) {
    await addMember(atul, made.id, person.id);
    if (person !== meera) await setSwitch(atul, made.id, person.id, "details", true);
  }
  await db.delete(stageChanges).where(eq(stageChanges.workspaceId, made.id));
  await db.insert(stageChanges).values(stages.map(([stage, days]) => ({ workspaceId: made.id, stage, at: at(addDays(today, days), "10:00") })));
  await db.update(workspaces).set({ stage: stages.at(-1)![0], startedOn: addDays(today, stages[0]![1]) }).where(eq(workspaces.id, made.id));
  return { id: made.id, login };
}

const ralvon = await client("Ralvon", "Payments app", "#2F5FE3", [ekansh, ashutosh, meera], [["planning", -22], ["development", -18]], 38);
const northwind = await client("Northwind Studio", "Portfolio site", "#8A3FA0", [ekansh, ashutosh], [["planning", -40], ["development", -30], ["review", -3]], 9);
const kite = await client("Kite Labs", "Analytics dashboard", "#0A7D73", [ashutosh], [["planning", -2]], 70);
const arden = await client("Arden & Co.", "Booking website", "#CB4257", [ekansh], [["planning", -28], ["development", -15]], 24);
const meridian = await client("Meridian Health", "Patient portal", "#5B6B2F", [ashutosh], [["planning", -120], ["development", -100], ["review", -30], ["live", -11]], -11);

await updateDetails(atul, ralvon.id, {
  name: "Ralvon", project: "Payments app", about: "Payments for small shops", location: "Mumbai, India", contactName: "Founder, Ralvon", contactEmail: "ralvon@demo.example",
  contactPhone: "", startedOn: addDays(today, -22), launchOn: addDays(today, 38), notes: "Prefers short calls in the morning.",
});
await setCall(atul, ralvon.id, { meetUrl: "https://meet.google.com/abc-defg-hij", nextCall: `${today}T23:30` });
await setCall(atul, kite.id, { meetUrl: "https://meet.google.com/xyz-abcd-efg", nextCall: `${addDays(today, 1)}T15:00` });
await setWaiting(atul, arden.id, "Booking system API key");
await db.update(workspaces).set({ waitingSince: addDays(today, -3) }).where(eq(workspaces.id, arden.id));

for (const [body, days] of [["Match our brand colours and logo.", -22], ["It has to work on older Android phones.", -22], ["People can see past orders and ask for a refund.", -22], ["Pay by card without leaving the page.", -14], ["Customers should be able to pay with UPI.", 0]] as const) {
  await addRequirement(ralvon.login, ralvon.id, body);
  if (days) await db.update(requirements).set({ createdAt: at(addDays(today, days), "11:00") }).where(eq(requirements.body, body));
}
const asked = await listRequirements(atul, ralvon.id);
const need = (start: string) => asked.find((r) => r.body.startsWith(start))!.id;

/** `day` is a place in this week, Monday being 0. */
async function task(where: Client, title: string, day: number | null, people: Viewer[], status: Status = "todo", extra: object = {}) {
  const dueOn = day === null ? "" : addDays(week[0]!, day);
  const id = await createTask(atul, where.id, { title, dueOn, status, assignees: people.map((p) => p.id), ...extra });
  if (status === "done" && day !== null) await db.update(tasks).set({ doneAt: at(addDays(week[0]!, Math.min(day, 0)), "17:00") }).where(eq(tasks.id, id));
  return id;
}
const now = week.indexOf(today);
const checkout = await task(ralvon, "Connect card payments to the checkout", now, [ekansh], "doing", { priority: "high", requirementId: need("Pay by card"), description: "Customers pay by card without leaving the page. Use the test keys until launch." });
await task(ralvon, "Fix the sign-in error on older phones", now, [ashutosh], "doing", { requirementId: need("It has to work") });
await task(ralvon, "Build the order history page", 3, [ashutosh], "doing", { requirementId: need("People can see") });
await task(ralvon, "Let customers save a card", 3, [ashutosh], "todo", { requirementId: need("Pay by card") });
await task(ralvon, "Write the refund emails", 3, [ekansh], "todo", { requirementId: need("People can see") });
await task(ralvon, "Show a receipt after payment", 4, [ekansh, ashutosh]);
await task(ralvon, "Choose a support inbox", null, []);
await task(ralvon, "Design the checkout page", 0, [ekansh, meera], "done", { requirementId: need("Pay by card") });
await task(ralvon, "Set up the test server", -3, [ashutosh], "done");
await task(ralvon, "Add the brand colours", -6, [meera], "done", { requirementId: need("Match our") });
await task(ralvon, "Redraw the logo for small screens", -7, [meera], "done", { requirementId: need("Match our") });
for (const [i, title] of ["Plan the pages", "Agree on the schedule", "Set up the project"].entries()) await task(ralvon, title, -10 - i, [atul], "done");
await task(northwind, "Send the homepage for sign-off", now, [ekansh], "doing");
await task(northwind, "Fix the photo gallery on tablets", 2, [ekansh]);
await task(northwind, "Publish the contact form", 4, [ekansh]);
await task(northwind, "Compress the portfolio images", 4, [ashutosh]);
await task(kite, "List the numbers they want to see", 2, [ashutosh]);
await task(kite, "Sketch the first dashboard", 3, [ashutosh]);
await task(kite, "Set up the analytics account", 3, [ashutosh]);
await task(arden, "Design the booking page", 0, [ekansh], "done");
await task(arden, "Connect the booking calendar", 3, [ekansh]);
await task(meridian, "Check appointment reminder emails", now, [ashutosh]);

await commentOnTask(ekansh, checkout, "Test payments go through. Failed cards still need a clear message.");
await commentOnTask(atul, checkout, "Good. Show me the message before the call.");
await commentOnTask(ekansh, checkout, "Will do.");

const file = (name: string, text: string) => ({ name, body: new Blob([text]).stream() as ReadableStream<Uint8Array> });
const brief = "What the payments app must do\n\n1. Pay by card without leaving the page.\n2. Pay with UPI from any phone.\n";
const doc = await upload(ralvon.login, ralvon.id, file("Requirements.txt", brief.slice(0, 74)));
await upload(ralvon.login, ralvon.id, { ...file("Requirements.txt", brief), documentId: doc });
await upload(ralvon.login, ralvon.id, file("Brand guidelines.txt", "Main colour: blue. Keep plenty of white around the logo.\n"));
await upload(atul, ralvon.id, file("Launch checklist.txt", "Test payments\nCheck on phones\nTell support\n"));
await upload(ashutosh, ralvon.id, file("Payment steps.csv", "step,who\nchoose items,customer\npay,customer\nconfirm,shop\n"));
await db.update(versions).set({ createdAt: at(addDays(today, -14), "09:20") }).where(eq(versions.number, 1));
await commentOnDocument(ralvon.login, doc, "I added UPI. Most of our customers prefer it.");
await commentOnDocument(atul, doc, "Understood. We can include it before launch.");

await demoAttendance(atul, [ekansh, ashutosh, meera]);
await demoReports(atul, [ekansh, meera]);

// Set directly, because the demo password is shorter than the 12 characters real accounts need.
await db.update(users).set({ passwordHash: await hashPassword(DEMO_PASSWORD) });

// The vault, sealed here the way a browser would. The values are made up.
const recoveryKey = newRecoveryKey();
const [atulKeys, ralvonKeys, ekanshKeys] = await Promise.all([makeKeys(atul.id, DEMO_PASSWORD, recoveryKey), makeKeys(ralvon.login.id, DEMO_PASSWORD), makeKeys(ekansh.id, DEMO_PASSWORD)]);
const vaultKey = await newWorkspaceKey();
const share = async (who: Viewer, { keys }: typeof atulKeys) => ({ userId: who.id, publicKey: keys.publicKey, sealedKey: await shareKey(vaultKey, keys.publicKey, ralvon.id) });
await setUpVault(atul, atulKeys.keys);
await setUpVault(ralvon.login, ralvonKeys.keys);
await startVault(ralvon.login, ralvon.id, [await share(atul, atulKeys), await share(ralvon.login, ralvonKeys)]);
await setSwitch(atul, ralvon.id, ekansh.id, "vault", true);
await setUpVault(ekansh, ekanshKeys.keys);
await letIn(atul, ralvon.id, await share(ekansh, ekanshKeys));

async function secret(who: Viewer, days: number, label: ItemLabel, value: ItemSecret, opened: [Viewer, number, string][] = []) {
  const itemId = crypto.randomUUID();
  await addItem(who, ralvon.id, { id: itemId, label: await sealItem(vaultKey, ralvon.id, itemId, "label", label), secret: await sealItem(vaultKey, ralvon.id, itemId, "secret", value) });
  await db.update(vaultItems).set({ createdAt: at(addDays(today, days), "12:00"), changedAt: at(addDays(today, days), "12:00") }).where(eq(vaultItems.id, itemId));
  for (const [person, day, time] of opened) {
    await openSecret(person, ralvon.id, itemId);
    await db.update(vaultOpenings).set({ at: at(addDays(today, day), time) }).where(and(eq(vaultOpenings.itemId, itemId), eq(vaultOpenings.userId, person.id)));
  }
}
await secret(atul, -12, { name: "Server settings file", kind: "text" }, { value: "APP_ENV=test\nDB_HOST=db.example.test\nDB_PASSWORD=EXAMPLE-not-real\n" });
await secret(ralvon.login, -12, { name: "Hosting account", kind: "login" }, { username: "tech@ralvon.example", value: "EXAMPLE-hosting-password", url: "https://hosting.example" }, [[ekansh, -1, "16:40"]]);
await secret(ralvon.login, -9, { name: "Text message service", kind: "key" }, { value: "sms_EXAMPLE_9f2K" });
await secret(ralvon.login, -5, { name: "Payment gateway, live key", kind: "key" }, { value: "live_EXAMPLE_Zk41" });
await secret(ralvon.login, -5, { name: "Payment gateway, test key", kind: "key" }, { value: "test_EXAMPLE_7Qm2vXc94LpR8sKd" }, [[ekansh, -2, "09:12"], [atul, -1, "11:05"]]);

// Everything above happened just now. The history is filled in again from the dates given to it, the way the update did for existing websites.
await db.delete(activity);
await db.execute(sql.raw((await readFile("drizzle/0004_activity.sql", "utf8")).split("--> statement-breakpoint").at(-1)!));

console.log(`
The demo is ready. Start the app with "npm run dev" and sign in as any of these:

  atul@demo.example       owner
  ekansh@demo.example     developer
  ashutosh@demo.example   developer
  ralvon@demo.example     client

They all use the password at the top of scripts/demo.ts, also for the vault.
Atul's recovery key for this demo: ${recoveryKey}
`);
process.exit(0);
