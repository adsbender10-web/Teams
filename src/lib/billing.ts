import { COUNTRIES } from "./countries";
import type { Day } from "./dates";

/** Money is always whole paise, and quantities whole hundredths, so nothing is ever lost to rounding along the way. */
export type Paise = number;

/** Two-digit GST state codes. */
export const STATES: Record<string, string> = {
  "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand", "06": "Haryana", "07": "Delhi",
  "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur", "15": "Mizoram",
  "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal", "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh",
  "24": "Gujarat", "26": "Dadra and Nagar Haveli and Daman and Diu", "27": "Maharashtra", "29": "Karnataka", "30": "Goa", "31": "Lakshadweep", "32": "Kerala",
  "33": "Tamil Nadu", "34": "Puducherry", "35": "Andaman and Nicobar Islands", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh", "97": "Other Territory",
};
export const statesByName = Object.entries(STATES).map(([code, name]) => ({ code, name })).sort((a, b) => a.name.localeCompare(b.name));
export const placeName = (code: string) => `${STATES[code] ?? "Unknown"} (${code})`;
/** Union territories without their own parliament charge UTGST where a state charges SGST. */
const UTGST = ["04", "26", "31", "35", "38", "97"];

export const GST_RATES = [0, 5, 18, 40] as const;

const BASE36 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
/** A normal taxpayer's GSTIN: a known state, the shape of a PAN inside, and a last character worked out from the rest. So a typing mistake is caught. */
export function validGstin(gstin: string): boolean {
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(gstin) || !(gstin.slice(0, 2) in STATES)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const n = BASE36.indexOf(gstin[i]!) * (i % 2 ? 2 : 1);
    sum += Math.floor(n / 36) + (n % 36);
  }
  return BASE36[(36 - (sum % 36)) % 36] === gstin[14];
}

export type Line = {
  /** What it is, and optionally more about it. */
  name: string; detail: string | null;
  /** The accounting code GST wants for each service. */
  sac: string | null;
  /** In hundredths: 150 is one and a half. */
  quantity: number;
  rate: Paise;
  /** In hundredths of a percent: 1000 is 10%. */
  discount: number;
  /** In percent. */
  gst: number;
};

/** Keeps every sum far below the point where whole numbers stop being exact. */
export const MOST_PER_LINE: Paise = 10_00_00_000 * 100;
export const MOST_LINES = 50;

export function lineSums(line: Pick<Line, "quantity" | "rate" | "discount">) {
  const gross = Math.round((line.quantity * line.rate) / 100);
  const off = Math.round((gross * line.discount) / 10_000);
  return { gross, off, taxable: gross - off };
}

export type TaxRow = { gst: number; taxable: Paise; cgst: Paise; sgst: Paise; igst: Paise };
export type Totals = { gross: Paise; off: Paise; taxable: Paise; cgst: Paise; sgst: Paise; igst: Paise; tax: Paise; roundOff: Paise; total: Paise; rows: TaxRow[] };

/** Tax is worked out once per rate, and the total goes to the nearest rupee, with the difference shown. `split` is for the two halves on older bills, CGST and SGST. Otherwise it's one sum. */
export function totals(lines: Pick<Line, "quantity" | "rate" | "discount" | "gst">[], split: boolean): Totals {
  const sums = { gross: 0, off: 0, taxable: 0 };
  const perRate = new Map<number, Paise>();
  for (const line of lines) {
    const { gross, off, taxable } = lineSums(line);
    sums.gross += gross; sums.off += off; sums.taxable += taxable;
    perRate.set(line.gst, (perRate.get(line.gst) ?? 0) + taxable);
  }
  const rows = [...perRate].sort(([a], [b]) => a - b).map(([gst, taxable]): TaxRow => {
    const half = Math.round((taxable * gst) / 200);
    return { gst, taxable, cgst: split ? half : 0, sgst: split ? half : 0, igst: split ? 0 : Math.round((taxable * gst) / 100) };
  });
  const add = (key: "cgst" | "sgst" | "igst") => rows.reduce((sum, row) => sum + row[key], 0);
  const [cgst, sgst, igst] = [add("cgst"), add("sgst"), add("igst")];
  const exact = sums.taxable + cgst + sgst + igst;
  const total = Math.round(exact / 100) * 100;
  return { ...sums, cgst, sgst, igst, tax: cgst + sgst + igst, roundOff: total - exact, total, rows };
}

