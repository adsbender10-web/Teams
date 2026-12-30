import type { Metadata } from "next";
import Link from "next/link";
import { TaskCheck } from "@/components/controls";
import { TaskFilters } from "@/components/task-filters";
import { Avatar, cx, Dot, Empty } from "@/components/ui";
import { dayIn, shortDate, weekOf } from "@/lib/dates";
import { filterTasks, readFilters } from "@/lib/filters";
import { listTeam } from "@/server/people";
import { requireTeam } from "@/server/session";
import { doneTasks, openTasks, type Task } from "@/server/tasks";
import { listWorkspaces } from "@/server/workspaces";

export const metadata: Metadata = { title: "Tasks" };

export default async function Tasks({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [viewer, typed] = await Promise.all([requireTeam(), searchParams]);
  const owner = viewer.role === "owner";
  const [workspaces, team] = await Promise.all([listWorkspaces(viewer), owner ? listTeam(viewer) : null]);
  const clients = workspaces.filter((w) => w.can.tasks).map(({ id, name }) => ({ id, name }));
  const people = team ? [...team, viewer].map(({ id, name }) => ({ id, name })) : undefined; // Everyone else only has their own tasks here.
  const filters = readFilters(typed, { clients: clients.map((c) => c.id), people: people?.map((p) => p.id) });
  const done = filters.status === "done";
  const all = done ? await doneTasks(viewer) : await openTasks(viewer);
  const today = dayIn(viewer.timezone);
  const tasks = filterTasks(all, filters, today);
  const filtered = Object.values(filters).some(Boolean);
  const sunday = weekOf(today)[6]!;
  const groups: [string, Task[]][] = done ? [["Done in the last 90 days", tasks]] : [
    ["Late", tasks.filter((t) => t.dueOn && t.dueOn < today)],
    ["Today", tasks.filter((t) => t.dueOn === today)],
    ["Later this week", tasks.filter((t) => t.dueOn && t.dueOn > today && t.dueOn <= sunday)],
    ["After this week", tasks.filter((t) => t.dueOn && t.dueOn > sunday)],
    ["No date", tasks.filter((t) => !t.dueOn)],
  ];
  return (
    <div className="max-w-5xl px-5 py-7 lg:px-9">
      <h1 className="text-[2rem] sm:text-[2.5rem]">{owner ? "Tasks" : "My tasks"}</h1>
      <p className="mt-1 text-soft">{done ? (owner ? "Finished work, across all your clients." : "What you’ve finished.") : owner ? "Everything unfinished, across all your clients." : "Everything given to you that isn’t finished."}</p>
      {(all.length > 0 || filtered) && <div className="mt-5"><TaskFilters path="/tasks" now={filters} clients={clients.length > 1 ? clients : undefined} people={people} withStatus /></div>}
      {!tasks.length && filtered && <Empty title="No tasks match these filters"><Link href="/tasks" className="font-medium text-action underline underline-offset-4">Clear the filters</Link></Empty>}
      {!tasks.length && !filtered && <Empty title="No unfinished tasks">{owner ? "Open a client and add a task there." : "New tasks appear here as soon as they’re given to you."}</Empty>}
      {groups.filter(([, list]) => list.length).map(([title, list]) => (
        <section key={title} className="mt-8">
          <h2 className={cx("mb-1 text-lg", title === "Late" && "text-alert")}>{title} <span className="font-normal text-muted">{list.length}</span></h2>
          <ul>
            {list.map((t) => (
              <li key={t.id} className="flex items-center gap-3 border-b border-line py-2.5">
                <TaskCheck id={t.id} title={t.title} status={t.status} />
                <Link href={`/w/${t.workspaceId}/tasks?task=${t.id}`} className="min-w-0 flex-1 hover:underline">{t.title}{t.priority === "high" && <span className="ml-2 text-[0.8125rem] font-medium text-alert">High</span>}</Link>
                {t.dueOn && t.dueOn !== today && <span className="hidden w-24 text-[0.8125rem] text-soft sm:block">{shortDate(t.dueOn, today)}</span>}
                <span className="hidden w-40 items-center gap-2 text-soft sm:flex"><Dot colour={t.colour} /><span className="truncate">{t.client}</span></span>
                <span className="flex w-16 justify-end gap-1">{t.people.slice(0, 2).map((p) => <Avatar key={p.id} name={p.name} />)}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
