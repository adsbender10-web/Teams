import type { ReactNode } from "react";
import { addPaymentAction, cancelBillAction, createLeadAction, declineQuotationAction, makeClientAction, saveBillingDetailsAction, saveBuyerAction, sendBillAction } from "@/app/actions";
import { KIND_LABEL, METHOD_LABEL, METHODS, money, statesByName, type Buyer, type Kind } from "@/lib/billing";
import type { billingDetails } from "@/server/billing";
import { mailReady } from "@/server/mail";
import { ActionForm, Cancel, Submit } from "./forms";
import { cx, Field, field } from "./ui";

const Buttons = ({ children, busy, danger }: { children: string; busy?: string; danger?: boolean }) => <div className="flex justify-end gap-2"><Cancel /><Submit busy={busy} look={danger ? "danger" : "primary"}>{children}</Submit></div>;

export function LeadForm() {
  return (
    <ActionForm action={createLeadAction} className="space-y-5">
      <p className="text-soft">Someone who isn’t a client yet. They’ll see their quotation and nothing else.</p>
      <Field label="Name" hint="The person or their business."><input name="name" required maxLength={80} className={field} /></Field>
      <Field label="What it’s for" hint="A few words, such as “Online shop”."><input name="project" required maxLength={80} className={field} /></Field>
      <Field label="Email" hint="They’ll sign in with it to read the quotation. Nothing is sent yet."><input name="email" type="email" required className={field} /></Field>
      <Buttons>Add and write quotation</Buttons>
    </ActionForm>
  );
}

export function BuyerForm({ workspaceId, name, buyer }: { workspaceId: string; name: string; buyer: Buyer | null }) {
  return (
    <ActionForm action={saveBuyerAction} className="space-y-5">
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <Field label="Name on the invoice" hint="The registered business name, if they have one."><input name="name" required maxLength={120} defaultValue={buyer?.name ?? name} className={field} /></Field>
      <Field label="Address"><textarea name="address" required rows={3} maxLength={400} defaultValue={buyer?.address ?? ""} className={field} /></Field>
      <Field label="GSTIN" hint="Leave empty if they aren’t registered for GST."><input name="gstin" maxLength={15} autoCapitalize="characters" defaultValue={buyer?.gstin ?? ""} className={cx(field, "uppercase")} /></Field>
      <Field label="State" hint="Decides between CGST with SGST, and IGST. With a GSTIN, it’s taken from there."><StateSelect value={buyer?.state} /></Field>
      <Buttons>Save</Buttons>
    </ActionForm>
  );
}
function StateSelect({ value }: { value?: string }) {
  return <select name="state" defaultValue={value ?? ""} className={field}><option value="">Choose a state</option>{statesByName.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}</select>;
}

/** For someone who can sign in, this sends it. For anyone else it also makes the link that gets them in. */
export function SendForm({ id, kind, client, total, login, email }: { id: string; kind: Kind; client: string; total: number; login: { email: string; joined: boolean } | null; email: string | null }) {
  const what = KIND_LABEL[kind].toLowerCase();
  const invoice = kind === "invoice";
  return (
    <ActionForm action={sendBillAction} linkFor={client} className="space-y-5">
      <input type="hidden" name="id" value={id} />
      <p className="text-soft">{client} will see this {what} for {money(total)}. It gets its number now, and after that it can’t be changed{invoice ? ", only cancelled" : ", only withdrawn"}.</p>
      {login?.joined
        ? <p className="text-soft">It appears on their Billing page{mailReady() ? `, and ${login.email} gets an email about it` : ". Email isn’t switched on, so let them know yourself"}.</p>
        : login
        ? <p className="text-soft">{client} hasn’t joined yet. {mailReady() ? `We’ll email ${login.email} a new link to choose a password and read it.` : "You’ll get a new link to send them, where they choose a password and read it."}</p>
        : <Field label="Their email" hint={mailReady() ? "They get an email with a link to choose a password and read it." : "You’ll get a link to send them, where they choose a password and read it."}><input name="email" type="email" required defaultValue={email ?? ""} className={field} /></Field>}
      <Buttons busy="Sending">{`Send ${what}`}</Buttons>
    </ActionForm>
  );
}

