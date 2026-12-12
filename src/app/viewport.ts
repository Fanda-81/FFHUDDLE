let frame:HTMLElement|undefined;
export function setViewportFrame(value?:HTMLElement){frame=value;}
export const viewportWidth=()=>frame?.clientWidth || Math.round(Math.min(innerWidth,window.visualViewport?.width??innerWidth));
export const viewportHeight=()=>frame?.clientHeight || Math.round(Math.min(innerHeight,window.visualViewport?.height??innerHeight));
export function installViewport():()=>void{
 const sync=()=>{document.documentElement.style.setProperty('--app-height',viewportHeight()+'px');document.documentElement.style.setProperty('--app-width',viewportWidth()+'px');};
 const visual=()=>{sync();window.dispatchEvent(new Event('resize'));};
 sync();window.addEventListener('resize',sync);window.visualViewport?.addEventListener('resize',visual);window.visualViewport?.addEventListener('scroll',visual);
 return()=>{window.removeEventListener('resize',sync);window.visualViewport?.removeEventListener('resize',visual);window.visualViewport?.removeEventListener('scroll',visual);};
}

/** Detects iPad / iPadOS tablet & standalone PWA environment (supports ?ipad_pwa=1 QA override). */
export function detectIpadPwaEnvironment(
  ua = typeof navigator !== 'undefined' ? navigator.userAgent : '',
  maxTouchPoints = typeof navigator !== 'undefined' ? navigator.maxTouchPoints ?? 0 : 0,
  isStandalone = typeof window !== 'undefined' &&
    (Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches) ||
      Boolean((navigator as { standalone?: boolean } | undefined)?.standalone)),
  search = typeof window !== 'undefined' ? window.location.search : '',
): boolean {
  if (/(?:^|[?&])ipad_pwa=1(?:&|$)/i.test(search)) return true;
  const isIpad = /\biPad\b/i.test(ua) || (maxTouchPoints > 1 && /Macintosh|iPad/i.test(ua));
  if (isIpad) return true;
  const isTabletStandalone = isStandalone && maxTouchPoints > 1 && !/\biPhone\b/i.test(ua);
  return isTabletStandalone;
}
