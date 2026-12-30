"use client";

import { Check, Copy, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react";
import type { Result } from "@/app/actions";
import { button, cx, type Look } from "./ui";

const CloseContext = createContext<(() => void) | null>(null);
const PendingContext = createContext(false);

/** Keeps what was typed when something needs fixing, which a plain React form action would clear. */
export function ActionForm({ action, children, className, resetOnDone, linkFor }: {
  action: (form: FormData) => Promise<Result>; children: ReactNode; className?: string; resetOnDone?: boolean; linkFor?: string;
}) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<Result>({});
  const close = useContext(CloseContext);
  const router = useRouter();
  const problem = useRef<HTMLParagraphElement>(null);
  useEffect(() => { problem.current?.scrollIntoView({ block: "nearest" }); }, [result]); // In a long form it could be out of sight.

  if (result.link) return <InviteLink link={result.link} name={linkFor} goTo={result.goTo} emailed={result.emailed} notEmailed={result.notEmailed} />;

  return (
    <form
      method="post"
      className={className}
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form, (event.nativeEvent as SubmitEvent).submitter);
        start(async () => {
          const next = await action(data).catch((error: unknown) => {
            // Redirects travel as errors and must keep going.
            if (error && typeof error === "object" && "digest" in error && String(error.digest).startsWith("NEXT_")) throw error;
            return { error: "That didn’t go through. Check your connection, then try again." } as Result;
          });
          setResult(next ?? {});
          if (next?.error || next?.link) return;
          if (resetOnDone) form.reset();
          if (next?.goTo) router.push(next.goTo);
          close?.();
        });
      }}
    >
      <PendingContext value={pending}>
        {children}
        {result.error && <p ref={problem} role="alert" className="mt-3 scroll-m-8 text-alert">{result.error}</p>}
      </PendingContext>
    </form>
  );
}

export function Submit({ children, look = "primary", className, label, busy }: { children: ReactNode; look?: Look; className?: string; label?: string; busy?: string }) {
  const pending = useContext(PendingContext);
  return <button type="submit" disabled={pending} aria-busy={pending} aria-label={label} className={button(look, className)}>{(pending && busy) || children}</button>;
}

export function Cancel({ children = "Cancel" }: { children?: ReactNode }) {
  const close = useContext(CloseContext);
  return <button type="button" onClick={() => close?.()} className={button("quiet")}>{children}</button>;
}

export function DialogButton({ trigger, title, look, className, children, openNow, label }: {
  trigger: ReactNode; title: string; look?: Look; className?: string; children: ReactNode; openNow?: boolean; label?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(Boolean(openNow));
  const titleId = useId();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => { if (openNow) setOpen(true); }, [openNow]);
  useEffect(() => {
    if (!open || ref.current?.open) return;
    ref.current?.showModal();
    ref.current?.querySelector<HTMLElement>("form :is(input:not([type=hidden], [type=radio]), textarea)")?.focus();
  }, [open]);
  const close = () => ref.current?.close();

  return (
    <>
      <button type="button" aria-label={label} onClick={() => setOpen(true)} className={className ?? button(look)}>{trigger}</button>
      {open && (
        <dialog
          ref={ref}
          aria-labelledby={titleId}
          onClose={() => { setOpen(false); if (openNow) router.replace(pathname, { scroll: false }); }}
          className="m-auto max-h-[92dvh] w-[min(32rem,calc(100vw-2rem))] overflow-y-auto rounded-xl bg-surface p-6 max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none sm:p-7 text-left text-ink shadow-2xl"
        >
          <div className="mb-5 flex items-start justify-between gap-4">
            <h2 id={titleId} className="display text-[1.75rem]">{title}</h2>
            <button type="button" onClick={close} aria-label="Close" className="-mt-1 -mr-2 rounded-full p-2 text-soft transition-colors hover:bg-ink/10"><X className="size-5" /></button>
          </div>
          <CloseContext value={close}>{children}</CloseContext>
        </dialog>
      )}
    </>
  );
}

export function CopyButton({ text, children, look = "plain" }: { text: string; children: ReactNode; look?: Look }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  return (
    <button
      type="button"
      className={button(look)}
      onClick={() => navigator.clipboard.writeText(text).then(() => setState("copied"), () => setState("failed"))}
    >
      {state === "copied" ? <Check /> : <Copy />}
      <span aria-live="polite">{state === "copied" ? "Copied" : state === "failed" ? "Select it to copy" : children}</span>
    </button>
  );
}

function InviteLink({ link, name, goTo, emailed, notEmailed }: { link: string; name?: string; goTo?: string; emailed?: string; notEmailed?: string }) {
  const close = useContext(CloseContext);
  const router = useRouter();
  // Whatever changed shows once this is closed. The wait tells a real goodbye from React's practice run in development.
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; setTimeout(() => { if (!here.current) router.refresh(); }); };
  }, [router]);
  return (
    <div>
      {emailed && <p className="mb-3 font-medium">We emailed this link to {emailed}.</p>}
      {notEmailed && <p role="alert" className="mb-3 text-alert">The email didn’t go out. {notEmailed}</p>}
      <p className="text-soft">{emailed ? "If it doesn’t arrive, send the link yourself." : `Send this link to ${name ?? "them"} yourself.`} They open it and choose their own password. It works once, for seven days, and won’t be shown again.</p>
      <p className="my-4 rounded-md border border-edge bg-panel px-3 py-2 text-[0.8125rem] break-all select-all">{link}</p>
      <div className="flex flex-wrap gap-2">
        <CopyButton text={link} look="primary">Copy link</CopyButton>
        {goTo ? <Link href={goTo} className={button()}>Open workspace</Link> : <button type="button" onClick={() => close?.()} className={button()}>Done</button>}
      </div>
    </div>
  );
}

/** A question before something that is hard to undo. */
export function Confirm({ trigger, title, message, confirm, action, values, look = "quiet", confirmLook = "danger", className, label }: {
  trigger: ReactNode; title: string; message: string; confirm: string; action: (form: FormData) => Promise<Result>;
  values: Record<string, string>; look?: Look; confirmLook?: Look; className?: string; label?: string;
}) {
  return (
    <DialogButton trigger={trigger} title={title} look={look} className={className} label={label}>
      <ActionForm action={action}>
        <p className="text-soft">{message}</p>
        {Object.entries(values).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
        <div className="mt-6 flex justify-end gap-2"><Cancel /><Submit look={confirmLook}>{confirm}</Submit></div>
      </ActionForm>
    </DialogButton>
  );
}

export function PasswordField({ name, autoComplete, label, hint, minLength }: { name: string; autoComplete: string; label: string; hint?: string; minLength?: number }) {
  const [shown, setShown] = useState(false);
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-medium">{label}</label>
      <div className="relative">
        <input id={id} name={name} type={shown ? "text" : "password"} autoComplete={autoComplete} required minLength={minLength} maxLength={200}
          aria-describedby={hint ? `${id}-hint` : undefined} className={cx("block w-full rounded-md border border-edge bg-page py-2 pr-16 pl-3")} />
        <button type="button" onClick={() => setShown(!shown)} aria-pressed={shown} aria-label={shown ? "Hide password" : "Show password"} className="absolute inset-y-0 right-0 px-3 text-[0.8125rem] font-medium text-soft hover:text-ink">
          {shown ? "Hide" : "Show"}
        </button>
      </div>
      {hint && <p id={`${id}-hint`} className="mt-1.5 text-[0.8125rem] text-muted">{hint}</p>}
    </div>
  );
}
