// An installed client needs a live desktop. Never cache the client, chats or pairing data.
self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(
    fetch(event.request).catch(
      () =>
        new Response(
          `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
        <meta name="color-scheme" content="light dark"><title>Wavefunction Remote</title>
        <style>body{margin:12vh 8vw;font:16px system-ui;text-align:center}a{color:inherit}</style>
        <h2>You’re offline</h2><p>Connect to the internet to open Wavefunction.</p><a href="/">Try again</a>`,
          {
            headers: {
              "Content-Type": "text/html; charset=utf-8",
              "Cache-Control": "no-store",
            },
          },
        ),
    ),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((windows) => {
        for (const client of windows)
          client.postMessage(event.notification.data);
        if (windows.length === 1) return windows[0].focus();
      }),
  );
});
