/* Lightworld Connect development preview: network-first, offline fallback.
 * Never cache authenticated responses, APIs, purchases or customer documents.
 * The only cached resource is the intentionally public, static offline page.
 */
'use strict';
const OFFLINE_CACHE = 'lwc-preview-offline-v2';
const OFFLINE_URL = '/offline.html';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(OFFLINE_CACHE)
      .then((cache) => cache.add(new Request(OFFLINE_URL, { cache: 'reload' })))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((key) => key.startsWith('lwc-preview-offline-') && key !== OFFLINE_CACHE)
        .map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || request.mode !== 'navigate') return;
  const target = new URL(request.url);
  if (target.origin !== self.location.origin || target.pathname.startsWith('/api/')) return;

  // Every online navigation goes directly to the network; it is NEVER saved.
  // On a network failure, use only the generic, non-personal offline screen.
  event.respondWith(
    // Explicitly bypass the HTTP cache. A previously visited static page
    // must not be mistaken for fresh network access during an outage.
    fetch(request, { cache: 'no-store' }).catch(async () => {
      const cache = await caches.open(OFFLINE_CACHE);
      return (await cache.match(OFFLINE_URL)) || Response.error();
    })
  );
});
