import Link from "next/link";
import { STATE_LABEL, STATES_OF, type Kind } from "@/lib/billing";
import { dayIn } from "@/lib/dates";
import type { Viewer } from "@/server/accounts";
import { listBills } from "@/server/billing";
import { BillList } from "./bill-list";
import { BillingHead } from "./billing-head";
import { FilterBar } from "./task-filters";
import { button, Empty } from "./ui";

export type BillSearch = Promise<Record<"client" | "state", string | string[] | undefined>>;
const text = (value: string | string[] | undefined) => typeof value === "string" && value ? value : undefined;

/** All invoices, or all quotations, with a filter for client and status. */
export async function BillsPage({ viewer, kind, searchParams, path }: { viewer: Viewer; kind: Kind; searchParams: BillSearch; path: string }) {
  const typed = await searchParams;
  const all = await listBills(viewer, { kind });
  const clients = [...new Map(all.map((b) => [b.workspaceId, { id: b.workspaceId, name: b.client }])).values()].sort((a, b) => a.name.localeCompare(b.name));
  const now = { client: clients.find((c) => c.id === text(typed.client))?.id, state: STATES_OF[kind].find((s) => s === text(typed.state)) };
  const shown = all.filter((b) => (!now.client || b.workspaceId === now.client) && (!now.state || b.state === now.state));
  return (
    <div className="max-w-6xl px-5 py-7 lg:px-9">
      <BillingHead viewer={viewer} />
      {all.length > 0 && (
        <div className="my-4"><FilterBar path={path} label={`Filter ${kind}s`} now={now} choices={[
          { key: "state", label: "Status", any: "Any status", options: STATES_OF[kind].map((s) => ({ id: s, name: STATE_LABEL[s] })) },
          { key: "client", label: "Client", any: "All clients", options: clients },
        ]} /></div>
      )}
      {!all.length ? (
        kind === "invoice"
          ? <Empty title="No invoices yet">Make one yourself, or send a quotation. When it’s accepted, its invoice is made and sent for you.<p className="mt-4"><Link href="/billing/new?kind=invoice" className={button()}>Make an invoice</Link></p></Empty>
          : <Empty title="No quotations yet">Write one for a client, or for someone who isn’t a client yet.<p className="mt-4"><Link href="/billing/new?kind=quotation" className={button()}>Write a quotation</Link></p></Empty>
      ) : shown.length ? <BillList bills={shown} today={dayIn(viewer.timezone)} path="/billing" withClient />
        : <Empty title="Nothing matches">Choose something else above, or <Link href={path} className="font-medium text-action underline">see everything</Link>.</Empty>}
    </div>
  );
}
