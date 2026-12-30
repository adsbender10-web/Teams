import type { ReactNode } from "react";
import { hasName, type Brand } from "@/lib/brand";
import { AgencyPicture, Logo } from "./logo";
import { WeekMark } from "./week-mark";
import { cx } from "./ui";

/** The split page used for signing in, signing up and accepting an invite. It carries the agency's name and logo once it's known which one. */
export function Welcome({ title, intro, brand = null, children }: { title: string; intro: string; brand?: Brand | null; children: ReactNode }) {
  return (
    <main className="grid min-h-dvh grid-rows-[auto_1fr] p-2 lg:grid-cols-[2fr_3fr] lg:grid-rows-1">
      <div className="relative flex items-center justify-center overflow-hidden rounded-xl bg-pine px-6 py-8 text-white lg:py-16">
        <Logo brand={brand} className={cx(brand ? "lg:hidden" : "lg:absolute lg:top-8 lg:left-8")} />
        {brand ? (
          <div className="hidden max-w-full flex-col items-center gap-7 text-center lg:flex">
            {brand.logo && <AgencyPicture logo={brand.logo} name={hasName(brand.logo) ? brand.name : ""} className="h-36 max-w-full rounded-xl p-6" />}
            {!hasName(brand.logo) && <p className="display max-w-full text-5xl break-words">{brand.name}</p>}
          </div>
        ) : <WeekMark className="hidden size-full lg:flex" />}
      </div>
      <div className="flex justify-center px-5 py-12 lg:items-center">
        <div className="w-full max-w-sm">
          <h1 className="text-[2.25rem] break-words sm:text-[2.75rem]">{title}</h1>
          <p className="mt-3 mb-8 text-soft">{intro}</p>
          {children}
        </div>
      </div>
    </main>
  );
}
