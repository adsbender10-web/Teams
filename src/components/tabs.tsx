"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cx } from "./ui";

/** Underlined links on a tinted header, or white ones on the client's own colour. */
export function Tabs({ items, onColour }: { items: { href: string; label: string }[]; onColour?: boolean }) {
  const path = usePathname();
  return (
    <nav aria-label="Workspace" className={cx("flex overflow-x-auto [scrollbar-width:none]", onColour ? "gap-6" : "gap-5 sm:gap-7")}>
      {items.map(({ href, label }) => {
        const active = path === href;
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
