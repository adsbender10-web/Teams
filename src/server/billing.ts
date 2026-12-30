import "server-only";
import { and, asc, desc, eq, exists, gte, isNull, like, lt, lte, ne, sql } from "drizzle-orm";
import { getDb, type Db, type Tx } from "@/db";
import { billingSettings, bills, billSeries, buyers, clientLogins, notices, organisations, payments, stageChanges, users, workspaces } from "@/db/schema";
import { billNumber, KIND_LABEL, METHOD_LABEL, money, REMIND_ON, remindersBy, stateOf, taxYear, totals, type Buyer, type Kind, type Seller, type State } from "@/lib/billing";
import { addDays, clock, dayIn, daysBetween, longDate, type Day } from "@/lib/dates";
import { COLOURS } from "@/lib/labels";
import { createInvite, type Viewer } from "./accounts";
import { open, ownerOnly } from "./access";
import { record } from "./activity";
import { brandOf } from "./brand";
import { NotFoundError, UserError } from "./errors";
import { billingInput, billInput, buyerInput, email as emailInput, leadInput, makeClientInput, parse, paymentInput, reasonInput } from "./input";
import { notify, tellClient } from "./notices";
import { inviteClientLogin, refuseIfTaken } from "./people";

/**
 * Quotations and invoices. Who can do what, checked here for every one of them:
 *  - The owner makes, sends and sees them all, also those of closed workspaces.
 *  - A client or lead sees what was sent to them, never a draft, and can accept or decline a quotation.
 *  - Team members never see any of it. There is no switch for that.
 */
export type Bill = typeof bills.$inferSelect;
type Settings = typeof billingSettings.$inferSelect;

const topic = (billId: string) => `bill:${billId}`;
const isId = (id: string) => /^[0-9a-f-]{36}$/i.test(id);
const paid = sql<number>`coalesce((select sum(p.amount) from payments p where p.bill_id = "bills"."id"), 0)`.mapWith(Number);

/** One this person may see. Missing and not theirs look the same. */
async function find(db: Db | Tx, viewer: Viewer, id: string, lock = false): Promise<Bill> {
  if (!isId(id) || viewer.role === "member") throw new NotFoundError();
  const mine = viewer.role === "owner" ? undefined : and(ne(bills.status, "draft"), exists(
    db.select({ one: sql`1` }).from(clientLogins).innerJoin(workspaces, and(eq(workspaces.id, clientLogins.workspaceId), isNull(workspaces.archivedAt)))
      .where(and(eq(clientLogins.workspaceId, sql`"bills"."workspace_id"`), eq(clientLogins.userId, viewer.id)))));
  const query = db.select().from(bills).where(and(eq(bills.id, id), eq(bills.orgId, viewer.orgId), mine));
  const [bill] = lock ? await query.for("update") : await query;
  if (!bill) throw new NotFoundError();
  return bill;
}

const MOVED_ON = "This changed while you had it open. Reload the page to see where it stands.";

// ---- The agency's own details ----

export async function billingDetails(viewer: Viewer) {
  ownerOnly(viewer);
  const db = await getDb();
  const [settings] = await db.select().from(billingSettings).where(eq(billingSettings.orgId, viewer.orgId));
  return settings ?? null;
}

/** Can the first number of the year still be chosen? Only until the first invoice goes out, because numbers may not skip. */
export async function firstInvoice(viewer: Viewer): Promise<{ year: string; next: number } | null> {
  const settings = await billingDetails(viewer);
  const db = await getDb();
  const year = taxYear(dayIn(viewer.timezone));
  const series = `${settings?.invoicePrefix ?? "INV"}/${year}`;
  if (await used(db, viewer.orgId, series)) return null;
  const [row] = await db.select().from(billSeries).where(and(eq(billSeries.orgId, viewer.orgId), eq(billSeries.series, series)));
  return { year, next: (row?.last ?? 0) + 1 };
}
const used = async (db: Db | Tx, orgId: string, series: string) =>
  (await db.select({ id: bills.id }).from(bills).where(and(eq(bills.orgId, orgId), like(bills.number, `${series}/%`))).limit(1)).length > 0;

