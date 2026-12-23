import type { Result } from "@/app/actions";
import { ActionForm, Submit } from "./forms";
import { field } from "./ui";

export function CommentForm({ id, action, label }: { id: string; action: (form: FormData) => Promise<Result>; label: string }) {
  return (
    <ActionForm action={action} resetOnDone className="mt-auto pt-6">
      <input type="hidden" name="id" value={id} />
      <textarea name="body" required maxLength={4000} rows={2} aria-label={label} placeholder={label} className={field} />
      <Submit look="plain" className="mt-2">Send</Submit>
    </ActionForm>
  );
}