export function PaymentForm({ id, balance, today }: { id: string; balance: number; today: string }) {
  return (
    <ActionForm action={addPaymentAction} className="space-y-5">
      <input type="hidden" name="id" value={id} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Amount (₹)" hint={`${money(balance)} is still to be paid.`}><input name="amount" required inputMode="decimal" defaultValue={String(balance / 100)} className={field} /></Field>
        <Field label="Came in on"><input name="paidOn" type="date" required max={today} defaultValue={today} className={field} /></Field>
      </div>
      <Field label="How"><select name="method" className={field}>{METHODS.map((m) => <option key={m} value={m}>{METHOD_LABEL[m]}</option>)}</select></Field>
      <Field label="Reference (optional)" hint="Such as the UTR or cheque number. The client sees this."><input name="reference" maxLength={80} className={field} /></Field>
      <Buttons busy="Saving">Add payment</Buttons>
    </ActionForm>
  );
}

export function CancelForm({ id, kind }: { id: string; kind: Kind }) {
  const invoice = kind === "invoice";
  return (
    <ActionForm action={cancelBillAction} className="space-y-5">
      <input type="hidden" name="id" value={id} />
      <p className="text-soft">{invoice ? "The client is told they don’t need to pay it. The number stays used and the invoice stays in your list. If it’s already in a GST return, ask your accountant first." : "The client can’t accept it any more."} This can’t be undone.</p>
      <Field label={invoice ? "Why" : "Why (optional)"} hint="The client sees this."><textarea name="reason" required={invoice} rows={2} maxLength={300} className={field} /></Field>
      <div className="flex justify-end gap-2"><Cancel>Keep it</Cancel><Submit look="danger">{invoice ? "Cancel invoice" : "Withdraw quotation"}</Submit></div>
    </ActionForm>
  );
}

export function DeclineForm({ id, owner }: { id: string; owner: string }) {
  return (
    <ActionForm action={declineQuotationAction} className="space-y-5">
      <input type="hidden" name="id" value={id} />
      <Field label="Why (optional)" hint={`${owner} sees this, and can send you a new one.`}><textarea name="reason" rows={3} maxLength={300} className={field} /></Field>
      <Buttons danger>Decline quotation</Buttons>
    </ActionForm>
  );
}

export function MakeClientForm({ workspaceId, name, project }: { workspaceId: string; name: string; project: string }) {
  return (
    <ActionForm action={makeClientAction} className="space-y-5">
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <p className="text-soft">This opens a workspace for {name}, with documents, requirements and the project status. They keep the same login. Next, you choose who on your team can see it.</p>
      <Field label="What you’re building"><input name="project" required maxLength={80} defaultValue={project} className={field} /></Field>
      <Field label="Launch date" hint="You can leave this empty and add it later."><input name="launchOn" type="date" className={field} /></Field>
      <Buttons>Open workspace</Buttons>
    </ActionForm>
  );
}

function Part({ title, about, children }: { title: string; about: string; children: ReactNode }) {
  return (
    <fieldset className="border-t border-line py-7">
      <legend className="sr-only">{title}</legend>
      <div className="grid gap-x-10 gap-y-4 md:grid-cols-[14rem_minmax(0,1fr)]">
        <div><h2 className="text-lg">{title}</h2><p className="mt-1 text-soft">{about}</p></div>
        <div className="grid content-start gap-x-5 gap-y-5 sm:grid-cols-2">{children}</div>
      </div>
    </fieldset>
  );
}

