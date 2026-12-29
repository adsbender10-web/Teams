"use client";

import { CalendarDays, Clock as ClockIcon, Inbox, Menu, ReceiptIndianRupee, Search, SquareCheck, Users, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import type { MyClock } from "@/server/attendance";
import { Clock } from "./clock";
import { Logo } from "./logo";
import { SearchBox } from "./search-box";
import { SignOut } from "./sign-out";
import { Avatar, cx } from "./ui";

type Props = { owner: boolean; name: string; job: string; unread: number; clock: MyClock; asOf: number; clients: { id: string; name: string; colour: string }[] };

export function Sidebar({ owner, name, job, unread, clock, asOf, clients }: Props) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const links: { href: string; label: string; icon: typeof Inbox; count?: number; within?: boolean }[] = [
    { href: "/week", label: owner ? "This week" : "My week", icon: CalendarDays },
    { href: "/tasks", label: owner ? "Tasks" : "My tasks", icon: SquareCheck },
    { href: "/attendance", label: owner ? "Attendance" : "My attendance", icon: ClockIcon },
    { href: "/inbox", label: "Inbox", icon: Inbox, count: unread },
    ...(owner ? [{ href: "/billing", label: "Billing", icon: ReceiptIndianRupee, within: true }, { href: "/team", label: "Team", icon: Users }] : []),
  ];
  const item = (active: boolean) => cx("flex min-h-9 items-center gap-3 rounded-md px-2.5 py-1.5 transition-colors", active ? "bg-pine-2 text-white" : "text-[#c5d5ce] hover:bg-pine-2/60 hover:text-white");

  return (
    <div className="on-dark bg-pine text-white print:hidden lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col">
      <div className="flex h-14 items-center justify-between px-4 lg:h-auto lg:px-5 lg:pt-6 lg:pb-5">
        <Link href="/week" className="rounded-sm"><Logo className="h-5.5" /></Link>
        <Link href="/search" aria-label="Search" className="ml-auto rounded-md p-2 lg:hidden"><Search /></Link>
        <button type="button" className="relative -mr-2 rounded-md p-2 lg:hidden" aria-expanded={open} aria-controls="menu" aria-label={open ? "Close menu" : "Open menu"} onClick={() => setOpen(!open)}>
          {open ? <X /> : <Menu />}
          {!open && unread > 0 && <span className="absolute top-1.5 right-1.5 size-2.5 rounded-full bg-marigold" />}
        </button>
      </div>
      <Clock key={`${clock.state} ${asOf}`} clock={clock} asOf={asOf} />
      <nav id="menu" aria-label="Main" className={cx("flex-col px-3 pb-4 lg:flex lg:min-h-0 lg:flex-1", open ? "fixed inset-x-0 top-14 bottom-0 z-30 flex bg-pine" : "hidden")}>
        <SearchBox dark className="mb-3 hidden lg:block" />
        <ul className="space-y-0.5">
          {links.map(({ href, label, icon: Icon, count, within }) => (
            <li key={href}>
              <Link href={href} aria-current={path === href ? "page" : undefined} className={item(path === href || Boolean(within && path.startsWith(`${href}/`)))}>
                <Icon className="size-[1.125rem]" />{label}
                {!!count && <span className="ml-auto font-medium text-marigold"><span aria-hidden="true">{count}</span><span className="sr-only">, {count} new</span></span>}
              </Link>
            </li>
          ))}
        </ul>
        <h2 className="mt-7 mb-1.5 px-2.5 text-[0.8125rem] font-normal text-[#a9beb6]">{owner ? "Clients" : "Your clients"}</h2>
        <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto">
          {clients.map((c) => {
            const active = path.startsWith(`/w/${c.id}`);
            return (
              <li key={c.id}>
                <Link href={`/w/${c.id}`} aria-current={active ? "true" : undefined} className={item(active)}>
                  <span aria-hidden="true" className="mx-0.5 size-3.5 shrink-0 rounded-full border-[1.5px] border-white" style={{ background: c.colour }} />
                  <span className="truncate">{c.name}</span>
                </Link>
              </li>
            );
          })}
          {!clients.length && <li className="px-2.5 text-[#a9beb6]">None yet</li>}
        </ul>
        <div className="mt-3 flex items-center gap-2.5 px-1.5">
          <Link href="/settings" aria-current={path === "/settings" ? "page" : undefined} title="Your settings" className="group flex min-w-0 flex-1 items-center gap-2.5 rounded-md">
            <Avatar name={name} large />
            <span className="min-w-0 flex-1 leading-tight"><span className="block truncate group-hover:underline">{name}</span><span className="block truncate text-[0.8125rem] text-[#a9beb6]">{job}<span className="sr-only">, your settings</span></span></span>
          </Link>
          <SignOut className="rounded-md p-2 text-[#c5d5ce] hover:bg-pine-2 hover:text-white" />
        </div>
      </nav>
    </div>
  );
}
