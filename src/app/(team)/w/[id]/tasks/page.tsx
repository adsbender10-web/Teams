import { Check, MessageSquare, Plus, Users, X } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { commentOnTaskAction, deleteTaskAction } from "@/app/actions";
import { CommentForm } from "@/components/comment-form";
import { StatusPicker } from "@/components/controls";
import { Confirm, DialogButton } from "@/components/forms";
import { TaskForm } from "@/components/task-forms";
import { Avatar, button, cx, Empty, Talk } from "@/components/ui";
import { dayIn, longDate, moment, shortDate, weekday, weekOf } from "@/lib/dates";
import { count, PRIORITY_LABEL, STATUS_LABEL, STATUSES } from "@/lib/labels";
import { getRequirement } from "@/server/requirements";
import { orNotFound, requireSection, requireTeam } from "@/server/session";
import { assignable, board, getTask, type FullTask, type Person, type Task } from "@/server/tasks";

export const metadata: Metadata = { title: "Tasks" };
const DONE_SHOWN = 5;

type Search = Promise<{ task?: string; new?: string; who?: string; all?: string }>;

export default async function TasksPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Search }) {
  const [{ id }, search] = await Promise.all([params, searchParams]);
  const viewer = await requireTeam();
  const { can } = await requireSection(viewer, id, "tasks");
  const owner = viewer.role === "owner";
  const [all, people, open, requirement] = await Promise.all([
    board(viewer, id), assignable(viewer, id),
    search.task ? orNotFound(getTask(viewer, id, search.task)) : null,
    search.new && owner && can.details ? getRequirement(viewer, id, search.new) : null,
  ]);
  const today = dayIn(viewer.timezone);
  const week = weekOf(today);
  const who = people.find((p) => p.id === search.who);
  const tasks = who ? all.filter((t) => t.people.some((p) => p.id === who.id)) : all;
  const at = (extra: Record<string, string | undefined>) => {
    const query = new URLSearchParams(Object.entries({ who: who?.id, all: search.all, ...extra }).filter((e): e is [string, string] => Boolean(e[1])));
    return `/w/${id}/tasks${query.size ? `?${query}` : ""}`;
  };

  return (
    <div className={cx("min-h-0 flex-1 xl:overflow-y-auto", open && "xl:grid xl:grid-rows-[minmax(0,1fr)] xl:overflow-hidden xl:grid-cols-[minmax(0,1fr)_21rem]")}>
      <div className={cx("px-5 py-5 lg:px-9", open && "xl:overflow-y-auto")}>
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <ol aria-label="This week" className="flex">
            {week.map((d) => {
              const due = tasks.filter((t) => t.dueOn === d);
              const left = due.filter((t) => t.status !== "done").length;
              const size = left ? Math.min(8 + (left - 1) * 4, 18) : 6;
              return (
                <li key={d} className={cx("flex w-10 flex-col items-center rounded-md py-1.5", d === today ? "bg-marigold" : "text-soft")}>
                  <span aria-hidden="true" className="text-[0.8125rem]">{weekday(d, "narrow")}</span>
                  <span className="sr-only">{weekday(d, "long")}: {left ? `${count(left, "task")} due` : due.length ? "all done" : "nothing due"}</span>
                  <span aria-hidden="true" className="flex h-5 items-center"><span className={cx("rounded-full", left ? "bg-client" : due.length ? "size-2.5! border-[1.5px] border-client" : "bg-edge")} style={{ width: size, height: size }} /></span>
                </li>
              );
            })}
          </ol>
          <div className="flex items-center gap-2">
            <details name="who" className="relative">
              <summary className={button("quiet", "list-none [&::-webkit-details-marker]:hidden")}><Users />{who?.name ?? "Everyone"}</summary>
              <ul className="absolute right-0 z-10 mt-1 min-w-44 rounded-lg border border-edge bg-white p-1 shadow-lg">
                {[undefined, ...people].map((p) => (
                  <li key={p?.id ?? "all"}><Link href={at({ who: p?.id })} aria-current={who?.id === p?.id ? "true" : undefined} className="flex items-center justify-between gap-3 rounded-md px-3 py-1.5 hover:bg-panel">{p?.name ?? "Everyone"}{who?.id === p?.id && <Check className="size-4" />}</Link></li>
                ))}
              </ul>
            </details>
            {owner && (
              <DialogButton look="primary" title={requirement ? "Turn into tasks" : "Add task"} openNow={Boolean(search.new)} trigger={<><Plus />Add task</>}>
                <TaskForm workspaceId={id} people={people} requirement={requirement} />
              </DialogButton>
            )}
          </div>
        </div>
        {!all.length ? (
          <Empty title="No tasks yet">{owner ? "Add the first one, or open Details and turn something the client asked for into tasks." : "Tasks appear here once they’ve been planned."}</Empty>
        ) : (
          <div className="grid gap-5 md:grid-cols-3">
            {STATUSES.map((status) => {
              const column = tasks.filter((t) => t.status === status);
              if (status === "done") column.sort((a, b) => (b.doneAt?.getTime() ?? 0) - (a.doneAt?.getTime() ?? 0));
              const shown = status === "done" && !search.all ? column.slice(0, DONE_SHOWN) : column;
              return (
                <section key={status}>
                  <h2 className="mb-3">{STATUS_LABEL[status]} <span className="ml-1 font-normal text-muted">{column.length}</span></h2>
                  <ul className="space-y-2.5">
                    {shown.map((t) => <li key={t.id}><Card task={t} today={today} active={t.id === open?.id} href={at({ task: t.id })} /></li>)}
                  </ul>
                  {!column.length && <p className="text-muted">Nothing here.</p>}
                  {shown.length < column.length && <Link href={at({ all: "1", task: open?.id })} className={button("quiet", "mt-2 -ml-1")}>Show {count(column.length - shown.length, "older task")}</Link>}
                </section>
              );
            })}
          </div>
        )}
      </div>
      {open && <Panel task={open} workspaceId={id} today={today} timezone={viewer.timezone} people={people} closeHref={at({})} />}
    </div>
  );
}

