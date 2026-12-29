import type { ReactNode } from "react";
import { News } from "@/components/news";
import { Sidebar } from "@/components/sidebar";
import { myClock } from "@/server/attendance";
import { unreadCount } from "@/server/notices";
import { requireTeam } from "@/server/session";
import { listWorkspaces } from "@/server/workspaces";

export default async function TeamLayout({ children }: { children: ReactNode }) {
  const viewer = await requireTeam();
  const now = new Date();
  const [clients, unread, clock] = await Promise.all([listWorkspaces(viewer), unreadCount(viewer), myClock(viewer, now)]);
  const owner = viewer.role === "owner";
  return (
    <div className="lg:grid print:block lg:grid-cols-[14.5rem_minmax(0,1fr)]">
      <Sidebar owner={owner} name={viewer.name} job={owner ? "Owner" : viewer.jobTitle ?? "Team"} unread={unread} clock={clock} asOf={now.getTime()} clients={clients.map(({ id, name, colour }) => ({ id, name, colour }))} />
      <main className="min-w-0">{children}</main>
      <div className="print:hidden"><News /></div>
    </div>
  );
}
