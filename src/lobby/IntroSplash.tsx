import { footballLoadingMarkup, updateFootballLoading, wipeFootballLoading } from '../ui/football_loading';

const key = 'ff-broadcast-intro-seen';
export function showTourIntro(root: HTMLElement): () => void {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {};
  try {
    if (sessionStorage.getItem(key)) return () => {};
    sessionStorage.setItem(key,'1');
  } catch { /* A storage restriction must not block entry. */ }
  const splash = document.createElement('button');
  splash.className = 'football-loading tour-intro';
  splash.type = 'button';
  splash.setAttribute('aria-label','跳过开场');
  splash.innerHTML = footballLoadingMarkup('正在热身入场… · 点按跳过');
  root.append(splash);
  const start = performance.now();
  let frame = 0;
  const close = () => { cancelAnimationFrame(frame); splash.remove(); };
  const tick = (now: number) => {
    const progress = Math.min(100,(now-start)/13);
    updateFootballLoading(splash,progress);
    if (progress === 100) wipeFootballLoading(splash,close);
    else frame = requestAnimationFrame(tick);
  };
  splash.addEventListener('click',close,{once:true});
  splash.addEventListener('keydown',event => { if (event.key==='Escape') close(); });
  splash.focus({preventScroll:true});
  frame = requestAnimationFrame(tick);
  return close;
}
