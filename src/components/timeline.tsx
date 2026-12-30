import type { TimelineStep } from "@/server/workspaces";
import { cx } from "./ui";

/** Four stages, joined by a line that is solid as far as the project has got. */
export function Timeline({ steps, onColour }: { steps: TimelineStep[]; onColour?: boolean }) {
  return (
    <ol className="grid gap-y-0 sm:grid-cols-4">
      {steps.map((s, i) => {
        const reached = s.state !== "next";
        const lineOn = steps[i + 1] && steps[i + 1]!.state !== "next";
        return (
          <li key={s.stage} aria-current={s.state === "now" ? "step" : undefined} className="relative flex gap-3 pb-5 sm:block sm:pb-0">
            {i < steps.length - 1 && (
              <span aria-hidden="true" className={cx("absolute top-3 left-[0.6875rem] h-full w-0.5 sm:top-[0.6875rem] sm:left-0 sm:h-0.5 sm:w-full", onColour ? (lineOn ? "bg-white" : "bg-white/40") : lineOn ? "bg-client" : "bg-line")} />
            )}
            <span aria-hidden="true" className="relative flex size-6 shrink-0 items-center justify-center sm:-ml-1">
              <span className={cx("rounded-full border-2", s.state === "now" && onColour ? "size-6 border-marigold bg-marigold" : "size-4",
                s.state === "now" && onColour ? "" : onColour ? (reached ? "border-white bg-white" : "border-white bg-client") : reached ? "border-client-ink bg-client" : "border-edge bg-page")} />
            </span>
            <span className="block sm:mt-2 sm:pr-4">
              <span className={cx("block", s.state === "now" ? "font-semibold" : onColour ? "font-medium" : s.state === "next" ? "text-soft" : "font-medium")}>{s.label}</span>
              <span className={cx("block text-[0.8125rem]", onColour ? "text-white" : "text-muted")}>{s.note}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
