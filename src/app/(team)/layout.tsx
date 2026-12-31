import type { ReactNode } from "react";
import { News } from "@/components/news";
import { PushKeeper } from "@/components/push";
import { Sidebar } from "@/components/sidebar";
import { myClock } from "@/server/attendance";
import { unreadCount } from "@/server/notices";
import { currentBrand, requireTeam } from "@/server/session";
import { listWorkspaces } from "@/server/workspaces";

export default async function TeamLayout({ children }: { children: ReactNode }) {
  const viewer = await requireTeam();
  const now = new Date();
  const [brand, clients, unread, clock] = await Promise.all([currentBrand(), listWorkspaces(viewer), unreadCount(viewer), myClock(viewer, now)]);
  const owner = viewer.role === "owner";
  return (
    <div className="lg:grid print:block lg:grid-cols-[15.5rem_minmax(0,1fr)]">
      <Sidebar brand={brand} owner={owner} name={viewer.name} job={owner ? "Owner" : viewer.jobTitle ?? "Team"} unread={unread} clock={clock} asOf={now.getTime()} clients={clients.map(({ id, name, colour }) => ({ id, name, colour }))} />
      <main className="min-h-[calc(100dvh-3.75rem)] min-w-0 overflow-clip rounded-t-xl bg-page lg:my-2 lg:mr-2 lg:min-h-[calc(100dvh-1rem)] lg:rounded-xl print:m-0 print:min-h-0 print:overflow-visible print:rounded-none print:bg-white">{children}</main>
      <div className="print:hidden"><News /></div>
      <PushKeeper userId={viewer.id} />
    </div>
  );
}
