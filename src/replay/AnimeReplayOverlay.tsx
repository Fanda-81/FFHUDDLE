/**
 * Zero-GPU-Pass 2D Manga Impact Replay Overlay (Round 3)
 *
 * Pure DOM + inline SVG + GPU-composited CSS animations layered above the 3D WebGL canvas:
 * 1. Cinema letterbox bars (9dvh top/bottom + safe-area-inset) with pulsing ● REPLAY // HIGHLIGHT badge
 * 2. 2-frame cel-animated radial SVG speedlines around screen edges (center completely unobstructed!)
 * 3. 70ms climax Impact Frame flash + comic starburst triggered on Hit-Stop
 * 4. FF-HUDDLE street-comic slanted fiery-orange stamp + player nameplate (#num Name · Tag)
 * 5. Instant zero-latency skip via click/tap, Space, or Escape
 */

import './anime_replay.css';
import type { ImpactReplayInfo, ImpactReplayOverlayBridge } from './ImpactReplayDirector';

/** Deterministically generates radial perimeter manga speedline polygons (center r < 400 stays clear!). */
function buildSpeedlineRays(seedOffset: number, count: number): string {
  const cx = 500;
  const cy = 500;
  const parts: string[] = [];
  for (let i = 0; i < count; i++) {
    const frac = i / count;
    const jitter = Math.sin(i * 12.9898 + seedOffset * 78.233) * 0.5;
    const angle = frac * Math.PI * 2 + jitter * 0.045;
    const innerR = 375 + Math.abs(Math.sin(i * 4.7 + seedOffset)) * 115;
    const outerR = 760;
    const halfSpread = 0.004 + Math.abs(Math.cos(i * 7.3 + seedOffset)) * 0.0085;

    const xTip = (cx + Math.cos(angle) * innerR).toFixed(1);
    const yTip = (cy + Math.sin(angle) * innerR).toFixed(1);
    const x1 = (cx + Math.cos(angle - halfSpread) * outerR).toFixed(1);
    const y1 = (cy + Math.sin(angle - halfSpread) * outerR).toFixed(1);
    const x2 = (cx + Math.cos(angle + halfSpread) * outerR).toFixed(1);
    const y2 = (cy + Math.sin(angle + halfSpread) * outerR).toFixed(1);
    const isInk = i % 3 === 0;
    const fill = isInk ? 'rgba(17,12,28,0.68)' : 'rgba(255,255,255,0.62)';
    parts.push(`<polygon points="${xTip},${yTip} ${x1},${y1} ${x2},${y2}" fill="${fill}"/>`);
  }
  return parts.join('');
}

function buildStarburstSpikes(): string {
  const cx = 500;
  const cy = 500;
  const rays: string[] = [];
  const count = 16;
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2;
    const innerR = i % 2 === 0 ? 110 : 165;
    const outerR = i % 2 === 0 ? 520 : 380;
    const spread = i % 2 === 0 ? 0.045 : 0.028;
    const x0 = (cx + Math.cos(angle) * innerR).toFixed(1);
    const y0 = (cy + Math.sin(angle) * innerR).toFixed(1);
    const x1 = (cx + Math.cos(angle - spread) * outerR).toFixed(1);
    const y1 = (cy + Math.sin(angle - spread) * outerR).toFixed(1);
    const x2 = (cx + Math.cos(angle + spread) * outerR).toFixed(1);
    const y2 = (cy + Math.sin(angle + spread) * outerR).toFixed(1);
    const fill = i % 2 === 0 ? 'rgba(255,255,255,0.92)' : 'rgba(255,90,31,0.85)';
    rays.push(`<polygon points="${x0},${y0} ${x1},${y1} ${x2},${y2}" fill="${fill}"/>`);
  }
  return rays.join('');
}

export class AnimeReplayOverlay implements ImpactReplayOverlayBridge {
  readonly root: HTMLElement;
  private readonly slashEl: HTMLElement;
  private readonly impactEl: HTMLElement;
  private readonly starburstEl: SVGSVGElement;
  private readonly stampWrap: HTMLElement;
  private readonly stampEnEl: HTMLElement;
  private readonly stampNumEl: HTMLElement;
  private readonly stampNameEl: HTMLElement;
  private readonly stampZhEl: HTMLElement;
  private readonly hqChipEl: HTMLElement;
  private readonly skipBtn: HTMLButtonElement;
  private readonly abort = new AbortController();
  private active = false;

  onSkip: () => void = () => {};

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'anime-replay-root';
    this.root.hidden = true;
    this.root.setAttribute('aria-live', 'polite');

    const raysA = buildSpeedlineRays(1.7, 52);
    const raysB = buildSpeedlineRays(4.3, 52);
    const starburst = buildStarburstSpikes();

