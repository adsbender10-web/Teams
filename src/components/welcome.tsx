import type { ReactNode } from "react";
import { Logo, Mark } from "./logo";

/** The split page used for signing in and accepting an invite. */
export function Welcome({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return (
    <main className="grid min-h-dvh grid-rows-[auto_1fr] lg:grid-cols-[2fr_3fr] lg:grid-rows-1">
      <div className="flex items-center justify-center bg-pine px-6 py-8 text-white lg:py-16">
        <Logo className="h-8 lg:hidden" />
        <Mark className="hidden h-[min(60vh,30rem)] text-pine-2 lg:block" />
      </div>
      <div className="flex justify-center px-6 py-12 lg:items-center">
        <div className="w-full max-w-sm">
          <h1 className="text-[1.625rem] leading-tight">{title}</h1>
          <p className="mt-2 mb-7 text-soft">{intro}</p>
          {children}
        </div>
      </div>
    </main>
  );
}
