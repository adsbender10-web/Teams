"use client";

import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cx } from "./ui";

type Place = { x: number; y: number; w: number; h: number };

/**
 * Slides one highlight between the choices inside it. The chosen one carries `data-on`, and every choice `data-choice`.
 * It moves the moment something is pressed, without waiting for the next page.
 */
export function Glide({ on, className, highlight, children }: { on: string; className?: string; highlight: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const [ready, setReady] = useState(false);

  const moveTo = useCallback((el: HTMLElement | null | undefined) => {
    const from = box.current?.getBoundingClientRect();
    if (!el || !from) return setPlace(null);
    const to = el.getBoundingClientRect();
    if (!to.width) return setPlace(null); // Hidden, as in a closed menu.
    setPlace({ x: to.left - from.left + box.current!.scrollLeft, y: to.top - from.top + box.current!.scrollTop, w: to.width, h: to.height });
  }, []);

  useLayoutEffect(() => {
    const chosen = () => moveTo(box.current?.querySelector<HTMLElement>("[data-on]"));
    chosen();
    const frame = requestAnimationFrame(() => setReady(true)); // Not before, or it would fly in from the corner.
    const watch = new ResizeObserver(chosen);
    if (box.current) watch.observe(box.current);
    return () => { cancelAnimationFrame(frame); watch.disconnect(); };
  }, [on, moveTo]);

  return (
    <div ref={box} className={cx("relative isolate", className)}
      onClick={(event) => { if (!event.metaKey && !event.ctrlKey && !event.shiftKey) { const el = (event.target as HTMLElement).closest<HTMLElement>("[data-choice]"); if (el) moveTo(el); } }}>
      {place && <span aria-hidden="true" className={cx("pointer-events-none absolute top-0 left-0 -z-10", ready && "transition-[translate,width,height] duration-500 ease-spring", highlight)}
        style={{ translate: `${place.x}px ${place.y}px`, width: place.w, height: place.h }} />}
      {children}
    </div>
  );
}
