import { and, desc, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { getDb } from "@/db";
import { bills, notices, users, workspaces } from "@/db/schema";
import { amount, billNumber, inWords, lineSums, money, readHundredths, remindersBy, stateOf, stateTax, taxKind, taxYear, totals, upiLink, usualGst, validGstin } from "@/lib/billing";
import { countryChoices, COUNTRIES, matching } from "@/lib/countries";
import { addDays, dayIn } from "@/lib/dates";
import { readInvite, type Viewer } from "@/server/accounts";
import { accessTo } from "@/server/access";
import { history } from "@/server/activity";
import { acceptQuotation, addPayment, billable, billingDetails, buyerOf, cancelBill, copyBill, createLead, declineQuotation, deleteDraft, firstInvoice, getBill, listBills, makeClient, myBills, owed, receivedThisMonth, remindAboutPayments, removePayment, saveBillingDetails, saveBuyer, saveDraft, sellerNow, sendBill, setReminders } from "@/server/billing";
import { NotFoundError, UserError } from "@/server/errors";
import { listDocuments } from "@/server/documents";
import { listRequirements } from "@/server/requirements";
import { search } from "@/server/search";
import { archiveWorkspace, listWorkspaces } from "@/server/workspaces";
import { agency, join } from "./setup";

const MH = "27AAPFU0939F1ZV";
const line = { name: "Website design", detail: "", sac: "998314", quantity: "1", rate: "1,00,000", discount: "0", gst: 18 };
const draft = (over: object = {}) => ({ title: "Website", lines: JSON.stringify([line]), terms: "", validUntil: "", dueDays: "7", ...over });
const details = { name: "7DOT", address: "1 Test Road, Mumbai", gstin: MH, email: "", phone: "", signatory: "Atul", bankHolder: "7DOT", bankAccount: "0012 3456 789", bankIfsc: "hdfc0001234", bankName: "HDFC", upiId: "atul@okbank", quotationPrefix: "quo", invoicePrefix: "INV", sac: "998314", terms: "", dueDays: "7", nextInvoice: "" };

describe("money", () => {
  it("splits GST inside a state, and not between states", () => {
    const lines = [{ quantity: 100, rate: 100_000_00, discount: 0, gst: 18 }];
    expect(totals(lines, true)).toMatchObject({ taxable: 100_000_00, cgst: 9_000_00, sgst: 9_000_00, igst: 0, total: 118_000_00, roundOff: 0 });
    expect(totals(lines, false)).toMatchObject({ cgst: 0, sgst: 0, igst: 18_000_00, total: 118_000_00 });
  });
  it("takes the discount off before tax, adds up each rate, and shows the rounding", () => {
    const t = totals([{ quantity: 150, rate: 999_99, discount: 1000, gst: 18 }, { quantity: 100, rate: 500_00, discount: 0, gst: 5 }, { quantity: 100, rate: 100_00, discount: 0, gst: 18 }], true);
    expect(lineSums({ quantity: 150, rate: 999_99, discount: 1000 })).toEqual({ gross: 1499_99, off: 150_00, taxable: 1349_99 });
    expect(t.rows).toEqual([{ gst: 5, taxable: 500_00, cgst: 12_50, sgst: 12_50, igst: 0 }, { gst: 18, taxable: 1449_99, cgst: 130_50, sgst: 130_50, igst: 0 }]);
    expect(t.total).toBe(2236_00);
    expect(t.taxable + t.tax + t.roundOff).toBe(t.total);
    expect(t.total % 100).toBe(0);
  });
  it("reads and writes rupees the Indian way", () => {
    expect(money(1_25_000_00)).toBe("₹1,25,000");
    expect(money(1_25_000_50)).toBe("₹1,25,000.50");
    expect(amount(12_34_567_00)).toBe("12,34,567.00");
    expect([readHundredths("1,25,000.5"), readHundredths("₹ 40"), readHundredths("1.005"), readHundredths("-3"), readHundredths("1e5"), readHundredths("")]).toEqual([1_25_000_50, 40_00, null, null, null, null]);
    expect(inWords(1_25_000_00)).toBe("Rupees One Lakh Twenty-Five Thousand Only");
    expect(inWords(12_03_40_519_07)).toBe("Rupees Twelve Crore Three Lakh Forty Thousand Five Hundred Nineteen and Seven Paise Only");
    expect(inWords(100_00)).toBe("Rupees One Hundred Only");
  });
  it("knows the tax year, and keeps numbers within 16 characters", () => {
    expect([taxYear("2026-12-30"), taxYear("2027-03-31"), taxYear("2027-04-01"), taxYear("2099-05-01")]).toEqual(["26-27", "26-27", "27-28", "99-00"]);
    expect(billNumber("INV", "2026-12-30", 7)).toBe("INV/26-27/0007");
    expect(billNumber("ABCD", "2026-12-30", 99_999)).toHaveLength(16);
  });
  it("catches a mistyped GSTIN", () => {
    expect([MH, "27AAPFU0939F1ZW", "28AAPFU0939F1ZV", "27AAPFU0939F1Z", "99AAPFU0939F1ZV"].map(validGstin)).toEqual([true, false, false, false, false]);
    expect([stateTax("27"), stateTax("07"), stateTax("04")]).toEqual(["SGST", "SGST", "UTGST"]);
  });
  it("makes a UPI link that can't be tampered with by a name", () => {
    const link = upiLink({ upiId: "atul@okbank", name: "A & B?am=1" }, 1180_50, "INV/26-27/0001");
    expect(link).toBe("upi://pay?pa=atul@okbank&pn=A%20%26%20B%3Fam%3D1&am=1180.50&cu=INR&tn=INV%2F26-27%2F0001");
  });
  it("works out where a bill stands", () => {
    const invoice = { kind: "invoice" as const, status: "sent" as const, endsOn: "2026-12-30", total: 100, paid: 0 };
    expect(stateOf(invoice, "2026-12-30")).toBe("due");
    expect(stateOf({ ...invoice, paid: 40 }, "2026-12-30")).toBe("part");
    expect(stateOf({ ...invoice, paid: 40 }, "2026-12-31")).toBe("overdue");
    expect(stateOf({ ...invoice, paid: 100 }, "2027-12-31")).toBe("paid");
    expect(stateOf({ ...invoice, kind: "quotation" }, "2026-12-31")).toBe("expired");
    expect([-3, -2, 0, 1, 6, 7, 14, 90].map(remindersBy)).toEqual([0, 1, 1, 2, 2, 3, 4, 4]);
  });
});

let a: Awaited<ReturnType<typeof agency>>;
let b: Awaited<ReturnType<typeof agency>>;
const today = dayIn("Asia/Kolkata");
const inside = { name: "Ralvon Pvt Ltd", address: "2 Test Street, Pune", gstin: "", state: "27" };
const make = (kind: string, over: object = {}, who = a) => saveDraft(who.owner, { ...draft(over), kind, workspaceId: who.ralvon.id });
const sendInvoice = async (over: object = {}) => { const id = await make("invoice", over); await sendBill(a.owner, id); return id; };
const sendQuotation = async (over: object = {}) => { const id = await make("quotation", { validUntil: addDays(today, 10), ...over }); await sendBill(a.owner, id); return id; };
const newsFor = async (viewer: { id: string }) => (await (await getDb()).select().from(notices).where(and(eq(notices.userId, viewer.id), eq(notices.section, "billing"))).orderBy(desc(notices.createdAt)));

beforeAll(async () => { [a, b] = [await agency(), await agency("Other")]; });

describe("before the first one", () => {
  it("catches what was typed wrong, and saves nothing half done", async () => {
    const id = await make("invoice");
    for (const [over, says] of [[{ gstin: "27AAPFU0939F1ZW" }, "That GSTIN isn’t right"], [{ country: "XX" }, "Choose the country"], [{ gstin: "", country: "IN", state: "Texas" }, "Choose the state"], [{ bankIfsc: "123" }, "An IFSC"], [{ bankAccount: "12AB" }, "6 to 18 digits"], [{ upiId: "nope" }, "UPI ID"], [{ invoicePrefix: "QUO" }, "different letters"], [{ sac: "12" }, "SAC"]] as const) {
      await expect(saveBillingDetails(a.owner, { ...details, ...over })).rejects.toThrow(says);
    }
    expect(await billingDetails(a.owner)).toBeNull();
    expect(await firstInvoice(a.owner)).toMatchObject({ next: 1 });
    await saveBillingDetails(a.owner, { ...details, nextInvoice: "42" });
    expect(await billingDetails(a.owner)).toMatchObject({ bankAccount: "00123456789", bankIfsc: "HDFC0001234", quotationPrefix: "QUO", country: "IN", state: "27" });
    await saveBuyer(a.owner, a.ralvon.id, inside);
    await sendBill(a.owner, id);
    expect((await getBill(a.owner, id)).bill).toMatchObject({ number: `INV/${taxYear(today)}/0042`, issuedOn: today, endsOn: addDays(today, 7), total: 118_000_00 });
    // Numbers may not skip, so from now on the start can't be changed.
    expect(await firstInvoice(a.owner)).toBeNull();
    await saveBillingDetails(a.owner, { ...details, nextInvoice: "90" });
    expect((await getBill(a.owner, await sendInvoice())).bill.number).toBe(`INV/${taxYear(today)}/0043`);
  });

  it("refuses lines that make no sense", async () => {
    for (const [over, says] of [[{ quantity: "0" }, "can’t be zero"], [{ rate: "abc" }, "as a number"], [{ rate: "-5" }, "as a number"], [{ discount: "101" }, "too high"], [{ gst: 101 }, "too high"], [{ gst: "abc" }, "as a number"], [{ sac: "12" }, "SAC"], [{ quantity: "9999", rate: "9999999" }, "₹10 crore"]] as const) {
      await expect(make("invoice", { lines: JSON.stringify([{ ...line, ...over }]) })).rejects.toThrow(says);
    }
    await expect(make("invoice", { lines: "[]" })).rejects.toThrow("at least one line");
    await expect(make("invoice", { lines: "{oops" })).rejects.toThrow(UserError);
    await expect(make("invoice", { lines: JSON.stringify([{ ...line, name: "", rate: "" }]) })).rejects.toThrow("at least one line");
    await expect(sendInvoice({ lines: JSON.stringify([{ ...line, rate: "0" }]) })).rejects.toThrow("The total is zero");
  });

  it("a number that was refused isn't lost", async () => {
    const numbers = (await listBills(a.owner, { kind: "invoice" })).flatMap((i) => i.number ?? []);
    const next = (await getBill(a.owner, await sendInvoice())).bill.number!;
    expect(Number(next.slice(-4))).toBe(Math.max(...numbers.map((n) => Number(n.slice(-4)))) + 1);
  });

  it("two sent at the same moment get two numbers", async () => {
    const ids = await Promise.all([make("invoice"), make("invoice"), make("invoice")]);
    await Promise.all(ids.map((id) => sendBill(a.owner, id)));
    const numbers = await Promise.all(ids.map(async (id) => (await getBill(a.owner, id)).bill.number));
    expect(new Set(numbers).size).toBe(3);
  });
});

describe("with things missing", () => {
  let c: Awaited<ReturnType<typeof agency>>;
  const bare = (kind: string, over: object = {}) => saveDraft(c.owner, { kind, workspaceId: c.ralvon.id, title: "", lines: JSON.stringify([{ rate: "500" }]), ...over });
  beforeAll(async () => { c = await agency("Bare"); });

  it("an invoice needs a price and nothing else", async () => {
    const id = await bare("invoice", { dueDays: "" });
    const draft = await getBill(c.owner, id);
    expect(draft).toMatchObject({ saved: { seller: false, buyer: false }, tax: "gst", seller: { name: c.owner.orgName, address: null, gstin: null, bank: null }, buyer: { name: "ralvon", address: null, country: null, state: null } });
    expect(draft.bill.lines).toEqual([{ name: draft.bill.title, detail: null, sac: null, quantity: 100, rate: 500_00, discount: 0, gst: 0 }]);
    await sendBill(c.owner, id);
    const sent = await getBill(c.ralvon.client, id);
    expect(sent.bill).toMatchObject({ number: `INV/${taxYear(today)}/0001`, total: 500_00, tax: 0, endsOn: null, dueDays: null });
    expect(sent.state).toBe("due");
    // Without a last day it's never late, so nobody is reminded.
    await remindAboutPayments(new Date(Date.now() + 90 * 86_400_000));
    const [news] = await newsFor(c.ralvon.client);
    expect([news!.title, news!.detail]).toEqual([`Invoice ${sent.bill.number} for ₹500`, `${sent.bill.title}.`]);
    await addPayment(c.owner, id, { amount: "500", paidOn: today, method: "cash", reference: "" });
    expect((await getBill(c.owner, id)).state).toBe("paid");
  });

  it("reminders work without billing details", async () => {
    const id = await bare("invoice", { dueDays: "1" });
    await sendBill(c.owner, id);
    await remindAboutPayments(new Date(`${addDays(today, 2)}T11:00:00+05:30`));
    expect((await newsFor(c.ralvon.client))[0]!.title).toMatch(/is overdue$/);
  });

  it("a quotation without a last day can be accepted at any time, and its copy has none either", async () => {
    const id = await bare("quotation", { validUntil: "", dueDays: "" });
    await sendBill(c.owner, id);
    expect((await getBill(c.ralvon.client, id)).state).toBe("waiting");
    expect((await getBill(c.owner, await copyBill(c.owner, id))).bill.validUntil).toBeNull();
    const invoice = await getBill(c.ralvon.client, await acceptQuotation(c.ralvon.client, id));
    expect(invoice.bill).toMatchObject({ status: "sent", endsOn: null, total: 500_00 });
  });

  it("someone without an email gets a number too, and a login later shows it", async () => {
    const lead = await createLead(c.owner, { name: "Walk-in", project: "Logo", email: "" });
    const id = await bare("invoice", { workspaceId: lead });
    expect(await sendBill(c.owner, id, "")).toEqual({ token: null, name: "Walk-in" });
    expect((await getBill(c.owner, id)).bill).toMatchObject({ status: "sent", number: expect.stringMatching(/^INV/) });
    expect((await getBill(c.owner, id)).login).toBeNull();
    const { token } = await sendBill(c.owner, await bare("invoice", { workspaceId: lead }), "walkin@test.example");
    expect((await myBills(await join(token!))).map((x) => x.id)).toContain(id);
    await makeClient(c.owner, lead, { project: "Logo", launchOn: "" });
  });

  it("half of the details is fine, and letters left empty go back to the usual ones", async () => {
    await saveBillingDetails(c.owner, { name: "", address: "Only an address", invoicePrefix: "", quotationPrefix: "", dueDays: "" });
    expect(await sellerNow(c.owner)).toEqual({ name: c.owner.orgName, address: "Only an address", country: null, state: null, gstin: null, email: null, phone: null, signatory: null, upiId: null, bank: null });
    expect(await billingDetails(c.owner)).toMatchObject({ invoicePrefix: "INV", quotationPrefix: "QUO", dueDays: null });
    await saveBillingDetails(c.owner, { country: "IN", bankAccount: "123456789" });
    expect((await sellerNow(c.owner)).bank).toEqual({ holder: null, account: "123456789", ifsc: null, name: null });
  });

  it("clients and agencies can be in any country", async () => {
    const taxed = { lines: JSON.stringify([{ name: "Work", rate: "1000", gst: "18" }]) };
    await saveBillingDetails(c.owner, { gstin: MH });
    await saveBuyer(c.owner, c.ralvon.id, { country: "US", state: "Texas", gstin: "12-3456789", address: "1 Main St" });
    expect(await getBill(c.owner, await bare("invoice", taxed))).toMatchObject({ tax: "gst", sums: { tax: 180_00, cgst: 0 }, buyer: { country: "US", state: "Texas", gstin: "12-3456789" } });
    await saveBuyer(c.owner, c.ralvon.id, { country: "IN" });
    expect(await getBill(c.owner, await bare("invoice", taxed))).toMatchObject({ tax: "gst", sums: { total: 1180_00, cgst: 0 } });
    // An agency abroad has its own rates, bank codes and tax number.
    await saveBillingDetails(c.owner, { country: "GB", state: "", gstin: "gb123456789", bankAccount: "GB29 NWBK 6016 1331 9268 19", bankIfsc: "NWBKGB2L" });
    const id = await bare("invoice", { lines: JSON.stringify([{ name: "Work", rate: "1000", gst: "17.5" }]) });
    expect(await getBill(c.owner, id)).toMatchObject({ tax: "tax", seller: { gstin: "GB123456789", bank: { account: "GB29NWBK60161331926819", ifsc: "NWBKGB2L" } }, sums: { tax: 175_00, total: 1175_00 } });
  });

  it("GST is filled in for work within India, and not for or from abroad", () => {
    const at = (country: string | null) => ({ country, state: null, gstin: null });
    expect([usualGst(at("IN"), at("IN"), ""), usualGst(at(null), at(null), "Asia/Kolkata"), usualGst(at("IN"), at("US"), ""), usualGst(at("GB"), at("GB"), ""), usualGst(at(null), at(null), "Europe/London")]).toEqual([18, 18, 0, 0, 0]);
  });

  it("bills sent before that keep the CGST and SGST, or IGST, they went out with", async () => {
    const [mh, ka] = [{ state: "27", gstin: MH }, { state: "29", gstin: null }];
    expect([taxKind(mh, mh), taxKind(mh, ka)]).toEqual(["split", "igst"]);
    const id = await sendInvoice();
    const old = (await getBill(a.owner, id)).bill;
    const { country: _, ...seller } = old.seller!;
    await (await getDb()).update(bills).set({ seller }).where(eq(bills.id, id));
    expect(await getBill(a.ralvon.client, id)).toMatchObject({ tax: "split", sums: { cgst: 9_000_00, sgst: 9_000_00, total: 118_000_00 } });
  });
});

describe("the list of countries", () => {
  const names = (typed: string) => matching(countryChoices, typed).map((c) => c.label);
  it("has them all, and narrows down from the first letter", () => {
    expect(Object.keys(COUNTRIES)).toHaveLength(249);
    expect(names("")).toHaveLength(249);
    expect(names("i")).toEqual(["Iceland", "India", "Indonesia", "Iran", "Iraq", "Ireland", "Isle of Man", "Israel", "Italy"]);
    expect(names("Ind")).toEqual(["India", "Indonesia", "British Indian Ocean Territory"]);
    expect(names("united")).toEqual(["United Arab Emirates", "United Kingdom", "United States", "United States Outlying Islands"]);
    expect([names("usa"), names("uk")[0], names("dubai"), names("cote"), names("turkey"), names("zzz")]).toEqual([["United States"], "Ukraine", ["United Arab Emirates"], ["Côte d’Ivoire"], ["Türkiye"], []]);
    expect(names("uk")).toContain("United Kingdom");
  });
});

describe("who sees what", () => {
  it("team members, other clients and other agencies get nothing at all", async () => {
    const [sent, unsent] = [await sendInvoice(), await make("invoice")];
    for (const viewer of [a.ekansh, a.kite.client, b.owner, b.ralvon.client]) await expect(getBill(viewer, sent)).rejects.toThrow(NotFoundError);
    await expect(getBill(a.ralvon.client, unsent)).rejects.toThrow(NotFoundError);
    await expect(getBill(a.owner, "nonsense")).rejects.toThrow(NotFoundError);
    expect((await myBills(a.kite.client)).length).toBe(0);
    expect((await myBills(a.ralvon.client)).map((x) => x.id)).toContain(sent);
    expect((await myBills(a.ralvon.client)).some((x) => x.status === "draft")).toBe(false);
    expect(await listBills(b.owner)).toEqual([]);
  });

  it("only the owner can change anything, except answering a quotation", async () => {
    const sent = await sendInvoice();
    for (const viewer of [a.ekansh, a.ralvon.client]) {
      const tries: (() => Promise<unknown>)[] = [
        () => listBills(viewer), () => billable(viewer), () => billingDetails(viewer), () => saveBillingDetails(viewer, details), () => setReminders(viewer, false), () => buyerOf(viewer, a.ralvon.id),
        () => saveBuyer(viewer, a.ralvon.id, inside), () => saveDraft(viewer, { ...draft(), kind: "invoice", workspaceId: a.ralvon.id }), () => sendBill(viewer, sent), () => cancelBill(viewer, sent, "No"),
        () => copyBill(viewer, sent), () => deleteDraft(viewer, sent), () => addPayment(viewer, sent, {}), () => removePayment(viewer, sent), () => createLead(viewer, {}), () => makeClient(viewer, a.ralvon.id, {}), () => receivedThisMonth(viewer),
      ];
      for (const attempt of tries) await expect(attempt()).rejects.toThrow(NotFoundError);
    }
    const quotation = await sendQuotation();
    for (const viewer of [a.ekansh, a.kite.client, b.owner, b.ralvon.client]) await expect(acceptQuotation(viewer, quotation)).rejects.toThrow(NotFoundError);
    for (const viewer of [a.ekansh, a.kite.client, a.owner]) await expect(declineQuotation(viewer, quotation, "")).rejects.toThrow(NotFoundError);
    // Another agency can't write into this one either.
    await expect(saveDraft(b.owner, { ...draft(), kind: "invoice", workspaceId: a.ralvon.id })).rejects.toThrow(NotFoundError);
    await expect(addPayment(b.owner, sent, { amount: "1", paidOn: today, method: "upi", reference: "" })).rejects.toThrow(NotFoundError);
  });

  it("the history of it is for the owner only", async () => {
    const mine = await history(a.owner, a.ralvon.id, { section: "billing" });
    expect(mine.items.length).toBeGreaterThan(0);
    expect(mine.items[0]!.href).toMatch(/^\/billing\//);
    const theirs = await history(a.ekansh, a.ralvon.id);
    expect(theirs.sections).not.toContain("billing");
    expect(theirs.items.some((i) => i.kind.startsWith("invoice") || i.kind.startsWith("quotation"))).toBe(false);
  });
});

describe("once sent", () => {
  it("nothing on it changes any more, whatever happens to the details", async () => {
    const id = await sendInvoice();
    await expect(saveDraft(a.owner, { ...draft({ title: "Changed" }), id })).rejects.toThrow("can’t be changed");
    await expect(deleteDraft(a.owner, id)).rejects.toThrow(UserError);
    await expect(sendBill(a.owner, id)).rejects.toThrow("This changed");
    await saveBuyer(a.owner, a.ralvon.id, { ...inside, name: "New name", gstin: "29AAGCB7383J1Z4" });
    const page = await getBill(a.ralvon.client, id);
    expect(page.buyer).toEqual({ name: "Ralvon Pvt Ltd", address: "2 Test Street, Pune", gstin: null, country: "IN", state: "27" });
    expect(page).toMatchObject({ tax: "gst", sums: { tax: 18_000_00, cgst: 0, sgst: 0, total: 118_000_00 } });
    // The next one goes to another state. It's still one sum of GST.
    const next = await getBill(a.owner, await sendInvoice());
    expect(next).toMatchObject({ tax: "gst", sums: { tax: 18_000_00, cgst: 0, sgst: 0 } });
    expect(next.buyer!.state).toBe("29");
    await saveBuyer(a.owner, a.ralvon.id, inside);
  });

  it("notes when the client first opens it, and tells them it is there", async () => {
    const id = await sendInvoice();
    expect((await newsFor(a.ralvon.client))[0]).toMatchObject({ title: expect.stringMatching(/^Invoice INV\/.* for ₹1,18,000$/), href: `/home/billing/${id}` });
    await getBill(a.owner, id);
    expect((await getBill(a.owner, id)).bill.seenAt).toBeNull();
    await getBill(a.ralvon.client, id);
    expect((await getBill(a.owner, id)).bill.seenAt).toBeInstanceOf(Date);
  });

  it("can be cancelled with a reason, but not once money came in", async () => {
    const id = await sendInvoice();
    await expect(cancelBill(a.owner, id, "")).rejects.toThrow("Say why");
    await addPayment(a.owner, id, { amount: "10", paidOn: today, method: "upi", reference: "" });
    await expect(cancelBill(a.owner, id, "Wrong client")).rejects.toThrow("Money has come in");
    await removePayment(a.owner, (await getBill(a.owner, id)).payments[0]!.id);
    await cancelBill(a.owner, id, "Wrong client");
    const page = await getBill(a.ralvon.client, id);
    expect([page.state, page.bill.reason]).toEqual(["cancelled", "Wrong client"]);
    expect(page.bill.number).toBeTruthy();
    await expect(addPayment(a.owner, id, { amount: "10", paidOn: today, method: "upi", reference: "" })).rejects.toThrow(UserError);
  });

  it("a copy starts again as a draft", async () => {
    const id = await copyBill(a.owner, await sendQuotation());
    expect((await getBill(a.owner, id)).bill).toMatchObject({ status: "draft", number: null, kind: "quotation", title: "Website", sentAt: null });
    await deleteDraft(a.owner, id);
    await expect(getBill(a.owner, id)).rejects.toThrow(NotFoundError);
  });
});

describe("accepting a quotation", () => {
  it("makes one invoice and sends it, for the same price", async () => {
    const id = await sendQuotation({ dueDays: "15" });
    const invoice = await acceptQuotation(a.ralvon.client, id);
    const page = await getBill(a.ralvon.client, invoice);
    expect(page.bill).toMatchObject({ kind: "invoice", status: "sent", total: 118_000_00, endsOn: addDays(today, 15), quotationId: id });
    expect(page.other!.id).toBe(id);
    expect((await getBill(a.owner, id)).other!.number).toBe(page.bill.number);
    expect((await newsFor(a.owner))[0]).toMatchObject({ title: expect.stringMatching(/accepted quotation QUO/) });
    expect((await newsFor(a.ralvon.client))[0]).toMatchObject({ href: `/home/billing/${invoice}` });
    await expect(acceptQuotation(a.ralvon.client, id)).rejects.toThrow("This changed");
    await expect(declineQuotation(a.ralvon.client, id, "")).rejects.toThrow("This changed");
    await expect(cancelBill(a.owner, id, "")).rejects.toThrow("This changed");
  });

  it("two clicks at once still make one invoice", async () => {
    const id = await sendQuotation();
    const results = await Promise.allSettled([acceptQuotation(a.ralvon.client, id), acceptQuotation(a.ralvon.client, id), acceptQuotation(a.owner, id)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await (await getDb()).$count(bills, eq(bills.quotationId, id))).toBe(1);
  });

  it("not after the last day, unless the owner does it for them", async () => {
    const id = await sendQuotation();
    await (await getDb()).update(bills).set({ endsOn: addDays(today, -1) }).where(eq(bills.id, id));
    expect((await getBill(a.ralvon.client, id)).state).toBe("expired");
    await expect(acceptQuotation(a.ralvon.client, id)).rejects.toThrow("has passed");
    await acceptQuotation(a.owner, id);
    expect((await getBill(a.owner, id)).state).toBe("accepted");
  });

  it("an invoice can't be accepted, and a withdrawn quotation can't either", async () => {
    await expect(acceptQuotation(a.ralvon.client, await sendInvoice())).rejects.toThrow(NotFoundError);
    const id = await sendQuotation();
    await cancelBill(a.owner, id, "");
    await expect(acceptQuotation(a.ralvon.client, id)).rejects.toThrow("This changed");
  });

  it("declining tells the owner why", async () => {
    const id = await sendQuotation();
    await declineQuotation(a.ralvon.client, id, "Too expensive");
    expect((await getBill(a.owner, id)).state).toBe("declined");
    expect((await newsFor(a.owner))[0]).toMatchObject({ detail: "Too expensive" });
  });
});

describe("payments", () => {
  const pay = (id: string, value: string, over: object = {}) => addPayment(a.owner, id, { amount: value, paidOn: today, method: "upi", reference: "", ...over });

  it("add up to the total and never past it, even at the same moment", async () => {
    const id = await sendInvoice();
    await pay(id, "50,000");
    expect((await getBill(a.owner, id)).state).toBe("part");
    await expect(pay(id, "68,000.01")).rejects.toThrow("Only ₹68,000 is still to be paid.");
    const both = await Promise.allSettled([pay(id, "68,000"), pay(id, "68,000")]);
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const page = await getBill(a.ralvon.client, id);
    expect([page.state, page.balance]).toEqual(["paid", 0]);
    await expect(pay(id, "1")).rejects.toThrow("already paid");
    expect((await newsFor(a.ralvon.client))[0]!.title).toMatch(/is paid\. Thank you$/);
  });

  it("refuses a day that hasn't come, nothing, and a quotation", async () => {
    const id = await sendInvoice();
    await expect(pay(id, "10", { paidOn: addDays(today, 1) })).rejects.toThrow("hasn’t come");
    await expect(pay(id, "0")).rejects.toThrow("Enter the amount");
    await expect(pay(id, "10", { method: "gold" })).rejects.toThrow("Choose how");
    await expect(pay(await sendQuotation(), "10")).rejects.toThrow(UserError);
  });

  it("TDS counts towards the invoice, but not as money received", async () => {
    const before = await receivedThisMonth(a.owner);
    const id = await sendInvoice();
    await pay(id, "10,000", { method: "tds" });
    await pay(id, "1,08,000", { method: "bank", reference: "UTR 1" });
    expect((await getBill(a.owner, id)).state).toBe("paid");
    expect(await receivedThisMonth(a.owner) - before).toBe(1_08_000_00);
  });

  it("the totals count what is left, not cancelled ones or drafts", async () => {
    const list = [{ state: "due", total: 100, paid: 0 }, { state: "overdue", total: 100, paid: 30 }, { state: "paid", total: 50, paid: 50 }, { state: "cancelled", total: 9, paid: 0 }, { state: "draft", total: 9, paid: 0 }, { state: "waiting", total: 7, paid: 0 }] as const;
    expect(owed([...list])).toEqual({ due: { count: 2, amount: 170 }, overdue: { count: 1, amount: 70 }, waiting: { count: 1, amount: 7 } });
  });
});

describe("leads", () => {
  let lead: string;
  let viewer: Viewer;
  it("get a login with their first quotation, and an invite that says so", async () => {
    lead = await createLead(a.owner, { name: "Nova", project: "Online shop", email: "nova@test.example" });
    await expect(createLead(a.owner, { name: "Nova", project: "Online shop", email: (a.ralvon.client).email })).rejects.toThrow("already uses that email");
    await saveBuyer(a.owner, lead, { ...inside, name: "Nova" });
    const id = await saveDraft(a.owner, { ...draft({ validUntil: addDays(today, 10) }), kind: "quotation", workspaceId: lead });
    const { token } = await sendBill(a.owner, id);
    expect(await readInvite(token!)).toMatchObject({ lead: true, email: "nova@test.example", returning: false });
    // Not opened yet, and another one goes out: they need a working link again.
    const second = await copyBill(a.owner, id);
    const again = await sendBill(a.owner, second);
    expect(await readInvite(token!)).toBeNull();
    viewer = await join(again.token!);
    expect((await myBills(viewer)).map((x) => x.id).sort()).toEqual([id, second].sort());
    const third = await copyBill(a.owner, id);
    expect((await sendBill(a.owner, third)).token).toBeNull();
  });

  it("see their quotations and nothing else", async () => {
    expect((await accessTo(viewer, lead))!.can).toEqual({ tasks: false, documents: false, details: false, vault: false });
    for (const attempt of [() => listDocuments(viewer, lead), () => listRequirements(viewer, lead)]) await expect(attempt()).rejects.toThrow(NotFoundError);
    expect((await listWorkspaces(viewer))[0]!.can.documents).toBe(false);
  });

  it("don't show up among the clients", async () => {
    expect((await listWorkspaces(a.owner)).some((w) => w.id === lead)).toBe(false);
    expect((await search(a.owner, "nova"))!.clients.items).toEqual([]);
    expect((await billable(a.owner)).find((w) => w.id === lead)).toMatchObject({ lead: true, accepted: false });
  });

  it("become a client with a full workspace, keeping their bills", async () => {
    await acceptQuotation(viewer, (await myBills(viewer))[0]!.id);
    expect((await billable(a.owner)).find((w) => w.id === lead)!.accepted).toBe(true);
    await makeClient(a.owner, lead, { project: "Online shop", launchOn: "" });
    expect((await listWorkspaces(a.owner)).some((w) => w.id === lead)).toBe(true);
    expect((await accessTo(viewer, lead))!.can.documents).toBe(true);
    expect((await myBills(viewer)).length).toBe(4);
    await expect(makeClient(a.owner, lead, { project: "Online shop", launchOn: "" })).rejects.toThrow("already a client");
  });

  it("a closed workspace keeps its bills for the owner, and hides them from the client", async () => {
    await archiveWorkspace(a.owner, lead);
    const mine = (await listBills(a.owner)).filter((x) => x.workspaceId === lead);
    const invoice = mine.find((x) => x.kind === "invoice")!;
    expect(mine).toHaveLength(4);
    await addPayment(a.owner, invoice.id, { amount: "5", paidOn: today, method: "cash", reference: "" });
    expect(await myBills(viewer)).toEqual([]);
    await expect(getBill(viewer, invoice.id)).rejects.toThrow(NotFoundError);
  });
});

describe("reminders", () => {
  const at = (day: string, time = "11:00") => new Date(`${day}T${time}:00+05:30`);
  const about = async (viewer: { id: string }, id: string) => (await newsFor(viewer)).filter((n) => n.topic === `bill:${id}`).map((n) => n.title);

  it("go out two days before, the day after, and after one and two weeks, once each", async () => {
    const id = await sendInvoice({ dueDays: "10" });
    const due = addDays(today, 10);
    const said: string[] = [];
    for (let day = 0; day <= 60; day++) {
      const date = addDays(today, day);
      for (const time of ["03:00", "11:00", "12:00"]) {
        const [before] = await (await getDb()).select({ n: bills.reminded }).from(bills).where(eq(bills.id, id));
        await remindAboutPayments(at(date, time));
        const [after] = await (await getDb()).select({ n: bills.reminded }).from(bills).where(eq(bills.id, id));
        if (after!.n !== before!.n) said.push(`${date} ${time}`);
      }
    }
    expect(said).toEqual([-2, 1, 7, 14].map((d) => `${addDays(due, d)} 11:00`));
    expect(await about(a.ralvon.client, id)).toEqual([expect.stringMatching(/is overdue$/)]); // Newer news replaced the older.
    expect((await about(a.owner, id)).filter((t) => t.includes("overdue"))).toHaveLength(1);
  });

  it("not for a paid, cancelled or draft invoice, and nobody hears twice from two servers", async () => {
    const [paidOne, cancelled, open] = [await sendInvoice(), await sendInvoice(), await sendInvoice()];
    await addPayment(a.owner, paidOne, { amount: "1,18,000", paidOn: today, method: "upi", reference: "" });
    await cancelBill(a.owner, cancelled, "Mistake");
    const later = at(addDays(today, 9));
    await Promise.all([remindAboutPayments(later), remindAboutPayments(later)]);
    expect(await about(a.ralvon.client, open)).toEqual([expect.stringMatching(/is overdue$/)]);
    expect((await about(a.owner, open))).toHaveLength(1);
    expect((await about(a.ralvon.client, paidOne)).join()).not.toMatch(/overdue/);
    expect((await about(a.ralvon.client, cancelled)).join()).not.toMatch(/overdue/);
  });

  it("clients aren't reminded when it is switched off, but the owner still hears", async () => {
    await setReminders(a.owner, false);
    const id = await sendInvoice();
    await remindAboutPayments(at(addDays(today, 9)));
    expect((await about(a.ralvon.client, id)).join()).not.toMatch(/overdue/);
    expect(await about(a.owner, id)).toHaveLength(1);
    await setReminders(a.owner, true);
  });

  it("an invoice due straight away isn't followed by a reminder the same day", async () => {
    const id = await sendInvoice({ dueDays: "0" });
    await remindAboutPayments(at(today, "12:00"));
    expect(await about(a.ralvon.client, id)).toEqual([expect.stringMatching(/^Invoice .* for ₹1,18,000$/)]);
  });
});

it("a client who was removed gets no reminders, and the owner keeps the bill", async () => {
  const db = await getDb();
  const id = await sendInvoice();
  await db.update(users).set({ disabledAt: new Date() }).where(eq(users.id, a.ralvon.client.id));
  await remindAboutPayments(new Date(Date.now() + 9 * 86_400_000));
  expect((await newsFor(a.ralvon.client)).filter((n) => n.topic === `bill:${id}`).length).toBeLessThanOrEqual(1);
  expect((await getBill(a.owner, id)).bill.id).toBe(id);
  expect(await db.$count(workspaces, eq(workspaces.lead, true))).toBe(0);
});
