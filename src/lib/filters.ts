import type { Day } from "./dates";
import { weekOf } from "./dates";
import { PRIORITIES, STATUSES, type Priority, type Status } from "./labels";

export const DUE = ["late", "today", "week", "none"] as const;
export type Due = (typeof DUE)[number];
export const DUE_LABEL: Record<Due, string> = { late: "Late", today: "Today", week: "This week", none: "No date" };

/** Stands for "nobody" in the person filter. */
export const NOBODY = "nobody";

export type Filters = { client?: string; who?: string; priority?: Priority; due?: Due; status?: Status };
type Typed = Partial<Record<keyof Filters, string | string[]>>;

/** Reads filters from the address bar. Anything unknown is dropped, so an old or broken link still opens. */
export function readFilters(typed: Typed, known: { clients?: string[]; people?: string[] }): Filters {
  const one = <T extends string>(value: string | string[] | undefined, allowed: readonly T[]) => allowed.find((a) => a === value);
  return {
    client: one(typed.client, known.clients ?? []),
    who: one(typed.who, known.people ? [NOBODY, ...known.people] : []),
    priority: one(typed.priority, PRIORITIES), due: one(typed.due, DUE), status: one(typed.status, STATUSES),
  };
}

type Filterable = { workspaceId: string; people: { id: string }[]; priority: Priority; dueOn: string | null; status: Status };

export function filterTasks<T extends Filterable>(tasks: T[], { client, who, priority, due, status }: Filters, today: Day): T[] {
  const week = weekOf(today);
  return tasks.filter((t) =>
    (!client || t.workspaceId === client)
    && (!who || (who === NOBODY ? !t.people.length : t.people.some((p) => p.id === who)))
    && (!priority || t.priority === priority)
    && (!status || t.status === status)
    && (!due || (due === "none" ? !t.dueOn
      : !!t.dueOn && (due === "today" ? t.dueOn === today
        : due === "late" ? t.dueOn < today && t.status !== "done"
        : t.dueOn >= week[0]! && t.dueOn <= week[6]!))));
}

export function filterQuery(filters: Record<string, string | undefined>): string {
  const query = new URLSearchParams(Object.entries(filters).filter((e): e is [string, string] => Boolean(e[1])));
  return query.size ? `?${query}` : "";
}
