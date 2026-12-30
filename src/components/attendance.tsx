import { Check, X } from "lucide-react";
import { setDayAction, setShiftAction } from "@/app/actions";
import { addDays, longDate, weekday, type Day } from "@/lib/dates";
import { duration, RESULT_LABEL, type DayResult, type Shift } from "@/lib/shifts";
import type { Cell } from "@/server/attendance";
import { ActionForm, Cancel, Submit } from "./forms";
import { cx, Field, field } from "./ui";

export const stateLabel = (c: Cell) =>
  c.state === "on" ? "Working now" : c.state === "out" ? "Clocked out for now" : c.state === "due" ? (c.missing ? "Not in yet" : "Not started") : c.state === "off" ? "No shift" : RESULT_LABEL[c.state];

/** A small dial that fills up with the share of a full day worked. */
export function Dial({ cell }: { cell: Pick<Cell, "state" | "minutes" | "full" | "missing"> }) {
  const { state } = cell;
  if (state === "off") return <span className="size-1.5 rounded-full bg-edge" />;
  if (state === "due") return <span className={cx("size-6 rounded-full border-[1.5px] border-dashed", cell.missing ? "border-alert" : "border-muted")} />;
  if (state === "leave") return <span className="flex size-6 items-center justify-center rounded-full bg-badge"><span className="h-0.5 w-2.5 rounded-full bg-soft" /></span>;
  if (state === "absent") return <span className="flex size-6 items-center justify-center rounded-full border-[1.5px] border-alert text-alert"><X className="size-3.5" strokeWidth={2.5} /></span>;
  if (state === "full") return <span className="flex size-6 items-center justify-center rounded-full bg-switch text-white"><Check className="size-3.5" strokeWidth={3} /></span>;
  const share = state === "half" ? 50 : Math.min(100, Math.round((cell.minutes / Math.max(cell.full, 1)) * 100));
  return <span className="size-6 rounded-full border-[1.5px] border-action p-0.5"><span className="block size-full rounded-full" style={{ background: `conic-gradient(var(--color-action) ${share}%, transparent 0)` }} /></span>;
}

export function DayFacts({ cell }: { cell: Cell }) {
  const rows = [
    ["Shift", cell.shift ?? "None"],
    ["Clocked in", cell.times.length ? cell.times.join(", ") : "Never"],
    ["Worked", `${duration(cell.minutes)}${cell.full ? ` of ${duration(cell.full)}` : ""}`],
    ...(cell.late ? [["Late by", duration(cell.late)]] : []),
  ];
  return <dl className="grid grid-cols-[6.5rem_1fr] gap-y-1.5">{rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd>{v}</dd></div>)}</dl>;
}

/** What the owner sees after choosing a day. */
export function DayForm({ userId, name, cell, today }: { userId: string; name: string; cell: Cell; today: Day }) {
  const choices: [string, string][] = cell.over || cell.state === "off"
    ? [...(cell.over ? [["clocked", "Go by the clock"] as [string, string]] : []), ...(["full", "half", "absent", "leave"] as DayResult[]).map((r) => [r, RESULT_LABEL[r]] as [string, string])]
    : [["clocked", "Working as usual"], ["leave", "On leave"]];
  const chosen = cell.changed ? cell.state : "clocked";
  return (
    <ActionForm action={setDayAction}>
      <p className="mb-4 text-soft">{weekday(cell.day, "long")}, {longDate(cell.day, today)}. {stateLabel(cell)}{cell.changed && cell.over ? ", set by you" : ""}.</p>
      <DayFacts cell={cell} />
      <input type="hidden" name="userId" value={userId} /><input type="hidden" name="day" value={cell.day} />
      <fieldset className="mt-6">
        <legend className="mb-1.5 font-medium">Count this day as</legend>
        {choices.map(([value, label]) => (
          <label key={value} className="flex min-h-9 items-center gap-2.5"><input type="radio" name="result" value={value} defaultChecked={value === chosen} required className="size-4 accent-action" />{label}</label>
        ))}
      </fieldset>
      <p className="mt-2 text-[0.8125rem] text-muted">{name} gets a message when you change it.</p>
      <div className="mt-6 flex justify-end gap-2"><Cancel /><Submit>Save day</Submit></div>
    </ActionForm>
  );
}

export function ShiftForm({ userId, name, shift }: { userId: string; name: string; shift: Shift | null }) {
  const days = shift?.days ?? [1, 2, 3, 4, 5];
  return (
    <ActionForm action={setShiftAction} className="space-y-5">
      <input type="hidden" name="userId" value={userId} />
      <div className="grid grid-cols-2 gap-4">
        <Field label="Starts"><input name="startsAt" type="time" required defaultValue={shift?.startsAt ?? "10:00"} className={field} /></Field>
        <Field label="Ends"><input name="endsAt" type="time" required defaultValue={shift?.endsAt ?? "19:00"} className={field} /></Field>
      </div>
      <fieldset>
        <legend className="mb-1.5 font-medium">Working days</legend>
        <div className="grid grid-cols-7 gap-1">
          {[1, 2, 3, 4, 5, 6, 7].map((d) => (
            <label key={d} className="flex min-h-10 items-center justify-center rounded-md border border-edge text-[0.8125rem] font-medium text-soft has-checked:border-action has-checked:bg-action has-checked:text-on-action has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-action">
              <input type="checkbox" name="days" value={d} defaultChecked={days.includes(d)} className="sr-only" />{weekday(addDays("2024-01-01", d - 1))}
            </label>
          ))}
        </div>
      </fieldset>
      <Field label="Hours for a full day" hint="Half of this counts as a half day. Time spent clocked out, such as lunch, isn’t counted.">
        <input name="fullHours" type="number" required min={0.5} max={24} step="any" defaultValue={shift ? Math.round(shift.fullMinutes / 0.6) / 100 : 8} className={cx(field, "max-w-28")} />
      </Field>
      <p className="text-[0.8125rem] text-muted">{name} gets a message with these times. Days already recorded stay as they are.</p>
      <div className="flex flex-wrap justify-end gap-2">
        {shift && <button type="submit" name="remove" value="yes" className="mr-auto rounded-md px-1 font-medium text-alert underline-offset-4 hover:underline">Remove shift</button>}
        <Cancel /><Submit>Save shift</Submit>
      </div>
    </ActionForm>
  );
}
