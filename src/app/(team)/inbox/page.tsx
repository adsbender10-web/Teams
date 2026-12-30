import { Mail } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { NoticeList } from "@/components/notice-list";
import { button, Empty } from "@/components/ui";
import { dayIn, moment } from "@/lib/dates";
import { inbox } from "@/server/notices";
import { requireTeam } from "@/server/session";

export const metadata: Metadata = { title: "Inbox" };

export default async function InboxPage() {
  const viewer = await requireTeam();
  const items = await inbox(viewer);
  const today = dayIn(viewer.timezone);
  return (
    <div className="max-w-3xl px-5 py-7 lg:px-9">
      <header className="flex items-start justify-between gap-4"><h1 className="text-[2rem] sm:text-[2.5rem]">Inbox</h1><Link href="/settings" className={button("quiet", "-mr-3")}><Mail />Email settings</Link></header>
      {items.length
        ? <NoticeList items={items.map((n) => ({ id: n.id, title: n.title, detail: n.detail, href: n.href, unread: !n.readAt, client: n.client, colour: n.colour, when: moment(n.createdAt, viewer.timezone, today).replace("Today, ", "today at ") }))} />
        : <Empty title="Nothing here yet">New tasks, files, comments and requirements will show up here.</Empty>}
    </div>
  );
}