type Details = Awaited<ReturnType<typeof billingDetails>>;
export function DetailsForm({ details: d, business, email, name, first, back }: { details: Details; business: string; email: string; name: string; first: { year: string; next: number } | null; back: string }) {
  return (
    <ActionForm action={saveBillingDetailsAction}>
      <input type="hidden" name="back" value={back} />
      <Part title="Your business" about="Exactly as on your GST registration.">
        <Field label="Business name"><input name="name" required maxLength={120} defaultValue={d?.name ?? business} className={field} /></Field>
        <Field label="GSTIN"><input name="gstin" required maxLength={15} autoCapitalize="characters" defaultValue={d?.gstin ?? ""} className={cx(field, "uppercase")} /></Field>
        <div className="sm:col-span-2"><Field label="Address"><textarea name="address" required rows={3} maxLength={400} defaultValue={d?.address ?? ""} className={field} /></Field></div>
        <Field label="Email (optional)"><input name="email" type="email" defaultValue={d ? d.email ?? "" : email} className={field} /></Field>
        <Field label="Phone (optional)"><input name="phone" type="tel" maxLength={40} defaultValue={d?.phone ?? ""} className={field} /></Field>
        <Field label="Who signs" hint="Printed at the bottom."><input name="signatory" maxLength={80} defaultValue={d ? d.signatory ?? "" : name} className={field} /></Field>
      </Part>
      <Part title="How clients pay you" about="Add a UPI ID, a bank account or both. Clients see these on every invoice.">
        <div className="sm:col-span-2"><Field label="UPI ID" hint="Puts a QR code on invoices with the amount filled in."><input name="upiId" autoCapitalize="none" spellCheck={false} defaultValue={d?.upiId ?? ""} className={field} /></Field></div>
        <Field label="Account holder"><input name="bankHolder" maxLength={120} defaultValue={d?.bankHolder ?? ""} className={field} /></Field>
        <Field label="Account number"><input name="bankAccount" inputMode="numeric" autoComplete="off" maxLength={24} defaultValue={d?.bankAccount ?? ""} className={field} /></Field>
        <Field label="IFSC"><input name="bankIfsc" maxLength={11} autoCapitalize="characters" defaultValue={d?.bankIfsc ?? ""} className={cx(field, "uppercase")} /></Field>
        <Field label="Bank and branch (optional)"><input name="bankName" maxLength={80} defaultValue={d?.bankName ?? ""} className={field} /></Field>
      </Part>
      <Part title="Numbers" about="Counted for you, and started again each April. For example INV/26-27/0001.">
        <Field label="Invoices start with"><input name="invoicePrefix" required maxLength={4} defaultValue={d?.invoicePrefix ?? "INV"} className={cx(field, "uppercase")} /></Field>
        <Field label="Quotations start with"><input name="quotationPrefix" required maxLength={4} defaultValue={d?.quotationPrefix ?? "QUO"} className={cx(field, "uppercase")} /></Field>
        {first && <div className="sm:col-span-2"><Field label={`Next invoice number for ${first.year}`} hint="Carry on from the invoices you already made this year. It can’t be changed after the first one is sent."><input name="nextInvoice" type="number" min={1} max={99999} defaultValue={first.next} className={field} /></Field></div>}
      </Part>
      <Part title="Filled in for you" about="Every new quotation and invoice starts with these. You can change them each time.">
        <Field label="SAC code" hint="998314 is IT design and development, 998361 is advertising. Ask your accountant."><input name="sac" inputMode="numeric" maxLength={8} defaultValue={d ? d.sac ?? "" : "998314"} className={field} /></Field>
        <Field label="Days to pay"><input name="dueDays" type="number" required min={0} max={180} defaultValue={d?.dueDays ?? 7} className={field} /></Field>
        <div className="sm:col-span-2"><Field label="Terms (optional)"><textarea name="terms" rows={4} maxLength={4000} defaultValue={d?.terms ?? ""} className={field} /></Field></div>
      </Part>
      <div className="flex justify-end border-t border-line pt-5"><Submit busy="Saving">Save billing details</Submit></div>
    </ActionForm>
  );
}
