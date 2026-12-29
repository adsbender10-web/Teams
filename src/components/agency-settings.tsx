import { renameAgencyAction, reopenWorkspaceAction } from "@/app/actions";
import { dayIn, momentWithin } from "@/lib/dates";
import { count, fileSize } from "@/lib/labels";
import type { Viewer } from "@/server/accounts";
import { KEEP_DAYS, lastBackup } from "@/server/backup";
import { recentProblems } from "@/server/problems";
import { listClosed } from "@/server/workspaces";
import { ActionForm, Cancel, Confirm, DialogButton, Submit } from "./forms";
import { Dot, Field, field } from "./ui";

const LATE = 2 * 86_400_000;

/** For the owner: the agency's name, clients that were closed, and whether the app itself is well. */
export async function AgencySettings({ viewer }: { viewer: Viewer }) {
  const [closed, backup, problems] = await Promise.all([listClosed(viewer), lastBackup(viewer), recentProblems(viewer)]);
  const now = new Date();
  const when = (at: Date) => momentWithin(at, viewer.timezone, dayIn(viewer.timezone, now));
  const late = !backup || now.getTime() - backup.at.getTime() > LATE;
  return (
    <>
      <section aria-labelledby="agency" className="mt-11">
        <h2 id="agency" className="text-lg">Your agency</h2>
        <div className="mt-2 flex items-center justify-between gap-6 border-y border-line py-4">
          <div className="min-w-0"><p className="font-semibold">Name</p><p className="break-words text-soft">{viewer.orgName}</p><p className="text-[0.8125rem] text-muted">Clients see it in the app and in emails. Invoices use the name in your billing details.</p></div>
          <DialogButton title="Change the agency’s name" trigger="Change" label="Change the agency’s name">
            <ActionForm action={renameAgencyAction} className="space-y-5">
              <Field label="Agency name"><input name="name" required maxLength={80} defaultValue={viewer.orgName} className={field} /></Field>
              <div className="flex justify-end gap-2"><Cancel /><Submit busy="Saving">Save name</Submit></div>
            </ActionForm>
          </DialogButton>
        </div>
      </section>

      <section aria-labelledby="closed" className="mt-11">
        <h2 id="closed" className="text-lg">Closed clients and leads</h2>
        {closed.length ? (
          <ul className="mt-2 border-t border-line">
            {closed.map((w) => (
              <li key={w.id} className="flex items-center justify-between gap-6 border-b border-line py-3">
                <div className="min-w-0"><p className="flex items-center gap-2 font-semibold"><Dot colour={w.colour} /><span className="break-words">{w.name}</span></p><p className="text-soft">{w.project}. {w.lead ? "Lead, closed" : "Closed"} {when(w.archivedAt!)}.</p></div>
                <Confirm trigger="Bring back" label={`Bring ${w.name} back`} look="plain" confirmLook="primary" title={`Bring ${w.name} back?`} message={w.lead ? "They’re on your list of leads again, and can sign in to see what you sent them." : `It opens again for you, ${w.name} and the team members who were on it, with everything as it was.`} confirm="Bring back" action={reopenWorkspaceAction} values={{ workspaceId: w.id }} />
              </li>
            ))}
          </ul>
        ) : <p className="mt-1 text-soft">None. When you close a client, you can bring them back from here.</p>}
      </section>

      <section aria-labelledby="health" className="mt-11">
        <h2 id="health" className="text-lg">How the app is doing</h2>
        <p className={late ? "mt-1 text-alert" : "mt-1 text-soft"}>
          {backup ? `Last backup ${when(backup.at)}, ${fileSize(backup.size)}. ` : "No backup has been made yet. "}
          {late ? "There should be one every day, so tell whoever looks after the app." : `One is made every day and kept for ${KEEP_DAYS} days. Files aren’t in it.`}
        </p>
        {problems.length > 0 ? (
          <>
            <h3 className="mt-5">Errors in the last 30 days</h3>
            <p className="text-soft">Show these to whoever looks after the app.</p>
            <ul className="mt-1">{problems.map((p) => <li key={p.id} className="border-b border-line py-2.5"><span className="font-medium break-all">{p.place}</span><span className="block break-words text-soft">{p.what}</span><span className="block text-[0.8125rem] text-muted">{count(p.count, "time")}, last {when(p.lastAt)}</span></li>)}</ul>
          </>
        ) : <p className="mt-1 text-soft">No errors in the last 30 days.</p>}
      </section>
    </>
  );
}