export async function saveBillingDetails(viewer: Viewer, input: unknown): Promise<void> {
  ownerOnly(viewer);
  const { nextInvoice, ...data } = parse(billingInput, input);
  const db = await getDb();
  await db.transaction(async (tx) => {
    await tx.insert(billingSettings).values({ ...data, orgId: viewer.orgId }).onConflictDoUpdate({ target: billingSettings.orgId, set: data });
    const series = `${data.invoicePrefix}/${taxYear(dayIn(viewer.timezone))}`;
    if (!nextInvoice || await used(tx, viewer.orgId, series)) return;
    await tx.insert(billSeries).values({ orgId: viewer.orgId, series, last: nextInvoice - 1 })
      .onConflictDoUpdate({ target: [billSeries.orgId, billSeries.series], set: { last: nextInvoice - 1 } });
  });
}

export async function setReminders(viewer: Viewer, on: boolean): Promise<void> {
  ownerOnly(viewer);
  const db = await getDb();
  await db.update(billingSettings).set({ reminders: on }).where(eq(billingSettings.orgId, viewer.orgId));
}

function sellerFrom(s: Settings): Seller {
  return {
    name: s.name, address: s.address, state: s.gstin.slice(0, 2), gstin: s.gstin, email: s.email, phone: s.phone, signatory: s.signatory, upiId: s.upiId,
    bank: s.bankAccount && s.bankIfsc && s.bankHolder ? { holder: s.bankHolder, account: s.bankAccount, ifsc: s.bankIfsc, name: s.bankName } : null,
  };
}

// ---- Leads, and who invoices are made out to ----

/** Someone to send a quotation to. Their login is made when the first one goes out. */
export async function createLead(viewer: Viewer, input: unknown): Promise<string> {
  ownerOnly(viewer);
  const { email, ...data } = parse(leadInput, input);
  const db = await getDb();
  return db.transaction(async (tx) => {
    await refuseIfTaken(tx, email);
    const inUse = await tx.select({ colour: workspaces.colour }).from(workspaces).where(and(eq(workspaces.orgId, viewer.orgId), isNull(workspaces.archivedAt)));
    const colour = (COLOURS.find((c) => !inUse.some((w) => w.colour === c.value)) ?? COLOURS[inUse.length % COLOURS.length]!).value;
    const [lead] = await tx.insert(workspaces).values({ ...data, colour, orgId: viewer.orgId, contactEmail: email, lead: true }).returning({ id: workspaces.id });
    await record(tx, viewer, lead!.id, "lead.added");
    return lead!.id;
  });
}

/** Opens the workspace: the lead sees all of it from now on, and the team can be added. */
export async function makeClient(viewer: Viewer, workspaceId: string, input: unknown): Promise<void> {
  ownerOnly(viewer);
  await open(viewer, workspaceId);
  const data = parse(makeClientInput, input);
  const db = await getDb();
  await db.transaction(async (tx) => {
    const [changed] = await tx.update(workspaces).set({ ...data, lead: false, startedOn: dayIn(viewer.timezone) })
      .where(and(eq(workspaces.id, workspaceId), eq(workspaces.lead, true))).returning({ id: workspaces.id });
    if (!changed) throw new UserError("They’re already a client.");
    await tx.insert(stageChanges).values({ workspaceId, stage: "planning" });
    await record(tx, viewer, workspaceId, "client.added");
  });
  await tellClient(viewer, { workspaceId, section: "details", topic: "opened", title: "Your workspace is open", detail: "Send files, say what you need and see how your project is going, all in one place.", href: "/home" });
}

export async function saveBuyer(viewer: Viewer, workspaceId: string, input: unknown): Promise<void> {
  ownerOnly(viewer);
  await open(viewer, workspaceId);
  const data = parse(buyerInput, input);
  const db = await getDb();
  await db.insert(buyers).values({ ...data, workspaceId }).onConflictDoUpdate({ target: buyers.workspaceId, set: data });
}

export async function buyerOf(viewer: Viewer, workspaceId: string): Promise<Buyer | null> {
  ownerOnly(viewer);
  await open(viewer, workspaceId);
  return readBuyer(await getDb(), workspaceId);
}
async function readBuyer(db: Db | Tx, workspaceId: string): Promise<Buyer | null> {
  const [buyer] = await db.select({ name: buyers.name, address: buyers.address, state: buyers.state, gstin: buyers.gstin }).from(buyers).where(eq(buyers.workspaceId, workspaceId));
  return buyer ?? null;
}

