import type { Metadata } from "next";
import { DetailsForm } from "@/components/billing-details";
import { ReminderSwitch } from "@/components/controls";
import { samePlace } from "@/lib/hosted";
import { billingDetails, firstInvoice } from "@/server/billing";
import { requireOwner } from "@/server/session";

export const metadata: Metadata = { title: "Billing details" };

export default async function BillingDetails({ searchParams }: { searchParams: Promise<{ back?: string | string[] }> }) {
  const viewer = await requireOwner();
  const [details, first, { back }] = await Promise.all([billingDetails(viewer), firstInvoice(viewer), searchParams]);
  return (
    <div className="max-w-4xl px-5 py-7 lg:px-9">
      <h1 className="text-[2rem] sm:text-[2.5rem]">Billing details</h1>
      <p className="mt-1 mb-7 max-w-2xl text-soft">What your quotations and invoices show. Fill in what you have: anything left empty is simply left out. Changes apply to what you send from now on. Anything already sent stays as it was.</p>
      {details && (
        <section className="flex items-center justify-between gap-6 border-t border-line py-5">
          <div><h2 className="text-lg">Payment reminders</h2><p className="mt-0.5 max-w-xl text-soft">Clients are reminded two days before an invoice is due, the day after, and again after one and two weeks. It stops once you note the payment.</p></div>
          <ReminderSwitch on={details.reminders} label="Remind clients about payments" />
        </section>
      )}
      <DetailsForm details={details} business={viewer.orgName} email={viewer.email} name={viewer.name} usual={viewer.timezone === "Asia/Kolkata" ? "IN" : ""} first={first} back={typeof back === "string" ? samePlace(back) : "/billing"} />
    </div>
  );
}
