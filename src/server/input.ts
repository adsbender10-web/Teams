import { z } from "zod";
import { COLOURS, PRIORITIES, STATUSES } from "@/lib/labels";
import { GST_RATES, lineSums, METHODS, MOST_LINES, MOST_PER_LINE, readHundredths, STATES, validGstin } from "@/lib/billing";
import { LOGO_SIZE, MAX_LOGO_BYTES } from "@/lib/brand";
import { shiftMinutes } from "@/lib/shifts";
import { UserError } from "./errors";

const line = (label: string, max = 120) => z.string().trim().min(1, `Add ${label}.`).max(max, `Keep ${label} under ${max} characters.`);
const optional = (max = 200) => z.string().trim().max(max, `Keep this under ${max} characters.`).transform((v) => v || null).nullable().default(null);
const day = z.union([z.literal("").transform(() => null), z.iso.date("Choose a valid date.")]).nullable().default(null);
export const email = z.string().trim().toLowerCase().pipe(z.email("Enter a full email address, like name@company.com."));
const optionalEmail = z.union([z.string().trim().length(0).transform(() => null), email]).nullable().default(null);
const id = z.uuid();
const optionalId = z.union([z.literal("").transform(() => null), id]).nullable().default(null);

export const workspaceInput = z.object({
  name: line("the client’s name", 80),
  project: line("what you’re building", 80),
  colour: z.enum(COLOURS.map((c) => c.value) as [string, ...string[]]),
  launchOn: day,
  clientEmail: optionalEmail,
});

export const detailsInput = z.object({
  name: line("the client’s name", 80), project: line("what you’re building", 80),
  about: optional(), location: optional(), contactName: optional(), contactEmail: optionalEmail, contactPhone: optional(40),
  startedOn: day, launchOn: day, notes: optional(4000),
});

export const callInput = z.object({
  meetUrl: z.string().trim().transform((v, ctx) => {
    if (!v) return null;
    const withScheme = /^https?:\/\//i.test(v) ? v : `https://${v}`;
    const url = URL.canParse(withScheme) ? new URL(withScheme) : null;
    if (url?.protocol === "https:" && url.hostname === "meet.google.com" && url.pathname.length > 1) return url.href;
    ctx.addIssue({ code: "custom", message: "Paste a Google Meet link. It starts with meet.google.com." });
    return z.NEVER;
  }),
  nextCall: z.union([z.literal("").transform(() => null), z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Choose a date and time.")]).nullable().default(null),
});

export const taskInput = z.object({
  title: line("a task name", 160),
  description: optional(4000),
  status: z.enum(STATUSES).default("todo"),
  priority: z.enum(PRIORITIES).default("normal"),
  dueOn: day,
  requirementId: optionalId,
  assignees: z.array(id).max(20).default([]),
});

/** Sealed values are plain base64. The server can check their shape and size, and nothing else. */
const sealed = (max: number) => z.string().min(20).max(max).regex(/^[A-Za-z0-9+/]+={0,2}$/);
const sealedPassword = { salt: sealed(100), iterations: z.number().int().min(600_000).max(10_000_000), privateKey: sealed(6000) };
export const vaultPasswordInput = z.object(sealedPassword);
export const vaultRecoveryInput = sealed(6000);
export const vaultKeysInput = z.object({ publicKey: sealed(1000), ...sealedPassword, recovery: sealed(6000).nullable() });
export const vaultShareInput = z.object({ userId: id, publicKey: sealed(1000), sealedKey: sealed(1000) });
export const vaultLabelInput = sealed(4000);
export const vaultSecretInput = sealed(200_000);
export const vaultItemInput = z.object({ id, label: vaultLabelInput, secret: vaultSecretInput });

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Choose a start and end time.");
export const shiftInput = z.object({
  startsAt: time, endsAt: time,
  days: z.array(z.coerce.number().int().min(1).max(7)).min(1, "Choose at least one working day.").transform((d) => [...new Set(d)].sort()),
  fullHours: z.coerce.number("Add the hours for a full day.").min(0.5, "A full day needs at least half an hour.").max(24, "That’s longer than the shift."),
}).refine((s) => s.startsAt !== s.endsAt, "The start and end can’t be the same.")
  .refine((s) => s.fullHours * 60 <= shiftMinutes(s), "A full day can’t need more hours than the shift has.");

export const text = (label: string, max = 4000) => line(label, max);
export const personInput = z.object({ name: line("their name", 80), email, jobTitle: optional(60) });
export const ownName = line("your name", 80);
export const agencyName = line("the agency’s name", 80);
/** The browser says which time zone it's in. One this server doesn't know becomes India's, like everywhere else in the app. */
const timezone = z.string().default("").transform((zone) => {
  try { return new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone; } catch { return "Asia/Kolkata"; }
});
/** The browser turns whatever was chosen into a small PNG. Nothing else is accepted, so a logo can never be a page or a script. */
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const png = z.string().default("").transform((value, ctx) => {
  if (!value) return null;
  const START = "data:image/png;base64,";
  const bytes = value.startsWith(START) && value.length < MAX_LOGO_BYTES * 1.4 ? Buffer.from(value.slice(START.length), "base64") : null;
  if (bytes && bytes.length > 32 && bytes.length <= MAX_LOGO_BYTES && bytes.subarray(0, 8).equals(PNG) && bytes.toString("latin1", 12, 16) === "IHDR") {
    const [width, height] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
    if (width > 0 && height > 0 && width <= LOGO_SIZE.width && height <= LOGO_SIZE.height) return { png: bytes.toString("base64"), width, height };
  }
  ctx.addIssue({ code: "custom", message: "That logo didn’t come through. Choose the picture again." });
  return z.NEVER;
});
const logoFields = { logo: png, logoLight: z.string().default("") };
const withLight = <T extends { logo: z.output<typeof png>; logoLight: string }>({ logo, logoLight, ...rest }: T) => ({ ...rest, logo: logo && { ...logo, light: logoLight === "yes" } });
export const logoInput = z.object(logoFields).transform(withLight);
export type NewLogo = NonNullable<z.output<typeof logoInput>["logo"]>;
export const signUpInput = z.object({ agency: agencyName, name: ownName, password: z.string().default(""), timezone, ...logoFields }).transform(withLight);

const gstin = z.string().trim().toUpperCase().refine(validGstin, "That GSTIN isn’t right. It has 15 characters, like 27AAPFU0939F1ZV. Check it against the registration certificate.");
const digits = (label: string, most: number) => z.string().transform((typed, ctx) => {
  const n = readHundredths(typed);
  if (n !== null && n <= most) return n;
  ctx.addIssue({ code: "custom", message: n === null ? `Enter ${label} as a number, with at most two decimals.` : `${label[0]!.toUpperCase()}${label.slice(1)} is too high.` });
  return z.NEVER;
});
const wholeDays = z.coerce.number("Enter the days as a whole number.").int("Enter the days as a whole number.").min(0, "Enter the days as a whole number.").max(180, "Keep it under 180 days.");
const sac = z.string().trim().regex(/^(\d{4}|\d{6}|\d{8})$/, "A SAC code has 6 digits, such as 998314.");
const prefix = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,4}$/, "Start numbers with one to four letters or digits, such as INV.");