/** Everyone a quotation or invoice can go to: clients and leads. */
export async function billable(viewer: Viewer) {
  ownerOnly(viewer);
  const db = await getDb();
  return db.select({
    id: workspaces.id, name: workspaces.name, project: workspaces.project, colour: workspaces.colour, lead: workspaces.lead, email: workspaces.contactEmail, createdAt: workspaces.createdAt,
    accepted: sql<boolean>`exists (select 1 from bills b where b.workspace_id = "workspaces"."id" and b.status = 'accepted')`,
  }).from(workspaces).where(and(eq(workspaces.orgId, viewer.orgId), isNull(workspaces.archivedAt))).orderBy(asc(workspaces.name));
}

// ---- Reading ----

const row = {
  id: bills.id, kind: bills.kind, status: bills.status, number: bills.number, title: bills.title, total: bills.total, issuedOn: bills.issuedOn, endsOn: bills.endsOn,
  createdAt: bills.createdAt, seenAt: bills.seenAt, workspaceId: bills.workspaceId, client: workspaces.name, colour: workspaces.colour, lead: workspaces.lead, paid,
};
const newestFirst = [sql`${bills.issuedOn} desc nulls first`, desc(bills.createdAt)];

/** The owner's list, newest first with drafts on top. */
export async function listBills(viewer: Viewer, filter: { kind?: Kind; workspaceId?: string } = {}) {
  ownerOnly(viewer);
  if (filter.workspaceId && !isId(filter.workspaceId)) return [];
  const db = await getDb();
  const today = dayIn(viewer.timezone);
  const rows = await db.select(row).from(bills).innerJoin(workspaces, eq(workspaces.id, bills.workspaceId))
    .where(and(eq(bills.orgId, viewer.orgId), filter.kind && eq(bills.kind, filter.kind), filter.workspaceId ? eq(bills.workspaceId, filter.workspaceId) : undefined)).orderBy(...newestFirst);
  return rows.map((b) => ({ ...b, state: stateOf(b, today) }));
}
export type BillRow = Awaited<ReturnType<typeof listBills>>[number];

/** What was sent to a client. Never a draft. */
export async function myBills(viewer: Viewer): Promise<BillRow[]> {
  if (viewer.role !== "client") throw new NotFoundError();
  const db = await getDb();
  const today = dayIn(viewer.timezone);
  const rows = await db.select(row).from(bills).innerJoin(workspaces, and(eq(workspaces.id, bills.workspaceId), isNull(workspaces.archivedAt)))
    .innerJoin(clientLogins, and(eq(clientLogins.workspaceId, bills.workspaceId), eq(clientLogins.userId, viewer.id)))
    .where(and(eq(bills.orgId, viewer.orgId), ne(bills.status, "draft"))).orderBy(...newestFirst);
  return rows.map((b) => ({ ...b, state: stateOf(b, today) }));
}

const OWED: State[] = ["due", "part", "overdue"];
/** Totals for a list: what is still to come in, how much of it is late, and what is waiting for an answer. */
export function owed(list: Pick<BillRow, "state" | "total" | "paid">[]) {
  const sum = (states: State[]) => {
    const some = list.filter((b) => states.includes(b.state));
    return { count: some.length, amount: some.reduce((n, b) => n + b.total - b.paid, 0) };
  };
  return { due: sum(OWED), overdue: sum(["overdue"]), waiting: sum(["waiting"]) };
}

/** What came in since the first of this month. TDS went to the tax office, so it isn't counted. */
export async function receivedThisMonth(viewer: Viewer): Promise<number> {
  ownerOnly(viewer);
  const db = await getDb();
  const [sum] = await db.select({ n: sql<number>`coalesce(sum(${payments.amount}), 0)`.mapWith(Number) }).from(payments).innerJoin(bills, eq(bills.id, payments.billId))
    .where(and(eq(bills.orgId, viewer.orgId), ne(payments.method, "tds"), gte(payments.paidOn, `${dayIn(viewer.timezone).slice(0, 7)}-01`)));
  return sum!.n;
}

/**
 * Everything a page needs to show one. A draft shows the details as they are now, and what is still missing before it can go out.
 * A sent one shows the copies made when it was sent.
 */
