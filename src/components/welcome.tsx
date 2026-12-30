import type { ReactNode } from "react";
import { Logo } from "./logo";
import { WeekMark } from "./week-mark";

/** The split page used for signing in and accepting an invite. */
export function Welcome({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return (
    <main className="grid min-h-dvh grid-rows-[auto_1fr] p-2 lg:grid-cols-[2fr_3fr] lg:grid-rows-1">
      <div className="relative flex items-center justify-center overflow-hidden rounded-xl bg-pine px-6 py-8 text-white lg:py-16">
        <Logo className="h-7 lg:absolute lg:top-8 lg:left-8 lg:h-5.5" />
        <WeekMark className="hidden size-full lg:flex" />
      </div>
      <div className="flex justify-center px-5 py-12 lg:items-center">
        <div className="w-full max-w-sm">
          <h1 className="text-[2.25rem] sm:text-[2.75rem]">{title}</h1>
          <p className="mt-3 mb-8 text-soft">{intro}</p>
          {children}
        </div>
      </div>
    </main>
  );
}
