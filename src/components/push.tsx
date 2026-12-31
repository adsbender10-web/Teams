"use client";

import { useEffect, useState } from "react";
import { button, cx } from "./ui";

/** Remembered per person, so someone else who signs in here isn't switched on as well. */
const flag = (userId: string) => `push:${userId}`;
const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function talk(method: "GET" | "POST" | "DELETE" | "PUT", body?: object): Promise<{ key?: string; error?: string }> {
  const response = await fetch("/api/push", { method, body: body && JSON.stringify(body), headers: body && { "content-type": "application/json" }, cache: "no-store" });
  if (!response.ok && response.status !== 400) throw new Error(String(response.status));
  return response.json();
}

const bytes = (key: string) => Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** Signs this device up with the browser's service and tells the server. Safe to repeat. */
async function subscribe(): Promise<void> {
  const { key } = await talk("GET");
  const worker = await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  const wanted = bytes(key!);
  let device = await worker.pushManager.getSubscription();
  const used = device?.options.applicationServerKey;
  if (device && used && !new Uint8Array(used).every((b, i) => b === wanted[i])) { await device.unsubscribe(); device = null; }
  device ??= await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: wanted });
  const { error } = await talk("POST", device.toJSON());
  if (error) throw new Error(error);
}
const current = async () => (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();

/** A device is forgotten when its sign-in ends. This brings it back once the same person signs in again, and ends it when it's someone else. */
export function PushKeeper({ userId }: { userId: string }) {
  useEffect(() => {
    if (!supported() || Notification.permission !== "granted") return;
    void (localStorage.getItem(flag(userId)) ? subscribe() : current().then((device) => device?.unsubscribe())).catch(() => {});
  }, [userId]);
  return null;
}

type State = "looking" | "none" | "iphone" | "blocked" | "off" | "on";

export function PushSettings({ userId, about }: { userId: string; about: string }) {
  const [state, setState] = useState<State>("looking");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ words: string; bad?: boolean }>();
  useEffect(() => {
    if (!supported()) setState(/iPhone|iPad/.test(navigator.userAgent) ? "iphone" : "none");
    else if (Notification.permission === "denied") setState("blocked");
    else setState(Notification.permission === "granted" && localStorage.getItem(flag(userId)) ? "on" : "off");
  }, [userId]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setNote(undefined);
    // A browser that never did this before can need half a minute to reach its own service.
    const slow = setTimeout(() => setNote({ words: "Still working. The first time can take half a minute." }), 4000);
    await work().then(() => setNote((n) => n?.words.startsWith("Still") ? undefined : n), () => setNote({ words: "That didn’t work. Check your connection, then try again.", bad: true }));
    clearTimeout(slow);
    setBusy(false);
  };
  const turnOn = () => run(async () => {
    const answer = await Notification.requestPermission();
    if (answer !== "granted") { setState(answer === "denied" ? "blocked" : "off"); return; }
    await Promise.race([subscribe(), new Promise((_, fail) => setTimeout(() => fail(new Error("Too slow")), 60_000))]);
    localStorage.setItem(flag(userId), "on");
    setState("on");
  });
  const turnOff = () => run(async () => {
    const device = await current();
    if (device) { await talk("DELETE", { endpoint: device.endpoint }); await device.unsubscribe(); }
    localStorage.removeItem(flag(userId));
    setState("off");
  });
  const test = () => run(async () => {
    await subscribe(); // Just after signing in, the server may not know this device again yet.
    const { error } = await talk("PUT", { endpoint: (await current())?.endpoint });
    setNote(error ? { words: error, bad: true } : { words: "Sent. If nothing appears, check that this device allows notifications from your browser." });
  });

  const words: Record<State, string> = {
    looking: "", on: "On for this device, also while the app is closed. Signing out stops them.", off: "Off on this device.",
    blocked: "Your browser blocks them for this website. Allow notifications in the browser’s settings for this site, then reload this page.",
    iphone: "On an iPhone or iPad, first add the app to your Home Screen: open it in Safari, tap Share, then Add to Home Screen. Open it from there and come back to this page.",
    none: "This browser can’t show them. Try Chrome, Edge, Firefox or Safari.",
  };
  return (
    <>
      <p className="mt-1.5 text-soft">{about}</p>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-y border-line py-4">
        <div className="min-w-0 flex-1 basis-60"><p className="font-semibold">This device</p><p className="text-soft">{words[state]}</p></div>
        <div className="flex flex-wrap gap-1">
          {state === "on" && <button type="button" disabled={busy} onClick={test} className={button()}>Send a test</button>}
          {state === "on" && <button type="button" disabled={busy} onClick={turnOff} className={button("quiet")}>Turn off</button>}
          {state === "off" && <button type="button" disabled={busy} onClick={turnOn} className={button("primary")}>{busy ? "Turning on" : "Turn on"}</button>}
        </div>
      </div>
      <p role="status" className={cx("mt-2", note?.bad ? "text-alert" : "text-soft")}>{note?.words}</p>
    </>
  );
}
