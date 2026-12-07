/* Root deployment worker; emitted by pwa.config.mjs.
 * Inputs: scoped GET requests + explicit ACTIVATE_UPDATE message.
 * Outputs: network-first navigation, build-versioned precached JS/CSS shell, bounded small runtime cache.
 * Models/audio/textures remain network-only. Offline shell may load but full 3D play is NOT guaranteed.
 */
/* global self, caches, fetch, Response, URL */
const VERSION = '__PWA_VERSION__';
const PRECACHE = /*__PWA_PRECACHE__*/ [];
const PREFIX = 'ffhuddle-' + new URL(self.registration.scope).pathname + '-';
const SHELL = PREFIX + VERSION + '-shell';
const RUNTIME = PREFIX + VERSION + '-runtime';
const urlFor = path => new URL(path, self.registration.scope).href;
self.addEventListener('install', event => {
  event.waitUntil(caches.open(SHELL).then(cache => cache.addAll(PRECACHE.map(urlFor))));
  // No automatic skipWaiting: avoid replacing code/assets during a live game.
});
self.addEventListener('message', event => {
  if (event.data && event.data.type === 'ACTIVATE_UPDATE') self.skipWaiting();
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith(PREFIX) && name !== SHELL && name !== RUNTIME) await caches.delete(name);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request, url = new URL(request.url), scope = new URL(self.registration.scope);
  if (request.method !== 'GET' || url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  const relative = url.pathname.slice(scope.pathname.length);
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try { const response = await fetch(request); if (response.ok) return response; } catch {}
      return (await (await caches.open(SHELL)).match(urlFor('index.html'))) ||
        new Response('FF-HUDDLE offline: reconnect to load the game.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}});
    })());
    return;
  }
  if (url.search) return; // avoid caching arbitrary query variants
  if (PRECACHE.includes(relative)) {
    event.respondWith((async () => (await (await caches.open(SHELL)).match(request)) || fetch(request))());
    return;
  }
  // Never bulk-cache assets or opaque cross-origin responses; no unbounded GLB downloads.
  if (!/^pwa-icon-(180|192|512)\.png$/.test(relative)) return;
  event.respondWith((async () => {
    const cache = await caches.open(RUNTIME), cached = await cache.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok && response.type !== 'opaque') {
      await cache.put(request,response.clone());
      const keys = await cache.keys();
      for (const key of keys.slice(0,Math.max(0,keys.length-8))) await cache.delete(key);
    }
    return response;
  })());
});
