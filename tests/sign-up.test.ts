import { eq, sql } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "@/db";
import { documents, notices, organisations, signInAttempts, signUps, users, versions } from "@/db/schema";
import { MB, NEW_AGENCY_MB } from "@/lib/labels";
import { accessTo } from "@/server/access";
import { createAgency, readInvite, signIn, viewerForToken, type Viewer } from "@/server/accounts";
import { attendanceWeek } from "@/server/attendance";
import { lastBackup } from "@/server/backup";
import { billable, createLead, getBill, listBills, saveBillingDetails, saveDraft } from "@/server/billing";
import { findVersion, getDocument, upload } from "@/server/documents";
import { emailInvite, emailSignUp } from "@/server/emails";
import { NotFoundError, UserError } from "@/server/errors";
import { deliver } from "@/server/mail";
import { inbox } from "@/server/notices";
import { addMember, editPerson, inviteMember, listTeam, newLink, setRemoved } from "@/server/people";
import { recentProblems } from "@/server/problems";
import { storageOf } from "@/server/room";
import { search } from "@/server/search";
import { askToSignUp, canSignUp, createSignUp, finishSignUp, readSignUp } from "@/server/sign-up";
import { listAgencies, runsSite, setPaused, setSignUps, signUpsOpen } from "@/server/site";
import { createTask, getTask, openTasks } from "@/server/tasks";
import { createWorkspace, listWorkspaces } from "@/server/workspaces";
import { agency, file, join, PASSWORD } from "./setup";

vi.mock("@/server/mail", async (original) => ({ ...await original<typeof import("@/server/mail")>(), canReach: () => true, deliver: vi.fn(async () => {}) }));
const sent = vi.mocked(deliver);
const hidden = (p: Promise<unknown>) => expect(p).rejects.toBeInstanceOf(NotFoundError);

let site: Awaited<ReturnType<typeof agency>>;
let n = 0;
const DETAILS = { agency: "Studio", name: "Priya", password: PASSWORD, timezone: "Europe/London" };
/** Goes through both steps, as a stranger would. */
async function signUp(details: Partial<typeof DETAILS> = {}): Promise<Viewer> {
  const token = await createSignUp(`stranger${++n}@else.example`);
  return (await viewerForToken(await finishSignUp(token!, { ...DETAILS, ...details })))!;
}

