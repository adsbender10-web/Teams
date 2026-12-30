"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { matching, type Choice } from "@/lib/countries";
import { cx, field } from "./ui";

/** A long list you search by typing its first letters. It can be left empty, and words that aren't in the list are never kept. */
export function Pick({ label, hint, name, choices, value, onChange, placeholder }: {
  label: string; hint?: string; name: string; choices: Choice[]; value: string; onChange: (value: string) => void; placeholder?: string;
}) {
  const id = useId();
  const chosen = choices.find((c) => c.value === value)?.label ?? "";
  const [typed, setTyped] = useState<string | null>(null); // Null while nobody is searching.
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const shown = open ? matching(choices, typed ?? "") : [];
  useEffect(() => { if (open) list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" }); }, [open, at]);

  const show = () => { if (open) return; setOpen(true); setAt(Math.max(0, typed === null ? choices.findIndex((c) => c.value === value) : 0)); };
  const choose = (choice?: Choice) => { if (choice) onChange(choice.value); setTyped(null); setOpen(false); };
  /** Leaving the field keeps what was clearly meant, and otherwise goes back to what was chosen before. */
  const leave = () => {
    if (typed !== null && !typed.trim()) onChange("");
    const fits = typed?.trim() ? matching(choices, typed) : [];
    choose(fits.find((c) => c.label.toLowerCase() === typed!.trim().toLowerCase()) ?? (fits.length === 1 ? fits[0] : undefined));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) show();
      else if (shown.length) setAt((at + (event.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length);
    } else if (event.key === "Enter" && open) {
      event.preventDefault(); // Chooses, instead of sending the form.
      if (typed !== null && !typed.trim()) leave(); else choose(shown[at]);
    } else if (event.key === "Escape" && open) {
      event.preventDefault(); // Closes the list, not the window it's in.
      event.stopPropagation();
      choose();
    }
  };

  return (
    <div className="relative">
      <label htmlFor={id} className="mb-1.5 block font-medium">{label}</label>
      <input type="hidden" name={name} value={value} />
      <div className="relative">
        <input id={id} role="combobox" aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={open && shown[at] ? `${id}-${shown[at].value}` : undefined} aria-describedby={hint ? `${id}-hint` : undefined}
          autoComplete="off" spellCheck={false} placeholder={placeholder} value={typed ?? chosen} className={cx(field, "pr-9")}
          onChange={(event) => { setTyped(event.target.value); setAt(0); setOpen(true); }} onClick={show} onFocus={(event) => event.target.select()} onBlur={leave} onKeyDown={onKeyDown} />
        <ChevronDown aria-hidden="true" className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted" />
      </div>
      {open && (
        <ul ref={list} id={`${id}-list`} role="listbox" aria-label={label} className="absolute inset-x-0 z-20 mt-1 max-h-60 overflow-y-auto overscroll-contain rounded-md border border-edge bg-surface py-1 shadow-xl">
          {shown.map((c, i) => (
            // The field keeps the focus, so choosing isn't mistaken for leaving.
            <li key={c.value} id={`${id}-${c.value}`} role="option" aria-selected={i === at} onMouseDown={(event) => event.preventDefault()} onClick={() => choose(c)} onMouseMove={() => setAt(i)}
              className={cx("cursor-pointer px-3 py-2", i === at && "bg-ink/10", c.value === value && "font-medium")}>{c.label}</li>
          ))}
          {!shown.length && <li role="presentation" className="px-3 py-2 text-muted">Nothing starts with “{typed}”.</li>}
        </ul>
      )}
      {hint && <p id={`${id}-hint`} className="mt-1.5 text-[0.8125rem] text-muted">{hint}</p>}
    </div>
  );
}
