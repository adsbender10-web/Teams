"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useOptimistic, useTransition } from "react";
import { DUE, DUE_LABEL, filterQuery, NOBODY, type Filters } from "@/lib/filters";
import { PRIORITIES, PRIORITY_LABEL, STATUSES, STATUS_LABEL } from "@/lib/labels";
import { button, cx } from "./ui";

type Option = { id: string; name: string };

/** Drop-downs that narrow a task list. They live in the address, so a filtered page can be bookmarked and the back button works. */
export function TaskFilters({ path, now, clients, people, withStatus }: { path: string; now: Filters; clients?: Option[]; people?: Option[]; withStatus?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [shown, show] = useOptimistic(now);
  const pick = (key: keyof Filters, value: string) => start(() => {
    const next = { ...shown, [key]: value || undefined };
    show(next);
    router.replace(path + filterQuery(next), { scroll: false });
  });
  const select = (key: keyof Filters, label: string, any: string, options: Option[]) => (
    <select key={key} aria-label={label} value={shown[key] ?? ""} onChange={(event) => pick(key, event.target.value)}
      className={cx("h-9 max-w-44 min-w-0 rounded-md border bg-white px-2", shown[key] ? "border-action font-medium" : "border-edge text-soft")}>
      <option value="">{any}</option>
      {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
    </select>
  );
  return (
    <div role="group" aria-label="Filter tasks" aria-busy={pending} className="flex flex-wrap items-center gap-2">
      {clients && select("client", "Client", "All clients", clients)}
      {people && select("who", "Person", "Everyone", [...people, { id: NOBODY, name: "Nobody yet" }])}
      {withStatus && select("status", "Status", "Unfinished", STATUSES.map((s) => ({ id: s, name: STATUS_LABEL[s] })))}
      {select("priority", "Priority", "Any priority", PRIORITIES.map((p) => ({ id: p, name: `${PRIORITY_LABEL[p]} priority` })))}
      {select("due", "Due", "Any date", DUE.map((d) => ({ id: d, name: DUE_LABEL[d] })))}
      {Object.values(shown).some(Boolean) && <Link href={path} replace scroll={false} className={button("quiet", "px-2.5")}>Clear</Link>}
    </div>
  );
}
