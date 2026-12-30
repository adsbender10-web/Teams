import type { Metadata } from "next";
import { BillList } from "@/components/bill-list";
import { Empty } from "@/components/ui";
import { money } from "@/lib/billing";
import { dayIn } from "@/lib/dates";
import { count } from "@/lib/labels";
import { myBills, owed } from "@/server/billing";
import { ownerName } from "@/server/people";
import { clientOrLead } from "../../client";

export const metadata: Metadata = { title: "Billing" };

export default async function MyBilling() {
  const { viewer, workspace } = await clientOrLead();
  const [bills, owner] = await Promise.all([myBills(viewer), ownerName(viewer)]);
  const { due, overdue, waiting } = owed(bills);
  const groups = [
    ["Waiting for your answer", bills.filter((b) => b.state === "waiting")],
    ["To pay", bills.filter((b) => b.state === "due" || b.state === "part" || b.state === "overdue")],
    ["Earlier", bills.filter((b) => !["waiting", "due", "part", "overdue"].includes(b.state))],
  ] as const;
  const summary = [
    waiting.count > 0 && `${count(waiting.count, "quotation")} from ${owner} ${waiting.count === 1 ? "is" : "are"} waiting for your answer.`,
    due.count > 0 && `You have ${money(due.amount)} to pay${overdue.count ? `, and ${overdue.amount === due.amount ? "it" : money(overdue.amount)} is overdue` : ""}.`,
  ].filter(Boolean).join(" ");
  return (
    <div className="mx-auto w-full max-w-4xl px-5 py-9">
      <h1 className="text-[2rem] sm:text-[2.5rem]">{workspace.lead ? `Hello, ${workspace.name}` : "Billing"}</h1>
      {bills.length > 0 ? <p className="mt-1 text-soft">{summary || "Nothing to answer or pay right now."}</p> : <Empty title="Nothing here yet">Quotations and invoices from {owner} will appear here.</Empty>}
      {groups.map(([title, list]) => list.length > 0 && <section key={title} className="mt-8"><h2 className="mb-2 text-lg">{title}</h2><BillList bills={[...list]} today={dayIn(viewer.timezone)} path="/home/billing" mine /></section>)}
    </div>
  );
}
