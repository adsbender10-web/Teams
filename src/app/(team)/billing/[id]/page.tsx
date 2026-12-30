import { ArrowLeft, Check } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { acceptQuotationAction, copyBillAction, deleteDraftAction, newLinkAction, removePaymentAction } from "@/app/actions";
import { StateMark } from "@/components/bill-list";
import { BillPaper } from "@/components/bill-paper";
import { BuyerForm } from "@/components/billing-details";
import { CancelForm, MakeClientForm, PaymentForm, SendForm } from "@/components/billing-forms";
import { ActionForm, Cancel, Confirm, DialogButton, Submit } from "@/components/forms";
import { PrintButton } from "@/components/print-button";
import { button } from "@/components/ui";
import { countryOf, KIND_LABEL, METHOD_LABEL, money } from "@/lib/billing";
import { dayIn, longDate, moment } from "@/lib/dates";
import { getBill } from "@/server/billing";
import { orNotFound, requireOwner } from "@/server/session";

type Params = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { bill, workspace } = await orNotFound(getBill(await requireOwner(), (await params).id));
  return { title: `${bill.number?.replaceAll("/", "-") ?? `${KIND_LABEL[bill.kind]} draft`} ${workspace.name}` };
}

export default async function BillPageForOwner({ params }: Params) {
  const viewer = await requireOwner();
  const { id } = await params;
  const page = await orNotFound(getBill(viewer, id));
  const { bill: b, workspace: w, login, seller, buyer, payments, balance, state, other, saved } = page;
  const today = dayIn(viewer.timezone);
  const day = (at: Date | null) => at && moment(at, viewer.timezone, today).replace(/^T(oday)/, "t$1").replace(/^Y(esterday)/, "y$1");
  const [draft, invoice, open] = [b.status === "draft", b.kind === "invoice", !w.archivedAt];
  const what = KIND_LABEL[b.kind].toLowerCase();
  const list = invoice ? "/billing" : "/billing/quotations";
  const buyerDialog = (trigger: string, look: "plain" | "quiet") => <DialogButton look={look} title={`Who to bill at ${w.name}`} trigger={trigger}><BuyerForm workspaceId={w.id} buyer={buyer} usual={saved.buyer ? "" : countryOf(seller) ?? ""} /></DialogButton>;

  // Nothing has to be filled in, but what was sent can't be changed, so it's said once more before that.
  const without = [!seller.address && "your address", !buyer.address && "their address", invoice && !seller.upiId && !seller.bank && "a way to pay you"].filter((x) => x !== false);
  const untaxed = countryOf(seller) !== null && countryOf(seller) !== "IN" ? false : !seller.gstin && page.sums.tax > 0;

  return (
    <div className="xl:grid xl:min-h-[calc(100dvh-1rem)] xl:grid-cols-[minmax(0,1fr)_20rem] xl:grid-rows-[auto_1fr] print:block!">
      <header className="min-w-0 px-5 pt-7 pb-5 lg:px-9 print:hidden">
        <Link href={list} className="-ml-1 inline-flex items-center gap-1.5 rounded-sm text-soft hover:text-ink"><ArrowLeft className="size-4" />{invoice ? "Invoices" : "Quotations"}</Link>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-[2rem] sm:text-[2.5rem] break-words">{b.number ?? `${KIND_LABEL[b.kind]} draft`} <span className="ml-1 text-muted">{w.name}</span></h1>
          {draft ? <Link href={`/billing/${id}/edit`} className={button()}>Edit</Link> : <PrintButton />}
        </div>
      </header>

      {/* Before the paper, so that on a phone what to do next comes first. */}
      <aside className="m-2 rounded-[1.125rem] bg-panel xl:ml-0 px-5 py-6 lg:px-9 xl:col-start-2 xl:row-span-2 xl:row-start-1 xl:px-6 xl:py-7 print:hidden">
        <h2 className="text-lg"><StateMark state={state} /></h2>
        {b.reason && <p className="mt-1.5 break-words text-soft">“{b.reason}”</p>}

        {draft && (
          <>
            <ul className="mt-4 divide-y divide-edge border-y border-edge">
              <Step done={saved.seller} label={`Your billing details${saved.seller ? "" : " (optional)"}`}><Link href={`/billing/settings?back=/billing/${id}`} className={button(saved.seller ? "quiet" : "plain", saved.seller ? "-mr-3" : undefined)}>{saved.seller ? "Edit" : "Add"}</Link></Step>
              <Step done={saved.buyer} label={`Who to bill at ${w.name}${saved.buyer ? "" : " (optional)"}`}>{saved.buyer ? <span className="-mr-3">{buyerDialog("Edit", "quiet")}</span> : buyerDialog("Add", "plain")}</Step>
            </ul>
            <div className="mt-5 flex flex-wrap items-center gap-2 xl:flex-col xl:flex-nowrap xl:items-stretch">
              {open
                ? <DialogButton look="primary" title={`Send this ${what}?`} trigger={`Send to ${w.name}`}><SendForm id={id} kind={b.kind} client={w.name} total={page.sums.total} without={without} untaxed={untaxed} login={login} email={w.contactEmail} /></DialogButton>
                : <p className="text-soft">{w.name}’s workspace is closed, so this can’t be sent.</p>}
              <Confirm trigger="Delete draft" title="Delete this draft?" message="Nobody else has seen it. This can’t be undone." confirm="Delete draft" action={deleteDraftAction} values={{ id, kind: b.kind }} />
            </div>
          </>
        )}

        {!draft && (
          <p className="mt-3 text-soft">Sent {day(b.sentAt)}. {!login ? `${w.name} can’t sign in here, so print it or save it as a PDF to send yourself.` : b.seenAt ? `${w.name} first opened it ${day(b.seenAt)}.` : `${w.name} hasn’t opened it yet.`}</p>
        )}
        {!draft && open && login && !login.joined && (
          <div className="mt-4 rounded-md bg-today p-4">
            <p>{w.name} hasn’t chosen a password yet, so they can’t read this.</p>
            <div className="mt-3"><DialogButton title={`New link for ${w.name}`} trigger="Get a new link"><ActionForm action={newLinkAction} linkFor={w.name}><input type="hidden" name="userId" value={login.id} /><p className="text-soft">They open it, choose a password and see what you sent. Any earlier link stops working.</p><div className="mt-6 flex justify-end gap-2"><Cancel /><Submit busy="Sending">Make a new link</Submit></div></ActionForm></DialogButton></div>
          </div>
        )}

        {invoice && !draft && b.status !== "cancelled" && (
          <section className="mt-6 border-t border-edge pt-5">
            <p className="text-soft">{balance ? "Still to pay" : "Paid in full"}</p>
            <p className="text-2xl font-semibold">{money(balance || b.total)}</p>
            <ul className="mt-3 divide-y divide-edge">
              {payments.map((p) => (
                <li key={p.id} className="flex items-start justify-between gap-3 py-2.5">
                  <span className="min-w-0"><span className="block font-medium">{money(p.amount)}</span><span className="block text-[0.8125rem] break-words text-muted">{METHOD_LABEL[p.method]}, {longDate(p.paidOn, today)}{p.reference && `, ${p.reference}`}</span></span>
                  <Confirm trigger="Remove" className="rounded-md px-2 py-1 text-[0.8125rem] font-medium text-soft hover:bg-ink/5" label={`Remove the payment of ${money(p.amount)}`} title="Remove this payment?" message={`Use this if ${money(p.amount)} was typed in by mistake. The invoice will show it as unpaid again.`} confirm="Remove payment" action={removePaymentAction} values={{ paymentId: p.id }} />
                </li>
              ))}
            </ul>
            {balance > 0 && <div className="mt-4"><DialogButton look="primary" title="Money that came in" trigger="Add a payment"><PaymentForm id={id} balance={balance} today={today} /></DialogButton></div>}
          </section>
        )}

        {other && <p className="mt-5 border-t border-edge pt-5">{invoice ? "Made from quotation " : "Its invoice is "}<Link href={`/billing/${other.id}`} className="font-medium text-action underline">{other.number}</Link></p>}
        {!invoice && w.lead && open && b.status === "accepted" && (
          <div className="mt-5 rounded-md bg-surface p-4"><p>{w.name} said yes. Open a workspace for them to start the project.</p><div className="mt-3"><DialogButton look="primary" title={`Make ${w.name} a client`} trigger="Make them a client"><MakeClientForm workspaceId={w.id} name={w.name} project={w.project} /></DialogButton></div></div>
        )}

        {!draft && (
          <div className="mt-6 flex flex-col items-start gap-1 border-t border-edge pt-4 *:-ml-3">
            {!invoice && (state === "waiting" || state === "expired") && <Confirm confirmLook="primary" trigger="They said yes" title="Accept it for them?" message={`Use this if ${w.name} agreed by phone or message. The invoice for ${money(b.total)} is made and sent to them straight away.`} confirm="Accept and send invoice" action={acceptQuotationAction} values={{ id }} />}
            {open && <ActionForm action={copyBillAction}><input type="hidden" name="id" value={id} /><Submit look="quiet" busy="Copying">Make a copy to change</Submit></ActionForm>}
            {b.status === "sent" && !payments.length && <DialogButton look="quiet" title={invoice ? `Cancel ${b.number}?` : `Withdraw ${b.number}?`} trigger={invoice ? "Cancel invoice" : "Withdraw quotation"}><CancelForm id={id} kind={b.kind} /></DialogButton>}
          </div>
        )}
      </aside>
      <div className="max-w-5xl min-w-0 px-5 py-7 lg:px-9 xl:col-start-1 xl:pt-0 print:max-w-none print:p-0"><BillPaper page={page} /></div>
    </div>
  );
}

function Step({ done, label, children }: { done: boolean; label: string; children: ReactNode }) {
  return <li className="flex min-h-13 items-center justify-between gap-3 py-2"><span className="flex min-w-0 items-center gap-2.5">{done ? <Check className="size-4 shrink-0 text-action" aria-label="Done" /> : <span className="size-4 shrink-0 rounded-full border-[1.5px] border-muted" aria-label="Not added" role="img" />}<span className="break-words">{label}</span></span>{children}</li>;
}
