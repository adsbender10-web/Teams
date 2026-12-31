import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { saveReportSettingsAction, writeReportAction } from "@/app/actions";
import { ActionForm, Cancel, CopyButton, DialogButton, Submit } from "@/components/forms";
import { Avatar, button, Empty, Field, field } from "@/components/ui";
import { addDays, clock, dayIn, dayLabel, daysBetween, momentWithin, type Day } from "@/lib/dates";
import { asText, didSomething, summary, type PersonReport, type WorkItem } from "@/lib/reports";
import { shortTime } from "@/lib/shifts";
import type { Viewer } from "@/server/accounts";
import { canWrite, myReport, reportSettings, summarySent, teamReport } from "@/server/reports";
import { requireTeam } from "@/server/session";

export const metadata: Metadata = { title: "Daily report" };

export default async function DailyReport({ searchParams }: { searchParams: Promise<{ day?: string | string[] }> }) {
  const viewer = await requireTeam();
  const today = dayIn(viewer.timezone);
  const asked = (await searchParams).day;
  const ok = typeof asked === "string" && /^\d{4}-\d{2}-\d{2}$/.test(asked) && !Number.isNaN(Date.parse(asked)) && asked <= today && daysBetween(asked, today) < 1000;
  const day = ok ? asked : today;
  return viewer.role === "owner" ? <TeamDay viewer={viewer} day={day} today={today} /> : <MyDay viewer={viewer} day={day} today={today} />;
}

type Props = { viewer: Viewer; day: Day; today: Day };

function Header({ title, day, today, children }: { title: string; day: Day; today: Day; children?: React.ReactNode }) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-[2rem] sm:text-[2.5rem]">{title} <span className="whitespace-nowrap text-muted max-sm:mt-1 max-sm:block max-sm:text-xl sm:ml-1">{dayLabel(day)}</span></h1>
        {children && <div className="mt-1.5 text-soft">{children}</div>}
      </div>
      <nav aria-label="Choose a day" className="flex gap-1">
        <Link href={`/reports?day=${addDays(day, -1)}`} aria-label="Day before" className={button("plain", "px-2.5")}><ChevronLeft /></Link>
        {day < today && <Link href="/reports" className={button()}>Today</Link>}
        {day < today && <Link href={`/reports?day=${addDays(day, 1)}`} aria-label="Day after" className={button("plain", "px-2.5")}><ChevronRight /></Link>}
      </nav>
    </header>
  );
}

async function TeamDay({ viewer, day, today }: Props) {
  const [report, settings, sent] = await Promise.all([teamReport(viewer, day), reportSettings(viewer), summarySent(viewer, day)]);
  const { people, away } = report;
  return (
    <div className="max-w-4xl px-5 py-7 lg:px-9">
      <Header title="Daily report" day={day} today={today}>{people.length > 0 && summary(report)}</Header>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-y border-line py-3">
        <p className="min-w-0 flex-1 basis-60 text-soft">{!settings.on ? "The summary is switched off." : day === today && !sent ? `You get this as a message at ${shortTime(settings.at)}.` : `The summary comes every day at ${shortTime(settings.at)}.`}</p>
        <div className="flex flex-wrap gap-1">
          {people.length > 0 && <CopyButton text={asText(report)}>Copy as text</CopyButton>}
          <DialogButton title="Daily summary" trigger="Change" label="Change the daily summary" look="quiet">
            <ActionForm action={saveReportSettingsAction} className="space-y-5">
              <label className="flex min-h-9 items-center gap-2.5"><input type="checkbox" name="on" value="yes" defaultChecked={settings.on} className="size-4 accent-action" />Send me a summary every day</label>
              <Field label="At" hint="Your team is reminded to write theirs shortly before, or before their shift ends. Nothing is sent on days nobody works."><input name="at" type="time" required defaultValue={settings.at} className={`${field} max-w-36`} /></Field>
              <p className="text-[0.8125rem] text-muted">It goes to your inbox, by email, and to every phone and computer where you switched on notifications in Settings.</p>
              <div className="flex justify-end gap-2"><Cancel /><Submit busy="Saving">Save</Submit></div>
            </ActionForm>
          </DialogButton>
        </div>
      </div>
      {people.length ? (
        <ul>
          {people.map((p) => (
            <li key={p.id} className="border-b border-line py-6">
              <div className="flex items-center gap-3">
                <Avatar name={p.name} large />
                <div className="min-w-0"><h2 className="text-base">{p.name}</h2><p className="text-[0.8125rem] text-soft">{[p.status, p.sentAt ? `Wrote ${momentWithin(p.sentAt, viewer.timezone, today)}` : "No report yet"].filter(Boolean).join(". ")}</p></div>
              </div>
              <div className="mt-3 sm:pl-12"><Words person={p} /><Did person={p} linked /></div>
            </li>
          ))}
        </ul>
      ) : <Empty title={day === today ? "Nothing yet today" : "Nobody worked this day"}>{day === today && "What your team finishes shows up here by itself, with whatever they add to it."}</Empty>}
      {away && <p className="mt-5 text-soft">{away}</p>}
    </div>
  );
}

