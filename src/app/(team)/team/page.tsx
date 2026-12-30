import { Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { editPersonAction, newLinkAction, setRemovedAction } from "@/app/actions";
import { ActionForm, Cancel, Confirm, DialogButton, Submit } from "@/components/forms";
import { InviteMemberForm } from "@/components/people-forms";
import { Avatar, button, Dot, Empty, Field, field } from "@/components/ui";
import { mailReady } from "@/server/mail";
import { listTeam } from "@/server/people";
import { requireOwner } from "@/server/session";

export const metadata: Metadata = { title: "Team" };

export default async function Team() {
  const viewer = await requireOwner();
  const team = await listTeam(viewer);
  return (
    <div className="max-w-5xl px-5 py-7 lg:px-9">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div><h1 className="text-[2rem] sm:text-[2.5rem]">Team</h1><p className="mt-1 text-soft">People see nothing until you add them to a client.</p></div>
        <DialogButton look="primary" title="Invite someone" trigger={<><Plus />Invite someone</>}><InviteMemberForm /></DialogButton>
      </header>
      {!team.length && <Empty title="It’s just you so far">Invite a developer or designer, then choose which clients they can see.</Empty>}
      <ul className="mt-6">
        {team.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-line py-4">
            <Avatar name={p.name} large />
            <div className="min-w-44 flex-1"><p className="font-semibold">{p.name}{p.status !== "active" && <span className="ml-2 font-normal text-muted">{p.status === "invited" ? "Hasn’t joined yet" : "Removed"}</span>}</p><p className="text-[0.8125rem] break-all text-muted">{p.jobTitle ? `${p.jobTitle}, ` : ""}{p.email}</p></div>
            <ul className="flex min-w-44 flex-1 flex-wrap gap-x-4 gap-y-1">
              {p.clients.map((c) => <li key={c.id}><Link href={`/w/${c.id}/people?person=${p.id}`} className="flex items-center gap-1.5 hover:underline"><Dot colour={c.colour} />{c.name}</Link></li>)}
              {!p.clients.length && <li className="text-muted">No clients</li>}
            </ul>
            <div className="flex gap-1">
              {p.status === "removed" ? (
                <Confirm trigger="Bring back" title={`Bring ${p.name} back?`} message="They can sign in again and see the clients they’re still on." confirm="Bring back" action={setRemovedAction} values={{ userId: p.id, removed: "no" }} />
              ) : (
                <>
                  <DialogButton look="quiet" title={`Edit ${p.name}`} trigger="Edit" label={`Edit ${p.name}`}>
                    <ActionForm action={editPersonAction} className="space-y-5" linkFor={p.name}>
                      <input type="hidden" name="userId" value={p.id} />
                      <Field label="Name"><input name="name" required maxLength={80} defaultValue={p.name} className={field} /></Field>
                      <Field label="Email" hint={p.status === "invited" ? "If you change it, the old invite stops working and you get a new link." : "They sign in with the new one from then on. Their password stays the same."}><input name="email" type="email" required defaultValue={p.email} className={field} /></Field>
                      <Field label="What they do"><input name="jobTitle" maxLength={60} defaultValue={p.jobTitle ?? ""} className={field} /></Field>
                      <div className="flex justify-end gap-2"><Cancel /><Submit busy="Saving">Save</Submit></div>
                    </ActionForm>
                  </DialogButton>
                  <DialogButton look="quiet" title={`New link for ${p.name}`} trigger="New link">
                    <ActionForm action={newLinkAction} linkFor={p.name}>
                      <input type="hidden" name="userId" value={p.id} />
                      <p className="text-soft">Use this if {p.name} lost their invite or forgot their password. Any earlier link stops working.{mailReady() && ` We’ll email it to ${p.email}.`}</p>
                      <div className="mt-6 flex justify-end gap-2"><Cancel /><Submit busy="Sending">{mailReady() ? "Send new link" : "Make a new link"}</Submit></div>
                    </ActionForm>
                  </DialogButton>
                  <Confirm trigger="Remove" title={`Remove ${p.name}?`} message="They’re signed out everywhere straight away and can’t get back in. Their past work and comments stay." confirm={`Remove ${p.name}`} action={setRemovedAction} values={{ userId: p.id, removed: "yes" }} />
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
      <section className="mt-10 flex flex-wrap items-center justify-between gap-x-8 gap-y-3 rounded-lg bg-panel p-5">
        <div className="max-w-xl"><h2 className="text-base">You’re the owner of {viewer.orgName}</h2><p className="mt-0.5 text-soft">Only the owner can add clients and people, and decide who sees what. There is always exactly one.</p></div>
        <Link href="/ownership" className={button()}>Hand over ownership</Link>
      </section>
    </div>
  );
}
