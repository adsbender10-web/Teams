"use client";

import { useSyncExternalStore } from "react";

/** The unlocked private key. Kept only in this tab's memory: it goes on reload, on sign-out, or after a quiet spell. */
const QUIET_MS = 15 * 60_000;
type Session = "loading" | "unsupported" | "locked" | { userId: string; privateKey: CryptoKey };

let current: Session = "locked";
let lastUsed = 0;
let watching = false;
const listeners = new Set<() => void>();

function set(next: Session) {
  current = next;
  listeners.forEach((tell) => tell());
}
const used = () => { lastUsed = Date.now(); };
const lockIfQuiet = () => { if (typeof current === "object" && Date.now() - lastUsed > QUIET_MS) lock(); };

export function lock() { set("locked"); }

export function keepUnlocked(userId: string, privateKey: CryptoKey) {
  used();
  if (!watching) {
    watching = true;
    for (const event of ["pointerdown", "keydown"]) addEventListener(event, () => { lockIfQuiet(); used(); }, { capture: true, passive: true });
    document.addEventListener("visibilitychange", lockIfQuiet);
    setInterval(lockIfQuiet, 20_000);
  }
  set({ userId, privateKey });
}

const subscribe = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; };
/** "loading" on the server and for the first moment in the browser, so no vault password form exists before our code runs it. */
export const useVaultSession = () => useSyncExternalStore<Session>(subscribe, () => (globalThis.crypto?.subtle ? current : "unsupported"), () => "loading");
