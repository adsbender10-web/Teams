"use client";

import { Check } from "lucide-react";
import { useOptimistic, useState, useTransition } from "react";
import { moveTaskAction, sendTestAction, setMailAction, setRemindersAction, setSignUpsAction, setStageAction, setSwitchAction } from "@/app/actions";
import { STAGES, STAGE_LABEL, STATUSES, STATUS_LABEL, type Stage, type Status } from "@/lib/labels";
import type { MailKind } from "@/server/emails";
import { Glide } from "./glide";
import { button, cx } from "./ui";

function useChange<T>(value: T) {
  const [shown, show] = useOptimistic(value);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  const run = (next: T, save: () => Promise<{ error?: string }>) => start(async () => {
    show(next);
    setError((await save().catch(() => ({ error: "That didn’t save. Try again." }))).error);
  });
  return { shown, pending, error, run };
}

export function TaskCheck({ id, title, status }: { id: string; title: string; status: Status }) {
  const { shown, error, run } = useChange<Status>(status);
  const done = shown === "done";
  return (
    <button type="button" role="checkbox" aria-checked={done} aria-label={`${title} is done`} title={error ?? (done ? "Move back to In progress" : "Mark as done")}
      onClick={() => run(done ? "doing" : "done", () => moveTaskAction(id, done ? "doing" : "done"))}
      className={cx("-m-2 shrink-0 rounded-full p-2", error && "ring-2 ring-alert")}>
      <span className={cx("flex size-5 items-center justify-center rounded-full border-[1.5px]", done ? "border-switch bg-switch text-white" : "border-muted transition-colors hover:border-switch")}>
        {done && <Check className="size-3" strokeWidth={3} />}
      </span>
    </button>
  );
}

export function StatusPicker({ id, status }: { id: string; status: Status }) {
  const { shown, error, run } = useChange<Status>(status);
  return (
    <div>
      <div role="radiogroup" aria-label="Status" className="rounded-full bg-lift p-1">
        <Glide on={shown} highlight="rounded-full bg-action" className="grid grid-cols-3">
        {STATUSES.map((s) => (
          <label key={s} data-choice data-on={shown === s || undefined} className={cx("rounded-full px-1 py-1.5 text-center text-[0.8125rem] font-medium has-focus-visible:outline-2 has-focus-visible:outline-action", shown === s ? "text-on-action" : "text-soft hover:text-ink")}>
            <input type="radio" name={`status-${id}`} checked={shown === s} onChange={() => run(s, () => moveTaskAction(id, s))} className="sr-only" />
            {STATUS_LABEL[s]}
          </label>
        ))}
        </Glide>
      </div>
      {error && <p role="alert" className="mt-2 text-alert">{error}</p>}
    </div>
  );
}

export function StagePicker({ workspaceId, stage }: { workspaceId: string; stage: Stage }) {
  const { shown, error, run } = useChange<Stage>(stage);
  return (
    <div>
      <select aria-label="Project status, shown to the client" value={shown} onChange={(event) => { const next = event.target.value as Stage; run(next, () => setStageAction(workspaceId, next)); }}
        className="h-10 rounded-full bg-ink/10 px-4 font-medium transition-colors hover:bg-ink/18">
        {STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
      </select>
      {error && <p role="alert" className="mt-1 text-alert">{error}</p>}
    </div>
  );
}

export function AccessSwitch({ workspaceId, userId, section, on, label }: { workspaceId: string; userId: string; section: string; on: boolean; label: string }) {
  return <Switch on={on} label={label} save={(next) => setSwitchAction(workspaceId, userId, section, next)} />;
}

export function MailSwitch({ kind, on, label }: { kind: MailKind; on: boolean; label: string }) {
  return <Switch on={on} label={label} save={(next) => setMailAction(kind, next)} />;
}

export function ReminderSwitch({ on, label }: { on: boolean; label: string }) {
  return <Switch on={on} label={label} save={setRemindersAction} />;
}

export function SignUpSwitch({ on, label }: { on: boolean; label: string }) {
  return <Switch on={on} label={label} save={setSignUpsAction} />;
}

function Switch({ on, label, save }: { on: boolean; label: string; save: (on: boolean) => Promise<{ error?: string }> }) {
  const { shown, error, run } = useChange(on);
  return (
    <button type="button" role="switch" aria-checked={shown} aria-label={label} title={error}
      onClick={() => run(!shown, () => save(!shown))}
      className={cx("relative inline-flex h-5.5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors after:absolute after:-inset-3" /* Easier to hit with a thumb. */, shown ? "bg-switch" : "bg-[#8b9b94]", error && "ring-2 ring-alert ring-offset-2")}>
      <span className={cx("size-4.5 rounded-full bg-white transition-transform duration-300 ease-spring", shown && "translate-x-3.5")} />
    </button>
  );
}

export function TestEmail({ to }: { to: string }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ error?: string }>();
  const send = () => start(async () => setResult(await sendTestAction().catch(() => ({ error: "That didn’t go through. Try again." }))));
  return (
    <div>
      <button type="button" disabled={pending} onClick={send} className={button()}>{pending ? "Sending" : "Send me a test email"}</button>
      <p role="status" className={cx("mt-2", result?.error ? "text-alert" : "text-soft")}>{!pending && result && (result.error ?? `Sent to ${to}. If you don’t see it, check the spam folder.`)}</p>
    </div>
  );
}
