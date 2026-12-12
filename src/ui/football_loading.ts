import './football_loading.css';

let serial = 0;
const BALL = 'M12 61C50 8 154 8 192 61C154 114 50 114 12 61Z';

export function footballLoadingMarkup(message: string, progress = 0): string {
  const mask = 'ff-ball-fill-' + ++serial;
  return `<span class="football-load-inner">
    <svg class="football-load-ball" viewBox="0 0 204 122" aria-hidden="true">
      <defs><clipPath id="${mask}"><path d="${BALL}"/></clipPath></defs>
      <path d="${BALL}" fill="#303741"/>
      <g clip-path="url(#${mask})"><g class="football-liquid" style="--liquid-y:${101*(1-progress/100)}px">
        <path class="football-wave" d="M-160 10q25 -8 50 0t50 0t50 0t50 0t50 0t50 0t50 0t50 0t50 0t50 0V130H-160Z" fill="#ff5e1a"/>
      </g></g>
      <path d="${BALL}" fill="none" stroke="#ecedf0" stroke-width="3"/>
      <g fill="none" stroke="#fff7f1" stroke-width="4" stroke-linecap="round">
        <path d="M68 61h68M78 54v14m12-14v14m12-14v14m12-14v14m12-14v14"/>
        <path d="M43 34q-6 27 0 54M161 34q6 27 0 54" opacity=".66"/>
      </g>
    </svg>
    <span class="football-load-percent" role="progressbar" aria-label="加载进度" aria-valuenow="${progress}">${String(progress).padStart(2,'0')}%</span>
    <span data-load-detail>${message}</span>
  </span>`;
}

export function updateFootballLoading(root: HTMLElement, progress: number, text?: string): void {
  const percent = Math.min(100,Math.max(0,Math.round(progress)));
  root.querySelector<SVGElement>('.football-liquid')?.style.setProperty('--liquid-y',101*(1-percent/100)+'px');
  const counter = root.querySelector('.football-load-percent');
  if (counter) {
    counter.textContent = String(percent).padStart(2,'0')+'%';
    counter.setAttribute('aria-valuenow',String(percent));
  }
  if (text !== undefined) root.querySelector('[data-load-detail]')!.textContent = text;
}

export function wipeFootballLoading(root: HTMLElement, done: () => void): void {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { done(); return; }
  root.addEventListener('animationend',event => {
    if (event.target === root && event.animationName === 'football-reveal') done();
  });
  root.classList.add('football-wipe');
}
