/**
 * Browser-only adapter (intentionally OUTSIDE src/logic). Input: actual browser element/container.
 * Output: typed request results/disposer. Gemini imports here and calls installAutoFullscreen from startup.
 * No module-level DOM access: safe to import in Node; request occurs synchronously in a trusted gesture.
 */
export type FullscreenResult = 'entered' | 'standalone' | 'unsupported' | 'denied';
type LegacyElement = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };
type LegacyDocument = Document & { webkitFullscreenElement?: Element };
export async function requestGameFullscreen(target: HTMLElement): Promise<FullscreenResult> {
  const doc = target.ownerDocument as LegacyDocument, win = doc.defaultView;
  if (!win) return 'unsupported';
  if (win.matchMedia('(display-mode: standalone)').matches || (win.navigator as Navigator & { standalone?:boolean }).standalone) return 'standalone';
  if (doc.fullscreenElement || doc.webkitFullscreenElement) return 'entered';
  try {
    if (target.requestFullscreen) await target.requestFullscreen();
    else if ((target as LegacyElement).webkitRequestFullscreen) await (target as LegacyElement).webkitRequestFullscreen!();
    else return 'unsupported'; // iPhone fallback is Add to Home Screen, not video-only fullscreen.
    return doc.fullscreenElement || doc.webkitFullscreenElement ? 'entered' : 'denied';
  } catch { return 'denied'; }
}
export function installAutoFullscreen(target: HTMLElement, onResult?: (result:FullscreenResult)=>void): () => void {
  let pending = false, completed = false;
  const attempt = () => {
    if (pending || completed) return;
    pending = true;
    void requestGameFullscreen(target).then(result => {
      pending = false;
      completed = result === 'entered' || result === 'standalone' || result === 'unsupported';
      onResult?.(result);
    });
  };
  // Passive handlers never prevent gameplay touches. Denied requests retry on the next gesture.
  target.addEventListener('pointerdown',attempt,{passive:true});
  target.addEventListener('keydown',attempt);
  return () => { target.removeEventListener('pointerdown',attempt); target.removeEventListener('keydown',attempt); };
}
export async function registerGameServiceWorker(baseUrl: string, navigatorPort: Navigator): Promise<ServiceWorkerRegistration | undefined> {
  if (!('serviceWorker' in navigatorPort)) return undefined;
  const base = new URL(baseUrl);
  if (base.protocol !== 'https:' && base.hostname !== 'localhost' && base.hostname !== '127.0.0.1') return undefined;
  // Explicit absolute deployment base ending in "/" supports subdirectory hosting.
  if (!base.pathname.endsWith('/')) throw new Error('PWA baseUrl must end in /');
  const reg = await navigatorPort.serviceWorker.register(new URL('sw.js', base).href, {
    scope: base.href,
    updateViaCache: 'none',
  });
  void reg.update?.().catch(() => {});
  return reg;
}