function Words({ person: p }: { person: PersonReport }) {
  if (!p.note && !p.stuck && !p.next) return null;
  return (
    <div className="mb-4 max-w-2xl space-y-2">
      {p.note && <p className="break-words whitespace-pre-wrap">{p.note}</p>}
      {p.stuck && <p className="break-words whitespace-pre-wrap"><span className="font-semibold text-alert">Stuck:</span> {p.stuck}</p>}
      {p.next && <p className="break-words whitespace-pre-wrap"><span className="font-semibold">Next:</span> {p.next}</p>}
    </div>
  );
}

const hrefOf = (it: WorkItem) => `/w/${it.workspaceId}/${it.section === "tasks" && it.taskId ? `tasks?task=${it.taskId}` : it.section}`;

function Did({ person: { work }, linked }: { person: PersonReport; linked?: boolean }) {
  const groups = ([["Finished", work.done], ["In progress", work.doing], ["Also", work.also]] as const).filter(([, items]) => items.length);
  if (!groups.length) return <p className="text-muted">No tasks, files or comments.</p>;
  return (
    <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-[repeat(auto-fit,minmax(13rem,1fr))]">
      {groups.map(([label, items]) => (
        <div key={label} className="min-w-0">
          <dt className="mb-1 text-[0.8125rem] text-muted">{label}</dt>
          {items.map((it, i) => (
            <dd key={i} className="mb-1.5 break-words">{linked ? <Link href={hrefOf(it)} prefetch={false} className="rounded-sm underline-offset-4 hover:underline">{it.title}</Link> : it.title}<span className="block text-[0.8125rem] text-muted">{it.client}</span></dd>
          ))}
        </div>
      ))}
    </dl>
  );
}

async function MyDay({ viewer, day, today }: Props) {
  const me = await myReport(viewer, day);
  const open = canWrite(day, today);
  return (
    <div className="max-w-3xl px-5 py-7 lg:px-9">
      <Header title="My report" day={day} today={today}>{me.status}</Header>
      <section aria-labelledby="did" className="mt-6">
        <h2 id="did" className="mb-3 text-base">What you did</h2>
        <Did person={me} linked />
        {open && <p className="mt-3 text-[0.8125rem] text-muted">This fills itself in from your tasks, files and comments. {didSomething(me.work) ? "" : "Finish a task and it shows here."}</p>}
      </section>
      <section aria-labelledby="words" className="mt-9 border-t border-line pt-6">
        <h2 id="words" className="mb-4 text-base">In your own words</h2>
        {open ? (
          <ActionForm key={day} action={writeReportAction} className="space-y-5">
            <input type="hidden" name="day" value={day} />
            <Field label="How did it go?"><textarea name="note" rows={4} maxLength={2000} defaultValue={me.note ?? ""} className={field} /></Field>
            <Field label="Stuck on anything?" hint="This is what gets noticed first."><textarea name="stuck" rows={2} maxLength={1000} defaultValue={me.stuck ?? ""} className={field} /></Field>
            <Field label="What’s next?"><textarea name="next" rows={2} maxLength={1000} defaultValue={me.next ?? ""} className={field} /></Field>
            <div className="flex flex-wrap items-center gap-4">
              <Submit busy="Saving">{me.sentAt ? "Save changes" : "Send report"}</Submit>
              <p role="status" className="text-soft">{me.sentAt && `Sent ${dayIn(viewer.timezone, me.sentAt) === today ? `at ${clock(me.sentAt, viewer.timezone)}` : momentWithin(me.sentAt, viewer.timezone, today)}. You can still change it.`}</p>
            </div>
          </ActionForm>
        ) : me.note || me.stuck || me.next ? <Words person={me} /> : <p className="text-soft">You didn’t write anything this day.</p>}
      </section>
    </div>
  );
}
