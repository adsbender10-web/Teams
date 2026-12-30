"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useOptimistic, useTransition } from "react";
import { DUE, DUE_LABEL, filterQuery, NOBODY, type Filters } from "@/lib/filters";
import { PRIORITIES, PRIORITY_LABEL, STATUSES, STATUS_LABEL } from "@/lib/labels";
import { button, cx } from "./ui";

type Option = { id: string; name: string };

type Choice = { key: string; label: string; any: string; options: Option[] };

/** Drop-downs that narrow a list. They live in the address, so a filtered page can be bookmarked and the back button works. */
export function FilterBar({ path, label, now, choices }: { path: string; label: string; now: Record<string, string | undefined>; choices: Choice[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [shown, show] = useOptimistic(now);
  const pick = (key: string, value: string) => start(() => {
    const next = { ...shown, [key]: value || undefined };
    show(next);
    router.replace(path + filterQuery(next), { scroll: false });
  });
  return (
    <div role="group" aria-label={label} aria-busy={pending} className="flex flex-wrap items-center gap-2">
      {choices.map(({ key, label: name, any, options }) => (
        <select key={key} aria-label={name} value={shown[key] ?? ""} onChange={(event) => pick(key, event.target.value)}
          className={cx("h-10 max-w-44 min-w-0 rounded-full px-3.5 transition-colors", shown[key] ? "bg-action font-medium text-on-action" : "bg-ink/10 text-soft hover:text-ink")}>
          <option value="">{any}</option>
          {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
      ))}
      {Object.values(shown).some(Boolean) && <Link href={path} replace scroll={false} className={button("quiet", "px-2.5")}>Clear</Link>}
    </div>
  );
}

export function TaskFilters({ path, now, clients, people, withStatus }: { path: string; now: Filters; clients?: Option[]; people?: Option[]; withStatus?: boolean }) {
  const choices: Choice[] = [
    { key: "priority", label: "Priority", any: "Any priority", options: PRIORITIES.map((p) => ({ id: p, name: `${PRIORITY_LABEL[p]} priority` })) },
    { key: "due", label: "Due", any: "Any date", options: DUE.map((d) => ({ id: d, name: DUE_LABEL[d] })) },
  ];
  if (withStatus) choices.unshift({ key: "status", label: "Status", any: "Unfinished", options: STATUSES.map((s) => ({ id: s, name: STATUS_LABEL[s] })) });
  if (people) choices.unshift({ key: "who", label: "Person", any: "Everyone", options: [...people, { id: NOBODY, name: "Nobody yet" }] });
  if (clients) choices.unshift({ key: "client", label: "Client", any: "All clients", options: clients });
  return <FilterBar path={path} label="Filter tasks" now={now} choices={choices} />;
}
