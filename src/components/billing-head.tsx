import { Plus, Settings } from "lucide-react";
import Link from "next/link";
import { money } from "@/lib/billing";
import { count } from "@/lib/labels";
import type { Viewer } from "@/server/accounts";
import { listBills, owed, receivedThisMonth } from "@/server/billing";
import { Tabs } from "./tabs";
import { button, cx } from "./ui";

/** The top of the three billing pages. The figures are always for everything, whatever the list below is narrowed to. */
export async function BillingHead({ viewer }: { viewer: Viewer }) {
  const [all, received] = await Promise.all([listBills(viewer), receivedThisMonth(viewer)]);
  const { due, overdue, waiting } = owed(all);
  const figures: [string, string, string, boolean?][] = [
    ["Still to come in", money(due.amount), due.count ? count(due.count, "invoice") : "Nothing open"],
    ["Overdue", money(overdue.amount), overdue.count ? count(overdue.count, "invoice") : "Nothing late", overdue.count > 0],
    ["Received", money(received), "This month"],
    ["Quotations waiting", money(waiting.amount), waiting.count ? count(waiting.count, "quotation") : "None out"],
  ];
  return (
    <>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <h1 className="text-[2rem] sm:text-[2.5rem]">Billing</h1>
        <div className="flex flex-wrap gap-2">
          <Link href="/billing/settings" className={button("quiet")}><Settings />Billing details</Link>
          <Link href="/billing/new?kind=quotation" className={button()}><Plus />New quotation</Link>
          <Link href="/billing/new?kind=invoice" className={button("primary")}><Plus />New invoice</Link>
        </div>
      </header>
      <dl className="mt-5 grid grid-cols-2 gap-y-5 rounded-xl bg-panel px-6 py-6 lg:grid-cols-4 lg:divide-x lg:divide-edge">
        {figures.map(([label, value, note, alert], i) => (
          <div key={label} className={cx("min-w-0 lg:px-5", i === 0 && "lg:pl-0")}><dt className="text-soft">{label}</dt><dd className={cx("display mt-1 text-2xl sm:text-[2rem]", alert && "text-alert")}>{value}</dd><dd className="text-[0.8125rem] text-muted">{note}</dd></div>
        ))}
      </dl>
      <div className="mt-5 mb-2"><Tabs label="Billing" items={[{ href: "/billing", label: "Invoices" }, { href: "/billing/quotations", label: "Quotations" }, { href: "/billing/leads", label: "Leads" }]} /></div>
    </>
  );
}
