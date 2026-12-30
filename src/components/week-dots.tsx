"use client";

import { Check } from "lucide-react";
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Glide } from "./glide";
import { cx } from "./ui";

export type WeekDay = { key: string; name: string; short: string; number: number; today: boolean; left: number; total: number; list: ReactNode };

/** The week as the seven dots of the logo. A dot grows with the work due that day, and yellow is today. Choosing one shows its tasks. */
export function WeekDots({ days }: { days: WeekDay[] }) {
  const [chosen, setChosen] = useState(Math.max(0, days.findIndex((d) => d.today)));
  const id = useId();
  const row = useRef<HTMLDivElement>(null);
  const most = Math.max(1, ...days.map((d) => d.left));
  const day = days[chosen]!;

  const onKey = (event: KeyboardEvent) => {
    const to = { ArrowRight: chosen + 1, ArrowLeft: chosen - 1, Home: 0, End: days.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const next = (to + days.length) % days.length;
    setChosen(next);
    row.current?.querySelectorAll<HTMLElement>("[role=tab]")[next]?.focus();
  };

  return (
    <section aria-label="Your week, day by day" className="rounded-xl bg-panel p-2">
      <div ref={row} role="tablist" aria-label="Choose a day" onKeyDown={onKey}>
        <Glide on={day.key} className="grid grid-cols-7" highlight="rounded-[1.125rem] bg-surface">
          {days.map((d, i) => {
            const size = d.left ? 2 + (d.left / most) * 2.25 : d.total ? 1.75 : 0.625;
            return (
              <button key={d.key} id={`${id}-tab-${i}`} type="button" role="tab" aria-selected={i === chosen} aria-controls={`${id}-panel`} tabIndex={i === chosen ? 0 : -1}
                data-choice data-on={i === chosen || undefined} onClick={() => setChosen(i)}
                aria-label={`${d.today ? "Today, " : ""}${d.name} ${d.number}: ${d.left ? `${d.left} to finish` : d.total ? "all done" : "nothing due"}`}
                className="group flex flex-col items-center rounded-[1.125rem] pt-3 pb-3.5 -outline-offset-2">
                <span className="flex h-20 w-full items-center justify-center px-1">
                  <span style={{ width: `${size}rem` }}
                    className={cx("flex aspect-square max-w-full items-center justify-center rounded-full transition-[width,scale] duration-500 ease-spring group-hover:scale-110 group-active:scale-95",
                      d.today ? "bg-marigold" : d.left ? "bg-ink/85 text-page" : d.total ? "border-[1.5px] border-muted text-soft" : "bg-edge")}>
                    {d.left ? <span className="display text-xl leading-none sm:text-2xl">{d.left}</span> : d.total ? <Check className="size-3.5" strokeWidth={2.5} /> : null}
                  </span>
                </span>
                <span className={cx("text-[0.8125rem]", i === chosen ? "font-medium text-ink" : "text-soft")}><span className="sm:hidden">{d.short.slice(0, 1)}</span><span className="hidden sm:inline">{d.today ? "Today" : d.short}</span></span>
                <span className="text-[0.8125rem] text-muted tabular-nums">{d.number}</span>
              </button>
            );
          })}
        </Glide>
      </div>
      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${chosen}`} className="px-3 pt-4 pb-2 sm:px-4">
        <div key={day.key} className="animate-[appear_300ms_var(--ease-out)]">{day.list}</div>
      </div>
    </section>
  );
}
