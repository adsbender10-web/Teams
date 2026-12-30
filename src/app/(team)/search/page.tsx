import { FileText } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { SearchBox } from "@/components/search-box";
import { cx, Dot, Empty } from "@/components/ui";
import { dayIn, shortDate } from "@/lib/dates";
import { STATUS_LABEL } from "@/lib/labels";
import { marked, snippet } from "@/lib/search";
import { MOST_FOUND, search } from "@/server/search";
import { requireTeam } from "@/server/session";

export const metadata: Metadata = { title: "Search" };

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const [viewer, { q }] = await Promise.all([requireTeam(), searchParams]);
  const typed = typeof q === "string" ? q.trim() : "";
  const found = await search(viewer, typed);
  const words = found?.words ?? [];
  const today = dayIn(viewer.timezone);
  const nothing = found && ![found.clients, found.tasks, found.files, found.requests].some((g) => g.items.length);
  const mark = (text: string) => <Marked text={text} words={words} />;
  const of = (item: { client: string; colour: string }) => <span className="hidden w-40 shrink-0 items-center gap-2 text-soft sm:flex"><Dot colour={item.colour} /><span className="truncate">{mark(item.client)}</span></span>;

  return (
    <div className="max-w-5xl px-5 py-7 lg:px-9">
      <h1 className="text-[2rem] sm:text-[2.5rem] break-words">{typed ? <>Results for “{typed}”</> : "Search"}</h1>
      <SearchBox autoFocus={!typed} className="mt-4 max-w-md lg:hidden" />
      {!found && <p className="mt-2 text-soft">Find clients, tasks, files and what clients asked for.</p>}
      {nothing && <Empty title="Nothing found">Check the spelling, or try fewer words. Vault items never show up here, because they’re locked, even to this server.</Empty>}
      {found && (
        <>
          <Group title="Clients" {...found.clients}>
            {found.clients.items.map((c) => (
              <Row key={c.workspaceId} href={`/w/${c.workspaceId}`} lead={<Dot colour={c.colour} className="mx-[0.3125rem] size-2.5" />} detail={c.contact && words.some((w) => !`${c.client} ${c.project}`.toLowerCase().includes(w)) ? mark(c.contact) : null}
                end={<span className="hidden text-soft sm:block">{mark(c.project)}</span>}>{mark(c.client)}</Row>
            ))}
          </Group>
          <Group title="Tasks" {...found.tasks}>
            {found.tasks.items.map((t) => {
              const done = t.status === "done";
              const late = !done && t.dueOn && t.dueOn < today;
              const part = snippet(t.description, words);
              return (
                <Row key={t.id} client={t.client} href={`/w/${t.workspaceId}/tasks?task=${t.id}`} detail={part && mark(part)} quiet={done}
                  end={<><span className={cx("hidden w-28 shrink-0 text-[0.8125rem] sm:block", late ? "text-alert" : "text-soft")}>{done ? STATUS_LABEL.done : t.dueOn ? `${late ? "Late, " : ""}${shortDate(t.dueOn, today)}` : "No date"}</span>{of(t)}</>}>{mark(t.title)}</Row>
              );
            })}
          </Group>
          <Group title="Files" {...found.files}>
            {found.files.items.map((f) => <Row key={f.id} client={f.client} href={`/w/${f.workspaceId}/documents?file=${f.id}`} lead={<FileText className="size-5 shrink-0 text-soft" aria-hidden="true" />} end={of(f)}>{mark(f.name)}</Row>)}
          </Group>
          <Group title="What clients asked for" {...found.requests}>
            {found.requests.items.map((r) => <Row key={r.id} client={r.client} href={`/w/${r.workspaceId}/details`} end={of(r)}>{mark(snippet(r.body, words) ?? r.body.slice(0, 150))}</Row>)}
          </Group>
        </>
      )}
    </div>
  );
}

function Group({ title, items, more, children }: { title: string; items: unknown[]; more: boolean; children: ReactNode }) {
  if (!items.length) return null;
  return (
    <section className="mt-8">
      <h2 className="mb-1 text-lg">{title} <span className="font-normal text-muted">{more ? `first ${MOST_FOUND}` : items.length}</span></h2>
      <ul>{children}</ul>
      {more && <p className="mt-3 text-soft">There are more. Add another word to narrow it down.</p>}
    </section>
  );
}

function Row({ href, client, lead, detail, end, quiet, children }: { href: string; client?: string; lead?: ReactNode; detail?: ReactNode; end?: ReactNode; quiet?: boolean; children: ReactNode }) {
  return (
    <li className="relative flex items-center gap-3 border-b border-line py-2.5 hover:bg-panel">
      {lead}
      <span className="min-w-0 flex-1">
        <Link href={href} className={cx("break-words after:absolute after:inset-0", quiet && "text-muted")}>{children}</Link>
        {detail && <span className="block text-[0.8125rem] break-words text-muted">{detail}</span>}
        {client && <span className="block text-[0.8125rem] text-soft sm:hidden">{client}</span>}
      </span>
      {end}
    </li>
  );
}

function Marked({ text, words }: { text: string; words: string[] }) {
  return marked(text, words).map((p, i) => p.hit ? <mark key={i} className="rounded-[0.1875rem] bg-marigold/40 text-inherit">{p.text}</mark> : p.text);
}
