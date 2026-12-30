import { removeLogoAction, renameAgencyAction, reopenWorkspaceAction, saveLogoAction, setPausedAction } from "@/app/actions";
import { dayIn, momentWithin } from "@/lib/dates";
import { appUrl } from "@/lib/hosted";
import { count, fileSize } from "@/lib/labels";
import type { Viewer } from "@/server/accounts";
import { KEEP_DAYS, lastBackup } from "@/server/backup";
import { brandOf } from "@/server/brand";
import { mailReady } from "@/server/mail";
import { recentProblems } from "@/server/problems";
import { listAgencies, runsSite, signUpsOpen } from "@/server/site";
import { listClosed } from "@/server/workspaces";
import { SignUpSwitch } from "./controls";
import { ActionForm, Cancel, Confirm, CopyButton, DialogButton, Submit } from "./forms";
import { AgencyPicture } from "./logo";
import { LogoField } from "./logo-field";
import { Dot, Field, field } from "./ui";

const LATE = 2 * 86_400_000;

/** For the owner: the agency's name and clients that were closed. Whoever runs the website also sees the other agencies and whether the app is well. */
export async function AgencySettings({ viewer }: { viewer: Viewer }) {
  const [closed, site, brand] = await Promise.all([listClosed(viewer), runsSite(viewer), brandOf(viewer.orgId)]);
  const logo = brand?.logo;
  const signInPage = `${appUrl()}/at/${viewer.orgId}`;
  const now = new Date();
  const when = (at: Date) => momentWithin(at, viewer.timezone, dayIn(viewer.timezone, now));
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
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-line py-4">
          <div className="min-w-0 flex-1 basis-60"><p className="font-semibold">Logo</p>
            {logo ? <AgencyPicture logo={logo} name="Your logo" className="my-2 h-16 max-w-full border border-line" /> : <p className="text-soft">None yet</p>}
            <p className="text-[0.8125rem] text-muted">Shown with your name in the app, on your sign-in page, in emails and on invoices.</p></div>
          <div className="flex gap-1">
            {logo && <Confirm trigger="Remove" label="Remove the logo" title="Remove the logo?" message="Your agency’s name is shown on its own instead." confirm="Remove" action={removeLogoAction} values={{}} />}
            <DialogButton title={logo ? "Change the logo" : "Add your logo"} trigger={logo ? "Change" : "Add"} label={logo ? "Change the logo" : "Add your logo"}>
              <ActionForm action={saveLogoAction} className="space-y-6">
                <LogoField label="Logo" hint="PNG, JPG, WebP or SVG. Empty edges are cut off." />
                <div className="flex justify-end gap-2"><Cancel /><Submit busy="Saving">Save logo</Submit></div>
              </ActionForm>
            </DialogButton>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-line py-4">
          <div className="min-w-0 flex-1 basis-60"><p className="font-semibold">Your sign-in page</p><p className="break-all text-soft">{signInPage}</p><p className="text-[0.8125rem] text-muted">Share it with your team and clients. It has your name and logo, even on a device that’s new to them.</p></div>
          <CopyButton text={signInPage}>Copy link</CopyButton>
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

      {site && <><Agencies viewer={viewer} when={when} /><Health viewer={viewer} when={when} /></>}
    </>
  );
}

type SiteProps = { viewer: Viewer; when: (at: Date) => string };

/** Everyone else on this website. Only how much they use: what is in their clients stays theirs. */
async function Agencies({ viewer, when }: SiteProps) {
  const [open, agencies] = await Promise.all([signUpsOpen(), listAgencies(viewer)]);
  return (
    <section aria-labelledby="agencies" className="mt-11">
      <h2 id="agencies" className="text-lg">Other agencies on this website</h2>
      <div className="mt-2 flex items-center justify-between gap-6 border-y border-line py-4">
        <div><p className="font-semibold">Anyone can create an agency</p><p className="text-soft">Shows “Create your agency” on the sign-in page. Each agency is separate: you can’t see their clients, and they can’t see yours.</p>
          {!mailReady() && <p className="mt-1 text-alert">Nobody can join until email is set up, because the link is emailed.</p>}</div>
        <SignUpSwitch on={open} label="Anyone can create an agency" />
      </div>
      {agencies.length ? (
        <ul>
          {agencies.map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-6 border-b border-line py-3">
              <div className="min-w-0"><p className="font-semibold break-words">{a.name}{a.pausedAt && <span className="ml-2 font-normal text-alert">Paused</span>}</p>
                <p className="break-words text-soft">{[a.owner, a.email].filter(Boolean).join(", ")}</p>
                <p className="text-[0.8125rem] text-muted">Joined {when(a.createdAt)}. {count(a.clients, "client")}, {count(a.team, "team member")}, {fileSize(a.files)} of files.</p></div>
              {a.pausedAt
                ? <Confirm trigger="Let back in" label={`Let ${a.name} back in`} look="plain" confirmLook="primary" title={`Let ${a.name} back in?`} message="Everyone in it can sign in again, with everything as it was." confirm="Let back in" action={setPausedAction} values={{ agencyId: a.id, paused: "no" }} />
                : <Confirm trigger="Pause" label={`Pause ${a.name}`} title={`Pause ${a.name}?`} message="Its owner, team and clients are shut out straight away and get no more emails. Nothing is deleted, and you can let them back in." confirm="Pause" action={setPausedAction} values={{ agencyId: a.id, paused: "yes" }} />}
            </li>
          ))}
        </ul>
      ) : <p className="mt-3 text-soft">None yet.</p>}
    </section>
  );
}

async function Health({ viewer, when }: SiteProps) {
  const [backup, problems] = await Promise.all([lastBackup(viewer), recentProblems(viewer)]);
  const late = !backup || Date.now() - backup.at.getTime() > LATE;
  return (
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
  );
}
