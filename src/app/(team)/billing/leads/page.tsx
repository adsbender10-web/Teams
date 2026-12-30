import { Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { archiveWorkspaceAction } from "@/app/actions";
import { LeadForm, MakeClientForm } from "@/components/billing-forms";
import { BillingHead } from "@/components/billing-head";
import { Confirm, DialogButton } from "@/components/forms";
import { button, Dot, Empty } from "@/components/ui";
import { money, STATE_LABEL } from "@/lib/billing";
import { billable, listBills } from "@/server/billing";
import { requireOwner } from "@/server/session";

export const metadata: Metadata = { title: "Leads" };

export default async function Leads() {
  const viewer = await requireOwner();
  const [everyone, bills] = await Promise.all([billable(viewer), listBills(viewer)]);
  const leads = everyone.filter((w) => w.lead);
  return (
    <div className="max-w-6xl px-5 py-7 lg:px-9">
      <BillingHead viewer={viewer} />
      <div className="my-4 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-soft">People with a quotation who aren’t clients yet. They see their own quotations and invoices, and your team doesn’t see them.</p>
        <DialogButton title="New lead" trigger={<><Plus />New lead</>}><LeadForm /></DialogButton>
      </div>
      {!leads.length && <Empty title="No leads right now">Add one to send them a quotation. If they say yes, you can turn them into a client with one button.</Empty>}
      <ul>
        {leads.map((w) => {
          const last = bills.find((b) => b.workspaceId === w.id && b.kind === "quotation");
          return (
            <li key={w.id} className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-line py-4 first:border-t first:border-t-edge">
              <div className="min-w-52 flex-1"><p className="font-semibold"><Dot colour={w.colour} className="mr-2 size-2.5" />{w.name}</p><p className="text-[0.8125rem] break-words text-muted">{[w.project, w.email].filter(Boolean).join(", ")}</p></div>
              <div className="min-w-44 flex-1">{last ? <Link href={`/billing/${last.id}`} className="hover:underline">{money(last.total)}<span className="block text-[0.8125rem] text-muted">{STATE_LABEL[last.state]}{last.number && `, ${last.number}`}</span></Link> : <span className="text-muted">No quotation yet</span>}</div>
              <div className="flex flex-wrap gap-1">
                <Confirm trigger="Close" title={`Close ${w.name}?`} message="They can’t sign in to see their quotations any more, and disappear from this list. Anything you sent stays in your billing lists, and you can bring them back from your settings." confirm="Close lead" action={archiveWorkspaceAction} values={{ workspaceId: w.id, back: "/billing/leads" }} />
                <Link href={`/billing/new?kind=quotation&for=${w.id}`} className={button("quiet")}>New quotation</Link>
                <DialogButton look={w.accepted ? "primary" : "plain"} title={`Make ${w.name} a client`} trigger="Make a client"><MakeClientForm workspaceId={w.id} name={w.name} project={w.project} /></DialogButton>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
