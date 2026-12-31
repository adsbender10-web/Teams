import { z } from "zod";
import { COLOURS, PRIORITIES, STATUSES } from "@/lib/labels";
import { lineSums, METHODS, MOST_LINES, MOST_PER_LINE, readHundredths, STATES, validGstin } from "@/lib/billing";
import { COUNTRIES } from "@/lib/countries";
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

/** Times in and out. Rows left empty are skipped. */
export const timesInput = z.array(z.tuple([z.string(), z.string()])).max(10, "That’s too many times for one day.").transform((rows, ctx) => {
  const filled = rows.filter(([a, b]) => a || b);
  if (filled.length && filled.every(([a, b]) => time.safeParse(a).success && time.safeParse(b).success)) return filled;
  ctx.addIssue({ code: "custom", message: filled.length ? "Each row needs a time in and a time out." : "Add at least one time in and out." });
  return z.NEVER;
});
export const holidayInput = z.object({ day: z.iso.date("Choose the day."), name: line("a name for the holiday", 60) });
export const leaveInput = z.object({ from: z.iso.date("Choose the first day."), to: z.union([z.literal(""), z.iso.date("Choose the last day.")]).default(""), reason: optional(300) })
  .transform(({ to, ...rest }) => ({ ...rest, to: to || rest.from })).refine((l) => l.to >= l.from, "The last day can’t be before the first.");
