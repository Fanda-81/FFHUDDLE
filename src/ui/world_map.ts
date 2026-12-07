import { CITY_STADIUMS, getStadiumMeta, type StadiumId, type UiLang } from './stadiums';

/**
 * Editorial stylized Asia-Pacific & Oceania World Map Stadium Selector.
 * Hosts 5 selectable city stadium nodes (Beijing, Shanghai, Shenzhen, Hangzhou, Melbourne)
 * plus a seasonal Xmas Special shortcut, passing the selected `stadiumId` to the game & Locker Room.
 */
export class WorldMapOverlay {
  private root: HTMLElement;
  private selectedId: StadiumId;
  private lang: UiLang;
  private abort = new AbortController();

  onEnterStadium: (stadiumId: StadiumId) => void = () => {};
  onSelectPreview: (stadiumId: StadiumId) => void = () => {};

  constructor(parent: HTMLElement, initialStadium: StadiumId, lang: UiLang = 'zh') {
    this.selectedId = initialStadium;
    this.lang = lang;
    this.root = document.createElement('section');
    this.root.className = 'worldmap-overlay';
    this.root.setAttribute('aria-label', '世界地图选场');
    parent.appendChild(this.root);
    this.render();
  }

  setLang(lang: UiLang): void {
    this.lang = lang;
    this.render();
  }

  open(currentStadium?: StadiumId): void {
    if (currentStadium) this.selectedId = currentStadium;
    this.root.hidden = false;
    this.render();
  }

  close(): void {
    this.root.hidden = true;
  }

  get visible(): boolean {
    return !this.root.hidden;
  }