function Card({ task, today, active, href }: { task: Task; today: string; active: boolean; href: string }) {
  const done = task.status === "done";
  const late = !done && task.dueOn && task.dueOn < today;
  return (
    <Link href={href} scroll={false} aria-current={active ? "true" : undefined}
      className={cx("block rounded-lg border bg-white px-3.5 py-3", active ? "border-client ring-1 ring-client" : "border-line hover:border-muted")}>
      <span className={cx("block break-words", done ? "text-muted" : "font-medium")}>{task.title}</span>
      <span className="mt-2.5 flex min-h-[1.625rem] items-center gap-2.5 text-[0.8125rem] text-soft">
        {!done && task.dueOn === today ? <span className="rounded bg-marigold px-1.5 py-0.5 font-medium text-ink">Today</span>
          : <span className={cx(late && "font-medium text-alert")}>{late && "Late, "}{task.dueOn ? shortDate(task.dueOn, today) : "No date"}</span>}
        {task.priority === "high" && !done && <span className="font-medium text-alert">High</span>}
        {task.comments > 0 && <span className="flex items-center gap-1"><MessageSquare className="size-3.5" aria-hidden="true" />{task.comments}<span className="sr-only"> {task.comments === 1 ? "comment" : "comments"}</span></span>}
        <span className="ml-auto flex gap-1">{task.people.length ? task.people.slice(0, 3).map((p) => <span key={p.id}><Avatar name={p.name} /><span className="sr-only">{p.name}</span></span>) : "Unassigned"}</span>
      </span>
    </Link>
  );
}

function Panel({ task, workspaceId, today, timezone, people, closeHref }: { task: FullTask; workspaceId: string; today: string; timezone: string; people: Person[]; closeHref: string }) {
  const facts: [string, string][] = [
    ["Assigned to", task.people.map((p) => p.name).join(", ") || "Nobody yet"],
    ["Due", !task.dueOn ? "No date" : task.dueOn === today ? `Today, ${longDate(task.dueOn, today)}` : longDate(task.dueOn, today)],
    ["Priority", PRIORITY_LABEL[task.priority]],
    ...(task.canMove ? [] : [["Status", STATUS_LABEL[task.status]] as [string, string]]),
  ];
  return (
    <aside aria-label="Open task" className="fixed inset-0 z-20 flex flex-col overflow-y-auto bg-panel px-5 py-6 xl:static xl:z-auto xl:px-6">
      <div className="mb-4 flex items-start justify-between gap-3">
        <h2 className="min-w-0 text-lg leading-snug break-words">{task.title}</h2>
        <Link href={closeHref} scroll={false} aria-label="Close task" className="-mt-1 -mr-2 rounded-md p-2 text-soft hover:bg-ink/5"><X className="size-5" /></Link>
      </div>
      {task.canMove && <StatusPicker id={task.id} status={task.status} />}
      <dl className="mt-4 space-y-2">
        {facts.map(([label, value]) => <div key={label} className="flex"><dt className="w-26 shrink-0 text-muted">{label}</dt><dd className="min-w-0 break-words">{value}</dd></div>)}
      </dl>
      {task.requirement && <blockquote className="mt-4 text-soft"><span className="block text-muted">Client asked for</span>“{task.requirement}”</blockquote>}
      {task.description && <p className="mt-4 border-t border-edge pt-4 break-words whitespace-pre-wrap text-soft">{task.description}</p>}
      {task.canEdit && (
        <div className="mt-3 -ml-3 flex">
          <DialogButton look="quiet" title="Edit task" trigger="Edit"><TaskForm key={task.id} workspaceId={workspaceId} people={people} task={task} /></DialogButton>
          <Confirm trigger="Delete" title="Delete this task?" message={`“${task.title}” and its comments will be gone for good.`} confirm="Delete task" action={deleteTaskAction} values={{ taskId: task.id, workspaceId }} />
        </div>
      )}
      <div className="mt-3 border-t border-edge pt-4"><Talk items={task.talk.map((c) => ({ ...c, when: moment(c.createdAt, timezone, today).replace("Today, ", "") }))} /></div>
      <CommentForm key={task.id} id={task.id} action={commentOnTaskAction} label="Write a comment" />
    </aside>
  );
}
