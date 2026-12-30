import { Check, Plus, Video } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { NewClientForm } from "@/components/client-form";
import { setWaitingAction } from "@/app/actions";
import { TaskCheck } from "@/components/controls";
import { ActionForm, DialogButton, Submit } from "@/components/forms";
import { WeekDots, type WeekDay } from "@/components/week-dots";
import { Avatar, button, clientColour, cx, Dot, Empty } from "@/components/ui";
import { money as inRupees } from "@/lib/billing";
import { clock, dayIn, dayNumber, daysBetween, longDate, shortDate, weekday, weekOf, weekRange } from "@/lib/dates";
import { count, STAGE_LABEL } from "@/lib/labels";
import type { Viewer } from "@/server/accounts";
import { listBills, owed } from "@/server/billing";
import { unplanned } from "@/server/requirements";
import { requireTeam } from "@/server/session";
import { tasksBetween, type Task } from "@/server/tasks";
import { listWorkspaces, upcomingCall, type WorkspaceSummary } from "@/server/workspaces";

export const metadata: Metadata = { title: "This week" };

export default async function Week() {
  const viewer = await requireTeam();
  const today = dayIn(viewer.timezone);
  const week = weekOf(today);
  const [clients, tasks] = await Promise.all([listWorkspaces(viewer), tasksBetween(viewer, week[0]!, week[6]!)]);
  const props = { viewer, today, week, clients, tasks };
  return viewer.role === "owner" ? <OwnerWeek {...props} /> : <MemberWeek {...props} />;
}

type Props = { viewer: Viewer; today: string; week: string[]; clients: WorkspaceSummary[]; tasks: Task[] };

const isOpen = (t: Task) => t.status !== "done";

function summary(tasks: Task[], week: string[], clients: number): string {
  const open = tasks.filter(isOpen);
  if (!open.length) return tasks.length ? "Everything due this week is done." : "Nothing is due this week.";
  const late = open.filter((t) => t.dueOn! < week[0]!).length;
  const perDay = week.map((d) => open.filter((t) => t.dueOn === d).length);
  const most = Math.max(...perDay);
  const heaviest = perDay.filter((n) => n === most).length === 1 && most > 1 ? ` ${weekday(week[perDay.indexOf(most)]!, "long")} is the heaviest day.` : "";
  return `${count(open.length, "task")} still to finish${clients > 1 ? ` across ${clients} clients` : ""}.${late ? ` ${late} from before this week.` : ""}${heaviest}`;
}

function DayDot({ tasks, day, client }: { tasks: Task[]; day: string; client: string }) {
  const open = tasks.filter(isOpen).length;
  const label = `${client}, ${weekday(day, "long")}: ${open ? `${count(open, "task")} due` : tasks.length ? "all done" : "nothing due"}`;
  if (!tasks.length) return <span className="size-1.5 rounded-full bg-edge" role="img" aria-label={label} />;
  if (!open) return <span role="img" aria-label={label} className="flex size-6 items-center justify-center rounded-full border-[1.5px] border-client-ink text-client-ink"><Check className="size-3.5" strokeWidth={2.5} /></span>;
  const size = Math.min(1.5 + (open - 1) * 0.5, 2.5);
  return <span role="img" aria-label={label} className="flex items-center justify-center rounded-full bg-client text-[0.8125rem] font-medium text-white" style={{ width: `${size}rem`, height: `${size}rem` }}>{open}</span>;
}

