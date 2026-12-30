import { addPaymentAction, cancelBillAction, createLeadAction, declineQuotationAction, makeClientAction, sendBillAction } from "@/app/actions";
import { KIND_LABEL, METHOD_LABEL, METHODS, money, type Kind } from "@/lib/billing";
import { mailReady } from "@/server/mail";
import { ActionForm, Cancel, Submit } from "./forms";
import { Field, field } from "./ui";

const Buttons = ({ children, busy, danger }: { children: string; busy?: string; danger?: boolean }) => <div className="flex justify-end gap-2"><Cancel /><Submit busy={busy} look={danger ? "danger" : "primary"}>{children}</Submit></div>;

export function LeadForm() {
  return (
    <ActionForm action={createLeadAction} className="space-y-5">
      <p className="text-soft">Someone who isn’t a client yet. They’ll see their quotation and nothing else.</p>
      <Field label="Name" hint="The person or their business."><input name="name" required maxLength={80} className={field} /></Field>
      <Field label="What it’s for" hint="A few words, such as “Online shop”."><input name="project" required maxLength={80} className={field} /></Field>
      <Field label="Email (optional)" hint="They’ll sign in with it to read the quotation. Nothing is sent yet."><input name="email" type="email" className={field} /></Field>
      <Buttons>Add and write quotation</Buttons>
    </ActionForm>
  );
}

/** For someone who can sign in, this sends it. For anyone else it also makes the link that gets them in. */
export function SendForm({ id, kind, client, total, without, untaxed, login, email }: { id: string; kind: Kind; client: string; total: number; without: string[]; untaxed: boolean; login: { email: string; joined: boolean } | null; email: string | null }) {
  const what = KIND_LABEL[kind].toLowerCase();
  const invoice = kind === "invoice";
  return (
    <ActionForm action={sendBillAction} linkFor={client} className="space-y-5">
      <input type="hidden" name="id" value={id} />
      <p className="text-soft">{client} will see this {what} for {money(total)}. It gets its number now, and after that it can’t be changed{invoice ? ", only cancelled" : ", only withdrawn"}.</p>
      {without.length > 0 && <p className="text-soft">It goes out without {new Intl.ListFormat("en-GB").format(without)}. That’s fine if you left {without.length > 1 ? "them" : "it"} out on purpose.</p>}
      {untaxed && <p className="text-soft">It charges GST but has no GSTIN of yours on it. Only a registered business may charge GST.</p>}
      {login?.joined
        ? <p className="text-soft">It appears on their Billing page{mailReady() ? `, and ${login.email} gets an email about it` : ". Email isn’t switched on, so let them know yourself"}.</p>
        : login
        ? <p className="text-soft">{client} hasn’t joined yet. {mailReady() ? `We’ll email ${login.email} a new link to choose a password and read it.` : "You’ll get a new link to send them, where they choose a password and read it."}</p>
        : <Field label="Their email (optional)" hint={`${mailReady() ? "They get an email with a link to choose a password and read it." : "You’ll get a link to send them, where they choose a password and read it."} Leave it empty to print it or send the PDF yourself.`}><input name="email" type="email" defaultValue={email ?? ""} className={field} /></Field>}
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
