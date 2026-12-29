"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cx } from "./ui";

/** Underlined links on a tinted header, or white ones on the client's own colour. */
export function Tabs({ items, onColour, label: name = "Workspace" }: { items: { href: string; label: string; within?: boolean }[]; onColour?: boolean; label?: string }) {
  const path = usePathname();
  return (
    <nav aria-label={name} className={cx("flex overflow-x-auto [scrollbar-width:none]", onColour ? "gap-6 max-sm:gap-3.5 max-sm:text-[0.8125rem]" : "gap-5 sm:gap-7")}>
      {items.map(({ href, label, within }) => {
        const active = path === href || Boolean(within && path.startsWith(`${href}/`));
        return (
          <Link key={href} href={href} aria-current={active ? "page" : undefined}
            className={cx("shrink-0 border-b-[3px] py-2.5 -outline-offset-2", onColour
              ? active ? "border-white font-semibold" : "border-transparent hover:border-white/50"
              : active ? "border-client font-semibold" : "border-transparent text-soft hover:text-ink")}>
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
