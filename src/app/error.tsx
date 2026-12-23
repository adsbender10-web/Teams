"use client";

import { button } from "@/components/ui";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="mx-auto max-w-md px-6 py-24">
      <h1 className="text-2xl">This page didn’t load</h1>
      <p className="mt-2 mb-6 text-soft">Nothing you saved was lost. Try again, and if it keeps happening, tell whoever looks after the app.</p>
      <button type="button" onClick={reset} className={button("primary")}>Try again</button>
    </main>
  );
}