export async function getBill(viewer: Viewer, id: string) {
  const db = await getDb();
  const bill = await find(db, viewer, id);
  const owner = viewer.role === "owner";
  const [workspace] = await db.select({ id: workspaces.id, name: workspaces.name, project: workspaces.project, colour: workspaces.colour, lead: workspaces.lead, archivedAt: workspaces.archivedAt, contactEmail: workspaces.contactEmail })
    .from(workspaces).where(eq(workspaces.id, bill.workspaceId));
  const [login] = await db.select({ id: users.id, email: users.email, joined: sql<boolean>`${users.passwordHash} is not null` }).from(clientLogins).innerJoin(users, eq(users.id, clientLogins.userId)).where(eq(clientLogins.workspaceId, bill.workspaceId));
  const settings = owner && bill.status === "draft" ? await billingDetails(viewer) : null;
  const seller = bill.seller ?? (settings && sellerFrom(settings));
  const buyer = bill.buyer ?? (owner ? await readBuyer(db, bill.workspaceId) : null);
  const received = await db.select({ id: payments.id, amount: payments.amount, paidOn: payments.paidOn, method: payments.method, reference: payments.reference })
    .from(payments).where(eq(payments.billId, id)).orderBy(asc(payments.paidOn), asc(payments.createdAt));
  const paidSoFar = received.reduce((sum, p) => sum + p.amount, 0);
  const linked = and(eq(bills.orgId, viewer.orgId), ne(bills.status, "draft"), bill.kind === "quotation" ? eq(bills.quotationId, id) : eq(bills.id, bill.quotationId ?? id));
  const [other] = bill.kind === "invoice" && !bill.quotationId ? [] : await db.select({ id: bills.id, number: bills.number }).from(bills).where(linked);
  if (viewer.role === "client" && !bill.seenAt) await db.update(bills).set({ seenAt: new Date() }).where(and(eq(bills.id, id), isNull(bills.seenAt)));
  const logo = (await brandOf(viewer.orgId))?.logo ?? null;
  // 7DOT runs the website, and its logo was on invoices before anyone could upload one.
  const [org] = await db.select({ runsSite: organisations.runsSite }).from(organisations).where(eq(organisations.id, viewer.orgId));
  return {
    bill, logo, sevenDot: !logo && org!.runsSite, workspace: workspace!, login: login ?? null, seller, buyer, payments: received, paid: paidSoFar, balance: bill.total - paidSoFar, other: other ?? null,
    state: stateOf({ ...bill, paid: paidSoFar }, dayIn(viewer.timezone)), sums: totals(bill.lines, !seller || !buyer || seller.state === buyer.state),
  };
}
export type BillPage = Awaited<ReturnType<typeof getBill>>;

// ---- Writing ----

const sumsOf = (lines: Bill["lines"], sameState: boolean) => { const { taxable, tax, total } = totals(lines, sameState); return { taxable, tax, total }; };

/** Makes a draft, or changes one. The client sees nothing until it is sent. */
export async function saveDraft(viewer: Viewer, input: { id?: string; kind?: string; workspaceId?: string } & Record<string, unknown>): Promise<string> {
  ownerOnly(viewer);
  const { validUntil, ...data } = parse(billInput, input);
  const db = await getDb();
  const workspaceId = input.id ? (await find(db, viewer, input.id)).workspaceId : input.workspaceId ?? "";
  await open(viewer, workspaceId);
  return db.transaction(async (tx) => {
    const old = input.id ? await find(tx, viewer, input.id, true) : null;
    if (old && old.status !== "draft") throw new UserError("It has been sent, so it can’t be changed any more. Make a copy instead.");
    const kind = old?.kind ?? (input.kind === "quotation" ? "quotation" : "invoice");
    if (kind === "quotation" && !validUntil) throw new UserError("Choose the last day they can accept it.");
    const [settings] = await tx.select().from(billingSettings).where(eq(billingSettings.orgId, viewer.orgId));
    const buyer = await readBuyer(tx, workspaceId);
    const values = { ...data, validUntil: kind === "quotation" ? validUntil : null, ...sumsOf(data.lines, !settings || !buyer || settings.gstin.slice(0, 2) === buyer.state) };
    if (old) await tx.update(bills).set(values).where(eq(bills.id, old.id));
    const [made] = old ? [old] : await tx.insert(bills).values({ ...values, kind, workspaceId, orgId: viewer.orgId }).returning();
    return made!.id;
  });
}

