// Shows notifications while the app is closed. It keeps nothing and never touches other requests.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let note = {};
  try { note = event.data.json(); } catch { /* The browser wants to see something for every message. */ }
  event.waitUntil(self.registration.showNotification(note.title || "Something new", { body: note.body, tag: note.tag, icon: "/icon-192.png", data: { href: note.href || "/" } }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data.href, self.location.origin);
  if (url.origin !== self.location.origin) return;
  event.waitUntil((async () => {
    const [open] = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (!open) return self.clients.openWindow(url.href);
    await open.focus();
    return open.navigate(url.href).catch(() => self.clients.openWindow(url.href));
  })());
});
