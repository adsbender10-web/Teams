import Link from "next/link";
import { money, STATE_LABEL, type State } from "@/lib/billing";
import { daysBetween, longDate, type Day } from "@/lib/dates";
import { count } from "@/lib/labels";
import type { BillRow } from "@/server/billing";
import { cx, Dot } from "./ui";

const TONE: Partial<Record<State, string>> = { overdue: "bg-alert", waiting: "bg-marigold", due: "bg-marigold", part: "bg-marigold", paid: "bg-switch", accepted: "bg-switch" };
/** `mine` is for the client, who is the one being waited for. */
export function StateMark({ state, className, mine }: { state: State; className?: string; mine?: boolean }) {
  return <span className={cx("inline-flex items-center gap-2 whitespace-nowrap", state === "overdue" && "font-medium text-alert", className)}><span aria-hidden="true" className={cx("size-2 rounded-full", TONE[state] ?? "border border-muted")} />{mine && state === "waiting" ? "Waiting for your answer" : STATE_LABEL[state]}</span>;
}

function when(b: BillRow, today: Day): string {
  if (b.state === "draft") return "Not sent yet";
  if (!b.endsOn) return `Sent ${longDate(b.issuedOn!, today)}`;
  if (b.state === "overdue") return `${count(daysBetween(b.endsOn, today), "day")} late`;
  if (b.state === "due" || b.state === "part") return b.endsOn === today ? "Pay by today" : `Pay by ${longDate(b.endsOn, today)}`;
  if (b.state === "waiting") return `Valid until ${longDate(b.endsOn, today)}`;
  return `Sent ${longDate(b.issuedOn!, today)}`;
}

/** Quotations and invoices as rows. For the owner across clients, or for one client. */
export function BillList({ bills, today, path, withClient, mine }: { bills: BillRow[]; today: Day; path: string; withClient?: boolean; mine?: boolean }) {
  return (
    <ul className="border-t border-edge">
      {bills.map((b) => (
        <li key={b.id}>
          {/* Opening it is noted, so it must not be loaded ahead of a click. */}
          <Link href={`${path}/${b.id}`} prefetch={false} className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-1 border-b border-line py-3 md:grid-cols-[minmax(0,1fr)_12rem_8.5rem]">
            <span className="min-w-0">
              <span className="block truncate font-medium group-hover:underline">{withClient && <Dot colour={b.colour} className="mr-2 size-2.5" />}{withClient ? b.client : b.title}{withClient && b.lead && <span className="ml-2 font-normal text-muted">Lead</span>}</span>
              <span className="block truncate text-[0.8125rem] text-muted">{[b.number, withClient && b.title].filter(Boolean).join(", ") || "No number yet"}</span>
            </span>
            <span className="col-start-1 row-start-2 text-[0.8125rem] md:col-start-auto md:row-start-auto"><StateMark state={b.state} mine={mine} /><span className="ml-2 text-muted md:ml-4 md:block">{when(b, today)}</span></span>
            <span className="text-right"><span className={cx("block font-medium", (b.state === "cancelled" || b.state === "withdrawn") && "text-muted line-through")}>{money(b.total)}</span>{b.paid > 0 && b.paid < b.total && <span className="block text-[0.8125rem] text-muted">{money(b.total - b.paid)} left</span>}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
