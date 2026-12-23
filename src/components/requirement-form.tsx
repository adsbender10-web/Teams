import { addRequirementAction } from "@/app/actions";
import { dayIn, longDate } from "@/lib/dates";
import type { Requirement } from "@/server/requirements";
import { ActionForm, Submit } from "./forms";

export function AskFor({ workspaceId, owner }: { workspaceId: string; owner: string }) {
  return (
    <ActionForm action={addRequirementAction} resetOnDone>
      <input type="hidden" name="workspaceId" value={workspaceId} />
      <div className="rounded-lg border border-edge p-3.5 has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-action">
        <textarea name="body" required rows={3} maxLength={4000} aria-label="What do you need?" placeholder={`Describe it in your own words. ${owner} will read it and plan the work.`} className="block w-full resize-y outline-none" />
        <div className="mt-2 flex justify-end"><Submit>Send to {owner}</Submit></div>
      </div>
    </ActionForm>
  );
}

export function AskedFor({ items, owner, timezone }: { items: Requirement[]; owner: string; timezone: string }) {
  const today = dayIn(timezone);
  return (
    <ul>
      {items.map((r) => {
        const day = dayIn(timezone, r.createdAt);
        return (
          <li key={r.id} className="border-b border-line py-3">
            <p className="break-words whitespace-pre-wrap">{r.body}</p>
            <p className="text-[0.8125rem] text-muted">{r.planned ? `${owner} has planned this` : `${r.by === "You" ? "Sent" : `Added by ${r.by}`} ${day === today ? "today" : longDate(day, today)}`}</p>
          </li>
        );
      })}
    </ul>
  );
}