  private render(): void {
    this.abort.abort();
    this.abort = new AbortController();
    const signal = this.abort.signal;
    const L = this.lang;
    const current = getStadiumMeta('xmas');
    this.selectedId = 'xmas';

    // All world-tour city nodes currently display as greyed-out locked ("未开放 / COMING SOON")
    const pinsHtml = CITY_STADIUMS.map((city) => {
      const locked = Boolean(city.locked);
      const active = !locked && city.id === this.selectedId;
      const x = city.mapX ?? 500;
      const y = city.mapY ?? 250;
      return `
        <button type="button" class="map-node ${locked ? 'locked' : ''} ${active ? 'active' : ''}" data-stadium="${city.id}"
          style="left:${(x / 10).toFixed(2)}%;top:${((y / 560) * 100).toFixed(2)}%;--node-accent:${locked ? '#94a3b8' : city.accentHex}"
          aria-pressed="${active}" ${locked ? 'disabled' : ''}>
          <span class="node-pulse"></span>
          <span class="node-dot"></span>
          <span class="node-label">${city.name[L]}</span>
          ${locked ? `<span class="node-lock">${L === 'zh' ? '未开放' : 'LOCKED'}</span>` : ''}
        </button>`;
    }).join('');

    this.root.innerHTML = `
      <div class="worldmap-shell">
        <header class="worldmap-head">
          <div class="worldmap-brand">
            <span class="wm-pill">FF-HUDDLE · WORLD TOUR</span>
            <h1>${L === 'zh' ? '选择你的街头球场' : 'SELECT YOUR STREET COURT'}</h1>
          </div>
          <div class="worldmap-actions">
            <button type="button" class="wm-xmas-btn ${this.selectedId === 'xmas' ? 'active' : ''}" data-stadium="xmas">
              ❄ ${L === 'zh' ? '圣诞特别场' : 'XMAS SPECIAL'}
            </button>
          </div>
        </header>

        <div class="worldmap-stage">
          <svg class="worldmap-svg" viewBox="0 0 1000 560" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
            <defs>
              <linearGradient id="wmOcean" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#132245"/>
                <stop offset="100%" stop-color="#1d3666"/>
              </linearGradient>
              <linearGradient id="wmLand" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stop-color="#e9e1cb"/>
                <stop offset="100%" stop-color="#d7ccb0"/>
              </linearGradient>
              <pattern id="wmGrid" width="40" height="40" patternUnits="userSpaceOnUse">
                <path d="M 40 0 L 0 0 0 40" fill="none" stroke="rgba(165, 210, 255, 0.1)" stroke-width="1"/>
              </pattern>
            </defs>
            <rect width="1000" height="560" fill="url(#wmOcean)"/>
            <rect width="1000" height="560" fill="url(#wmGrid)"/>

            <!-- Stylized East Asia & Eurasia landmass -->
            <path d="M 40 20 L 580 20 L 635 72 L 585 118 L 545 112 L 520 155 L 495 162 L 498 205 L 478 248 L 448 278 L 415 292 L 382 285 L 355 322 L 332 308 L 310 265 L 265 278 L 210 245 L 150 220 L 80 185 L 40 120 Z"
              fill="url(#wmLand)" stroke="#1b1230" stroke-width="2.5" stroke-linejoin="round"/>
            <!-- Korea & Japan archipelago -->
            <path d="M 526 146 L 548 152 L 542 184 L 524 176 Z" fill="url(#wmLand)" stroke="#1b1230" stroke-width="2"/>
            <path d="M 588 134 L 615 158 L 598 198 L 570 205 L 574 175 Z" fill="url(#wmLand)" stroke="#1b1230" stroke-width="2"/>
            <!-- Taiwan & Maritime SE Asia -->
            <path d="M 476 266 L 486 272 L 481 290 L 472 284 Z" fill="url(#wmLand)" stroke="#1b1230" stroke-width="1.8"/>
            <path d="M 500 296 L 522 310 L 516 342 L 496 330 Z" fill="url(#wmLand)" stroke="#1b1230" stroke-width="1.8"/>
            <path d="M 380 344 L 468 358 L 495 378 L 440 385 L 368 362 Z" fill="url(#wmLand)" stroke="#1b1230" stroke-width="2"/>
            <path d="M 520 364 L 592 372 L 586 392 L 516 382 Z" fill="url(#wmLand)" stroke="#1b1230" stroke-width="1.8"/>
            <!-- Australia & Tasmania -->
            <path d="M 506 416 L 596 398 L 664 416 L 686 458 L 656 492 L 606 488 L 548 474 L 500 456 Z"
              fill="url(#wmLand)" stroke="#1b1230" stroke-width="2.5" stroke-linejoin="round"/>
            <path d="M 632 504 L 648 504 L 644 518 L 630 515 Z" fill="url(#wmLand)" stroke="#1b1230" stroke-width="1.8"/>
            <!-- New Zealand -->
            <path d="M 744 470 L 762 492 L 748 522 L 732 504 Z" fill="url(#wmLand)" stroke="#1b1230" stroke-width="2"/>

            <!-- Dashed muted tour flight routes (cities coming soon) -->
            <path d="M 432 146 Q 468 168 478 204 Q 470 218 462 224 Q 442 250 430 274 Q 555 340 642 462"
              fill="none" stroke="rgba(160, 174, 192, 0.42)" stroke-width="2.2" stroke-dasharray="7 6"/>
          </svg>
          <div class="worldmap-pins">${pinsHtml}</div>
        </div>

        <footer class="worldmap-dock">
          <div class="wm-card" style="--card-accent:${current.accentHex}">
            <div class="wm-swatch-strip">
              <i style="background:${current.skyHex}"></i>
              <i style="background:${current.northEndHex}"></i>
              <i style="background:${current.turfHex}"></i>
              <i style="background:${current.southEndHex}"></i>
            </div>
            <div class="wm-card-copy">
              <span class="wm-tag">${current.tag[L]} · ID: ${current.id.toUpperCase()}</span>
              <h2>${current.name[L]} · ${current.court[L]}</h2>
            </div>
          </div>
          <button type="button" class="wm-enter-btn" id="wm-enter-btn">
            ${L === 'zh' ? '进入球场' : 'ENTER COURT'} →
          </button>
        </footer>
      </div>
    `;

    this.root.querySelectorAll<HTMLButtonElement>('[data-stadium]').forEach((btn) =>
      btn.addEventListener(
        'click',
        () => {
          const next = btn.dataset.stadium as StadiumId;
          this.selectedId = next;
          this.onSelectPreview(next);
          this.render();
        },
        { signal },
      ),
    );
    this.root.querySelector('#wm-enter-btn')!.addEventListener(
      'click',
      () => {
        this.close();
        this.onEnterStadium(this.selectedId);
      },
      { signal },
    );
  }

  dispose(): void {
    this.abort.abort();
    this.root.remove();
  }
}
