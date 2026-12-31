import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { AskLeave, AskTimes, DayForm, Dial, Holidays, MyRequests, ShiftForm, ToAnswer } from "@/components/attendance";
import { DialogButton } from "@/components/forms";
import { Tabs } from "@/components/tabs";
import { Avatar, button, cx, Empty } from "@/components/ui";
import { addDays, dayIn, dayNumber, daysBetween, longDate, weekday, weekOf, weekRange } from "@/lib/dates";
import { daysLabel, duration, RESULTS, shiftLabel, stateLabel } from "@/lib/shifts";
import type { Viewer } from "@/server/accounts";
import { attendanceWeek, comingHolidays, type Cell, type PersonWeek } from "@/server/attendance";
import { BACK_DAYS, listRequests, type Asked } from "@/server/requests";
import { requireTeam } from "@/server/session";

export const metadata: Metadata = { title: "Attendance" };

/** The week in the address, or this one if that isn't a sensible date. */
function chosenWeek(value: unknown, today: string): string[] {
  const ok = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Math.abs(daysBetween(today, value)) < 1000;
  return weekOf(ok ? value : today);
}

export default async function Attendance({ searchParams }: { searchParams: Promise<{ week?: string | string[] }> }) {
  const viewer = await requireTeam();
  const today = dayIn(viewer.timezone);
  const week = chosenWeek((await searchParams).week, today);
  const [people, asked, holidays] = await Promise.all([attendanceWeek(viewer, week), listRequests(viewer), comingHolidays(viewer)]);
  const props = { viewer, today, week, people, asked, holidays };
  return viewer.role === "owner" ? <TeamWeek {...props} /> : <MyDays {...props} />;
}

type Props = { viewer: Viewer; today: string; week: string[]; people: PersonWeek[]; asked: Asked[]; holidays: { day: string; name: string }[] };

function Header({ title, today, week, children }: { title: string; today: string; week: string[]; children?: React.ReactNode }) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 className="text-[2rem] sm:text-[2.5rem]">{title} <span className="whitespace-nowrap text-muted max-sm:mt-1 max-sm:block max-sm:text-xl sm:ml-1">{weekRange(week)}</span></h1>
        {children && <div className="mt-1.5 text-soft">{children}</div>}
      </div>
      <nav aria-label="Choose a week" className="flex gap-1">
        <Link href={`/attendance?week=${addDays(week[0]!, -7)}`} aria-label="Week before" className={button("plain", "px-2.5")}><ChevronLeft /></Link>
        {!week.includes(today) && <Link href="/attendance" className={button()}>This week</Link>}
        <Link href={`/attendance?week=${addDays(week[0]!, 7)}`} aria-label="Week after" className={button("plain", "px-2.5")}><ChevronRight /></Link>
      </nav>
    </header>
  );
}

const monthName = (week: string[], today: string) => longDate(week[3]!, today).replace(/^\d+ /, "");
const SHORT = { full: "full", half: "half", short: "short", absent: "absent", leave: "on leave" };
const monthTotals = (p: PersonWeek) => RESULTS.filter((r) => p.month[r]).map((r) => `${p.month[r]} ${SHORT[r]}`).join(", ");

function rightNow(people: PersonWeek[]): string {
  const names = (test: (c: Cell) => boolean) => people.filter((p) => p.cells.some(test)).map((p) => p.name).join(", ");
  const [on, out, missing] = [names((c) => c.state === "on"), names((c) => c.state === "out"), names((c) => c.state === "due" && c.missing)];
  return [on && `Working now: ${on}.`, out && `Clocked out for now: ${out}.`, missing && `Not in yet: ${missing}.`].filter(Boolean).join(" ") || "Nobody is on shift right now.";
}

function Mark({ cell }: { cell: Cell }) {
  return (
    <>
      <span className="flex h-7 items-center justify-center"><Dial cell={cell} /></span>
      <span className={cx("block min-h-4 text-xs", cell.missing && cell.state === "due" ? "text-alert" : "text-soft")}>
        {cell.state === "leave" ? "Leave" : cell.state === "absent" ? "Absent" : cell.state === "due" && cell.missing ? "Not in" : cell.state === "off" && cell.holiday ? "Holiday" : cell.minutes ? `${Math.floor(cell.minutes / 60)}:${String(cell.minutes % 60).padStart(2, "0")}` : ""}
      </span>
      <span className="block min-h-4 text-xs text-alert">{cell.late > 0 && "Late"}</span>
    </>
  );
}

