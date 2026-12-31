import { Check, X } from "lucide-react";
import { addHolidayAction, answerAction, askLeaveAction, askTimesAction, removeHolidayAction, setDayAction, setShiftAction, setTimesAction, takeBackAction } from "@/app/actions";
import { addDays, dayWithin, longDate, shortDate, weekday, type Day } from "@/lib/dates";
import { duration, RESULT_LABEL, shortTime, stateLabel, type DayResult, type Shift } from "@/lib/shifts";
import type { Cell } from "@/server/attendance";
import type { Asked } from "@/server/requests";
import { ActionForm, Cancel, Confirm, DialogButton, Submit } from "./forms";
import { cx, Field, field } from "./ui";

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
    ? [...(cell.over ? [["clocked", "Go by the clock"] as [string, string]] : []), ...(["full", "half", "short", "absent", "leave"] as DayResult[]).map((r) => [r, RESULT_LABEL[r]] as [string, string])]
    : [["clocked", "Working as usual"], ["leave", "On leave"]];
  const chosen = cell.decided ? cell.state : "clocked";
  return (
    <>
    <ActionForm action={setDayAction}>
      <p className="mb-4 text-soft">{weekday(cell.day, "long")}, {longDate(cell.day, today)}. {stateLabel(cell)}{cell.decided && cell.over ? ", set by you" : cell.changed && cell.over ? ", with corrected times" : ""}.</p>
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
    {cell.over && (
      <details className="mt-6 border-t border-line pt-4">
        <summary className="font-medium">Correct the clocked times</summary>
        <ActionForm action={setTimesAction} className="mt-4">
          <input type="hidden" name="userId" value={userId} /><input type="hidden" name="day" value={cell.day} />
          <Times cell={cell} />
          <div className="mt-5 flex justify-end"><Submit look="plain">Save times</Submit></div>
        </ActionForm>
      </details>
    )}
    </>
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

/** Times in and out, filled in with what was clocked, and room for one more. */
function Times({ cell }: { cell: Cell }) {
  const rows = [...cell.clocked, ...Array.from({ length: Math.max(1, 2 - cell.clocked.length) }, () => ["", ""] as [string, string])];
  return (
    <fieldset>
      <legend className="sr-only">Times in and out</legend>
      <div className="space-y-2">
        {rows.map(([start, end], i) => (
          <div key={i} className="flex items-center gap-3">
            <input name="in" type="time" defaultValue={start} aria-label={`In, ${i + 1}`} className={field} /><span className="text-muted">to</span>
            <input name="out" type="time" defaultValue={end} aria-label={`Out, ${i + 1}`} className={field} />
          </div>
        ))}
      </div>
      <p className="mt-2 text-[0.8125rem] text-muted">Leave a break out by using two rows. Empty rows are skipped.</p>
    </fieldset>
  );
}

/** A team member asks for the right times. The owner decides. */
export function AskTimes({ cell, today }: { cell: Cell; today: Day }) {
  return (
    <DialogButton title="Correct your times" trigger="Correct" label={`Correct your times for ${longDate(cell.day, today)}`} className="rounded-sm text-[0.8125rem] text-soft underline decoration-edge underline-offset-4 hover:decoration-current">
      <ActionForm action={askTimesAction} className="space-y-5">
        <p className="text-soft">{weekday(cell.day, "long")}, {longDate(cell.day, today)}. When were you working?</p>
        <input type="hidden" name="day" value={cell.day} />
        <Times cell={cell} />
        <Field label="What happened (optional)"><input name="reason" maxLength={300} placeholder="I forgot to clock in" className={field} /></Field>
        <div className="flex justify-end gap-2"><Cancel /><Submit busy="Sending">Ask for this</Submit></div>
      </ActionForm>
    </DialogButton>
  );
}

export function AskLeave({ today }: { today: Day }) {
  return (
    <DialogButton title="Ask for leave" trigger="Ask for leave" look="primary">
      <ActionForm action={askLeaveAction} className="space-y-5">
        <div className="grid grid-cols-2 gap-4">
          <Field label="First day"><input name="from" type="date" required defaultValue={today} className={field} /></Field>
          <Field label="Last day" hint="Empty for one day."><input name="to" type="date" className={field} /></Field>
        </div>
        <Field label="Reason (optional)"><textarea name="reason" rows={3} maxLength={300} className={field} /></Field>
        <div className="flex justify-end gap-2"><Cancel /><Submit busy="Sending">Ask for leave</Submit></div>
      </ActionForm>
    </DialogButton>
  );
}

const what = (r: Asked, today: Day) => r.kind === "leave"
  ? `Leave, ${r.fromDay === r.toDay ? shortDate(r.fromDay, today) : `${shortDate(r.fromDay, today)} to ${shortDate(r.toDay, today)}`}`
  : `Times for ${dayWithin(r.fromDay, today)}: ${r.times!.map(([a, b]) => `${shortTime(a)} to ${shortTime(b)}`).join(", ")}`;

/** What the team is waiting to hear, for the owner. */
export function ToAnswer({ list, today }: { list: Asked[]; today: Day }) {
  if (!list.length) return null;
  return (
    <section aria-labelledby="asked" className="mt-6 rounded-xl bg-today px-5 py-4">
      <h2 id="asked" className="text-base">Waiting for your answer</h2>
      <ul className="divide-y divide-edge/50">
        {list.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3">
            <div className="min-w-0 flex-1 basis-60"><p><span className="font-semibold">{r.name}</span> {r.kind === "leave" ? "asks for" : "corrects the"} {what(r, today).replace(/^./, (c) => c.toLowerCase())}</p>{r.reason && <p className="break-words text-soft">{r.reason}</p>}</div>
            <div className="flex gap-2">
              <DialogButton title={`Decline ${r.name}’s request?`} trigger="Decline" look="quiet" label={`Decline: ${r.name}, ${what(r, today)}`}>
                <ActionForm action={answerAction} className="space-y-5">
                  <input type="hidden" name="id" value={r.id} />
                  <Field label="Say why (optional)"><input name="words" maxLength={300} className={field} /></Field>
                  <div className="flex justify-end gap-2"><Cancel /><Submit look="danger">Decline</Submit></div>
                </ActionForm>
              </DialogButton>
              <ActionForm action={answerAction}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="yes" value="yes" /><Submit label={`Approve: ${r.name}, ${what(r, today)}`}>Approve</Submit></ActionForm>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

const ANSWERED = { waiting: "Waiting for an answer", approved: "Approved", declined: "Declined" };
/** A team member's own requests. */
export function MyRequests({ list, today }: { list: Asked[]; today: Day }) {
  if (!list.length) return null;
  return (
    <section aria-labelledby="mine" className="mt-9">
      <h2 id="mine" className="mb-2 text-base">What you asked for</h2>
      <ul className="border-t border-line">
        {list.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-6 border-b border-line py-3">
            <div className="min-w-0"><p>{what(r, today)}</p><p className={cx("text-[0.8125rem] break-words", r.status === "declined" ? "text-alert" : "text-soft")}>{ANSWERED[r.status]}{r.answer && `: ${r.answer}`}</p></div>
            {r.status === "waiting" && <Confirm trigger="Take back" label={`Take back: ${what(r, today)}`} title="Take this back?" message={`${what(r, today)}. Nothing changes, and you can ask again.`} confirm="Take back" action={takeBackAction} values={{ id: r.id }} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Holidays({ list, today, owner }: { list: { day: Day; name: string }[]; today: Day; owner: boolean }) {
  if (!list.length && !owner) return null;
  return (
    <section aria-labelledby="holidays" className="mt-11 max-w-xl">
      <div className="flex items-center justify-between gap-4">
        <h2 id="holidays" className="text-base">Holidays</h2>
        {owner && (
          <DialogButton title="Add a holiday" trigger="Add a holiday">
            <ActionForm action={addHolidayAction} className="space-y-5">
              <Field label="Day"><input name="day" type="date" required className={field} /></Field>
              <Field label="Name"><input name="name" required maxLength={60} placeholder="Republic Day" className={field} /></Field>
              <p className="text-[0.8125rem] text-muted">Nobody has a shift that day, so nobody is marked absent. The team gets a message.</p>
              <div className="flex justify-end gap-2"><Cancel /><Submit>Add holiday</Submit></div>
            </ActionForm>
          </DialogButton>
        )}
      </div>
      {list.length ? (
        <ul className="mt-2 border-t border-line">
          {list.map((h) => (
            <li key={h.day} className="flex min-h-12 items-center justify-between gap-6 border-b border-line py-1.5">
              <p className="min-w-0 break-words"><span className="font-medium">{h.name}</span> <span className="ml-1 text-soft">{weekday(h.day)} {longDate(h.day, today)}</span></p>
              {owner && <Confirm trigger="Remove" label={`Remove ${h.name}`} title={`Remove ${h.name}?`} message="Shifts go on as usual that day. The team isn’t told, so let them know." confirm="Remove" action={removeHolidayAction} values={{ day: h.day }} />}
            </li>
          ))}
        </ul>
      ) : <p className="mt-1 text-soft">None planned.</p>}
    </section>
  );
}
