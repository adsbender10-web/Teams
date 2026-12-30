import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BillEditor } from "@/components/bill-editor";
import { KIND_LABEL, usualGst } from "@/lib/billing";
import { dayIn } from "@/lib/dates";
import { billingDetails, getBill } from "@/server/billing";
import { orNotFound, requireOwner } from "@/server/session";

export const metadata: Metadata = { title: "Edit draft" };

export default async function EditBill({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireOwner();
  const { id } = await params;
  const [{ bill, workspace, seller, buyer, tax }, details] = await Promise.all([orNotFound(getBill(viewer, id)), billingDetails(viewer)]);
  if (bill.status !== "draft") redirect(`/billing/${id}`);
  return (
    <div className="max-w-4xl px-5 py-7 lg:px-9">
      <h1 className="mb-6 text-[2rem] sm:text-[2.5rem]">{KIND_LABEL[bill.kind]} draft <span className="ml-1 text-muted">{workspace.name}</span></h1>
      <BillEditor kind={bill.kind} workspaceId={bill.workspaceId} draft={bill} today={dayIn(viewer.timezone)} back={`/billing/${id}`} sac={details?.sac ?? ""} gst={usualGst(seller, buyer, viewer.timezone)} tax={tax} />
    </div>
  );
}