export async function deleteDraft(viewer: Viewer, id: string): Promise<void> {
  ownerOnly(viewer);
  const db = await getDb();
  await find(db, viewer, id);
  const gone = await db.delete(bills).where(and(eq(bills.id, id), eq(bills.status, "draft"))).returning({ id: bills.id });
  if (!gone.length) throw new UserError(MOVED_ON);
}

/** A new draft with the same content, for the same client. */
export async function copyBill(viewer: Viewer, id: string, kind?: Kind): Promise<string> {
  ownerOnly(viewer);
  const db = await getDb();
  const old = await find(db, viewer, id);
  await open(viewer, old.workspaceId);
  const { workspaceId, orgId, title, lines, terms, dueDays, taxable, tax, total } = old;
  const next = kind ?? old.kind;
  const [made] = await db.insert(bills).values({ workspaceId, orgId, title, lines, terms, dueDays, taxable, tax, total, kind: next, validUntil: next === "quotation" ? addDays(dayIn(viewer.timezone), 15) : null }).returning({ id: bills.id });
  return made!.id;
}

/** The next number of this year's series. Taken inside the change that uses it, so a number is never skipped or given out twice. */
async function nextNumber(tx: Tx, settings: Settings, kind: Kind, day: Day): Promise<string> {
  const prefix = kind === "quotation" ? settings.quotationPrefix : settings.invoicePrefix;
  const [series] = await tx.insert(billSeries).values({ orgId: settings.orgId, series: `${prefix}/${taxYear(day)}`, last: 1 })
    .onConflictDoUpdate({ target: [billSeries.orgId, billSeries.series], set: { last: sql`${billSeries.last} + 1` } }).returning({ last: billSeries.last });
  return billNumber(prefix, day, series!.last);
}

/** The last part of sending: everything that stays fixed from here on. */
function issued(settings: Settings, buyer: Buyer, bill: Pick<Bill, "kind" | "lines" | "dueDays" | "validUntil">, number: string, today: Day) {
  const seller = sellerFrom(settings);
  return {
    status: "sent" as const, number, seller, buyer, issuedOn: today, sentAt: new Date(), ...sumsOf(bill.lines, seller.state === buyer.state),
    endsOn: bill.kind === "quotation" ? bill.validUntil! : addDays(today, bill.dueDays),
    reminded: bill.kind === "invoice" ? remindersBy(-bill.dueDays) : 0, // With little time to pay, the first reminder would only repeat this.
  };
}

/**
 * Gives it a number and shows it to the client. If they can't sign in yet, this makes their login,
 * and returns the token for the link where they choose a password.
 */
export async function sendBill(viewer: Viewer, id: string, email?: unknown): Promise<{ token: string | null; name: string }> {
  ownerOnly(viewer);
  const db = await getDb();
  const today = dayIn(viewer.timezone);
  const { workspace } = await open(viewer, (await find(db, viewer, id)).workspaceId);
  const sent = await db.transaction(async (tx) => {
    const bill = await find(tx, viewer, id, true);
    if (bill.status !== "draft") throw new UserError(MOVED_ON);
    const [settings] = await tx.select().from(billingSettings).where(eq(billingSettings.orgId, viewer.orgId));
    if (!settings) throw new UserError("Add your billing details first.");
    const buyer = await readBuyer(tx, bill.workspaceId);
    if (!buyer) throw new UserError(`Add who to bill at ${workspace.name} first.`);
    if (bill.kind === "quotation" && (!bill.validUntil || bill.validUntil < today)) throw new UserError("The last day to accept it has passed. Edit it and choose a later one.");
    const values = issued(settings, buyer, bill, await nextNumber(tx, settings, bill.kind, today), today);
    if (values.total <= 0) throw new UserError("The total is zero. Add a price first.");
    await tx.update(bills).set(values).where(eq(bills.id, id));
    await record(tx, viewer, workspace.id, `${bill.kind}.sent`, { subject: values.number, itemId: id });

    const [login] = await tx.select({ id: users.id, joined: sql<boolean>`${users.passwordHash} is not null` }).from(clientLogins).innerJoin(users, eq(users.id, clientLogins.userId)).where(eq(clientLogins.workspaceId, workspace.id));
    const token = login ? (login.joined ? null : await createInvite(tx, login.id))
      : await inviteClientLogin(tx, viewer, workspace, parse(emailInput, email || workspace.contactEmail || ""));
    return { ...values, token, kind: bill.kind, title: bill.title, workspaceId: workspace.id, name: workspace.name };
  });
  if (!sent.token) await tellAbout(viewer, { id, ...sent }, today);
  return { token: sent.token, name: sent.name };
}