export const reportInput = z.object({ note: optional(2000), stuck: optional(1000), next: optional(1000) });
export const reportSettingsInput = z.object({ on: z.string().default(""), at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Choose a time.") }).transform(({ on, at }) => ({ on: on === "yes", at }));
/** Only the browsers' own push services. Otherwise someone could make this server call any address they like. */
const PUSH_HOSTS = /^(fcm\.googleapis\.com|([\w-]+\.)*push\.services\.mozilla\.com|([\w-]+\.)*notify\.windows\.com|([\w-]+\.)*push\.apple\.com)$/;
export const pushInput = z.object({
  endpoint: z.url().max(1000).refine((it) => { const url = new URL(it); return url.protocol === "https:" && !url.port && !url.username && PUSH_HOSTS.test(url.hostname); }, "This browser’s notifications aren’t supported."),
  keys: z.object({ p256dh: z.string().regex(/^[\w-]{80,100}={0,2}$/), auth: z.string().regex(/^[\w-]{20,30}={0,2}$/) }),
});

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

/** Quotations and invoices go out with whatever is known. So empty is always fine here, and only something that was filled in is checked. */
const where = { country: z.string().default(""), state: z.string().trim().max(80, "Keep the state under 80 characters.").default(""), gstin: z.string().trim().toUpperCase().max(40, "Keep the tax number under 40 characters.").default("") };
const WRONG_GSTIN = "That GSTIN isn’t right. It has 15 characters, like 27AAPFU0939F1ZV. Check it against the registration certificate, or leave it empty.";
/** Works out the country and state together with the tax number, because an Indian one starts with the state it belongs to. */
function settle<T extends { country: string; state: string; gstin: string }>(typed: T, ctx: z.RefinementCtx) {
  const { country, state, gstin } = typed;
  const wrong = (message: string) => { ctx.addIssue({ code: "custom", message }); return z.NEVER; };
  if (country && !(country in COUNTRIES)) return wrong("Choose the country from the list.");
  if (gstin && (!country || country === "IN") && !validGstin(gstin)) return wrong(country ? WRONG_GSTIN : `${WRONG_GSTIN} For a tax number from another country, choose that country first.`);
  if (country === "IN" || (!country && (gstin || state in STATES))) {
    if (state && !(state in STATES)) return wrong("Choose the state from the list.");
    return { ...typed, country: "IN", state: gstin.slice(0, 2) || state || null, gstin: gstin || null };
  }
  return { ...typed, country: country || null, state: (country && state) || null, gstin: gstin || null };
}
const digits = (label: string, most: number) => z.string().transform((typed, ctx) => {
  const n = readHundredths(typed);
  if (n !== null && n <= most) return n;
  ctx.addIssue({ code: "custom", message: n === null ? `Enter ${label} as a number, with at most two decimals.` : `${label[0]!.toUpperCase()}${label.slice(1)} is too high.` });
  return z.NEVER;
});
/** The same, for a field that may stay empty. */
const digitsOr = (empty: string, label: string, most: number) => z.string().default("").transform((v) => v.trim() || empty).pipe(digits(label, most));
const wholeDays = z.coerce.number("Enter the days as a whole number.").int("Enter the days as a whole number.").min(0, "Enter the days as a whole number.").max(180, "Keep it under 180 days.");
const optionalDays = z.union([z.literal("").transform(() => null), wholeDays]).nullable().default(null);
const sac = z.string().trim().nullable().default(null).transform((v) => v || null).refine((v) => !v || /^(\d{4}|\d{6}|\d{8})$/.test(v), "A SAC code has 6 digits, such as 998314. You can also leave it empty.");
const prefix = (usual: string) => z.string().trim().toUpperCase().default("").transform((v) => v || usual).refine((v) => /^[A-Z0-9]{1,4}$/.test(v), "Start numbers with one to four letters or digits, such as INV.");

export const billingInput = z.object({
  name: optional(120), address: optional(400), ...where,
  email: optionalEmail, phone: optional(40), signatory: optional(80),
  bankHolder: optional(120), bankName: optional(80),
  bankAccount: z.string().max(60, "Keep the account number under 60 characters.").default("").transform((v) => v.replace(/[\s-]/g, "") || null),
  bankIfsc: z.string().max(20, "Keep the bank code under 20 characters.").default("").transform((v) => v.trim().toUpperCase() || null),
  upiId: z.string().default("").transform((v) => v.trim() || null).refine((v) => !v || /^[\w.-]{2,200}@[A-Za-z][A-Za-z0-9.-]{1,63}$/.test(v), "A UPI ID looks like name@bank."),
  quotationPrefix: prefix("QUO"), invoicePrefix: prefix("INV"), sac,
  terms: optional(4000), dueDays: optionalDays,
  nextInvoice: z.union([z.literal("").transform(() => null), z.coerce.number("Enter the next number as a whole number.").int().min(1).max(99_999)]).nullable().default(null),
}).transform(settle)
  .refine((b) => b.country !== "IN" || !b.bankAccount || /^\d{6,18}$/.test(b.bankAccount), "An Indian bank account number has 6 to 18 digits.")
  .refine((b) => b.country !== "IN" || !b.bankIfsc || /^[A-Z]{4}0[A-Z0-9]{6}$/.test(b.bankIfsc), "An IFSC has 11 characters, and the fifth is a zero.")
  .refine((b) => b.quotationPrefix !== b.invoicePrefix, "Quotations and invoices need different letters at the start.");

export const buyerInput = z.object({ name: optional(120), address: optional(400), ...where }).transform(settle);

const lineInput = z.object({
  name: z.string().trim().max(200, "Keep what each line is for under 200 characters.").default(""), detail: optional(1000), sac,
  quantity: digitsOr("1", "the quantity", 10_000 * 100).refine((n) => n > 0, "A quantity can’t be zero."),
  rate: digitsOr("0", "the price", 1_00_00_000 * 100), discount: digitsOr("0", "the discount", 100 * 100),
  gst: z.coerce.string().default("").transform((v) => v.trim() || "0").pipe(digits("the tax", 100 * 100)).transform((n) => n / 100),
}).refine((l) => lineSums(l).gross <= MOST_PER_LINE, "One line can’t be more than ₹10 crore.");

export const billInput = z.object({
  title: optional(120),
  lines: z.string().transform((json, ctx) => {
    try {
      const all: unknown = JSON.parse(json);
      // Lines nobody typed anything in are left out.
      return Array.isArray(all) ? all.filter((l: Record<string, unknown> | null) => [l?.name, l?.detail, l?.rate].some((v) => String(v ?? "").trim())) : all;
    } catch { ctx.addIssue({ code: "custom", message: "Reload the page and try again." }); return z.NEVER; }
  }).pipe(z.array(lineInput).min(1, "Add at least one line, with a name or a price.").max(MOST_LINES, `Keep it to ${MOST_LINES} lines.`)),
  terms: optional(4000), validUntil: day, dueDays: optionalDays,
});

export const leadInput = z.object({ name: line("their name", 80), project: line("what it’s for", 80), email: optionalEmail });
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
