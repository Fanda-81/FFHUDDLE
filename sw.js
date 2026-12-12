/* Root deployment worker; emitted by pwa.config.mjs.
 * Inputs: scoped GET requests + explicit ACTIVATE_UPDATE message.
 * Outputs: network-first sanitized HTML navigation (never triggers empty .htm downloads on CDN reset/attachment headers),
 * build-versioned precached JS/CSS shell, bounded small runtime cache.
 * Models/audio/textures remain network-only. Offline shell may load but full 3D play is NOT guaranteed.
 */
/* global self, caches, fetch, Response, URL */
const VERSION = '__PWA_VERSION__';
const PRECACHE = /*__PWA_PRECACHE__*/ [];
const PREFIX = 'ffhuddle-' + new URL(self.registration.scope).pathname + '-';
const SHELL = PREFIX + VERSION + '-shell';
const RUNTIME = PREFIX + VERSION + '-runtime';
const urlFor = path => new URL(path, self.registration.scope).href;

/** Buffers & validates HTML navigation bodies and strips attachment/octet-stream headers so Edge/Chrome never downloads empty .htm files. */
async function sanitizeHtmlResponse(response) {
  if (!response || !response.ok || response.type === 'opaque') return null;
  let text = '';
  try {
    text = await response.text();
  } catch {
    return null;
  }
  if (!text || text.trim().length < 10) return null;
  return new Response(text, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Disposition': 'inline',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
    },
  });
}

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(SHELL)
      .then(cache => cache.addAll(PRECACHE.map(urlFor)))
      .then(() => self.skipWaiting()),
  );
  // Activate only after the complete shell is cached. Never force-reload a running game.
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
  if (request.mode === 'navigate' && /^live(?:\.html|\/)?$/.test(relative)) return;
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL);
      // 1. Fresh network navigation (buffered & sanitized so ERR_CONNECTION_RESET / attachment headers never trigger empty .htm download)
      try {
        const clean = await sanitizeHtmlResponse(await fetch(request, { cache: 'no-store' }));
        if (clean) {
          if (typeof cache.put === 'function') void cache.put(urlFor('index.html'), clean.clone()).catch(() => {});
          return clean;
        }
      } catch {}
      // 2. Retry canonical index.html once in case the initial CDN/TLS stream reset or rejected query params
      try {
        const clean = await sanitizeHtmlResponse(await fetch(urlFor('index.html'), { cache: 'reload' }));
        if (clean) {
          if (typeof cache.put === 'function') void cache.put(urlFor('index.html'), clean.clone()).catch(() => {});
          return clean;
        }
      } catch {}
      // 3. Offline / CDN outage fallback: sanitized cached shell (never raw headers)
      try {
        const cached = await sanitizeHtmlResponse(await cache.match(urlFor('index.html')));
        if (cached) return cached;
      } catch {}
      // 4. Clean inline recovery HTML (never empty/downloadable)
      return new Response(
        '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FF-HUDDLE 连接恢复</title><body style="background:#111827;color:white;font:18px system-ui;padding:8vw"><h1>暂时无法加载球场</h1><p>检测到网络连接波动或旧缓存冲突，请点击下方重新进入或一键修复缓存（球员与更衣室设置不会被清除）。</p><p><a style="color:#67e8f9" href="' + urlFor('index.html') + '">重新加载</a></p><p><a style="color:#fde047" href="' + urlFor('recover.html') + '">修复旧缓存并重新进入</a></p></body></html>',
        { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Disposition': 'inline', 'Cache-Control': 'no-store' } },
      );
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
      await cache.put(request, response.clone());
      const keys = await cache.keys();
      for (const key of keys.slice(0, Math.max(0, keys.length - 8))) await cache.delete(key);
    }
    return response;
  })());
});
