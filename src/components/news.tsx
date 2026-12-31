"use client";

import { X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { markReadAction } from "@/app/actions";

type Item = { id: string; title: string; detail: string | null; href: string };
const EVERY = 20_000;
/** More than this would cover the page someone is working on, above all on a phone. */
const MOST = 2;

/** Pops up news about the team, such as a finished shift, on whatever page is open. */
export function News() {
  const [items, setItems] = useState<Item[]>([]);
  const seen = useRef(new Set<string>());
  const router = useRouter();

  useEffect(() => {
    let stopped = false;
    let stale = false;
    const look = async () => {
      if (stopped || document.hidden) return;
      const response = await fetch("/api/news", { cache: "no-store" }).catch(() => null);
      if (stopped || !response) return;
      if (response.status === 401) { stopped = true; return; }
      if (!response.ok) return;
      const next = (await response.json()) as Item[];
      if (next.some((n) => !seen.current.has(n.id))) stale = true;
      for (const n of next) seen.current.add(n.id);
      setItems(next);
      // The inbox count and the clock have changed too. An open window may hold something shown only once, so that comes first.
      if (stale && !document.querySelector("dialog[open]")) { stale = false; router.refresh(); }
    };
    void look();
    const timer = setInterval(look, EVERY);
    document.addEventListener("visibilitychange", look);
    return () => { stopped = true; clearInterval(timer); document.removeEventListener("visibilitychange", look); };
  }, [router]);

  const close = (id: string) => {
    setItems((list) => list.filter((n) => n.id !== id));
    void markReadAction(id).catch(() => {}); // It just comes back if this fails.
  };
  return (
    <div role="status" className="fixed inset-x-4 bottom-4 z-40 space-y-2 sm:left-auto sm:w-88">
      {items.length > MOST && (
        <div className="flex justify-end">
          <button type="button" onClick={() => items.forEach((n) => close(n.id))} className="rounded-full border border-line bg-surface px-4 py-1.5 font-medium shadow-lg transition-colors hover:bg-page">Dismiss all {items.length}</button>
        </div>
      )}
      {items.slice(-MOST).map((n) => (
        <div key={n.id} className="flex items-start gap-2 animate-[arrive_500ms_var(--ease-spring)] rounded-xl border border-line bg-surface p-4 shadow-2xl">
          <Link href={n.href} onClick={() => close(n.id)} className="min-w-0 flex-1 rounded-sm hover:underline">
            <span className="block font-semibold">{n.title}</span>
            {n.detail && <span className="mt-0.5 block break-words text-soft">{n.detail}</span>}
          </Link>
          <button type="button" onClick={() => close(n.id)} aria-label={`Dismiss: ${n.title}`} className="-mt-1.5 -mr-1.5 rounded-full p-1.5 text-soft transition-colors hover:bg-ink/10"><X className="size-4.5" /></button>
        </div>
      ))}
    </div>
  );
}
