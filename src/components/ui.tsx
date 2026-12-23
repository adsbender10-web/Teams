import type { CSSProperties, ReactNode } from "react";
import { initials } from "@/lib/labels";

export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");
export const clientColour = (colour: string) => ({ "--client": colour }) as CSSProperties;

const base = "inline-flex min-h-9 shrink-0 items-center justify-center gap-2 rounded-md px-3.5 font-medium whitespace-nowrap transition-colors disabled:opacity-55 [&_svg]:size-4 [&_svg]:shrink-0";
const looks = {
  primary: "bg-action text-white hover:bg-action-2",
  plain: "border border-edge bg-white text-ink hover:border-muted",
  quiet: "text-soft hover:bg-ink/5 hover:text-ink",
  danger: "border border-alert/40 bg-white text-alert hover:border-alert",
} as const;
export type Look = keyof typeof looks;
export const button = (look: Look = "plain", extra?: string) => cx(base, looks[look], extra);

export const field = "block w-full rounded-md border border-edge bg-white px-3 py-2 text-ink aria-invalid:border-alert";

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-[0.8125rem] text-muted">{hint}</span>}
    </label>
  );
}

export function Avatar({ name, large }: { name: string; large?: boolean }) {
  return (
    <span title={name} aria-hidden="true" className={cx("inline-flex shrink-0 items-center justify-center rounded-full bg-badge font-medium text-action", large ? "size-9 text-[0.8125rem]" : "size-[1.625rem] text-[0.6875rem]")}>
      {initials(name)}
    </span>
  );
}

export function Dot({ colour, className = "size-2" }: { colour: string; className?: string }) {
  return <span aria-hidden="true" className={cx("inline-block shrink-0 rounded-full", className)} style={{ background: colour }} />;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="max-w-md py-10">
      <p className="font-semibold">{title}</p>
      {children && <div className="mt-1 text-soft">{children}</div>}
    </div>
  );
}

export function Talk({ items }: { items: { id: string; author: string; when: string; body: string }[] }) {
  return (
    <ul className="space-y-4">
      {items.map((c) => (
        <li key={c.id} className="flex gap-2.5">
          <Avatar name={c.author} />
          <div className="min-w-0">
            <p><span className="font-medium">{c.author}</span> <span className="ml-1 text-[0.8125rem] text-muted">{c.when}</span></p>
            <p className="break-words whitespace-pre-wrap text-soft">{c.body}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}
