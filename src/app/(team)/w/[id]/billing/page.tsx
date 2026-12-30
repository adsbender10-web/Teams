import { Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { BillList } from "@/components/bill-list";
import { button, Empty } from "@/components/ui";
import { money } from "@/lib/billing";
import { dayIn } from "@/lib/dates";
import { listBills, owed } from "@/server/billing";
import { requireOwner, requireSection } from "@/server/session";

export const metadata: Metadata = { title: "Billing" };

export default async function ClientBills({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireOwner();
  const { workspace: w } = await requireSection(viewer, (await params).id);
  const bills = await listBills(viewer, { workspaceId: w.id });
  const { due, overdue } = owed(bills);
  return (
    <div className="min-h-0 flex-1 px-5 py-7 lg:px-9 xl:relative xl:overflow-y-auto">
      <div className="max-w-4xl">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div><h2 className="text-lg">{due.amount ? `${money(due.amount)} still to come in` : "Nothing to pay right now"}</h2><p className="text-soft">{overdue.amount ? <span className="text-alert">{money(overdue.amount)} of it is overdue. </span> : ""}Only you and {w.name} can see this. Your team can’t.</p></div>
          <div className="flex gap-2"><Link href={`/billing/new?kind=quotation&for=${w.id}`} className={button()}><Plus />Quotation</Link><Link href={`/billing/new?kind=invoice&for=${w.id}`} className={button()}><Plus />Invoice</Link></div>
        </div>
        {bills.length ? <BillList bills={bills} today={dayIn(viewer.timezone)} path="/billing" /> : <Empty title="Nothing sent yet">Quotations and invoices for {w.name} will be listed here.</Empty>}
      </div>
    </div>
  );
}
