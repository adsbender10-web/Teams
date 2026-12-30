"use client";

import { useState, type ReactNode } from "react";
import { saveBillingDetailsAction, saveBuyerAction } from "@/app/actions";
import { statesByName, taxNumberLabel, type Buyer } from "@/lib/billing";
import { countryChoices } from "@/lib/countries";
import type { billingDetails } from "@/server/billing";
import { ActionForm, Cancel, Submit } from "./forms";
import { Pick } from "./pick";
import { cx, Field, field } from "./ui";

const states = statesByName.map((s) => ({ value: s.code, label: s.name }));

/** Country, state and tax number belong together: the country decides what the other two are. None of them has to be filled in. */
function Place({ country, onCountry, state: was, gstin, whose }: { country: string; onCountry: (code: string) => void; state: string | null; gstin: string | null; whose: string }) {
  const [state, setState] = useState(was ?? "");
  const india = country === "IN";
  return (
    <>
      <Pick label="Country" name="country" choices={countryChoices} value={country} onChange={(code) => { onCountry(code); setState(""); }} placeholder="Type the first letters" />
      {india ? <Pick label="State" name="state" choices={states} value={state} onChange={setState} placeholder="Type the first letters" hint="With a GSTIN, it’s taken from there." />
        : country ? <Field label="State or region"><input name="state" maxLength={80} value={state} onChange={(event) => setState(event.target.value)} className={field} /></Field>
        : null}
      <Field label={country ? taxNumberLabel(country) : "GSTIN or tax number"} hint={india ? `Leave it empty if ${whose} registered for GST.` : "Such as a VAT or company number."}>
        <input name="gstin" maxLength={india ? 15 : 40} autoCapitalize="characters" defaultValue={gstin ?? ""} className={cx(field, "uppercase")} />
      </Field>
    </>
  );
}

export function BuyerForm({ workspaceId, buyer, usual }: { workspaceId: string; buyer: Buyer; usual: string }) {
  const [country, setCountry] = useState(buyer.country ?? usual);
  return (
    <ActionForm action={saveBuyerAction} className="space-y-5">
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <p className="text-soft">Fill in what you have. Anything left empty isn’t shown.</p>
      <Field label="Name on the invoice" hint="The registered business name, if they have one."><input name="name" maxLength={120} defaultValue={buyer.name} className={field} /></Field>
      <Field label="Address"><textarea name="address" rows={3} maxLength={400} defaultValue={buyer.address ?? ""} className={field} /></Field>
      <Place country={country} onCountry={setCountry} state={buyer.state} gstin={buyer.gstin} whose="they aren’t" />
      <div className="flex justify-end gap-2"><Cancel /><Submit>Save</Submit></div>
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
export function DetailsForm({ details: d, business, email, name, usual, first, back }: { details: Details; business: string; email: string; name: string; usual: string; first: { year: string; next: number } | null; back: string }) {
  const [country, setCountry] = useState(d ? d.country ?? "" : usual);
  const abroad = country !== "" && country !== "IN";
  return (
    <ActionForm action={saveBillingDetailsAction}>
      <input type="hidden" name="back" value={back} />
      <Part title="Your business" about="Registered for tax? Then write it exactly as on your registration.">
        <div className="sm:col-span-2"><Field label="Business name"><input name="name" maxLength={120} defaultValue={d?.name ?? business} className={field} /></Field></div>
        <div className="sm:col-span-2"><Field label="Address"><textarea name="address" rows={3} maxLength={400} defaultValue={d?.address ?? ""} className={field} /></Field></div>
        <Place country={country} onCountry={setCountry} state={d?.state ?? null} gstin={d?.gstin ?? null} whose="you aren’t" />
        <Field label="Who signs" hint="Printed at the bottom."><input name="signatory" maxLength={80} defaultValue={d ? d.signatory ?? "" : name} className={field} /></Field>
        <Field label="Email"><input name="email" type="email" defaultValue={d ? d.email ?? "" : email} className={field} /></Field>
        <Field label="Phone"><input name="phone" type="tel" maxLength={40} defaultValue={d?.phone ?? ""} className={field} /></Field>
      </Part>
      <Part title="How clients pay you" about="Clients see these on every invoice.">
        {!abroad && <div className="sm:col-span-2"><Field label="UPI ID" hint="Puts a QR code on invoices with the amount filled in."><input name="upiId" autoCapitalize="none" spellCheck={false} defaultValue={d?.upiId ?? ""} className={field} /></Field></div>}
        <Field label="Account holder"><input name="bankHolder" maxLength={120} defaultValue={d?.bankHolder ?? ""} className={field} /></Field>
        <Field label={abroad ? "Account number or IBAN" : "Account number"}><input name="bankAccount" autoComplete="off" maxLength={60} defaultValue={d?.bankAccount ?? ""} className={field} /></Field>
        <Field label={abroad ? "SWIFT or bank code" : "IFSC"}><input name="bankIfsc" maxLength={20} autoCapitalize="characters" defaultValue={d?.bankIfsc ?? ""} className={cx(field, "uppercase")} /></Field>
        <Field label="Bank and branch"><input name="bankName" maxLength={80} defaultValue={d?.bankName ?? ""} className={field} /></Field>
      </Part>
      <Part title="Numbers" about="Counted for you, and started again each April. For example INV/26-27/0001.">
        <Field label="Invoices start with"><input name="invoicePrefix" maxLength={4} defaultValue={d?.invoicePrefix ?? "INV"} className={cx(field, "uppercase")} /></Field>
        <Field label="Quotations start with"><input name="quotationPrefix" maxLength={4} defaultValue={d?.quotationPrefix ?? "QUO"} className={cx(field, "uppercase")} /></Field>
        {first && <div className="sm:col-span-2"><Field label={`Next invoice number for ${first.year}`} hint="Carry on from the invoices you already made this year. It can’t be changed after the first one is sent."><input name="nextInvoice" type="number" min={1} max={99999} defaultValue={first.next} className={field} /></Field></div>}
      </Part>
      <Part title="Filled in for you" about="Every new quotation and invoice starts with these. You can change them each time.">
        {abroad ? <input type="hidden" name="sac" value={d?.sac ?? ""} />
          : <Field label="SAC code" hint="For GST. 998314 is IT design and development, 998361 is advertising. Ask your accountant."><input name="sac" inputMode="numeric" maxLength={8} defaultValue={d?.sac ?? ""} className={field} /></Field>}
        <Field label="Days to pay" hint="Leave it empty for no last day."><input name="dueDays" type="number" min={0} max={180} defaultValue={d ? d.dueDays ?? "" : 7} className={field} /></Field>
        <div className="sm:col-span-2"><Field label="Terms"><textarea name="terms" rows={4} maxLength={4000} defaultValue={d?.terms ?? ""} className={field} /></Field></div>
      </Part>
      <div className="flex justify-end border-t border-line pt-5"><Submit busy="Saving">Save billing details</Submit></div>
    </ActionForm>
  );
}
