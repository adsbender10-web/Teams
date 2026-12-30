"use client";

import { ArrowUpRight, FileText, Search, SquareCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { Hit } from "@/server/search";
import { cx, Dot } from "./ui";

type Row = { key: string; href: string; title: string; note?: string; mark: ReactNode };
type Place = { href: string; label: string };

/** Go anywhere from the keyboard. Pages and clients are known already, and tasks and files are looked up while typing. */
export function Palette({ pages, clients }: { pages: Place[]; clients: { id: string; name: string; colour: string }[] }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [hits, setHits] = useState<{ for: string; items: Hit[] }>({ for: "", items: [] });
  const [at, setAt] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const router = useRouter();
  const id = useId();
  const words = typed.trim();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      event.preventDefault();
      if (dialog.current?.open) dialog.current.close();
      else if (!document.querySelector("dialog[open]")) setOpen(true); // Never on top of a form that is being filled in.
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => { if (open && !dialog.current?.open) dialog.current?.showModal(); }, [open]);
  useEffect(() => {
    if (!open || words.length < 2) return;
    const stop = new AbortController();
    const timer = setTimeout(async () => {
      const response = await fetch(`/api/search?q=${encodeURIComponent(words)}`, { signal: stop.signal, cache: "no-store" }).catch(() => null);
      if (response?.ok) setHits({ for: words, items: (await response.json().catch(() => [])) as Hit[] });
    }, 140);
    return () => { clearTimeout(timer); stop.abort(); };
  }, [open, words]);

  const matches = (text: string) => words.toLowerCase().split(/\s+/).every((w) => text.toLowerCase().includes(w));
  const rows: Row[] = [
    ...clients.filter((c) => matches(c.name)).slice(0, words ? 6 : 5).map((c) => ({ key: c.id, href: `/w/${c.id}`, title: c.name, note: "Client", mark: <Dot colour={c.colour} className="size-3" /> })),
    ...pages.filter((p) => matches(p.label)).map((p) => ({ key: p.href, href: p.href, title: p.label, note: "Page", mark: <ArrowUpRight className="size-4" /> })),
    ...(words.length > 1 && hits.for ? hits.items : []).map((h) => ({ key: h.href, href: h.href, title: h.title, note: h.client, mark: h.kind === "task" ? <SquareCheck className="size-4" /> : <FileText className="size-4" /> })),
    ...(words ? [{ key: "all", href: `/search?q=${encodeURIComponent(words)}`, title: `See everything for “${words}”`, mark: <Search className="size-4" /> }] : []),
  ];
  const chosen = Math.min(at, rows.length - 1);
  const go = (row?: Row) => { if (!row) return; dialog.current?.close(); router.push(row.href); };
  const step = (by: number) => {
    const next = (chosen + by + rows.length) % rows.length;
    setAt(next);
    list.current?.children[next]?.scrollIntoView({ block: "nearest" });
  };

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="flex h-10 w-full items-center gap-2.5 rounded-full bg-surface px-3.5 text-soft transition-colors hover:text-ink">
        <Search className="size-4" aria-hidden="true" />Search
        <kbd className="ml-auto font-sans text-xs text-muted" aria-hidden="true">Ctrl K</kbd>
      </button>
      {open && (
        <dialog ref={dialog} aria-label="Search" onClose={() => { setOpen(false); setTyped(""); setAt(0); setHits({ for: "", items: [] }); }}
          onClick={(event) => { if (event.target === dialog.current) dialog.current?.close(); }}
          className="mx-auto mt-[14vh] w-[min(38rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-line bg-surface p-0 text-left text-ink shadow-2xl">
          <div>
            <div className="flex items-center gap-3 border-b border-line px-5">
              <Search className="size-5 shrink-0 text-muted" aria-hidden="true" />
              <input autoFocus value={typed} onChange={(event) => { setTyped(event.target.value); setAt(0); }} maxLength={100} placeholder="Find a client, task, file or page"
                role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-activedescendant={rows.length ? `${id}-${chosen}` : undefined} aria-label="Find a client, task, file or page" autoComplete="off"
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown") { event.preventDefault(); step(1); }
                  if (event.key === "ArrowUp") { event.preventDefault(); step(-1); }
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); go(rows[chosen]); }
                }}
                className="h-15 min-w-0 flex-1 bg-transparent text-lg outline-none" />
              <kbd className="font-sans text-xs text-muted" aria-hidden="true">Esc</kbd>
            </div>
            <ul ref={list} id={`${id}-list`} role="listbox" aria-label="Results" className="max-h-[50vh] overflow-y-auto p-2">
              {rows.map((row, i) => (
                <li key={row.key} id={`${id}-${i}`} role="option" aria-selected={i === chosen} onPointerMove={() => setAt(i)} onClick={() => go(row)}
                  className={cx("flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3", i === chosen && "bg-lift")}>
                  <span className="flex size-5 shrink-0 items-center justify-center text-soft">{row.mark}</span>
                  <span className="min-w-0 flex-1 truncate">{row.title}</span>
                  {row.note && <span className="max-w-40 shrink-0 truncate text-[0.8125rem] text-muted">{row.note}</span>}
                </li>
              ))}
            </ul>
          </div>
        </dialog>
      )}
    </>
  );
}