async function OwnerWeek({ viewer, today, week, clients, tasks }: Props) {
  const [requests, bills] = await Promise.all([unplanned(viewer), listBills(viewer)]);
  const money = owed(bills);
  const waiting = clients.filter((c) => c.waitingFor);
  const calls = clients.flatMap((c) => { const call = upcomingCall(c); return call && dayIn(viewer.timezone, call.at) === today ? [{ ...call, client: c }] : []; }).sort((a, b) => a.at.getTime() - b.at.getTime());
  const newClient = (
    <DialogButton look="primary" title="New client" trigger={<><Plus />New client</>}><NewClientForm usedColours={clients.map((c) => c.colour)} /></DialogButton>
  );

  return (
    <div className="xl:grid xl:min-h-[calc(100dvh-1rem)] xl:grid-cols-[minmax(0,1fr)_19.5rem]">
      <div className="px-3 pt-7 pb-4 lg:px-6 lg:pt-9">
        <header className="flex flex-wrap items-start justify-between gap-4 px-2">
          <div>
            <h1 className="text-[2rem] 2xl:text-[2.5rem]">This week <span className="text-muted max-sm:mt-1 max-sm:block max-sm:text-xl sm:ml-1">{weekRange(week)}</span></h1>
            {clients.length > 0 && <p className="mt-1.5 text-soft">{summary(tasks, week, new Set(tasks.filter(isOpen).map((t) => t.workspaceId)).size)}</p>}
          </div>
          {newClient}
        </header>

        {!clients.length ? (
          <Empty title="Add your first client">Each client gets their own workspace for tasks, documents and requirements. Create one, then choose who on your team can see it.</Empty>
        ) : (
          <>
            <div className="mt-6"><WeekDots days={days(tasks, week, today)} /></div>
            <div className="mt-8 flex items-center justify-between px-2"><h2 className="text-lg">By client</h2><Link href="/tasks" className={button("quiet", "-mr-2")}>See all tasks</Link></div>
            <table className="mt-1 block w-full px-2 md:table">
              <caption className="sr-only">Tasks due each day, by client</caption>
              <thead className="hidden md:table-header-group">
                <tr className="border-b border-edge">
                  <th scope="col" className="text-left"><span className="sr-only">Client</span></th>
                  {week.map((d) => (
                    <th key={d} scope="col" className={cx("w-15 pt-2 pb-1.5 text-center font-normal", d === today ? "rounded-t-lg bg-marigold" : "text-soft")}>
                      <span className="block text-[0.8125rem]">{d === today ? "Today" : weekday(d)}</span><span className={cx("block", d <= week[4]! && "font-semibold")}>{dayNumber(d)}</span>
                    </th>
                  ))}
                  <th scope="col" className="w-46 pl-6 text-left text-[0.8125rem] font-normal text-soft">Status</th>
                </tr>
              </thead>
              <tbody className="block md:table-row-group">
                {clients.map((c) => {
                  const mine = tasks.filter((t) => t.workspaceId === c.id);
                  const late = mine.filter((t) => isOpen(t) && t.dueOn! < week[0]!).length;
                  return (
                    <tr key={c.id} style={clientColour(c.colour)} className="grid grid-cols-7 border-b border-line py-3 md:table-row md:py-0">
                      <th scope="row" className="col-span-5 col-start-1 row-start-1 text-left font-normal md:h-16">
                        <Link href={`/w/${c.id}`} className="group flex items-center gap-3">
                          <Dot colour={c.colour} className="size-3" />
                          <span className="min-w-0"><span className="block font-semibold group-hover:underline">{c.name}</span><span className="block text-[0.8125rem] text-muted">{c.project}{late > 0 && <span className="text-alert">, {late} late</span>}</span></span>
                        </Link>
                      </th>
                      <td className="col-span-2 col-start-6 row-start-1 text-right text-[0.8125rem] md:hidden">{STAGE_LABEL[c.stage]}</td>
                      {week.map((d) => (
                        <td key={d} className={cx("pt-3 md:p-0", d === today && "md:bg-today")}>
                          <span className={cx("mx-auto mb-1 block w-6 rounded-sm text-center text-xs md:hidden", d === today ? "bg-marigold" : "text-muted")}>{weekday(d, "narrow")}</span>
                          <span className="flex h-10 items-center justify-center md:h-16"><DayDot client={c.name} day={d} tasks={mine.filter((t) => t.dueOn === d)} /></span>
                        </td>
                      ))}
                      <td className="hidden pl-6 md:table-cell">
                        {c.waitingFor
                          ? <><span className="block text-alert">Waiting on client</span><span className="block text-[0.8125rem] text-muted">{c.waitingFor}{c.waitingSince && daysBetween(c.waitingSince, today) > 0 && `, ${count(daysBetween(c.waitingSince, today), "day")}`}</span></>
                          : <><span className="block">{STAGE_LABEL[c.stage]}</span>{c.launchOn && <span className="block text-[0.8125rem] text-muted">{c.stage === "live" || c.launchOn < today ? "Launch was" : "Launches"} {longDate(c.launchOn, today)}</span>}</>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

          </>
        )}
      </div>

      <aside className="space-y-2 p-2 md:max-xl:grid md:max-xl:grid-cols-2 md:max-xl:gap-2 md:max-xl:space-y-0 xl:pl-0">
        <section className="rounded-lg bg-panel px-5 pt-5 pb-3 lg:rounded-[1.125rem]">
        <h2 className="text-lg">Waiting on you</h2>
        {!requests.length && !waiting.length && <p className="mt-2 mb-2 text-soft">Nothing right now. New requirements from clients appear here.</p>}
        <ul className="divide-y divide-edge">
          {requests.map((r) => (
            <li key={r.id} className="py-4">
              <p className="font-semibold">{r.client} asked for something new</p>
              <p className="mt-1 mb-3 line-clamp-3 break-words text-soft">“{r.body}”</p>
              <Link href={`/w/${r.workspaceId}/tasks?new=${r.id}`} className={button()}>Turn into tasks</Link>
            </li>
          ))}
          {waiting.map((c) => (
            <li key={c.id} className="py-4">
              <p className="font-semibold">{c.name} still owes you something</p>
              <p className="mt-1 mb-3 break-words text-soft">{c.waitingFor}{c.waitingSince && `, since ${longDate(c.waitingSince, today)}`}. They see this on their page.</p>
              <ActionForm action={setWaitingAction}>
                <input type="hidden" name="workspaceId" value={c.id} /><input type="hidden" name="waitingFor" value="" />
                <Submit look="plain">I have it now</Submit>
              </ActionForm>
            </li>
          ))}
        </ul>
        </section>
        {bills.length > 0 && (
          <section className="rounded-lg bg-panel px-5 pt-5 pb-3 lg:rounded-[1.125rem]">
            <h2 className="mb-3 text-lg">Money</h2>
            <dl className="space-y-1.5">
              <div className="mb-4"><dt className="text-soft">Still to come in</dt><dd className="display mt-1 text-[2.25rem]">{inRupees(money.due.amount)}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-soft">Overdue</dt><dd className={cx("font-medium", money.overdue.count > 0 && "text-alert")}>{inRupees(money.overdue.amount)}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-soft">Quotations waiting</dt><dd className="font-medium">{inRupees(money.waiting.amount)}</dd></div>
            </dl>
            <Link href="/billing" className={button("quiet", "mt-2 -ml-4")}>Open billing</Link>
          </section>
        )}
        <section className="rounded-lg bg-panel p-5 lg:rounded-[1.125rem]">
        <h2 className="mb-2 text-lg">Calls today</h2>
        {!calls.length && <p className="text-soft">No calls today.</p>}
        <ul className="space-y-3">
          {calls.map(({ at, url, client }) => (
            <li key={client.id} className="flex items-center gap-2.5">
              <span className="font-semibold tabular-nums">{clock(at, viewer.timezone)}</span><Dot colour={client.colour} /><span className="min-w-0 flex-1 truncate">{client.name}</span>
              <a href={url} target="_blank" rel="noreferrer" aria-label={`Join the ${client.name} call`} className={button()}><Video />Join</a>
            </li>
          ))}
        </ul>
        </section>
      </aside>
    </div>
  );
}

/** What each of the seven dots stands for. Work that is already late waits under today, because that is when it can still be done. */
function days(tasks: Task[], week: string[], today: string): WeekDay[] {
  const late = tasks.filter((t) => isOpen(t) && t.dueOn! < today);
  return week.map((d) => {
    const due = tasks.filter((t) => t.dueOn === d);
    const rows = (list: Task[]) => <ul className="[&>li:last-child]:border-0">{list.map((t) => <DueRow key={t.id} task={t} today={today} />)}</ul>;
    const name = d === today ? "today" : `on ${weekday(d, "long")}`;
    return {
      key: d, name: weekday(d, "long"), short: weekday(d), number: Number(dayNumber(d)), today: d === today, left: due.filter(isOpen).length, total: due.length,
      list: <>
        {due.length ? rows(due) : <p className="py-2.5 text-soft">Nothing is due {name}.</p>}
        {d === today && late.length > 0 && <><h3 className="mt-3 text-alert">Late</h3>{rows(late)}</>}
      </>,
    };
  });
}

function DueRow({ task, today }: { task: Task; today: string }) {
  return (
    <li className="flex items-center gap-3 border-b border-line py-2.5">
      <TaskCheck id={task.id} title={task.title} status={task.status} />
      <Link href={`/w/${task.workspaceId}/tasks?task=${task.id}`} className="min-w-0 flex-1 hover:underline">
        <span className={cx(task.status === "done" && "text-muted line-through")}>{task.title}</span>
        {task.dueOn! < today && <span className="ml-2 text-[0.8125rem] whitespace-nowrap text-alert">Late, {shortDate(task.dueOn!, today)}</span>}
      </Link>
      <span className="hidden w-40 items-center gap-2 text-soft sm:flex"><Dot colour={task.colour} /><span className="truncate">{task.client}</span></span>
      <span className="flex w-auto items-center gap-2 text-soft sm:w-28">
        {task.people.length ? <>{task.people.slice(0, 2).map((p) => <Avatar key={p.id} name={p.name} />)}{task.people.length === 1 && <span className="hidden truncate sm:inline">{task.people[0]!.name}</span>}</> : <span className="hidden text-muted sm:inline">Unassigned</span>}
      </span>
    </li>
  );
}

function MemberWeek({ viewer, today, week, clients, tasks }: Props) {
  const late = tasks.filter((t) => isOpen(t) && t.dueOn! < today);
  const dueToday = tasks.filter((t) => isOpen(t) && t.dueOn === today).length;
  const next = clients.flatMap((c) => { const call = upcomingCall(c); return call ? [{ ...call, client: c }] : []; }).sort((a, b) => a.at.getTime() - b.at.getTime())[0];
  const nextDay = next && dayIn(viewer.timezone, next.at);
  return (
    <div className="px-5 py-7 lg:px-8 lg:py-9">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[2rem] 2xl:text-[2.5rem]">My week <span className="text-muted max-sm:mt-1 max-sm:block max-sm:text-xl sm:ml-1">{weekRange(week)}</span></h1>
          <p className="mt-1.5 text-soft">{dueToday ? `${count(dueToday, "thing")} to finish today.` : "Nothing is due today."}{late.length > 0 && ` ${late.length} late.`}</p>
        </div>
        {next && <a href={next.url} target="_blank" rel="noreferrer" className={button()}><Video />Join {next.client.name} {nextDay === today ? "at" : `${shortDate(nextDay!, today)},`} {clock(next.at, viewer.timezone)}</a>}
      </header>

      {!clients.length ? <Empty title="You’re not on any clients yet">When you’re added to one, it appears here and in the menu.</Empty> : (
        <>
          {late.length > 0 && <section className="mt-6"><h2 className="text-lg text-alert">Late</h2><ul>{late.map((t) => <DueRow key={t.id} task={t} today={today} />)}</ul></section>}
          <ol className="mt-7 grid gap-1.5 md:grid-cols-[repeat(5,minmax(0,1fr))_repeat(2,minmax(5.5rem,0.5fr))] lg:-mx-3">
            {week.map((d) => {
              const mine = tasks.filter((t) => t.dueOn === d);
              const open = mine.filter(isOpen).length;
              return (
                <li key={d} className={cx("rounded-[1.125rem] p-2 md:min-h-80", d === today ? "bg-today" : "bg-panel", !mine.length && d !== today && "hidden md:block")}>
                  <h3 className="mb-2.5 flex min-h-8 items-center gap-2 px-1">
                    {open ? <span className={cx("flex size-7 items-center justify-center rounded-full text-[0.8125rem]", d === today ? "bg-marigold" : "bg-ink/85 text-page")}>{open}</span>
                      : mine.length ? <span className="flex size-6 items-center justify-center rounded-full border-[1.5px] border-action text-action"><Check className="size-3.5" /></span>
                      : <span className="size-1.5 rounded-full bg-edge" />}
                    <span className={cx(!mine.length && d !== today && "font-normal text-muted")}>{d === today ? "Today" : `${weekday(d)} ${dayNumber(d)}`}</span>
                  </h3>
                  <ul className="space-y-2">
                    {mine.map((t) => (
                      <li key={t.id} style={clientColour(t.colour)}>
                        <Link href={`/w/${t.workspaceId}/tasks?task=${t.id}`} className="block rounded-lg bg-tint px-3 py-2.5 transition-[translate] duration-300 ease-out hover:-translate-y-0.5">
                          <span className={cx("block break-words", isOpen(t) ? "font-medium" : "text-muted line-through")}>{t.title}</span>
                          {t.waitingFor && isOpen(t) && <span className="mt-1 block text-[0.8125rem] text-alert">Client owes: {t.waitingFor}</span>}
                          <span className="mt-1.5 flex items-center gap-2 text-[0.8125rem] text-soft"><Dot colour={t.colour} />{isOpen(t) ? t.client : "Done"}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </li>
              );
            })}
          </ol>
          <section className="mt-9">
            <h2 className="mb-1 text-lg">What you can open</h2>
            <ul>
              {clients.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-x-6 gap-y-1 border-b border-line py-3">
                  <span className="flex min-w-56 flex-1 items-center gap-2.5"><Dot colour={c.colour} className="size-2.5" /><span className="font-semibold">{c.name}</span><span className="text-muted">{c.project}</span></span>
                  {(["tasks", "documents", "details"] as const).map((s) => (
                    <span key={s} className={cx("w-24", !c.can[s] && "hidden sm:inline")}>{c.can[s] && <Link href={`/w/${c.id}/${s}`} className="font-medium text-soft capitalize underline-offset-4 hover:text-ink hover:underline">{s}</Link>}</span>
                  ))}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
