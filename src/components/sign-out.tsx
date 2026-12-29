"use client";

import { LogOut } from "lucide-react";
import { useState } from "react";
import { signOutAction } from "@/app/actions";
import { lock } from "./vault-session";

/** Loads the sign-in page from scratch, so nothing this person saw stays in the tab for the next one. */
export function SignOut({ className }: { className: string }) {
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  const label = state === "failed" ? "You’re still signed in. Try signing out again" : "Sign out";
  return (
    <button type="button" disabled={state === "busy"} aria-label={label} title={label} className={className}
      onClick={async () => {
        setState("busy");
        lock();
        try {
          await signOutAction();
          window.location.replace("/sign-in");
        } catch {
          setState("failed");
        }
      }}>
      <LogOut className={state === "failed" ? "size-5 text-marigold" : "size-5"} />
    </button>
  );
}
