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
  event.waitUntil(caches.open(SHELL).then(cache => cache.addAll(PRECACHE.map(urlFor))).then(() => self.skipWaiting()));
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
      try { const response = await fetch(request); if (response.ok) return response; } catch {}
      const cached = await (await caches.open(SHELL)).match(urlFor('index.html'));
      if(cached)return cached;
      // Some hosts reject query/deep-link navigation while the canonical entry still works.
      try { const response=await fetch(urlFor('index.html'),{cache:'reload'});if(response.ok)return response; } catch {}
      return new Response('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FF-HUDDLE 连接恢复</title><body style="background:#111827;color:white;font:18px system-ui;padding:8vw"><h1>暂时无法加载球场</h1><p>请检查网络，或清理旧版离线缓存后重新打开。球员与更衣室设置不会被清除。</p><p><a style="color:#67e8f9" href="'+urlFor('index.html')+'">重新加载</a></p><p><a style="color:#fde047" href="'+urlFor('recover.html')+'">修复旧缓存并重新进入</a></p></body></html>',{status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}});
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
