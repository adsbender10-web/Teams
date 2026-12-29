"use client";

import "./globals.css";
import { button } from "@/components/ui";

/** Only when even the frame around the pages failed, so it brings its own. */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  return (
    <html lang="en">
      <body>
        <title>Something went wrong | 7DOT Teams</title>
        <main className="mx-auto max-w-md px-6 py-24">
          <h1 className="text-2xl">7DOT Teams didn’t load</h1>
          <p className="mt-2 mb-6 text-soft">Nothing you saved was lost. Wait a moment, then try again.</p>
          <button type="button" onClick={() => window.location.reload()} className={button("primary")}>Try again</button>
          {error.digest && <p className="mt-6 text-[0.8125rem] text-muted">Error code {error.digest}</p>}
        </main>
      </body>
    </html>
  );
}