/** What the second half of the tax is called in this state. */
export const stateTax = (state: string) => UTGST.includes(state) ? "UTGST" : "SGST";

const rupees = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const wholeRupees = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
/** "1,25,000.00", for columns of figures. */
export const amount = (paise: Paise) => rupees.format(paise / 100);
/** "₹1,25,000", with paise only when there are any. */
export const money = (paise: Paise) => `${paise < 0 ? "−" : ""}₹${(paise % 100 ? rupees : wholeRupees).format(Math.abs(paise) / 100)}`;
/** 150 becomes "1.5". */
export const hundredths = (n: number) => String(n / 100);

/** Reads "1,25,000.50" as hundredths, or null if it isn't a plain number with at most two decimals. */
export function readHundredths(typed: string): number | null {
  const plain = typed.replace(/[₹,\s]/g, "");
  if (!/^\d{1,12}(\.\d{0,2})?$/.test(plain) && !/^\.\d{1,2}$/.test(plain)) return null;
  const [whole, part = ""] = plain.split(".");
  return Number(whole || 0) * 100 + Number(part.padEnd(2, "0"));
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const below100 = (n: number) => n < 20 ? ONES[n]! : `${TENS[Math.floor(n / 10)]}${n % 10 ? `-${ONES[n % 10]}` : ""}`;
function words(n: number): string {
  const parts: string[] = [];
  const crore = Math.floor(n / 1_00_00_000);
  if (crore) parts.push(`${words(crore)} Crore`);
  const lakh = Math.floor(n / 1_00_000) % 100;
  if (lakh) parts.push(`${below100(lakh)} Lakh`);
  const thousand = Math.floor(n / 1000) % 100;
  if (thousand) parts.push(`${below100(thousand)} Thousand`);
  const hundred = Math.floor(n / 100) % 10;
  if (hundred) parts.push(`${ONES[hundred]} Hundred`);
  if (n % 100) parts.push(below100(n % 100));
  return parts.join(" ");
}
/** "Rupees One Lakh Twenty-Five Thousand Only" */
export function inWords(paise: Paise): string {
  const [whole, part] = [Math.floor(paise / 100), paise % 100];
  return `Rupees ${whole ? words(whole) : "Zero"}${part ? ` and ${below100(part)} Paise` : ""} Only`;
}

/** India's tax year runs from April to March: "26-27". Numbers start again in each. */
export function taxYear(day: Day): string {
  const year = Number(day.slice(0, 4)) - (Number(day.slice(5, 7)) < 4 ? 1 : 0);
  return `${String(year % 100).padStart(2, "0")}-${String((year + 1) % 100).padStart(2, "0")}`;
}
/** GST allows at most 16 characters, so a prefix has at most four, which leaves room for 99,999 in a year. */
export const billNumber = (prefix: string, day: Day, n: number) => `${prefix}/${taxYear(day)}/${String(n).padStart(4, "0")}`;

/** Opens any UPI app with everything filled in. */
export const upiLink = (to: { upiId: string; name: string }, paise: Paise, note: string) =>
  `upi://pay?${Object.entries({ pa: to.upiId, pn: to.name, am: (paise / 100).toFixed(2), cu: "INR", tn: note }).map(([k, v]) => `${k}=${encodeURIComponent(v).replace("%40", "@")}`).join("&")}`;

export const METHODS = ["upi", "bank", "cash", "cheque", "card", "tds"] as const;
export type Method = (typeof METHODS)[number];
export const METHOD_LABEL: Record<Method, string> = {
  upi: "UPI", bank: "Bank transfer", cash: "Cash", cheque: "Cheque", card: "Card", tds: "TDS kept back by the client",
};

export type Kind = "quotation" | "invoice";
export const KIND_LABEL: Record<Kind, string> = { quotation: "Quotation", invoice: "Invoice" };

/** What is stored. Whether something is late or paid follows from the date and the payments, so it is never stored and never wrong. */
export type Saved = "draft" | "sent" | "accepted" | "declined" | "cancelled";
export type State = "draft" | "waiting" | "expired" | "accepted" | "declined" | "withdrawn" | "due" | "part" | "overdue" | "paid" | "cancelled";
export const STATE_LABEL: Record<State, string> = {
  draft: "Draft", waiting: "Waiting for an answer", expired: "Expired", accepted: "Accepted", declined: "Declined", withdrawn: "Withdrawn",
  due: "Not paid yet", part: "Part paid", overdue: "Overdue", paid: "Paid", cancelled: "Cancelled",
};
export const STATES_OF: Record<Kind, State[]> = {
  quotation: ["draft", "waiting", "accepted", "declined", "expired", "withdrawn"],
  invoice: ["draft", "due", "part", "overdue", "paid", "cancelled"],
};

/** `endsOn` is the last day to accept a quotation, or to pay an invoice. */
export function stateOf(bill: { kind: Kind; status: Saved; endsOn: Day | null; total: Paise; paid: Paise }, today: Day): State {
  const late = bill.endsOn !== null && bill.endsOn < today;
  if (bill.status === "draft") return "draft";
  if (bill.kind === "quotation") return bill.status === "cancelled" ? "withdrawn" : bill.status !== "sent" ? bill.status : late ? "expired" : "waiting";
  if (bill.status === "cancelled") return "cancelled";
  return bill.paid >= bill.total ? "paid" : late ? "overdue" : bill.paid > 0 ? "part" : "due";
}

/** Reminders go out two days before the last day, the day after it, and then after one and two weeks. */
export const REMIND_ON = [-2, 1, 7, 14] as const;
/** How many reminders should have gone out by now, given the days since the last day to pay. */
export const remindersBy = (daysLate: number) => REMIND_ON.filter((day) => day <= daysLate).length;

/** Where someone is, and the number they pay tax under. Any of it can be unknown. In India the state is its two-digit GST code, elsewhere it's just words. */
type Place = { country?: string | null; state: string | null; gstin: string | null };
/** Who sends it and who gets it, copied onto the bill when it goes out. Later changes never alter one that was already sent. */
export type Seller = Place & {
  name: string; address: string | null; email: string | null; phone: string | null; signatory: string | null;
  bank: { holder: string | null; account: string | null; ifsc: string | null; name: string | null } | null; upiId: string | null;
};
export type Buyer = Place & { name: string; address: string | null };

/** Bills from before there were other countries have no country, but always an Indian state. */
export const countryOf = (who: Place | null): string | null => who?.country ?? (who?.state && who.state in STATES ? "IN" : null);
export const countryName = (code: string) => COUNTRIES[code] ?? code;
export const taxNumberLabel = (country: string | null) => country === "IN" ? "GSTIN" : "Tax number";

/**
 * How tax is shown: "gst" is one sum, and "tax" the same for a business outside India.
 * Bills sent before there were countries went out with "split", CGST with SGST inside one state, or "igst" between states. They stay as they were sent.
 */
export type TaxKind = "gst" | "tax" | "split" | "igst";
export function taxKind(seller: Place, buyer: Place): TaxKind {
  if (seller.country === undefined) return seller.state === buyer.state ? "split" : "igst";
  return (countryOf(seller) ?? "IN") === "IN" ? "gst" : "tax";
}
/** What a new line starts with, so nobody has to add GST by hand. Work for a client abroad, or by a business abroad, starts without it. */
export const usualGst = (seller: Place, buyer: Place, timezone: string): number =>
  (countryOf(seller) ?? (timezone === "Asia/Kolkata" ? "IN" : null)) === "IN" && (countryOf(buyer) ?? "IN") === "IN" ? 18 : 0;
