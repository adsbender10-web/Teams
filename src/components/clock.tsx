"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { clockInAction, clockOutAction } from "@/app/actions";
import { duration, RESULT_LABEL } from "@/lib/shifts";
import type { MyClock } from "@/server/attendance";
import { cx } from "./ui";

/** Time passed since the server answered, so a wrong clock on this device doesn't matter. */
function useNow(asOf: number) {
  const [now, setNow] = useState(asOf);
  useEffect(() => {
    const began = performance.now();
    const timer = setInterval(() => setNow(asOf + performance.now() - began), 5_000);
    return () => clearInterval(timer);
  }, [asOf]);
  return now;
}

/** A team member's own clock. It stays in sight on every page, also on phones. */
export function Clock({ clock, asOf }: { clock: MyClock; asOf: number }) {
  const now = useNow(asOf);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string>();
  const changesAt = "changesAt" in clock ? clock.changesAt?.getTime() : undefined;
  useEffect(() => {
    if (!changesAt) return;
    const timer = setTimeout(() => router.refresh(), Math.min(changesAt - asOf + 1_000, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [changesAt, asOf, router]);

  if (clock.state === "none" || clock.state === "off") return null;
  const press = (action: typeof clockInAction) => start(async () => {
    setError((await action().catch(() => ({ error: "That didn’t go through. Check your connection, then try again." }))).error);
  });
  const active = clock.state === "ready" || clock.state === "on" || clock.state === "out";
  const minutes = active ? clock.minutes + (clock.since ? Math.max(0, Math.floor((now - clock.since.getTime()) / 60_000)) : 0) : 0;
  const [title, detail] =
    clock.state === "leave" ? ["On leave", "Enjoy your time off."]
    : clock.state === "before" ? [`Shift at ${clock.start}`, `Clock in from ${clock.opens}.`]
    : clock.state === "done" ? [RESULT_LABEL[clock.result], clock.minutes ? `You worked ${duration(clock.minutes)}.` : "Your shift is over."]
    : clock.state === "ready" ? ["Not clocked in", `Shift ${clock.start} to ${clock.end}`]
    : [duration(minutes), clock.state === "on" ? `Working until ${clock.end}` : "Clocked out for now"];

  return (
    <section aria-label="Your shift" className="border-t border-pine-2 px-4 py-3 lg:mx-3 lg:mb-4 lg:rounded-md lg:border lg:px-3">
      <div className="flex items-center justify-between gap-3 lg:block">
        <div className="min-w-0">
          <p className="flex items-center gap-2 font-semibold tabular-nums">{clock.state === "on" && <span aria-hidden="true" className="size-2 rounded-full bg-marigold" />}{title}</p>
          <p className="text-[0.8125rem] text-[#c5d5ce]">{detail}</p>
        </div>
        {active && (
          <button type="button" disabled={pending} onClick={() => press(clock.state === "on" ? clockOutAction : clockInAction)}
            className={cx("min-h-10 shrink-0 rounded-md px-4 font-medium whitespace-nowrap transition-colors disabled:opacity-55 lg:mt-2.5 lg:min-h-9 lg:w-full", clock.state === "on" ? "border border-[#8fb0a4] text-white hover:bg-pine-2" : "bg-white text-pine hover:bg-badge")}>
            {clock.state === "on" ? "Clock out" : clock.state === "out" ? "Clock back in" : "Clock in"}
          </button>
        )}
      </div>
      {error && <p role="alert" className="mt-2 text-marigold">{error}</p>}
    </section>
  );
}