/** Tells the client a new quotation or invoice is there. */
async function tellAbout(actor: Viewer, bill: { id: string; kind: Kind; workspaceId: string; number: string; title: string; total: number; endsOn: Day }, today: Day) {
  const until = longDate(bill.endsOn, today);
  await tellClient(actor, {
    workspaceId: bill.workspaceId, section: "billing", topic: topic(bill.id), href: `/home/billing/${bill.id}`,
    title: `${KIND_LABEL[bill.kind]} ${bill.number} for ${money(bill.total)}`,
    detail: `${bill.title}. ${bill.kind === "quotation" ? `You can accept it until ${until}.` : `Please pay by ${until}.`}`,
  });
}

/** Takes back a quotation nobody answered, or cancels an invoice nobody paid. The number stays used, as GST asks. */
export async function cancelBill(viewer: Viewer, id: string, why: unknown): Promise<void> {
  ownerOnly(viewer);
  const reason = parse(reasonInput, why ?? "");
  const db = await getDb();
  const bill = await db.transaction(async (tx) => {
    const bill = await find(tx, viewer, id, true);
    if (bill.status !== "sent") throw new UserError(MOVED_ON);
    if (bill.kind === "invoice") {
      if (!reason) throw new UserError("Say why it’s cancelled. The client sees this.");
      const [some] = await tx.select({ id: payments.id }).from(payments).where(eq(payments.billId, id)).limit(1);
      if (some) throw new UserError("Money has come in for this invoice, so it can’t be cancelled. Remove the payments first if they were a mistake.");
    }
    await tx.update(bills).set({ status: "cancelled", reason, answeredAt: new Date(), answeredBy: viewer.id }).where(eq(bills.id, id));
    await record(tx, viewer, bill.workspaceId, bill.kind === "quotation" ? "quotation.withdrawn" : "invoice.cancelled", { subject: bill.number, detail: reason, itemId: id });
    return bill;
  });
  await tellClient(viewer, {
    workspaceId: bill.workspaceId, section: "billing", topic: topic(id), href: `/home/billing/${id}`, detail: reason ?? undefined,
    title: bill.kind === "quotation" ? `Quotation ${bill.number} was withdrawn` : `Invoice ${bill.number} was cancelled. You don’t need to pay it`,
  });
}

/**
 * Accepting makes the invoice and sends it, in one go. The client can do it until the last day.
 * The owner can do it for them at any time, for example after a call.
 */