function TeamWeek({ today, week, people, asked, holidays }: Props) {
  return (
    <div className="px-5 py-7 lg:px-9">
      <Header title="Attendance" today={today} week={week}>{people.length > 0 && week.includes(today) && rightNow(people)}</Header>
      <ToAnswer list={asked} today={today} />
      <div className="mt-5"><Tabs label="Attendance" items={[{ href: "/attendance", label: "Week" }, { href: "/attendance/month", label: "Month" }]} /></div>
      {!people.length ? <Empty title="Nobody to track yet">Invite your team on the Team page, then give each person a shift here.</Empty> : (
        <>
          <table className="mt-5 block w-full md:table">
            <caption className="sr-only">Hours worked each day, by person</caption>
            <thead className="hidden md:table-header-group">
              <tr className="border-b border-edge">
                <th scope="col" className="text-left"><span className="sr-only">Person</span></th>
                {week.map((d) => (
                  <th key={d} scope="col" className={cx("w-17 pt-2 pb-1.5 text-center font-normal", d === today ? "rounded-t-md bg-marigold" : "text-soft")}>
                    <span className="block text-[0.8125rem]">{d === today ? "Today" : weekday(d)}</span><span className="block font-semibold text-ink">{dayNumber(d)}</span>
                  </th>
                ))}
                <th scope="col" className="w-46 pl-6 text-left text-[0.8125rem] font-normal text-soft">{monthName(week, today)} so far</th>
              </tr>
            </thead>
            <tbody className="block md:table-row-group">
              {people.map((p) => (
                <tr key={p.id} className="grid grid-cols-7 border-b border-line py-3 md:table-row md:py-0">
                  <th scope="row" className="col-span-7 pb-2 text-left font-normal md:py-3">
                    <span className="flex items-center gap-3">
                      <Avatar name={p.name} large />
                      <span className="min-w-0">
                        <span className="block font-semibold">{p.name}</span>
                        <DialogButton title={`${p.name}’s shift`} label={`${p.shift ? "Change" : "Set"} ${p.name}’s shift`} trigger={p.shift ? `${shiftLabel(p.shift)}, ${daysLabel(p.shift.days)}` : "Set a shift"}
                          className={cx("rounded-sm text-left text-[0.8125rem] underline decoration-edge underline-offset-4 hover:decoration-current", p.shift ? "text-soft" : "font-medium text-action")}>
                          <ShiftForm userId={p.id} name={p.name} shift={p.shift} />
                        </DialogButton>
                      </span>
                    </span>
                  </th>
                  {p.cells.map((c) => (
                    <td key={c.day} className={cx("text-center", c.day === today && "md:bg-today")}>
                      <span className={cx("mx-auto mb-1 block w-6 rounded-sm text-xs md:hidden", c.day === today ? "bg-marigold" : "text-muted")}>{weekday(c.day, "narrow")}</span>
                      {c.shift ? (
                        <DialogButton title={p.name} className="w-full rounded-md py-1.5 hover:bg-ink/5" trigger={<Mark cell={c} />}
                          label={`${p.name}, ${weekday(c.day, "long")}: ${stateLabel(c)}${c.minutes ? `, ${duration(c.minutes)}` : ""}${c.late ? `, ${duration(c.late)} late` : ""}`}>
                          <DayForm userId={p.id} name={p.name} cell={c} today={today} />
                        </DialogButton>
                      ) : <span role="img" aria-label={stateLabel(c)} title={c.holiday ?? undefined} className="block py-1.5"><Mark cell={c} /></span>}
                    </td>
                  ))}
                  <td className="col-span-7 pt-1 text-[0.8125rem] text-soft md:pt-0 md:pl-6"><span className="md:hidden">{monthName(week, today)} so far: </span>{monthTotals(p) || "Nothing yet"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Key />
          <p className="mt-3 max-w-xl text-[0.8125rem] text-muted">Choose a day to see the times, mark leave or correct it. When a shift ends, you and the whole team get a message with who worked a full or half day.</p>
        </>
      )}
      <Holidays list={holidays} today={today} owner />
    </div>
  );
}

function Key() {
  const shown = [["full", "Full day"], ["half", "Half day"], ["on", "Working, filling up"], ["absent", "Absent"], ["leave", "On leave"]] as const;
  return <ul aria-hidden="true" className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-[0.8125rem] text-soft">{shown.map(([state, label]) => <li key={state} className="flex items-center gap-2"><Dial cell={{ state, minutes: 1, full: 3, missing: false }} />{label}</li>)}</ul>;
}

function MyDays({ today, week, people, asked, holidays }: Props) {
  const me = people[0];
  if (!me) return null;
  return (
    <div className="max-w-3xl px-5 py-7 lg:px-9">
      <Header title="My attendance" today={today} week={week}>
        {me.shift ? <>Your shift is {shiftLabel(me.shift)}, {daysLabel(me.shift.days)}. A full day is {duration(me.shift.fullMinutes)} of work, and half of that is a half day.</> : "You don’t have a shift yet. You’ll get a message when one is set."}
      </Header>
      {me.shift && <div className="mt-5"><AskLeave today={today} /></div>}
      <ul className="mt-6 border-t border-line">
        {me.cells.map((c) => (
          <li key={c.day} className={cx("-mx-3 grid grid-cols-[1.5rem_1fr_auto] items-center gap-x-4 border-b border-line px-3 py-3", c.day === today && "bg-today")}>
            <span aria-hidden="true" className="flex justify-center"><Dial cell={c} /></span>
            <div className="min-w-0">
              <p className={cx(c.shift || c.holiday ? "font-semibold" : "text-muted")}>{c.day === today ? "Today" : `${weekday(c.day, "long")} ${dayNumber(c.day)}`}</p>
              {(c.times.length > 0 || c.changed) && <p className="text-[0.8125rem] text-soft">{c.times.join(", ")}{c.late > 0 && <span className="text-alert"> {duration(c.late)} late</span>}{c.changed && c.over && <span className="text-muted"> Corrected for you</span>}</p>}
            </div>
            <div className="text-right"><p className={cx(c.state === "absent" || (c.state === "due" && c.missing) ? "text-alert" : c.state === "off" && "text-muted")}>{stateLabel(c)}</p>{c.minutes > 0 && <p className="text-[0.8125rem] text-soft">{duration(c.minutes)}</p>}{c.over && c.state !== "leave" && daysBetween(c.day, today) <= BACK_DAYS && <AskTimes cell={c} today={today} />}</div>
          </li>
        ))}
      </ul>
      <p className="mt-5 text-soft">{monthName(week, today)} so far: {monthTotals(me) || "nothing yet"}.</p>
      <MyRequests list={asked} today={today} />
      <Holidays list={holidays} today={today} owner={false} />
    </div>
  );
}
