// Kill-switch service worker. The app no longer registers a service worker, but browsers that installed one
// earlier keep asking for /sw.js; this removes it, clears its caches and reloads open tabs.
// (Previously served dynamically by server.ts, which Firebase Hosting cannot do.)
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
      .then(() => self.registration.unregister())
      .then(() => self.clients.matchAll({ type: 'window' }))
      .then((clients) => {
        for (const client of clients) client.navigate(client.url);
      })
  );
});
