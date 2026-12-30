import type { Metadata } from "next";
import Link from "next/link";
import { FilterBar } from "@/components/task-filters";
import { Avatar, button, Empty } from "@/components/ui";
import { sentence } from "@/lib/activity";
import { clock, dayIn, longDate, shortDate, weekday } from "@/lib/dates";
import { filterQuery } from "@/lib/filters";
import { SECTION_LABEL } from "@/lib/labels";
import { history } from "@/server/activity";
import { orNotFound, requireTeam } from "@/server/session";

export const metadata: Metadata = { title: "Activity" };
const LABEL = { ...SECTION_LABEL, people: "People and access", billing: "Billing" };

type Search = Record<"section" | "who" | "before", string | string[] | undefined>;
const text = (value: Search["who"]) => typeof value === "string" ? value : undefined;

export default async function Activity({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Search> }) {
  const [{ id }, typed, viewer] = await Promise.all([params, searchParams, requireTeam()]);
  const before = Number(text(typed.before));
  const from = Number.isSafeInteger(before) && before > 0 ? before : undefined;
  const { items, older, sections, people, section, who } = await orNotFound(history(viewer, id, { section: text(typed.section), who: text(typed.who), before: from }));
  const path = `/w/${id}/activity`;
  const today = dayIn(viewer.timezone);
  const days: { day: string; items: typeof items }[] = [];
  for (const item of items) {
    const day = dayIn(viewer.timezone, item.at);
    if (days.at(-1)?.day === day) days.at(-1)!.items.push(item);
    else days.push({ day, items: [item] });
  }
  const dayName = (day: string) => {
    const short = shortDate(day, today);
    return short === "Today" || short === "Yesterday" ? short : `${weekday(day, "long")}, ${longDate(day, today)}`;
  };

  return (
    <div className="min-h-0 flex-1 px-5 py-7 lg:px-9 xl:relative xl:overflow-y-auto">
      <div className="max-w-3xl">
        <FilterBar path={path} label="Filter activity" now={{ section, who }} choices={[
          { key: "section", label: "Kind", any: "Everything", options: sections.map((s) => ({ id: s, name: LABEL[s] })) },
          { key: "who", label: "Person", any: "Everyone", options: people },
        ]} />
        {!items.length && (section === "people" && !who && !from
          ? <Empty title="No changes to who has access yet">When you add someone or change what they can open, it will be listed here.</Empty>
          : section || who || from
          ? <Empty title="Nothing matches">Choose something else above, or <Link href={path} className="font-medium text-action underline">see everything</Link>.</Empty>
          : <Empty title="Nothing has happened yet">Changes to this client will be listed here, with who made them.</Empty>)}
        {days.map(({ day, items: entries }, i) => (
          <section key={`${day} ${i}`} aria-label={dayName(day)} className="mt-7">
            <h2 className="border-b border-edge pb-2 text-base">{dayName(day)}</h2>
            <ul>
              {entries.map((e) => {
                const { pieces, below } = sentence(e.kind, e.subject, e.detail);
                return (
                  <li key={e.id} className="flex gap-3 border-b border-line py-3">
                    <Avatar name={e.actor} />
                    <div className="min-w-0 flex-1 pt-0.5 break-words">
                      <p>
                        <span className="font-medium">{e.actorId === viewer.id ? "You" : e.actor}</span>{" "}
                        {pieces.map((p, n) => p.is === "words" ? <span key={n} className="text-soft">{p.text}</span>
                          : e.href ? <Link key={n} href={e.href} className="font-medium hover:underline">{p.text}</Link> : <span key={n} className="font-medium">{p.text}</span>)}
                      </p>
                      {below && <p className="text-[0.8125rem] text-muted">{below}</p>}
                    </div>
                    <time dateTime={e.at.toISOString()} className="shrink-0 pt-0.5 text-[0.8125rem] text-muted tabular-nums">{clock(e.at, viewer.timezone)}</time>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {(older || from) && (
          <nav aria-label="More activity" className="mt-6 flex gap-2.5">
            {older && <Link href={path + filterQuery({ section, who, before: String(older) })} className={button()}>Show older</Link>}
            {from && <Link href={path + filterQuery({ section, who })} className={button("quiet")}>Back to newest</Link>}
          </nav>
        )}
      </div>
    </div>
  );
}
