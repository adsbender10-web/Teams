import { z } from "zod";
import { COLOURS, PRIORITIES, STATUSES } from "@/lib/labels";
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

/** Checks input and turns the first problem into a sentence the person can act on. */
export function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input);
  if (!result.success) throw new UserError(result.error.issues[0]?.message ?? "Check the form and try again.");
  return result.data;
}
