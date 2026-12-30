import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { acceptQuotationAction } from "@/app/actions";
import { StateMark } from "@/components/bill-list";
import { BillPaper } from "@/components/bill-paper";
import { DeclineForm } from "@/components/billing-forms";
import { Confirm, CopyButton, DialogButton } from "@/components/forms";
import { PrintButton } from "@/components/print-button";
import { KIND_LABEL, METHOD_LABEL, money } from "@/lib/billing";
import { dayIn, longDate } from "@/lib/dates";
import { count } from "@/lib/labels";
import { getBill } from "@/server/billing";
import { ownerName } from "@/server/people";
import { orNotFound } from "@/server/session";
import { clientOrLead } from "../../../client";

type Params = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { viewer } = await clientOrLead();
  const { bill } = await orNotFound(getBill(viewer, (await params).id));
  return { title: `${KIND_LABEL[bill.kind]} ${bill.number?.replaceAll("/", "-")}` };
}

export default async function MyBill({ params }: Params) {
  const { viewer } = await clientOrLead();
  const { id } = await params;
  const [page, owner] = await Promise.all([orNotFound(getBill(viewer, id)), ownerName(viewer)]);
  const { bill: b, seller, payments, balance, state, other } = page;
  const today = dayIn(viewer.timezone);
  const until = b.endsOn && longDate(b.endsOn, today);
  const says = {
    waiting: `${owner} sent you this for ${money(b.total)}.${until ? ` You can accept it until ${until}.` : ""}`,
    expired: `The last day to accept this was ${until}. Ask ${owner} for a new one.`,
    accepted: "You accepted this.", declined: "You declined this.", withdrawn: `${owner} withdrew this.`,
    due: `Please pay ${money(balance)}${until ? ` by ${until}` : ""}.`, part: `${money(balance)} is still to be paid${until ? `, by ${until}` : ""}.`, overdue: `${money(balance)} was due on ${until}.`,
    paid: "This is paid. Thank you.", cancelled: "This was cancelled. You don’t need to pay it.", draft: "",
  }[state];
  return (
    <div className="mx-auto w-full max-w-4xl px-5 py-7 print:max-w-none print:p-0">
      <div className="print:hidden">
        <Link href="/home/billing" className="-ml-1 inline-flex items-center gap-1.5 rounded-sm text-soft hover:text-ink"><ArrowLeft className="size-4" />Billing</Link>
        <div className="mt-3 mb-6 flex flex-wrap items-start justify-between gap-x-8 gap-y-4 rounded-lg bg-tint p-5">
          <div className="min-w-0 flex-1 basis-72">
            <h1 className="font-sans text-lg font-semibold tracking-normal"><StateMark state={state} mine /></h1>
            <p className="mt-1">{says}{other && <> {b.kind === "quotation" ? "Its invoice is " : "It follows from quotation "}<Link href={`/home/billing/${other.id}`} className="font-medium underline">{other.number}</Link>.</>}</p>
            {b.reason && <p className="mt-1 break-words text-soft">“{b.reason}”</p>}
            {payments.length > 0 && <ul className="mt-2 text-soft">{payments.map((p) => <li key={p.id}>{money(p.amount)} on {longDate(p.paidOn, today)}, {METHOD_LABEL[p.method].replace("the client", "you")}{p.reference && `, ${p.reference}`}</li>)}</ul>}
          </div>
          <div className="flex flex-wrap gap-2">
            {state === "waiting" && (
              <>
                <DialogButton title="Decline this quotation?" trigger="Decline"><DeclineForm id={id} owner={owner} /></DialogButton>
                <Confirm look="primary" confirmLook="primary" trigger="Accept" title={`Accept for ${money(b.total)}?`} message={`You’ll get the invoice straight away${b.dueDays === null ? "" : b.dueDays ? `, with ${count(b.dueDays, "day")} to pay it` : ", to be paid today"}.`} confirm="Accept quotation" action={acceptQuotationAction} values={{ id }} />
              </>
            )}
            {b.kind === "invoice" && balance > 0 && b.status === "sent" && seller?.upiId && <CopyButton text={seller.upiId}>Copy UPI ID</CopyButton>}
            <PrintButton />
          </div>
        </div>
      </div>
      <BillPaper page={page} />
    </div>
  );
}