export async function acceptQuotation(viewer: Viewer, id: string): Promise<string> {
  const db = await getDb();
  const today = dayIn(viewer.timezone);
  const made = await db.transaction(async (tx) => {
    const quotation = await find(tx, viewer, id, true);
    if (quotation.kind !== "quotation") throw new NotFoundError();
    if (quotation.status !== "sent") throw new UserError(MOVED_ON);
    if (viewer.role === "client" && quotation.endsOn! < today) throw new UserError("The last day to accept this has passed. Ask for a new quotation.");
    const [settings] = await tx.select().from(billingSettings).where(eq(billingSettings.orgId, viewer.orgId));
    if (!settings) throw new NotFoundError();
    await tx.update(bills).set({ status: "accepted", answeredAt: new Date(), answeredBy: viewer.id }).where(eq(bills.id, id));
    const { workspaceId, orgId, title, lines, terms, dueDays } = quotation;
    const content = { kind: "invoice" as const, lines, dueDays, validUntil: null };
    // Made out to whoever the quotation was, so the price is exactly the one they said yes to.
    const values = issued(settings, quotation.buyer!, content, await nextNumber(tx, settings, "invoice", today), today);
    const [invoice] = await tx.insert(bills).values({ ...content, ...values, workspaceId, orgId, title, terms, quotationId: id }).returning({ id: bills.id });
    await record(tx, viewer, workspaceId, viewer.role === "client" ? "quotation.accepted" : "quotation.accepted.for", { subject: quotation.number, detail: `Invoice ${values.number} was made and sent`, itemId: id });
    return { ...values, id: invoice!.id, kind: "invoice" as const, workspaceId, title, quotation: quotation.number! };
  });
  if (viewer.role === "client") {
    await notify(viewer, { workspaceId: made.workspaceId, section: "billing", title: `${viewer.name} accepted quotation ${made.quotation}`, detail: `Invoice ${made.number} for ${money(made.total)} was sent to them.`, href: `/billing/${id}` }, []);
    // Clients have no inbox, so this is how the invoice reaches their mailbox as well.
    await tellClient({ ...viewer, id: "" }, { workspaceId: made.workspaceId, section: "billing", topic: topic(made.id), title: `Invoice ${made.number} for ${money(made.total)}`, detail: `Thank you for accepting. Please pay by ${longDate(made.endsOn, today)}.`, href: `/home/billing/${made.id}` });
  } else await tellAbout(viewer, made, today);
  return made.id;
}

export async function declineQuotation(viewer: Viewer, id: string, why: unknown): Promise<void> {
  if (viewer.role !== "client") throw new NotFoundError();
  const reason = parse(reasonInput, why ?? "");
  const db = await getDb();
  const bill = await db.transaction(async (tx) => {
    const bill = await find(tx, viewer, id, true);
    if (bill.kind !== "quotation") throw new NotFoundError();
    if (bill.status !== "sent") throw new UserError(MOVED_ON);
    await tx.update(bills).set({ status: "declined", reason, answeredAt: new Date(), answeredBy: viewer.id }).where(eq(bills.id, id));
    await record(tx, viewer, bill.workspaceId, "quotation.declined", { subject: bill.number, detail: reason, itemId: id });
    return bill;
  });
  await notify(viewer, { workspaceId: bill.workspaceId, section: "billing", title: `${viewer.name} declined quotation ${bill.number}`, detail: reason ?? undefined, href: `/billing/${id}` }, []);
}

// ---- Payments ----

export async function addPayment(viewer: Viewer, id: string, input: unknown): Promise<void> {
  ownerOnly(viewer);
  const data = parse(paymentInput, input);
  if (data.paidOn > dayIn(viewer.timezone)) throw new UserError("That day hasn’t come yet.");
  const db = await getDb();
  const { bill, left } = await db.transaction(async (tx) => {
    const bill = await find(tx, viewer, id, true); // Locked, so two payments at once can't add up to too much.
    if (bill.kind !== "invoice" || bill.status !== "sent") throw new UserError("Payments can only be added to an invoice that was sent.");
    const [sum] = await tx.select({ n: sql<number>`coalesce(sum(${payments.amount}), 0)`.mapWith(Number) }).from(payments).where(eq(payments.billId, id));
    const left = bill.total - sum!.n - data.amount;
    if (left < 0) throw new UserError(left + data.amount > 0 ? `Only ${money(left + data.amount)} is still to be paid.` : "This invoice is already paid.");
    await tx.insert(payments).values({ ...data, billId: id, createdBy: viewer.id });
    await record(tx, viewer, bill.workspaceId, "payment.added", { subject: bill.number, detail: money(data.amount), itemId: id });
    return { bill, left };
  });
  await tellClient(viewer, {
    workspaceId: bill.workspaceId, section: "billing", topic: topic(id), href: `/home/billing/${id}`,
    title: left ? `${money(data.amount)} received for invoice ${bill.number}` : `Invoice ${bill.number} is paid. Thank you`,
    detail: left ? `${money(left)} is still to be paid.` : `${METHOD_LABEL[data.method]}, ${money(data.amount)}.`,
  });
}

