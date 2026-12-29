import type { Metadata } from "next";
import { BillsPage, type BillSearch } from "@/components/bills-page";
import { requireOwner } from "@/server/session";

export const metadata: Metadata = { title: "Invoices" };

export default async function Invoices({ searchParams }: { searchParams: BillSearch }) {
  return <BillsPage viewer={await requireOwner()} kind="invoice" searchParams={searchParams} path="/billing" />;
}
