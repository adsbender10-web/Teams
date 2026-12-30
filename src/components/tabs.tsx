"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Glide } from "./glide";
import { cx } from "./ui";

/** Links in a row, with one highlight that slides to the page that is open. */
export function Tabs({ items, label: name = "Workspace", className }: { items: { href: string; label: string; within?: boolean }[]; label?: string; className?: string }) {
  const path = usePathname();
  return (
    <nav aria-label={name} className={cx("-mx-1 overflow-x-auto px-1 py-1 [scrollbar-width:none]", className)}>
      <Glide on={path} className="flex w-max gap-0.5" highlight="rounded-full bg-ink/10">
        {items.map(({ href, label, within }) => {
          const active = path === href || Boolean(within && path.startsWith(`${href}/`));
          return (
            <Link key={href} href={href} data-choice data-on={active || undefined} aria-current={active ? "page" : undefined}
              className={cx("shrink-0 rounded-full px-3.5 py-1.5 transition-colors", active ? "font-medium text-ink" : "text-soft hover:text-ink")}>
              {label}
            </Link>
          );
        })}
      </Glide>
    </nav>
  );
}
