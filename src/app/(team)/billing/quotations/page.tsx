import type { Metadata } from "next";
import { BillsPage, type BillSearch } from "@/components/bills-page";
import { requireOwner } from "@/server/session";

export const metadata: Metadata = { title: "Quotations" };

export default async function Quotations({ searchParams }: { searchParams: BillSearch }) {
  return <BillsPage viewer={await requireOwner()} kind="quotation" searchParams={searchParams} path="/billing/quotations" />;
}
