/* Web Push worker. It intentionally does not cache or intercept POS requests. */
function readActiveAccountId() {
  return new Promise((resolve) => {
    const request = indexedDB.open("bnw-push-device", 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains("device-state")) request.result.createObjectStore("device-state");
    };
    request.onerror = () => resolve(null);
    request.onsuccess = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains("device-state")) {
        database.close();
        resolve(null);
        return;
      }
      const transaction = database.transaction("device-state", "readonly");
      const read = transaction.objectStore("device-state").get("active-account-id");
      read.onsuccess = () => {
        const accountId = typeof read.result === "string" ? read.result : null;
        database.close();
        resolve(accountId);
      };
      read.onerror = () => {
        database.close();
        resolve(null);
      };
    };
  });
}

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data?.text() || "" };
  }

  const title = typeof payload.title === "string" && payload.title.trim()
    ? payload.title.slice(0, 90)
    : "Black&White";
  const body = typeof payload.body === "string" ? payload.body.slice(0, 220) : "";
  const tag = typeof payload.tag === "string" ? payload.tag.slice(0, 120) : undefined;
  const target = typeof payload.url === "string" && payload.url.startsWith("/") && !payload.url.startsWith("//")
    ? new URL(payload.url, self.location.origin).href
    : self.location.origin + "/";

  event.waitUntil((async () => {
    const activeAccountId = await readActiveAccountId();
    const recipientIds = Array.isArray(payload.recipient_auth_user_ids)
      ? payload.recipient_auth_user_ids.map(String)
      : [];
    if (!activeAccountId || !recipientIds.includes(activeAccountId)) return;
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const appIsFocused = windows.some((client) => client.visibilityState === "visible" && client.focused);
    if (appIsFocused) {
      for (const client of windows) client.postMessage({ type: "bnw-push-event", event_key: payload.event_key });
      return;
    }
    return self.registration.showNotification(title, {
      body,
      // Android's notification renderer does not reliably rasterize SVG
      // notification icons. Keep a dedicated PNG so the app is recognizable
      // in the notification shade instead of falling back to a gray square.
      icon: "/assets/black-white-notification.png",
      tag,
      renotify: false,
      data: { url: target },
    });
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = typeof event.notification.data?.url === "string"
    ? new URL(event.notification.data.url, self.location.origin)
    : new URL("/", self.location.origin);
  if (target.origin !== self.location.origin) return;

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin !== self.location.origin) continue;
      await client.navigate(target.href);
      return client.focus();
    }
    return self.clients.openWindow(target.href);
  })());
});
