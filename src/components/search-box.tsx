"use client";

import { Search } from "lucide-react";
import Form from "next/form";
import { usePathname, useSearchParams } from "next/navigation";
import { cx } from "./ui";

/** Searches everything the person can open. Keeps the words while the results are showing. */
export function SearchBox({ autoFocus, className }: { autoFocus?: boolean; className?: string }) {
  const params = useSearchParams();
  const words = usePathname() === "/search" ? params.get("q") ?? "" : "";
  return (
    <Form action="/search" role="search" className={cx("relative", className)}>
      <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3.5 size-[1.125rem] -translate-y-1/2 text-muted" />
      <input key={words} type="search" name="q" defaultValue={words} required maxLength={100} autoFocus={autoFocus} placeholder="Search" aria-label="Search clients, tasks and files" enterKeyHint="search" autoComplete="off"
        className="h-11 w-full rounded-full border border-edge bg-page pr-3 pl-10" />
    </Form>
  );
}
