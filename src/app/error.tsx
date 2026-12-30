"use client";

import { button } from "@/components/ui";

export default function ErrorPage({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <main className="mx-auto max-w-md px-6 py-24">
      <h1 className="text-4xl">This page didn’t load</h1>
      <p className="mt-2 mb-6 text-soft">Nothing you saved was lost. Try again, and if it keeps happening, tell whoever looks after the app.</p>
      <button type="button" onClick={() => retry()} className={button("primary")}>Try again</button>
      {error.digest && <p className="mt-6 text-[0.8125rem] text-muted">Error code {error.digest}</p>}
    </main>
  );
}
