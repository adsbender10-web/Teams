import { FileText, Lock, Plus, SquareCheck, Users } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { editPersonAction, newLinkAction, removeMemberAction } from "@/app/actions";
import { AccessSwitch } from "@/components/controls";
import { ActionForm, Cancel, Confirm, DialogButton, Submit } from "@/components/forms";
import { AddSomeone, InviteClientForm } from "@/components/people-forms";
import { Avatar, cx, Dot, Field, field } from "@/components/ui";
import { count, SECTION_LABEL, SECTIONS, type Section } from "@/lib/labels";
import { listDocuments } from "@/server/documents";
import { workspacePeople } from "@/server/people";
import { requireOwner, requireSection } from "@/server/session";
import { board } from "@/server/tasks";

export const metadata: Metadata = { title: "People" };
const ICON: Record<Section, typeof Users> = { tasks: SquareCheck, documents: FileText, details: Users, vault: Lock };

export default async function People({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ person?: string }> }) {
  const [{ id }, { person }] = await Promise.all([params, searchParams]);
  const viewer = await requireOwner();
  const { workspace: w } = await requireSection(viewer, id);
  const [{ team, client, available }, tasks, documents] = await Promise.all([workspacePeople(viewer, id), board(viewer, id), listDocuments(viewer, id)]);
  const chosen = team.find((p) => p.id === person) ?? team[0];
  const theirs = tasks.filter((t) => t.status !== "done" && t.people.some((p) => p.id === chosen?.id)).length;
  const preview: Record<Section, string> = {
    tasks: theirs ? `The board. ${count(theirs, "unfinished task")} ${theirs === 1 ? "is" : "are"} theirs` : "The board. None are theirs yet",
    documents: documents.length ? `All ${count(documents.length, "file")}` : "No files yet", details: "Contacts, requirements and notes", vault: chosen?.letIn ? "Logins and keys. Every opening is recorded" : "Nothing until you let them in",
  };
  const waiting = team.filter((p) => p.vault && !p.letIn);
  const clientSees = ["Never", "Always", "Own page", "Own items"];

  return (
    <div className={cx("min-h-0 flex-1", chosen && "xl:grid xl:grid-rows-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_20rem]")}>
      <div className="px-5 py-7 lg:px-9 xl:relative xl:overflow-y-auto">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div><h2 className="text-lg">Choose what each person can see</h2><p className="text-soft">Changes apply straight away, and only to {w.name}.</p></div>
          <DialogButton look="primary" title={`Add someone to ${w.name}`} trigger={<><Plus />Add someone</>}><AddSomeone workspaceId={id} available={available} /></DialogButton>
        </div>
        <div role="table" aria-label="Who can see what">
          <div role="row" className="grid grid-cols-4 items-end border-b border-edge pb-2 text-center text-[0.8125rem] sm:grid-cols-[minmax(0,1fr)_repeat(4,5.25rem)_4.5rem]">
            <span role="columnheader" className="hidden text-left text-soft sm:block">Team</span>
            {SECTIONS.map((s) => { const Icon = ICON[s]; return <span key={s} role="columnheader"><Icon className="mx-auto mb-1 size-4" aria-hidden="true" />{SECTION_LABEL[s]}</span>; })}
            <span className="hidden sm:block" />
          </div>
          {!team.length && <p className="border-b border-line py-5 text-soft">Nobody on your team can see {w.name} yet.</p>}
          {team.map((p) => (
            <div role="row" key={p.id} className={cx("grid grid-cols-4 items-center gap-y-3 border-b border-line py-3 text-center sm:grid-cols-[minmax(0,1fr)_repeat(4,5.25rem)_4.5rem]", chosen?.id === p.id && "bg-tint")}>
              <span role="rowheader" className="col-span-3 min-w-0 px-2 text-left sm:col-span-1">
                <Link href={`/w/${id}/people?person=${p.id}`} scroll={false} aria-label={`Preview what ${p.name} sees`} className="group flex items-center gap-3"><Avatar name={p.name} large /><span className="min-w-0"><span className="block truncate font-semibold group-hover:underline">{p.name}</span><span className="block truncate text-[0.8125rem] text-muted">{p.status === "invited" ? "Hasn’t joined yet" : p.jobTitle ?? "Team"}</span></span></Link>
              </span>
              {SECTIONS.map((s) => <span role="cell" key={s} className="row-start-2 sm:row-start-auto"><AccessSwitch workspaceId={id} userId={p.id} section={s} on={p[s]} label={`${p.name} can see ${SECTION_LABEL[s]}`} /></span>)}
              <span role="cell" className="col-start-4 row-start-1 sm:col-start-auto sm:row-start-auto"><Confirm trigger="Remove" className="rounded-md px-2 py-1.5 text-[0.8125rem] font-medium text-soft hover:bg-ink/5" label={`Remove ${p.name} from ${w.name}`} title={`Take ${p.name} off ${w.name}?`} message="They lose access straight away. Their unfinished tasks here become unassigned. Other clients aren’t affected." confirm={`Remove ${p.name}`} action={removeMemberAction} values={{ workspaceId: id, userId: p.id }} /></span>
            </div>
          ))}
        </div>

        {waiting.length > 0 && (
          <p className="mt-3 text-soft">{waiting.map((p) => p.name).join(" and ")} can’t open the vault until you let them in. <Link href={`/w/${id}/vault`} className="font-medium text-action underline">Go to the vault</Link></p>
        )}

        <h3 className="mt-9 border-b border-edge pb-2 text-[0.8125rem] font-normal text-soft">Client</h3>
        {client ? (
          <div className="grid grid-cols-4 items-center gap-y-3 border-b border-line py-3 text-center sm:grid-cols-[minmax(0,1fr)_repeat(4,5.25rem)_4.5rem]">
            <span className="col-span-3 flex min-w-0 items-center gap-3 px-2 text-left sm:col-span-1"><Avatar name={client.name} large /><span className="min-w-0"><span className="block truncate font-semibold">{client.name}</span><span className="block text-[0.8125rem] break-all text-muted">{client.status === "invited" ? `Hasn’t joined yet, ${client.email}` : client.email}</span>
              <DialogButton title={`Change ${client.name}’s email`} trigger="Change email" className="text-[0.8125rem] font-medium text-action underline underline-offset-4">
                <ActionForm action={editPersonAction} linkFor={client.name}><input type="hidden" name="userId" value={client.id} /><Field label="Email" hint={client.status === "invited" ? "The old invite stops working and you get a new link." : "They sign in with the new one from then on. Their password stays the same."}><input name="email" type="email" required defaultValue={client.email} className={field} /></Field><div className="mt-6 flex justify-end gap-2"><Cancel /><Submit busy="Saving">Save</Submit></div></ActionForm>
              </DialogButton></span></span>
            {SECTIONS.map((s, i) => <span key={s} className="row-start-2 text-[0.8125rem] sm:row-start-auto"><span className="sr-only">{SECTION_LABEL[s]}: </span>{clientSees[i]}</span>)}
            <span className="col-start-4 row-start-1 sm:col-start-auto sm:row-start-auto">
              <DialogButton title={`New link for ${client.name}`} trigger="New link" className="rounded-md px-2 py-1.5 text-[0.8125rem] font-medium text-soft hover:bg-ink/5">
                <ActionForm action={newLinkAction} linkFor={client.name}><input type="hidden" name="userId" value={client.id} /><p className="text-soft">Use this if {client.name} lost their invite or forgot their password. Any earlier link stops working.</p><div className="mt-6 flex justify-end gap-2"><Cancel /><Submit>Make a new link</Submit></div></ActionForm>
              </DialogButton>
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-4"><p className="text-soft">{w.name} can’t sign in yet.</p><DialogButton title={`Invite ${w.name}`} trigger={`Invite ${w.name}`}><InviteClientForm workspaceId={id} client={w.name} email={w.contactEmail} /></DialogButton></div>
        )}
        <p className="mt-3 text-[0.8125rem] text-muted">Clients never see tasks or who is working on them. This can’t be changed.</p>
      </div>

      {chosen && (
        <aside className="mx-2 mb-2 rounded-[1.125rem] bg-panel xl:ml-0 xl:relative xl:overflow-y-auto px-5 py-7 lg:px-9 xl:px-6">
          <h2 className="text-lg">What {chosen.name} sees</h2>
          <p className="mb-4 text-soft">When they open {w.name}.</p>
          <div className="overflow-hidden rounded-lg bg-surface">
            <p className="flex items-center gap-2 bg-tint px-4 py-3 font-semibold"><Dot colour={w.colour} className="size-3" />{w.name}</p>
            <ul className="divide-y divide-line">
              {SECTIONS.map((s) => { const Icon = ICON[s]; return <li key={s} className={cx("flex items-center gap-3 px-4 py-3", !chosen[s] && "text-muted")}><Icon className="size-4 shrink-0" aria-hidden="true" /><span><span className="block font-medium">{SECTION_LABEL[s]}</span><span className="block text-[0.8125rem] text-muted">{chosen[s] ? preview[s] : "Hidden"}</span></span></li>; })}
            </ul>
          </div>
        </aside>
      )}
    </div>
  );
}
