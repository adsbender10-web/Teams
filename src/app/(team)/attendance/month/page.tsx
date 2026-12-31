import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Tabs } from "@/components/tabs";
import { Avatar, button, Empty } from "@/components/ui";
import { addMonths, dayIn, longDate, monthLabel } from "@/lib/dates";
import { duration, type DayResult } from "@/lib/shifts";
import { attendanceMonth } from "@/server/attendance";
import { requireOwner } from "@/server/session";

export const metadata: Metadata = { title: "Attendance by month" };

const COLUMNS: [DayResult, string][] = [["full", "Full days"], ["half", "Half days"], ["short", "Under half"], ["absent", "Absent"], ["leave", "Leave"]];

export default async function Month({ searchParams }: { searchParams: Promise<{ month?: string | string[] }> }) {
  const viewer = await requireOwner();
  const today = dayIn(viewer.timezone);
  const asked = (await searchParams).month;
  const month = typeof asked === "string" && /^20\d\d-(0[1-9]|1[0-2])$/.test(asked) ? asked : today.slice(0, 7);
  const { people, holidays } = await attendanceMonth(viewer, month);
  const any = people.some((p) => p.days.length);
  return (
    <div className="px-5 py-7 lg:px-9">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <h1 className="text-[2rem] sm:text-[2.5rem]">Attendance <span className="whitespace-nowrap text-muted max-sm:mt-1 max-sm:block max-sm:text-xl sm:ml-1">{monthLabel(month)}</span></h1>
        <div className="flex flex-wrap gap-1">
          {any && <a href={`/attendance/month/csv?month=${month}`} className={button("plain", "mr-2")}><Download />Download for Excel</a>}
          <nav aria-label="Choose a month" className="flex gap-1">
            <Link href={`/attendance/month?month=${addMonths(month, -1)}`} aria-label="Month before" className={button("plain", "px-2.5")}><ChevronLeft /></Link>
            <Link href={`/attendance/month?month=${addMonths(month, 1)}`} aria-label="Month after" className={button("plain", "px-2.5")}><ChevronRight /></Link>
          </nav>
        </div>
      </header>
      <div className="mt-5"><Tabs label="Attendance" items={[{ href: "/attendance", label: "Week" }, { href: "/attendance/month", label: "Month" }]} /></div>
      {!any ? <Empty title="Nothing recorded this month">Days show here once a shift has ended.</Empty> : (
        <table className="mt-4 block w-full md:table">
          <caption className="sr-only">Days and hours in {monthLabel(month)}, by person</caption>
          <thead className="hidden md:table-header-group">
            <tr className="border-b border-edge text-right text-[0.8125rem] text-soft">
              <th scope="col" className="py-2 text-left font-normal">Person</th>
              {COLUMNS.map(([key, label]) => <th key={key} scope="col" className="px-2 py-2 font-normal">{label}</th>)}
              <th scope="col" className="px-2 py-2 font-normal">Times late</th><th scope="col" className="py-2 pl-2 font-normal">Hours worked</th>
            </tr>
          </thead>
          <tbody className="block md:table-row-group">
            {people.map((p) => (
              <tr key={p.id} className="grid grid-cols-3 gap-y-2 border-b border-line py-4 tabular-nums md:table-row md:text-right">
                <th scope="row" className="col-span-3 text-left font-semibold md:py-3"><span className="flex items-center gap-3"><Avatar name={p.name} large />{p.name}</span></th>
                {COLUMNS.map(([key, label]) => <Figure key={key} label={label} value={p.results[key] || ""} />)}
                <Figure label="Times late" value={p.late || ""} />
                <td className="col-span-3 md:py-3 md:pl-2"><span className="text-[0.8125rem] text-muted md:hidden">Hours worked: </span><span className="font-medium">{duration(p.minutes)}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {holidays.length > 0 && <p className="mt-4 text-soft">Holidays: {holidays.map((h) => `${h.name}, ${longDate(h.day, today)}`).join("; ")}.</p>}
    </div>
  );
}

const Figure = ({ label, value }: { label: string; value: number | "" }) => (
  <td className="md:px-2 md:py-3"><span className="block text-[0.8125rem] text-muted md:hidden">{label}</span>{value || <span className="text-muted">0</span>}</td>
);