beforeAll(async () => {
  site = await agency("Site");
  await (await getDb()).update(organisations).set({ runsSite: true }).where(eq(organisations.id, site.owner.orgId));
});
beforeEach(async () => {
  vi.stubEnv("MAIL_FROM", "7DOT Teams <teams@else.example>"); vi.stubEnv("SMTP_HOST", "localhost");
  sent.mockClear();
  const db = await getDb();
  await db.delete(signInAttempts);
  await db.update(organisations).set({ signUpsOpen: true }).where(eq(organisations.runsSite, true));
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("creating an agency", () => {
  it("makes a separate, empty agency for whoever opens the link", async () => {
    const email = await askToSignUp(" New.Owner@Else.example ");
    await emailSignUp(email, (token) => `https://teams.example/sign-up/${token}`);
    const [mail] = sent.mock.calls[0]!;
    expect(mail.to).toBe("new.owner@else.example");
    const token = /sign-up\/(\S+)/.exec(mail.text)![1]!;
    expect(await readSignUp(token)).toEqual({ email });
    expect(JSON.stringify(await (await getDb()).select().from(signUps))).not.toContain(token);
    expect(await (await getDb()).$count(users, eq(users.email, email))).toBe(0); // Nobody exists until it's opened.

    const owner = (await viewerForToken(await finishSignUp(token, DETAILS)))!;
    expect(owner).toMatchObject({ orgName: "Studio", name: "Priya", email, role: "owner", timezone: "Europe/London" });
    expect(await signIn(email, PASSWORD)).toBeTruthy();
    expect([await listWorkspaces(owner), await listTeam(owner), await inbox(owner), await runsSite(owner)]).toEqual([[], [], [], false]);
    expect(await readSignUp(token)).toBeNull();
    await hidden(finishSignUp(token, DETAILS));
  });

  it("makes one agency when a link is opened twice at once", async () => {
    const token = (await createSignUp("twice@else.example"))!;
    const tries = await Promise.allSettled([finishSignUp(token, DETAILS), finishSignUp(token, DETAILS)]);
    expect(tries.filter((t) => t.status === "fulfilled")).toHaveLength(1);
    expect(await (await getDb()).$count(users, eq(users.email, "twice@else.example"))).toBe(1);
  });

  it("keeps the link when something needs fixing, and ends it after a day", async () => {
    const token = (await createSignUp("careful@else.example"))!;
    for (const wrong of [{ agency: " " }, { name: "" }, { password: "short" }]) await expect(finishSignUp(token, { ...DETAILS, ...wrong })).rejects.toBeInstanceOf(UserError);
    expect(await readSignUp(token)).toBeTruthy();
    await (await getDb()).update(signUps).set({ expiresAt: new Date(Date.now() - 1) });
    expect(await readSignUp(token)).toBeNull();
    await hidden(finishSignUp(token, DETAILS));
    expect((await signUp({ timezone: "Mars/Base" })).timezone).toBe("Asia/Kolkata");
  });

  it("tells only the address itself that it has an account", async () => {
    const email = await askToSignUp(site.ekansh.email);
    await emailSignUp(email, () => "never");
    expect(sent.mock.calls[0]![0]).toMatchObject({ to: email, subject: "You already have a 7DOT Teams account" });
    expect(sent.mock.calls[0]![0].text).not.toMatch(/never|Ekansh|Site/);
    expect(await createSignUp(site.ekansh.email.toUpperCase())).toBeNull();
  });

  it("can't take an address that was invited somewhere meanwhile", async () => {
    const token = (await createSignUp("both@else.example"))!;
    await inviteMember(site.owner, { name: "Both", email: "both@else.example" });
    const before = await (await getDb()).$count(organisations);
    await expect(finishSignUp(token, DETAILS)).rejects.toThrow(/already uses/);
    expect(await (await getDb()).$count(organisations)).toBe(before);
  });

  it("is limited for one address, one place and everyone together", async () => {
    for (let i = 0; i < 3; i++) await askToSignUp("again@else.example");
    await expect(askToSignUp("again@else.example")).rejects.toThrow(/Too many tries/);
    const from = { ip: "203.0.113.5" };
    for (let i = 0; i < 10; i++) await askToSignUp(`p${i}@else.example`, from);
    await expect(askToSignUp("p10@else.example", from)).rejects.toThrow(/Too many tries/);
    await askToSignUp("p10@else.example");
    await (await getDb()).update(signInAttempts).set({ count: 100 }).where(eq(signInAttempts.key, "sign-ups"));
    await expect(askToSignUp("p11@else.example")).rejects.toThrow(/Too many tries/);
  });
});

describe("whoever runs the website", () => {
  it("alone opens and closes it, and closing it ends links that were sent", async () => {
    const other = await signUp();
    for (const who of [other, site.ekansh, site.ralvon.client]) { await hidden(setSignUps(who, false)); await hidden(listAgencies(who)); await hidden(setPaused(who, site.owner.orgId, true)); }
    const token = (await createSignUp("late@else.example"))!;
    await setSignUps(site.owner, false);
    expect([await signUpsOpen(), await canSignUp(), await readSignUp(token)]).toEqual([false, false, null]);
    await expect(askToSignUp("late@else.example")).rejects.toThrow(/can’t join/);
    await hidden(finishSignUp(token, DETAILS));
    await setSignUps(site.owner, true);
    expect(await canSignUp()).toBe(true);
    vi.stubEnv("SMTP_HOST", "");
    expect(await canSignUp()).toBe(false);
  });

  it("alone sees backups and errors", async () => {
    const other = await signUp();
    await hidden(lastBackup(other));
    await hidden(recentProblems(other));
    expect(await lastBackup(site.owner)).toBeNull();
    expect(await recentProblems(site.owner)).toEqual([]);
  });

  it("sees how much others use, and nothing about their clients", async () => {
    const other = await signUp({ agency: "Quiet Studio" });
    const { id } = await createWorkspace(other, { name: "Hush Client", project: "Secret app", colour: "#2F5FE3" });
    await inviteMember(other, { name: "Hidden Helper", email: `helper${++n}@else.example` }, id);
    await upload(other, id, file("Private.txt", new Uint8Array(50)));
    const list = await listAgencies(site.owner);
    expect(list.find((a) => a.name === "Quiet Studio")).toMatchObject({ owner: "Priya", clients: 1, team: 1, files: 50, pausedAt: null });
    expect(JSON.stringify(list)).not.toMatch(/Hush|Secret|Private|Helper/);
    expect(list.some((a) => a.id === site.owner.orgId)).toBe(false);
  });

  it("can pause an agency, which shuts everyone in it out and deletes nothing", async () => {
    const other = await signUp({ agency: "Trouble" });
    const session = await signIn(other.email, PASSWORD);
    const invite = await inviteMember(other, { name: "New", email: `new${++n}@else.example` });
    await setPaused(site.owner, other.orgId, true);
    expect([await viewerForToken(session), await readInvite(invite)]).toEqual([null, null]);
    await expect(signIn(other.email, PASSWORD)).rejects.toThrow(/paused/);
    await expect(signIn(other.email, "not the password")).rejects.toThrow(/don’t match/); // Only they learn that.
    await setPaused(site.owner, other.orgId, false);
    expect(await viewerForToken(session)).toMatchObject({ id: other.id });
    expect(await readInvite(invite)).toBeTruthy();
    await hidden(setPaused(site.owner, site.owner.orgId, true));
    await hidden(setPaused(site.owner, "nonsense", true));
  });

  it("is the first agency made here, and there is only one", async () => {
    const db = await getDb();
    const token = await db.transaction((tx) => createAgency(tx, { name: "Second", owner: "Two", email: "second@else.example", timezone: "Asia/Kolkata" }));
    expect(await runsSite(await join(token))).toBe(false);
    await expect(db.insert(organisations).values({ name: "Also", runsSite: true })).rejects.toThrow();
  });
});

describe("two agencies", () => {
  it("never reach each other's work, in either direction", async () => {
    const other = await signUp({ agency: "Rival" });
    const { id } = await createWorkspace(other, { name: "Zebra", project: "App", colour: "#2F5FE3" });
    const task = await createTask(other, id, { title: "Zebra task", assignees: [] });
    const doc = await upload(other, id, file("Zebra.txt"));
    const version = (await getDocument(other, id, doc)).versions[0]!.id;
    await createLead(other, { name: "Zebra lead", project: "Site", email: `lead${++n}@else.example` });
    const ownTask = await createTask(site.owner, site.ralvon.id, { title: "Ralvon task", assignees: [site.ekansh.id] });

    for (const who of [site.owner, site.ekansh, site.ralvon.client]) {
      expect(await accessTo(who, id)).toBeNull();
      await hidden(getTask(who, id, task));
      await hidden(getDocument(who, id, doc));
      await hidden(findVersion(who, version));
      await hidden(upload(who, id, file("Mine.txt")));
    }
    expect((await search(site.owner, "zebra"))!.clients.items).toEqual([]);
    expect(JSON.stringify([await listWorkspaces(site.owner), await openTasks(site.owner), await billable(site.owner), await inbox(site.owner), await listTeam(site.owner)])).not.toMatch(/Zebra/);

    await hidden(getTask(other, site.ralvon.id, ownTask));
    await hidden(addMember(other, id, site.ekansh.id));
    await hidden(addMember(other, site.ralvon.id, other.id));
    await hidden(newLink(other, site.ekansh.id));
    await hidden(setRemoved(other, site.ekansh.id, true));
    await hidden(editPerson(other, site.ekansh.id, { name: "x", email: "x@else.example" }));
    await expect(createTask(other, id, { title: "x", assignees: [site.ekansh.id] })).rejects.toBeInstanceOf(UserError);
    expect(JSON.stringify([await search(other, "ralvon"), await openTasks(other), await listBills(other), await attendanceWeek(other, ["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08", "2027-01-09", "2027-01-10"])])).not.toMatch(/Ralvon task|Ekansh|"ralvon","project"/);
  });

  it("only the one that runs the website has its logo on invoices", async () => {
    const billing = { name: "B", address: "Street", gstin: "27AAPFU0939F1ZV", upiId: "studio@bank", quotationPrefix: "QUO", invoicePrefix: "INV", sac: "998314", dueDays: "7", bankAccount: "", bankIfsc: "" };
    const lines = [{ name: "Work", detail: "", sac: "998314", quantity: "1", rate: "100", discount: "0", gst: "18" }];
    const logos = [];
    const other = await signUp();
    const { id } = await createWorkspace(other, { name: "C", project: "P", colour: "#2F5FE3" });
    for (const [who, workspaceId] of [[site.owner, site.ralvon.id], [other, id]] as const) {
      await saveBillingDetails(who, billing);
      const bill = await saveDraft(who, { kind: "invoice", workspaceId, title: "Work", lines: JSON.stringify(lines), terms: "", dueDays: "7" });
      logos.push((await getBill(who, bill)).logo);
      if (who === other) await hidden(getBill(site.owner, bill));
    }
    expect(logos).toEqual([true, false]);
  });
});

describe("an agency that signed up by itself", () => {
  /** Pretends this much is stored, without writing it anywhere. */
  async function fill(who: Viewer, workspaceId: string, size: number) {
    const db = await getDb();
    const [doc] = await db.insert(documents).values({ workspaceId, name: "Old.zip" }).returning();
    await db.insert(versions).values({ documentId: doc!.id, number: 1, storageKey: crypto.randomUUID(), fileName: "Old.zip", size, uploadedBy: who.id });
  }

  it("has its own room for files, across all its clients, and hears nothing about others'", async () => {
    const other = await signUp();
    const [one, two] = [await createWorkspace(other, { name: "One", project: "P", colour: "#2F5FE3" }), await createWorkspace(other, { name: "Two", project: "P", colour: "#2F5FE3" })];
    await fill(site.owner, site.ralvon.id, 5 * MB);
    await fill(other, one.id, NEW_AGENCY_MB * MB - 100);
    expect(await storageOf(other, two.id)).toMatchObject({ used: 0, limit: NEW_AGENCY_MB * MB, everyone: { used: NEW_AGENCY_MB * MB - 100, limit: NEW_AGENCY_MB * MB }, choices: [100, 250] });
    await expect(upload(other, two.id, file("a.txt", new Uint8Array(101)))).rejects.toThrow(/the most your agency can keep/);
    await upload(other, two.id, file("a.txt", new Uint8Array(100)));
    await upload(site.owner, site.kite.id, file("a.txt", new Uint8Array(101))); // Others carry on.
  });

  it("is stopped when the whole website is full, and whoever runs it is told", async () => {
    const other = await signUp();
    const { id } = await createWorkspace(other, { name: "One", project: "P", colour: "#2F5FE3" });
    const db = await getDb();
    const [all] = await db.select({ n: sql<number>`sum(${versions.size})`.mapWith(Number) }).from(versions);
    vi.stubEnv("FILES_LIMIT_MB", String((all!.n + 5) / MB / 0.9));
    await upload(other, id, file("a.txt", new Uint8Array(10)));
    const [told] = await db.select().from(notices).where(eq(notices.topic, "site-storage"));
    expect(told).toMatchObject({ userId: site.owner.id, href: "/settings" });
    expect((await inbox(other)).map((x) => x.title)).toEqual([]);
    vi.stubEnv("FILES_LIMIT_MB", String((all!.n + 11) / MB));
    await expect(upload(other, id, file("b.txt", new Uint8Array(10)))).rejects.toThrow(/This website has no room/);
  });

  it("can email 30 invites a day, and still gets the link after that", async () => {
    const other = await signUp();
    const token = await inviteMember(other, { name: "Someone", email: `someone${++n}@else.example` });
    for (let i = 0; i < 30; i++) expect(await emailInvite(other, token, "https://x")).toHaveProperty("emailed");
    expect(await emailInvite(other, token, "https://x")).toEqual({ notEmailed: expect.stringContaining("30 invites") });
    const own = await inviteMember(site.owner, { name: "Someone", email: `someone${++n}@else.example` });
    for (let i = 0; i < 31; i++) expect(await emailInvite(site.owner, own, "https://x")).toHaveProperty("emailed");
  });
});
