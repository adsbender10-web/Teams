import type { Metadata } from "next";
import Link from "next/link";
import { AcceptOwnership, HandOver } from "@/components/ownership";
import { button } from "@/components/ui";
import { handoverForMember, handoverForOwner } from "@/server/handover";
import { ownerName } from "@/server/people";
import { requireTeam } from "@/server/session";

export const metadata: Metadata = { title: "Ownership" };

export default async function Ownership() {
  const viewer = await requireTeam();
  if (viewer.role === "owner") return <HandOver me={viewer.id} agency={viewer.orgName} {...await handoverForOwner(viewer)} />;
  const offer = await handoverForMember(viewer);
  if (!offer) {
    return (
      <div className="max-w-xl px-5 py-7 lg:px-9">
        <h1 className="text-[2rem] sm:text-[2.5rem]">{await ownerName(viewer)} is the owner of {viewer.orgName}</h1>
        <p className="mt-3 mb-6 text-soft">There’s nothing for you to do here. If you were asked to take over, the offer has been finished or taken back.</p>
        <Link href="/week" className={button()}>Go to my week</Link>
      </div>
    );
  }
  return <AcceptOwnership me={viewer.id} agency={viewer.orgName} {...offer} />;
}
