'use strict';
// Keeps the site's versioned files (scripts and styles carrying ?wg=<build>) on the device: they never change for a
// given build, so the next openings read them without waiting for the network. Everything else, the API above all,
// goes to the network untouched. A new build has new addresses: its files replace the old copies as they are used.
const CACHE = 'wolfguard-files';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', event => {
  const request = event.request, url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || !url.searchParams.has('wg')) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const kept = await cache.match(request);
    if (kept) return kept;
    const response = await fetch(request);
    if (response.ok && response.type === 'basic') {
      await cache.put(request, response.clone());
      // Copies of the same file from older builds are dropped.
      for (const old of await cache.keys()) {
        const oldUrl = new URL(old.url);
        if (oldUrl.pathname === url.pathname && oldUrl.search !== url.search) await cache.delete(old);
      }
    }
    return response;
  })());
});
