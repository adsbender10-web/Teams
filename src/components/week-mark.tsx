"use client";

import { useEffect, useRef, useState } from "react";
import { cx } from "./ui";

/** Where the seven dots of the logo sit, in the order they are drawn: along the top, then down. One for each day. */
const DOTS = [[26.58, 26.58], [49.34, 26.58], [72.1, 26.58], [60.72, 46.29], [49.34, 66], [37.96, 85.71], [26.58, 105.42]] as const;
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** The seven as a living week: today's dot is lit, and the dots lean away from the pointer. */
export function WeekMark({ className }: { className?: string }) {
  const svg = useRef<SVGSVGElement>(null);
  const [today, setToday] = useState<number | null>(null); // Known only on this device, so it lights up after the page has arrived.
  useEffect(() => setToday((new Date().getDay() + 6) % 7), []);

  const lean = (event: React.PointerEvent) => {
    const el = svg.current;
    if (!el || event.pointerType !== "mouse") return;
    const matrix = el.getScreenCTM();
    if (!matrix) return;
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    el.querySelectorAll<SVGGElement>("[data-dot]").forEach((dot, i) => {
      const [dx, dy] = [DOTS[i]![0] - p.x, DOTS[i]![1] - p.y];
      const far = Math.hypot(dx, dy) || 1;
      const push = Math.max(0, 1 - far / 38) * 7;
      dot.style.translate = `${(dx / far) * push}px ${(dy / far) * push}px`;
    });
  };
  const rest = () => svg.current?.querySelectorAll<SVGGElement>("[data-dot]").forEach((dot) => { dot.style.translate = "0 0"; });

  return (
    <div onPointerMove={lean} onPointerLeave={rest} className={cx("flex flex-col items-center justify-center", className)}>
      <svg ref={svg} viewBox="6 6 86.7 120" className="h-[min(58vh,30rem)]" aria-hidden="true">
        {DOTS.map(([cx_, cy], i) => (
          <g key={i} data-dot className="transition-[translate] duration-700 ease-spring motion-reduce:transition-none">
            <circle cx={cx_} cy={cy} r="10.58" style={{ animation: `land 700ms ${i * 70}ms var(--ease-spring) backwards` }}
              className={cx("transition-[fill] duration-700", i === today ? "fill-marigold" : "fill-pine-2")} />
          </g>
        ))}
      </svg>
      <p className="display mt-8 h-8 text-2xl text-white/85">{today !== null && <span className="animate-[appear_900ms_500ms_backwards]">It’s {DAYS[today]}.</span>}</p>
    </div>
  );
}