export const billingInput = z.object({
  name: line("your business name", 120), address: line("your address", 400), gstin,
  email: optionalEmail, phone: optional(40), signatory: optional(80),
  bankHolder: optional(120), bankName: optional(80),
  bankAccount: z.string().transform((v) => v.replace(/[\s-]/g, "") || null).refine((v) => !v || /^\d{6,18}$/.test(v), "A bank account number has 6 to 18 digits."),
  bankIfsc: z.string().transform((v) => v.trim().toUpperCase() || null).refine((v) => !v || /^[A-Z]{4}0[A-Z0-9]{6}$/.test(v), "An IFSC has 11 characters, and the fifth is a zero."),
  upiId: z.string().transform((v) => v.trim() || null).refine((v) => !v || /^[\w.-]{2,200}@[A-Za-z][A-Za-z0-9.-]{1,63}$/.test(v), "A UPI ID looks like name@bank."),
  quotationPrefix: prefix, invoicePrefix: prefix, sac: z.union([z.literal("").transform(() => null), sac]),
  terms: optional(4000), dueDays: wholeDays,
  nextInvoice: z.union([z.literal("").transform(() => null), z.coerce.number("Enter the next number as a whole number.").int().min(1).max(99_999)]).nullable().default(null),
}).refine((b) => [b.bankHolder, b.bankAccount, b.bankIfsc].every(Boolean) || ![b.bankHolder, b.bankAccount, b.bankIfsc, b.bankName].some(Boolean), "Add the account holder, account number and IFSC, or leave all the bank details empty.")
  .refine((b) => b.bankAccount || b.upiId, "Add your bank details or a UPI ID, so clients know how to pay.")
  .refine((b) => b.quotationPrefix !== b.invoicePrefix, "Quotations and invoices need different letters at the start.");

export const buyerInput = z.object({
  name: line("the name for the invoice", 120), address: line("their address", 400),
  gstin: z.union([z.string().trim().length(0).transform(() => null), gstin]),
  state: z.string().default(""),
}).transform((b, ctx) => {
  // A GSTIN starts with the state it belongs to, so the two can't disagree.
  const state = b.gstin?.slice(0, 2) ?? b.state;
  if (state in STATES) return { ...b, state };
  ctx.addIssue({ code: "custom", message: "Choose their state. It decides which GST applies." });
  return z.NEVER;
});

const lineInput = z.object({
  name: line("what each line is for", 200), detail: optional(1000), sac,
  quantity: digits("the quantity", 10_000 * 100).refine((n) => n > 0, "A quantity can’t be zero."),
  rate: digits("the price", 1_00_00_000 * 100), discount: digits("the discount", 100 * 100),
  gst: z.coerce.number().refine((r) => (GST_RATES as readonly number[]).includes(r), "Choose one of the GST rates."),
}).refine((l) => lineSums(l).gross <= MOST_PER_LINE, "One line can’t be more than ₹10 crore.");

export const billInput = z.object({
  title: line("a short title", 120),
  lines: z.string().transform((json, ctx) => { try { return JSON.parse(json) as unknown; } catch { ctx.addIssue({ code: "custom", message: "Reload the page and try again." }); return z.NEVER; } })
    .pipe(z.array(lineInput).min(1, "Add at least one line.").max(MOST_LINES, `Keep it to ${MOST_LINES} lines.`)),
  terms: optional(4000), validUntil: day, dueDays: wholeDays,
});

export const leadInput = z.object({ name: line("their name", 80), project: line("what it’s for", 80), email });
export const makeClientInput = z.object({ project: line("what you’re building", 80), launchOn: day });
export const reasonInput = optional(300);
export const paymentInput = z.object({
  amount: digits("the amount", Number.MAX_SAFE_INTEGER).refine((n) => n > 0, "Enter the amount that came in."),
  paidOn: z.iso.date("Choose the day it came in."), method: z.enum(METHODS, "Choose how it was paid."), reference: optional(80),
});

/** Checks input and turns the first problem into a sentence the person can act on. */
export function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input);
  if (!result.success) throw new UserError(result.error.issues[0]?.message ?? "Check the form and try again.");
  return result.data;
}
