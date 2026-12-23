import { createTaskAction, updateTaskAction } from "@/app/actions";
import { PRIORITIES, PRIORITY_LABEL, STATUSES, STATUS_LABEL } from "@/lib/labels";
import type { FullTask, Person } from "@/server/tasks";
import { ActionForm, Cancel, Submit } from "./forms";
import { Field, field } from "./ui";

export function TaskForm({ workspaceId, people, task, requirement }: { workspaceId: string; people: Person[]; task?: FullTask; requirement?: { id: string; body: string } | null }) {
  const requirementId = task ? task.requirementId : requirement?.id;
  // Someone may already be on the task but have lost access since. Keep them listed so they can be taken off.
  const everyone = [...people, ...(task?.people.filter((p) => !people.some((o) => o.id === p.id)) ?? [])];
  return (
    <ActionForm action={task ? updateTaskAction : createTaskAction} className="space-y-5">
      <input type="hidden" name="workspaceId" value={workspaceId} />
      {task && <input type="hidden" name="taskId" value={task.id} />}
      {requirementId && <input type="hidden" name="requirementId" value={requirementId} />}
      {requirement && <blockquote className="rounded-md bg-panel px-3 py-2 text-soft">“{requirement.body}”</blockquote>}
      <Field label="Task"><input name="title" required maxLength={160} defaultValue={task?.title} className={field} /></Field>
      <Field label="Notes"><textarea name="description" rows={3} maxLength={4000} defaultValue={task?.description ?? ""} className={field} /></Field>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Due"><input name="dueOn" type="date" defaultValue={task?.dueOn ?? ""} className={field} /></Field>
        <Field label="Priority"><select name="priority" defaultValue={task?.priority ?? "normal"} className={field}>{PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}</select></Field>
        <Field label="Status"><select name="status" defaultValue={task?.status ?? "todo"} className={field}>{STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select></Field>
      </div>
      <fieldset>
        <legend className="mb-2 font-medium">Assign to</legend>
        <div className="flex flex-wrap gap-2">
          {everyone.map((p) => (
            <label key={p.id} className="flex items-center gap-2 rounded-md border border-edge px-3 py-1.5 has-checked:border-action has-checked:bg-badge/60">
              <input type="checkbox" name="assignees" value={p.id} defaultChecked={task?.people.some((o) => o.id === p.id)} className="accent-action" />{p.name}
            </label>
          ))}
        </div>
        {everyone.length < 2 && <p className="mt-2 text-[0.8125rem] text-muted">Add team members on the People tab to assign them work.</p>}
      </fieldset>
      <div className="flex justify-end gap-2"><Cancel /><Submit>{task ? "Save task" : "Add task"}</Submit></div>
    </ActionForm>
  );
}
