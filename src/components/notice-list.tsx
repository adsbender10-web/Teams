"use client";

import Link from "next/link";
import { useTransition } from "react";
import { markReadAction } from "@/app/actions";
import { button, cx, Dot } from "./ui";

export type NoticeRow = { id: string; title: string; detail: string | null; href: string; unread: boolean; when: string; client: string | null; colour: string | null };

export function NoticeList({ items }: { items: NoticeRow[] }) {
  const [pending, start] = useTransition();
  return (
    <>
      {items.some((n) => n.unread) && <button type="button" disabled={pending} onClick={() => start(async () => { await markReadAction(); })} className={button("plain", "mt-4")}>Mark all as read</button>}
      <ul className="mt-4 border-t border-line">
        {items.map((n) => (
          <li key={n.id} className="border-b border-line">
            <Link href={n.href} onClick={() => { if (n.unread) start(async () => { await markReadAction(n.id); }); }} className={cx("-mx-3 flex gap-3 rounded-md px-3 py-3 hover:bg-panel", !n.unread && "text-soft")}>
              <span className={cx("mt-2 size-2 shrink-0 rounded-full", n.unread && "bg-marigold")} />
              <span className="min-w-0 flex-1">
                <span className={cx("block break-words", n.unread && "font-semibold")}>{n.title}{n.unread && <span className="sr-only"> (new)</span>}</span>
                {n.detail && <span className="line-clamp-2 break-words text-soft">{n.detail}</span>}
                <span className="mt-1 flex items-center gap-2 text-[0.8125rem] text-muted">{n.client && n.colour ? <><Dot colour={n.colour} />{n.client}, {n.when}</> : <span className="first-letter:uppercase">{n.when}</span>}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
