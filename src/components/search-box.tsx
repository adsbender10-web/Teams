"use client";

import { Search } from "lucide-react";
import Form from "next/form";
import { usePathname, useSearchParams } from "next/navigation";
import { cx } from "./ui";

/** Searches everything the person can open. Keeps the words while the results are showing. */
export function SearchBox({ dark, autoFocus, className }: { dark?: boolean; autoFocus?: boolean; className?: string }) {
  const params = useSearchParams();
  const words = usePathname() === "/search" ? params.get("q") ?? "" : "";
  return (
    <Form action="/search" role="search" className={cx("relative", className)}>
      <Search aria-hidden="true" className={cx("pointer-events-none absolute top-1/2 left-2.5 size-[1.125rem] -translate-y-1/2", dark ? "text-[#a9beb6]" : "text-muted")} />
      <input key={words} type="search" name="q" defaultValue={words} required maxLength={100} autoFocus={autoFocus} placeholder="Search" aria-label="Search clients, tasks and files" enterKeyHint="search" autoComplete="off"
        className={cx("h-9 w-full rounded-md border pr-2 pl-9", dark ? "border-transparent bg-pine-2 text-white [color-scheme:dark] placeholder:text-[#c5d5ce]" : "border-edge bg-white")} />
    </Form>
  );
}