/** For one that was typed in by mistake. */
export async function removePayment(viewer: Viewer, paymentId: string): Promise<void> {
  ownerOnly(viewer);
  if (!isId(paymentId)) throw new NotFoundError();
  const db = await getDb();
  await db.transaction(async (tx) => {
    const [payment] = await tx.select({ id: payments.id, amount: payments.amount, billId: payments.billId }).from(payments).where(eq(payments.id, paymentId));
    if (!payment) throw new NotFoundError();
    const bill = await find(tx, viewer, payment.billId, true);
    const gone = await tx.delete(payments).where(eq(payments.id, paymentId)).returning({ id: payments.id });
    if (!gone.length) throw new NotFoundError();
    await record(tx, viewer, bill.workspaceId, "payment.removed", { subject: bill.number, detail: money(payment.amount), itemId: bill.id });
    await tx.delete(notices).where(and(eq(notices.workspaceId, bill.workspaceId), eq(notices.topic, topic(bill.id)), isNull(notices.readAt), isNull(notices.emailedAt)));
  });
}

/** Reminds clients about invoices that are nearly or already late, during the day, and tells the owner once when one becomes late. */
export async function remindAboutPayments(now = new Date()): Promise<number> {
  const db = await getDb();
  // The earliest reminder is two days ahead. One day more covers every time zone.
  const soon = addDays(now.toISOString().slice(0, 10), 1 - REMIND_ON[0]);
  const open = await db.select({
    id: bills.id, orgId: bills.orgId, workspaceId: bills.workspaceId, number: bills.number, title: bills.title, total: bills.total, endsOn: bills.endsOn, reminded: bills.reminded, paid,
    client: workspaces.name, timezone: organisations.timezone, on: billingSettings.reminders,
  }).from(bills).innerJoin(workspaces, and(eq(workspaces.id, bills.workspaceId), isNull(workspaces.archivedAt)))
    .innerJoin(organisations, eq(organisations.id, bills.orgId)).innerJoin(billingSettings, eq(billingSettings.orgId, bills.orgId))
    .where(and(eq(bills.kind, "invoice"), eq(bills.status, "sent"), lte(bills.endsOn, soon), lt(bills.reminded, REMIND_ON.length)));
  let reminded = 0;
  for (const bill of open) {
    const hour = Number(clock(now, bill.timezone).split(":")[0]);
    const today = dayIn(bill.timezone, now);
    const late = daysBetween(bill.endsOn!, today);
    const step = remindersBy(late);
    const left = bill.total - bill.paid;
    if (left <= 0 || step <= bill.reminded || hour < 9 || hour > 21) continue;
    await db.transaction(async (tx) => {
      // Counted first, so two servers can't both send it. After a long stop only the latest goes out.
      const [mine] = await tx.update(bills).set({ reminded: step }).where(and(eq(bills.id, bill.id), eq(bills.status, "sent"), lt(bills.reminded, step))).returning({ id: bills.id });
      if (!mine) return;
      const news = { workspaceId: bill.workspaceId, section: "billing" as const, topic: topic(bill.id) };
      if (bill.on) {
        const [client] = await tx.select({ id: users.id }).from(clientLogins).innerJoin(users, eq(users.id, clientLogins.userId)).where(and(eq(clientLogins.workspaceId, bill.workspaceId), isNull(users.disabledAt)));
        if (client) {
          await tx.delete(notices).where(and(eq(notices.userId, client.id), eq(notices.topic, news.topic), isNull(notices.readAt)));
          await tx.insert(notices).values({
            ...news, userId: client.id, href: `/home/billing/${bill.id}`,
            title: late > 0 ? `Invoice ${bill.number} is overdue` : `Invoice ${bill.number} is due ${late === 0 ? "today" : late === -1 ? "tomorrow" : `on ${longDate(bill.endsOn!, today)}`}`,
            detail: `${money(left)} ${late > 0 ? `was due on ${longDate(bill.endsOn!, today)}` : "is still to be paid"}. If you already paid, you can ignore this.`,
          });
        }
      }
      if (late > 0 && bill.reminded < remindersBy(1)) {
        const [owner] = await tx.select({ id: users.id }).from(users).where(and(eq(users.orgId, bill.orgId), eq(users.role, "owner")));
        if (owner) await tx.insert(notices).values({ ...news, userId: owner.id, href: `/billing/${bill.id}`, title: `${bill.client}’s invoice ${bill.number} is overdue`, detail: `${money(left)} was due on ${longDate(bill.endsOn!, today)}.` });
      }
      reminded++;
    });
  }
  return reminded;
}

