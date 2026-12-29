import type { Section } from "./labels";

/** Which switch someone needs to see an entry. "people" is about who has access and "billing" about money, so only the owner sees those. */
export type ActivitySection = Section | "people" | "billing";

/** How each kind of entry reads after the person's name. {s} is the thing, and {d} the extra part. A {d} that isn't in the words goes on its own line. */
export const ACTIVITY = {
  "client.added": ["details", "added this client"],
  "client.closed": ["details", "closed this client"],
  "client.reopened": ["details", "brought this client back"],
  "stage.set": ["details", "changed the status to {d}"],
  "details.edited": ["details", "edited the details"],
  "waiting.set": ["details", "asked the client for {s}"],
  "waiting.cleared": ["details", "stopped waiting for {s}"],
  "call.set": ["details", "set the next call for {d}"],
  "call.cleared": ["details", "cleared the next call"],
  "call.link": ["details", "changed the call link"],
  "request.added": ["details", "added a request"],
  "task.added": ["tasks", "added the task {s}"],
  "task.edited": ["tasks", "edited {s}"],
  "task.moved": ["tasks", "moved {s} to {d}"],
  "task.done": ["tasks", "finished {s}"],
  "task.commented": ["tasks", "commented on {s}"],
  "task.deleted": ["tasks", "deleted the task {s}"],
  "file.added": ["documents", "added the file {s}"],
  "file.version": ["documents", "added a new version of {s}"],
  "file.commented": ["documents", "commented on {s}"],
  "file.deleted": ["documents", "deleted the file {s}"],
  "storage.set": ["documents", "changed the storage limit to {d}"],
  "vault.started": ["vault", "set up the vault"],
  "vault.added": ["vault", "added something to the vault"],
  "vault.changed": ["vault", "changed something in the vault"],
  "vault.deleted": ["vault", "deleted something from the vault"],
  "vault.letin": ["people", "let {s} into the vault"],
  "client.invited": ["people", "invited {s} as the client"],
  "member.added": ["people", "added {s} to this client"],
  "member.removed": ["people", "took {s} off this client"],
  "access.on": ["people", "switched on {d} for {s}"],
  "access.off": ["people", "switched off {d} for {s}"],
  "owner.changed": ["people", "made {s} the owner"],
  "lead.added": ["billing", "added this lead"],
  "quotation.sent": ["billing", "sent the quotation {s}"],
  "quotation.accepted": ["billing", "accepted the quotation {s}"],
  "quotation.accepted.for": ["billing", "marked the quotation {s} as accepted"],
  "quotation.declined": ["billing", "declined the quotation {s}"],
  "quotation.withdrawn": ["billing", "withdrew the quotation {s}"],
  "invoice.sent": ["billing", "sent the invoice {s}"],
  "invoice.cancelled": ["billing", "cancelled the invoice {s}"],
  "payment.added": ["billing", "noted a payment of {d} for {s}"],
  "payment.removed": ["billing", "removed a payment of {d} from {s}"],
  "person.edited": ["people", "changed {s}’s account"],
  "person.removed": ["people", "removed {s}’s account"],
  "person.restored": ["people", "gave {s} their account back"],
} as const satisfies Record<string, readonly [ActivitySection, string]>;

export type ActivityKind = keyof typeof ACTIVITY;

type Piece = { text: string; is: "words" | "thing" };
/** Splits an entry into plain words and the thing it is about, so a page can link or stress it. An unknown kind, from a newer version, still reads as something. */
export function sentence(kind: string, subject: string | null, detail: string | null): { pieces: Piece[]; below: string | null } {
  const words: string = ACTIVITY[kind as ActivityKind]?.[1] ?? "changed something";
  const pieces = words.split(/(\{[sd]\})/).filter(Boolean).map((part): Piece =>
    part === "{s}" ? { text: subject ?? "something", is: "thing" } : part === "{d}" ? { text: detail ?? "something", is: "words" } : { text: part, is: "words" });
  return { pieces, below: words.includes("{d}") ? null : detail };
}
