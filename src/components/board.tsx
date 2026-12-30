"use client";

import { MessageSquare } from "lucide-react";
import Link from "next/link";
import { useOptimistic, useState, useTransition, type DragEvent } from "react";
import { moveTaskAction } from "@/app/actions";
import { shortDate } from "@/lib/dates";
import { filterQuery, type Filters } from "@/lib/filters";
import { count, STATUS_LABEL, STATUSES, type Status } from "@/lib/labels";
import type { Task } from "@/server/tasks";
import { Avatar, button, cx } from "./ui";

const DONE_SHOWN = 5;

/** The three columns. Cards can be dragged between them with a mouse, and opening one offers the same choice to everybody else. */
export function Board({ tasks, mover, today, path, filters, all, openId }: {
  /** Whose tasks may be moved: a person's id, or null for every task. */
  tasks: Task[]; mover: string | null; today: string; path: string; filters: Filters; all?: string; openId?: string;
}) {
  const [shown, move] = useOptimistic(tasks, (list, { id, status }: { id: string; status: Status }) =>
    list.map((t) => t.id === id ? { ...t, status, doneAt: status === "done" ? new Date() : null } : t));
  const [, start] = useTransition();
  const [held, setHeld] = useState<string | null>(null);
  const [over, setOver] = useState<Status | null>(null);
  const [error, setError] = useState<string>();
  const at = (extra: Record<string, string | undefined>) => path + filterQuery({ ...filters, all, ...extra });
  const from = shown.find((t) => t.id === held)?.status;

  const drop = (event: DragEvent, status: Status) => {
    if (!held) return;
    event.preventDefault();
    const id = held;
    setHeld(null); setOver(null);
    if (from === status) return;
    start(async () => {
      move({ id, status });
      setError((await moveTaskAction(id, status).catch(() => ({ error: "That didn’t save. Try again." }))).error);
    });
  };

  return (
    <>
      {error && <p role="alert" className="mb-4 text-alert">{error}</p>}
      <div className="grid gap-3 md:grid-cols-3">
        {STATUSES.map((status) => {
          const column = shown.filter((t) => t.status === status);
          if (status === "done") column.sort((a, b) => (b.doneAt?.getTime() ?? 0) - (a.doneAt?.getTime() ?? 0));
          const visible = status === "done" && !all ? column.slice(0, DONE_SHOWN) : column;
          const target = held !== null && from !== status;
          return (
            <section key={status} aria-label={STATUS_LABEL[status]}
              onDragOver={(event) => { if (held) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; if (over !== status) setOver(status); } }}
              onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null); }}
              onDrop={(event) => drop(event, status)}
              className={cx("rounded-xl bg-panel p-2.5 transition-[background-color,box-shadow] duration-200 md:min-h-60", target && "ring-1 ring-edge", target && over === status && "bg-tint ring-2 ring-client-ink")}>
              <h2 className="px-2 pt-1.5 pb-3">{STATUS_LABEL[status]} <span className="ml-1 font-normal text-muted tabular-nums">{column.length}</span></h2>
              <ul className="space-y-2">
                {visible.map((t) => (
                  <li key={t.id}>
                    <Card task={t} today={today} active={t.id === openId} href={at({ task: t.id })} held={t.id === held} movable={mover === null || t.people.some((p) => p.id === mover)}
                      onHold={() => { setError(undefined); setHeld(t.id); }} onLetGo={() => { setHeld(null); setOver(null); }} />
                  </li>
                ))}
              </ul>
              {!column.length && <p className="px-2 pb-2 text-muted">{target ? `Drop it here to move it to ${STATUS_LABEL[status]}.` : "Nothing here."}</p>}
              {visible.length < column.length && <Link href={at({ all: "1", task: openId })} className={button("quiet", "mt-2")}>Show {count(column.length - visible.length, "older task")}</Link>}
            </section>
          );
        })}
      </div>
    </>
  );
}

function Card({ task, today, active, href, held, movable, onHold, onLetGo }: { task: Task; today: string; active: boolean; href: string; held: boolean; movable: boolean; onHold: () => void; onLetGo: () => void }) {
  const done = task.status === "done";
  const late = !done && task.dueOn && task.dueOn < today;
  return (
    <Link href={href} scroll={false} aria-current={active ? "true" : undefined} draggable={movable}
      onDragStart={(event) => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", task.title); requestAnimationFrame(onHold); }} onDragEnd={onLetGo}
      className={cx("block rounded-lg bg-surface px-4 py-3.5 transition-[translate,box-shadow,opacity] duration-300 ease-out", held && "opacity-35", movable && "md:cursor-grab md:active:cursor-grabbing",
        active ? "ring-2 ring-client-ink" : "hover:-translate-y-0.5 hover:shadow-[0_8px_24px_-8px_rgb(0_0_0/0.35)]")}>
      <span className={cx("block break-words", done ? "text-muted line-through decoration-edge" : "font-medium")}>{task.title}</span>
      <span className="mt-3 flex min-h-[1.625rem] items-center gap-2.5 text-[0.8125rem] text-soft">
        {!done && task.dueOn === today ? <span className="rounded-full bg-marigold px-2 py-0.5 font-medium">Today</span>
          : <span className={cx(late && "font-medium text-alert")}>{late && "Late, "}{task.dueOn ? shortDate(task.dueOn, today) : "No date"}</span>}
        {task.priority === "high" && !done && <span className="font-medium text-alert">High</span>}
        {task.comments > 0 && <span className="flex items-center gap-1"><MessageSquare className="size-3.5" aria-hidden="true" />{task.comments}<span className="sr-only"> {task.comments === 1 ? "comment" : "comments"}</span></span>}
        <span className="ml-auto flex -space-x-1">{task.people.length ? task.people.slice(0, 3).map((p) => <span key={p.id} className="rounded-full ring-2 ring-surface"><Avatar name={p.name} /><span className="sr-only">{p.name}</span></span>) : "Unassigned"}</span>
      </span>
    </Link>
  );
}