    this.root.innerHTML = `
      <div class="anime-speedlines-wrap" aria-hidden="true">
        <svg class="anime-speedlines-svg" viewBox="0 0 1000 1000" preserveAspectRatio="none">
          <g class="anime-speedlines-a">${raysA}</g>
          <g class="anime-speedlines-b">${raysB}</g>
        </svg>
      </div>
      <div class="anime-impact-flash" id="anime-impact-flash" aria-hidden="true"></div>
      <svg class="anime-starburst" id="anime-starburst" viewBox="0 0 1000 1000" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        ${starburst}
      </svg>
      <div class="anime-slash" id="anime-slash" aria-hidden="true"></div>
      <div class="anime-bar anime-bar-top">
        <div class="anime-rec-tag">
          <span class="anime-rec-dot"></span>
          <span>REPLAY // HIGHLIGHT</span>
          <span class="anime-hq-chip" id="anime-hq-chip" hidden>HD</span>
        </div>
      </div>
      <div class="anime-stamp-wrap" id="anime-stamp-wrap">
        <div class="anime-stamp-en" id="anime-stamp-en">DIVING PULL!</div>
        <div class="anime-stamp-meta">
          <span class="anime-stamp-num" id="anime-stamp-num">#7</span>
          <span id="anime-stamp-name">球员</span>
          <span>·</span>
          <span class="anime-stamp-zh" id="anime-stamp-zh">飞扑绝杀拔旗</span>
        </div>
      </div>
      <div class="anime-bar anime-bar-bottom">
        <button type="button" class="anime-skip-btn" id="anime-skip-btn">按 空格 跳过</button>
      </div>
    `;

    parent.appendChild(this.root);

    this.slashEl = this.root.querySelector('#anime-slash')!;
    this.impactEl = this.root.querySelector('#anime-impact-flash')!;
    this.starburstEl = this.root.querySelector('#anime-starburst')!;
    this.stampWrap = this.root.querySelector('#anime-stamp-wrap')!;
    this.stampEnEl = this.root.querySelector('#anime-stamp-en')!;
    this.stampNumEl = this.root.querySelector('#anime-stamp-num')!;
    this.stampNameEl = this.root.querySelector('#anime-stamp-name')!;
    this.stampZhEl = this.root.querySelector('#anime-stamp-zh')!;
    this.hqChipEl = this.root.querySelector('#anime-hq-chip')!;
    this.skipBtn = this.root.querySelector<HTMLButtonElement>('#anime-skip-btn')!;

    const signal = this.abort.signal;
    const handleSkip = (e: Event) => {
      if (!this.active) return;
      e.preventDefault();
      e.stopPropagation();
      this.onSkip();
    };
    this.skipBtn.addEventListener('click', handleSkip, { signal });
    this.root.addEventListener('pointerdown', handleSkip, { signal });
    window.addEventListener(
      'keydown',
      (e) => {
        if (!this.active) return;
        if (e.code === 'Space' || e.code === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          this.onSkip();
        }
      },
      { capture: true, signal },
    );
  }

  showSlash(direction: 'in' | 'out'): void {
    this.root.hidden = false;
    this.slashEl.classList.remove('run-in', 'run-out');
    void this.slashEl.offsetWidth; // trigger CSS animation restart cleanly
    this.slashEl.classList.add(direction === 'in' ? 'run-in' : 'run-out');
  }

  enter(info: ImpactReplayInfo, isPc: boolean): void {
    this.active = true;
    document.body.classList.add('ff-impact-replay-active');
    this.root.hidden = false;
    this.root.classList.add('is-active');
    this.root.dataset.replayType = info.type;
    this.root.style.setProperty('--anime-accent', info.accentHex);

    this.stampEnEl.textContent = info.stampEn;
    this.stampNumEl.textContent = `#${info.jerseyNumber}`;
    this.stampNameEl.textContent = info.playerName;
    this.stampZhEl.textContent = info.stampZh;
    this.hqChipEl.hidden = !info.usedHq;
    this.skipBtn.textContent = isPc ? '按 空格 / Esc 跳过' : '点击屏幕跳过';

    // Reset climax layers until Hit-Stop fires
    this.impactEl.classList.remove('hit');
    this.starburstEl.classList.remove('hit');
    this.stampWrap.classList.remove('show');
  }

  triggerClimaxHit(info: ImpactReplayInfo): void {
    if (!this.active) return;
    this.hqChipEl.hidden = !info.usedHq;
    this.impactEl.classList.remove('hit');
    this.starburstEl.classList.remove('hit');
    this.stampWrap.classList.remove('show');
    void this.impactEl.offsetWidth;
    this.impactEl.classList.add('hit');
    this.starburstEl.classList.add('hit');
    this.stampWrap.classList.add('show');
  }

  exit(): void {
    this.root.classList.remove('is-active');
    document.body.classList.remove('ff-impact-replay-active');
  }

  hideImmediate(): void {
    this.active = false;
    document.body.classList.remove('ff-impact-replay-active');
    this.root.classList.remove('is-active');
    this.slashEl.classList.remove('run-in', 'run-out');
    this.impactEl.classList.remove('hit');
    this.starburstEl.classList.remove('hit');
    this.stampWrap.classList.remove('show');
    delete this.root.dataset.replayType;
    this.root.hidden = true;
  }

  dispose(): void {
    this.hideImmediate();
    this.abort.abort();
    this.root.remove();
  }
}
