import { Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BillEditor } from "@/components/bill-editor";
import { LeadForm } from "@/components/billing-forms";
import { DialogButton } from "@/components/forms";
import { Dot, Empty } from "@/components/ui";
import { KIND_LABEL, taxKind, usualGst } from "@/lib/billing";
import { addDays, dayIn } from "@/lib/dates";
import { billable, billingDetails, buyerOf, sellerNow } from "@/server/billing";
import { requireOwner } from "@/server/session";

export const metadata: Metadata = { title: "New" };

export default async function NewBill({ searchParams }: { searchParams: Promise<{ kind?: string | string[]; for?: string | string[] }> }) {
  const viewer = await requireOwner();
  const typed = await searchParams;
  const kind = typed.kind === "quotation" ? "quotation" : "invoice";
  const what = KIND_LABEL[kind].toLowerCase();
  const [everyone, details] = await Promise.all([billable(viewer), billingDetails(viewer)]);
  const chosen = everyone.find((w) => w.id === typed.for);
  if (typed.for && !chosen) notFound();
  const today = dayIn(viewer.timezone);

  if (!chosen) {
    const groups = [["Clients", everyone.filter((w) => !w.lead)], ["Leads", everyone.filter((w) => w.lead)]] as const;
    return (
      <div className="max-w-2xl px-5 py-7 lg:px-9">
        <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <h1 className="text-[2rem] sm:text-[2.5rem]">Who is the {what} for?</h1>
          <DialogButton title="New lead" trigger={<><Plus />{kind === "quotation" ? "Someone new" : "New lead"}</>}><LeadForm /></DialogButton>
        </header>
        {!everyone.length && <Empty title="No clients or leads yet">Add someone new to write their first quotation.</Empty>}
        {groups.map(([title, list]) => list.length > 0 && (
          <section key={title} className="mb-7"><h2 className="border-b border-edge pb-2 text-base">{title}</h2>
            <ul>{list.map((w) => <li key={w.id}><Link href={`/billing/new?kind=${kind}&for=${w.id}`} className="group flex items-center gap-3 border-b border-line py-3"><Dot colour={w.colour} className="size-3" /><span className="min-w-0"><span className="block truncate font-medium group-hover:underline">{w.name}</span><span className="block truncate text-[0.8125rem] text-muted">{w.project}</span></span></Link></li>)}</ul>
          </section>
        ))}
      </div>
    );
  }

  const [seller, buyer] = await Promise.all([sellerNow(viewer), buyerOf(viewer, chosen.id)]);
  return (
    <div className="max-w-4xl px-5 py-7 lg:px-9">
      <h1 className="mb-6 text-[2rem] sm:text-[2.5rem]">New {what} <span className="ml-1 text-muted">{chosen.name}</span></h1>
      <BillEditor kind={kind} workspaceId={chosen.id} today={today} back={kind === "quotation" ? "/billing/quotations" : "/billing"} sac={details?.sac ?? ""}
        gst={usualGst(seller, buyer, viewer.timezone)} tax={taxKind(seller, buyer)}
        draft={{ title: chosen.project, lines: [], terms: details?.terms ?? null, validUntil: addDays(today, 15), dueDays: details ? details.dueDays : 7 }} />
    </div>
  );
}
