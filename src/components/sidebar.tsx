"use client";

import { CalendarDays, Clock as ClockIcon, Inbox, Menu, NotebookPen, ReceiptIndianRupee, Search, SquareCheck, Users, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import type { Brand } from "@/lib/brand";
import type { MyClock } from "@/server/attendance";
import { Clock } from "./clock";
import { Glide } from "./glide";
import { Logo } from "./logo";
import { Palette } from "./palette";
import { SignOut } from "./sign-out";
import { ThemeSwitch } from "./theme-switch";
import { Avatar, cx, Dot } from "./ui";

type Props = { brand: Brand | null; owner: boolean; name: string; job: string; unread: number; clock: MyClock; asOf: number; clients: { id: string; name: string; colour: string }[] };

export function Sidebar({ brand, owner, name, job, unread, clock, asOf, clients }: Props) {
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
    { href: "/attendance", label: owner ? "Attendance" : "My attendance", icon: ClockIcon, within: true },
    { href: "/reports", label: owner ? "Daily report" : "My report", icon: NotebookPen },
    { href: "/inbox", label: "Inbox", icon: Inbox, count: unread },
    ...(owner ? [{ href: "/billing", label: "Billing", icon: ReceiptIndianRupee, within: true }, { href: "/team", label: "Team", icon: Users }] : []),
  ];
  const item = (active: boolean) => cx("flex min-h-10 items-center gap-3 rounded-full px-3.5 py-1.5 transition-colors", active ? "font-medium text-ink" : "text-soft hover:text-ink");
  const icon = "rounded-full p-2.5 text-soft transition-colors hover:bg-ink/10 hover:text-ink";

  return (
    <div className="print:hidden lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col">
      <div className="flex h-15 items-center justify-between px-4 lg:h-auto lg:px-6 lg:pt-7 lg:pb-5">
        <Link href="/week" className="flex min-w-0 rounded-sm"><Logo brand={brand} /></Link>
        <Link href="/search" aria-label="Search" className={cx(icon, "ml-auto lg:hidden")}><Search /></Link>
        <button type="button" className={cx(icon, "relative -mr-2 lg:hidden")} aria-expanded={open} aria-controls="menu" aria-label={open ? "Close menu" : "Open menu"} onClick={() => setOpen(!open)}>
          {open ? <X /> : <Menu />}
          {!open && unread > 0 && <span className="absolute top-2 right-2 size-2.5 rounded-full bg-marigold" />}
        </button>
      </div>
      <Clock key={`${clock.state} ${asOf}`} clock={clock} asOf={asOf} />
      <nav id="menu" aria-label="Main" className={cx("flex-col px-3 pb-4 lg:flex lg:min-h-0 lg:flex-1", open ? "fixed inset-x-0 top-15 bottom-0 z-30 flex bg-ground" : "hidden")}>
        <div className="mb-3 hidden lg:block"><Palette pages={[...links.map(({ href, label }) => ({ href, label })), { href: "/settings", label: "Settings" }]} clients={clients} /></div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <Glide on={path} highlight="rounded-full bg-ink/10">
            <ul className="space-y-0.5">
              {links.map(({ href, label, icon: Icon, count, within }) => {
                const active = path === href || Boolean(within && path.startsWith(`${href}/`));
                return (
                  <li key={href}>
                    <Link href={href} data-choice data-on={active || undefined} aria-current={path === href ? "page" : undefined} className={item(active)}>
                      <Icon className="size-[1.125rem]" />{label}
                      {!!count && <span className="ml-auto min-w-5.5 rounded-full bg-marigold px-1.5 text-center text-[0.8125rem] font-semibold"><span aria-hidden="true">{count}</span><span className="sr-only">, {count} new</span></span>}
                    </Link>
                  </li>
                );
              })}
            </ul>
            <h2 className="mt-7 mb-1.5 px-3.5 text-[0.8125rem] font-normal text-muted">{owner ? "Clients" : "Your clients"}</h2>
            <ul className="space-y-0.5">
              {clients.map((c) => {
                const active = path.startsWith(`/w/${c.id}`);
                return (
                  <li key={c.id}>
                    <Link href={`/w/${c.id}`} data-choice data-on={active || undefined} aria-current={active ? "true" : undefined} className={item(active)}>
                      <Dot colour={c.colour} className="mx-0.5 size-3.5 ring-1 ring-ink/25" />
                      <span className="truncate">{c.name}</span>
                    </Link>
                  </li>
                );
              })}
              {!clients.length && <li className="px-3.5 text-muted">None yet</li>}
            </ul>
          </Glide>
        </div>
        <div className="mt-3 flex items-center px-1.5">
          <Link href="/settings" aria-current={path === "/settings" ? "page" : undefined} title="Your settings" className="group mr-1 flex min-w-0 flex-1 items-center gap-2.5 rounded-full">
            <Avatar name={name} large />
            <span className="min-w-0 flex-1 leading-tight"><span className="block truncate group-hover:underline">{name}</span><span className="block truncate text-[0.8125rem] text-muted">{job}<span className="sr-only">, your settings</span></span></span>
          </Link>
          <ThemeSwitch className={cx(icon, "p-2!")} />
          <SignOut className={cx(icon, "p-2!")} />
        </div>
      </nav>
    </div>
  );
}
