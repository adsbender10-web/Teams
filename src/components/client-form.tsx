import { createWorkspaceAction } from "@/app/actions";
import { mailReady } from "@/server/mail";
import { COLOURS } from "@/lib/labels";
import { ActionForm, Cancel, Submit } from "./forms";
import { Field, field } from "./ui";

/** Suggests the first colour no other client is using. */
export function NewClientForm({ usedColours }: { usedColours: string[] }) {
  const next = COLOURS.find((c) => !usedColours.includes(c.value)) ?? COLOURS[0];
  return (
    <ActionForm action={createWorkspaceAction} className="space-y-5" linkFor="your client">
      <Field label="Client’s name"><input name="name" required maxLength={80} className={field} /></Field>
      <Field label="What you’re building" hint="A few words, such as “Payments app”. The client sees this."><input name="project" required maxLength={80} className={field} /></Field>
      <fieldset>
        <legend className="mb-2 font-medium">Colour</legend>
        <div className="flex flex-wrap gap-3">
          {COLOURS.map((c) => (
            <label key={c.value} title={c.name} className="rounded-full p-0.5 ring-ink ring-offset-2 has-checked:ring-2 has-focus-visible:outline-2 has-focus-visible:outline-offset-4 has-focus-visible:outline-action">
              <input type="radio" name="colour" value={c.value} defaultChecked={c.value === next.value} className="sr-only" /><span className="sr-only">{c.name}</span>
              <span aria-hidden="true" className="block size-7 rounded-full" style={{ background: c.value }} />
            </label>
          ))}
        </div>
      </fieldset>
      <Field label="Launch date" hint="You can leave this empty and add it later."><input name="launchOn" type="date" className={field} /></Field>
      <Field label="Client’s email" hint={mailReady() ? "We’ll email them an invite as soon as you create this. Leave empty to invite them later." : "You’ll get an invite link to send them. Leave empty to invite them later."}><input name="clientEmail" type="email" className={field} /></Field>
      <div className="flex justify-end gap-2"><Cancel /><Submit>Create workspace</Submit></div>
    </ActionForm>
  );
}
