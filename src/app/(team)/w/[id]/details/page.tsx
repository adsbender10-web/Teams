import { Plus, Video } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { addRequirementAction, archiveWorkspaceAction, setCallAction, setWaitingAction, updateDetailsAction } from "@/app/actions";
import { ActionForm, Cancel, Confirm, CopyButton, DialogButton, Submit } from "@/components/forms";
import { Timeline } from "@/components/timeline";
import { button, Empty, Field, field } from "@/components/ui";
import { clock, dayIn, longDate, shortDate, toLocal } from "@/lib/dates";
import { listRequirements } from "@/server/requirements";
import { requireSection, requireTeam } from "@/server/session";
import { timeline, upcomingCall } from "@/server/workspaces";

export const metadata: Metadata = { title: "Details" };

export default async function Details({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const viewer = await requireTeam();
  const { workspace: w, can } = await requireSection(viewer, id, "details");
  const [requirements, steps] = await Promise.all([listRequirements(viewer, id), timeline(viewer, w)]);
  const owner = viewer.role === "owner";
  const today = dayIn(viewer.timezone);
  const call = upcomingCall(w);
  const day = (value: string | null) => value && longDate(value, today);
  const facts: [string, string | null][] = [
    ["What they do", w.about], ["Based in", w.location], ["Main contact", w.contactName], ["Email", w.contactEmail],
    ["Phone", w.contactPhone], ["Started", day(w.startedOn)], ["Launch", day(w.launchOn)], ["Notes", w.notes],
  ];
  return (
    <div className="min-h-0 flex-1 xl:grid xl:grid-rows-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="px-5 py-7 lg:px-9 xl:relative xl:overflow-y-auto">
        <h2 className="text-lg">Where the project stands</h2>
        <p className="mb-5 text-soft">{owner ? `${w.name} sees this on their own page. Change it at the top whenever the work moves on.` : `${w.name} sees this on their own page.`}</p>
        <Timeline steps={steps} />

        {(owner || w.waitingFor) && (
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-y border-line py-3">
            <p>{w.waitingFor ? <><span className="font-medium text-alert">Waiting on {w.name}</span> for {w.waitingFor}{w.waitingSince && <span className="text-muted">, since {longDate(w.waitingSince, today)}</span>}</> : <span className="text-soft">Not waiting on {w.name} for anything.</span>}</p>
            {owner && (w.waitingFor ? (
              <ActionForm action={setWaitingAction}><input type="hidden" name="workspaceId" value={id} /><input type="hidden" name="waitingFor" value="" /><Submit look="plain">I have it now</Submit></ActionForm>
            ) : (
              <DialogButton title={`What do you need from ${w.name}?`} trigger="Ask for something">
                <ActionForm action={setWaitingAction} className="space-y-5">
                  <input type="hidden" name="workspaceId" value={id} />
                  <Field label="What you’re waiting for" hint={`${w.name} sees this on their page.`}><input name="waitingFor" required maxLength={80} className={field} /></Field>
                  <div className="flex justify-end gap-2"><Cancel /><Submit>Show it to them</Submit></div>
                </ActionForm>
              </DialogButton>
            ))}
          </div>
        )}

        <div className="mt-8 mb-1 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg">What {w.name} asked for</h2>
          {owner && (
            <DialogButton title="Add a requirement" trigger={<><Plus />Add a requirement</>}>
              <ActionForm action={addRequirementAction} className="space-y-5">
                <input type="hidden" name="workspaceId" value={id} />
                <Field label="What they asked for" hint={`Use this for things agreed on a call. ${w.name} sees it too.`}><textarea name="body" required rows={4} maxLength={4000} className={field} /></Field>
                <div className="flex justify-end gap-2"><Cancel /><Submit>Add requirement</Submit></div>
              </ActionForm>
            </DialogButton>
          )}
        </div>
        {!requirements.length && <Empty title="Nothing yet">Whatever {w.name} writes on their page appears here{owner && ", ready to turn into tasks"}.</Empty>}
        <ul>
          {requirements.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-line py-3">
              <div className="min-w-0 flex-1 basis-72"><p className="break-words whitespace-pre-wrap">{r.body}</p><p className="text-[0.8125rem] text-muted">{r.by}, {longDate(dayIn(viewer.timezone, r.createdAt), today)}</p></div>
              {r.planned ? <span className="flex items-center gap-2 text-soft">{r.progress ?? "Planned"}{owner && <Link href={`/w/${id}/tasks?new=${r.id}`} aria-label={`Add another task for: ${r.body.slice(0, 60)}`} className={button("quiet")}><Plus />Task</Link>}</span>
                : owner && can.tasks ? <Link href={`/w/${id}/tasks?new=${r.id}`} className={button("primary")}>Turn into tasks</Link> : <span className="text-muted">Not planned yet</span>}
            </li>
          ))}
        </ul>
      </div>

      <aside className="mx-2 mb-2 rounded-[1.125rem] bg-panel xl:ml-0 xl:relative xl:overflow-y-auto px-5 py-7 lg:px-9 xl:px-6">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg">About {w.name}</h2>
          {owner && (
            <DialogButton look="quiet" title={`About ${w.name}`} trigger="Edit">
              <ActionForm action={updateDetailsAction} className="space-y-5">
                <input type="hidden" name="workspaceId" value={id} />
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Client’s name"><input name="name" required maxLength={80} defaultValue={w.name} className={field} /></Field>
                  <Field label="What you’re building"><input name="project" required maxLength={80} defaultValue={w.project} className={field} /></Field>
                  <Field label="What they do"><input name="about" maxLength={200} defaultValue={w.about ?? ""} className={field} /></Field>
                  <Field label="Based in"><input name="location" maxLength={200} defaultValue={w.location ?? ""} className={field} /></Field>
                  <Field label="Main contact"><input name="contactName" maxLength={200} defaultValue={w.contactName ?? ""} className={field} /></Field>
                  <Field label="Phone"><input name="contactPhone" type="tel" maxLength={40} defaultValue={w.contactPhone ?? ""} className={field} /></Field>
                  <Field label="Started"><input name="startedOn" type="date" defaultValue={w.startedOn ?? ""} className={field} /></Field>
                  <Field label="Launch"><input name="launchOn" type="date" defaultValue={w.launchOn ?? ""} className={field} /></Field>
                </div>
                <Field label="Contact email" hint="For your reference. It doesn’t change how they sign in."><input name="contactEmail" type="email" defaultValue={w.contactEmail ?? ""} className={field} /></Field>
                <Field label="Notes for the team" hint={`${w.name} can’t see these.`}><textarea name="notes" rows={3} maxLength={4000} defaultValue={w.notes ?? ""} className={field} /></Field>
                <div className="flex justify-end gap-2"><Cancel /><Submit>Save</Submit></div>
              </ActionForm>
            </DialogButton>
          )}
        </div>
        <dl className="space-y-3.5">
          {facts.map(([label, value]) => <div key={label}><dt className="text-[0.8125rem] text-muted">{label}</dt><dd className={value ? "break-words whitespace-pre-wrap" : "text-muted"}>{value ?? "Not added yet"}</dd></div>)}
        </dl>
        <div className="mt-6 border-t border-edge pt-5">
          <h2 className="text-lg">Calls</h2>
          <p className="mt-1 mb-3 text-soft">{call ? `Next one is ${shortDate(dayIn(viewer.timezone, call.at), today).replace(/^T(oday|omorrow)/, "t$1")} at ${clock(call.at, viewer.timezone)}, on Google Meet.` : w.meetUrl ? "No call planned. The link works any time." : "Add a Google Meet link so everyone joins from here."}</p>
          <div className="flex flex-wrap gap-2">
            {w.meetUrl && <><a href={w.meetUrl} target="_blank" rel="noreferrer" className={button()}><Video />Join call</a><CopyButton text={w.meetUrl} look="quiet">Copy link</CopyButton></>}
            {owner && (
              <DialogButton look={w.meetUrl ? "quiet" : "plain"} title="Google Meet call" trigger={w.meetUrl ? "Change" : "Add a call"}>
                <ActionForm action={setCallAction} className="space-y-5">
                  <input type="hidden" name="workspaceId" value={id} />
                  <Field label="Google Meet link" hint="Create it in Google Meet or Calendar, then paste it here."><input name="meetUrl" defaultValue={w.meetUrl ?? ""} placeholder="meet.google.com/" className={field} /></Field>
                  <Field label="Next call" hint={`In your time zone, ${viewer.timezone.replace("_", " ")}. You can leave it empty.`}><input name="nextCall" type="datetime-local" defaultValue={w.nextCallAt ? toLocal(w.nextCallAt, viewer.timezone) : ""} className={field} /></Field>
                  <div className="flex justify-end gap-2"><Cancel /><Submit>Save call</Submit></div>
                </ActionForm>
              </DialogButton>
            )}
          </div>
        </div>
        {owner && <div className="mt-6 -ml-3 border-t border-edge pt-3"><Confirm trigger="Close this workspace" title={`Close ${w.name}?`} message={`It disappears for you, the team and ${w.name}. Nothing is deleted, and you can bring it back from your settings.`} confirm="Close workspace" action={archiveWorkspaceAction} values={{ workspaceId: id }} /></div>}
      </aside>
    </div>
  );
}
