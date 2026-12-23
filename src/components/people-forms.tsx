import { mailReady } from "@/server/mail";
import { addMemberAction, inviteClientAction, inviteMemberAction } from "@/app/actions";
import { ActionForm, Cancel, Submit } from "./forms";
import { Avatar, Field, field } from "./ui";

export function InviteMemberForm({ workspaceId }: { workspaceId?: string }) {
  return (
    <ActionForm action={inviteMemberAction} className="space-y-5">
      {workspaceId && <input type="hidden" name="workspaceId" value={workspaceId} />}
      <Field label="Name"><input name="name" required maxLength={80} className={field} /></Field>
      <Field label="Email" hint="They’ll use this to sign in."><input name="email" type="email" required className={field} /></Field>
      <Field label="What they do" hint="Such as Developer or Designer."><input name="jobTitle" maxLength={60} className={field} /></Field>
      <div className="flex justify-end gap-2"><Cancel /><Submit busy="Sending">{mailReady() ? "Send invite" : "Make invite link"}</Submit></div>
    </ActionForm>
  );
}

export function AddSomeone({ workspaceId, available }: { workspaceId: string; available: { id: string; name: string; jobTitle: string | null }[] }) {
  return (
    <>
      {available.length > 0 && (
        <section className="mb-7">
          <h3 className="mb-1">From your team</h3>
          <ul>
            {available.map((p) => (
              <li key={p.id} className="border-b border-line py-2">
                <ActionForm action={addMemberAction} className="flex flex-wrap items-center gap-2.5">
                  <input type="hidden" name="workspaceId" value={workspaceId} /><input type="hidden" name="userId" value={p.id} />
                  <Avatar name={p.name} /><span className="flex-1">{p.name} <span className="text-muted">{p.jobTitle}</span></span>
                  <Submit look="plain" label={`Add ${p.name}`}>Add</Submit>
                </ActionForm>
              </li>
            ))}
          </ul>
        </section>
      )}
      <h3 className="mb-3">Someone new</h3>
      <InviteMemberForm workspaceId={workspaceId} />
    </>
  );
}

export function InviteClientForm({ workspaceId, client, email }: { workspaceId: string; client: string; email: string | null }) {
  return (
    <ActionForm action={inviteClientAction} className="space-y-5" linkFor={client}>
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <Field label="Their email" hint="They’ll use this to sign in."><input name="email" type="email" required defaultValue={email ?? ""} className={field} /></Field>
      <div className="flex justify-end gap-2"><Cancel /><Submit busy="Sending">{mailReady() ? "Send invite" : "Make invite link"}</Submit></div>
    </ActionForm>
  );
}
