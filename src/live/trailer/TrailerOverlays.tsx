/**
 * Trailer Studio Visual Overlays (src/live/trailer/TrailerOverlays.tsx)
 *
 * Manages:
 * - Act 1 Stage: 1.2s Flame-Orange Football Fill + White-Ocean/Pastel-Green 3D TourGlobe
 * - 0.25s Diagonal Flame-Orange/Black Wipe & Crisp White Flash transitions
 * - Non-intrusive 3-2-1 Countdown
 * - Stylized Street-Sports Diagonal Subtitles (Captioned mode only)
 * - Act 5 Brand End-Card (HD white-orange F Logo + slogans + live-editable custom footer)
 */

import { footballLoadingMarkup, updateFootballLoading } from '../../ui/football_loading';
import type { TourGlobe } from '../../lobby/TourGlobe3D';

const CUSTOM_FOOTER_STORAGE_KEY = 'ff-trailer-custom-footer-v1';
const DEFAULT_CUSTOM_FOOTER = '抖音 / 小红书搜索：FF-HUDDLE · 立即开球';

export function loadTrailerCustomFooter(): string {
  try {
    return localStorage.getItem(CUSTOM_FOOTER_STORAGE_KEY) ?? DEFAULT_CUSTOM_FOOTER;
  } catch {
    return DEFAULT_CUSTOM_FOOTER;
  }
}

export function saveTrailerCustomFooter(text: string): void {
  try {
    localStorage.setItem(CUSTOM_FOOTER_STORAGE_KEY, text);
  } catch {
    // ignore storage errors
  }
}

export class TrailerOverlays {
  private readonly act1Stage: HTMLDivElement;
  private readonly act1Loader: HTMLDivElement;
  private readonly act1GlobeWrap: HTMLDivElement;
  private readonly act1GlobeHost: HTMLDivElement;
  private readonly act1CityPill: HTMLDivElement;
  private readonly wipeEl: HTMLDivElement;
  private readonly flashEl: HTMLDivElement;
  private readonly countdownEl: HTMLDivElement;
  private readonly captionEl: HTMLDivElement;
  private readonly captionTag: HTMLSpanElement;
  private readonly captionMain: HTMLSpanElement;
  private readonly endcardEl: HTMLDivElement;
  private readonly endcardCustomEl: HTMLDivElement;

  private globe?: TourGlobe;
  private customFooter = loadTrailerCustomFooter();

  constructor(private readonly frame: HTMLElement) {
    // Act 1 Stage (Loader + 3D Globe)
    this.act1Stage = document.createElement('div');
    this.act1Stage.className = 'trailer-act1-stage';
    this.act1Stage.hidden = true;
    this.act1Stage.innerHTML = `
      <div class="trailer-act1-loader">${footballLoadingMarkup('FF-HUDDLE · 5V5 街头腰旗橄榄球', 0)}</div>
      <div class="trailer-act1-globe-wrap" hidden>
        <div class="trailer-act1-globe-host"></div>
        <div class="trailer-act1-city-pill" hidden>WORLD TOUR · 深圳湾 / 圣诞特别场</div>
      </div>
    `;
    this.act1Loader = this.act1Stage.querySelector('.trailer-act1-loader')!;
    this.act1GlobeWrap = this.act1Stage.querySelector('.trailer-act1-globe-wrap')!;
    this.act1GlobeHost = this.act1Stage.querySelector('.trailer-act1-globe-host')!;
    this.act1CityPill = this.act1Stage.querySelector('.trailer-act1-city-pill')!;

    // Transitions
    this.wipeEl = document.createElement('div');
    this.wipeEl.className = 'trailer-wipe';

    this.flashEl = document.createElement('div');
    this.flashEl.className = 'trailer-flash';

    // Countdown
    this.countdownEl = document.createElement('div');
    this.countdownEl.className = 'trailer-countdown';
    this.countdownEl.hidden = true;

    // Captioned Mode Sports Title Bar
    this.captionEl = document.createElement('div');
    this.captionEl.className = 'trailer-caption';
    this.captionEl.hidden = true;
    this.captionEl.innerHTML = `
      <span class="trailer-caption-tag"></span>
      <span class="trailer-caption-main"></span>
    `;
    this.captionTag = this.captionEl.querySelector('.trailer-caption-tag')!;
    this.captionMain = this.captionEl.querySelector('.trailer-caption-main')!;

    // Act 5 Brand End-Card
    this.endcardEl = document.createElement('div');
    this.endcardEl.className = 'trailer-endcard';
    this.endcardEl.hidden = true;
    this.endcardEl.innerHTML = `
      <img class="trailer-endcard-logo" src="/pwa-icon-512.png" alt="FF-HUDDLE Logo" />
      <h1 class="trailer-endcard-title">FF-HUDDLE · 5V5 街头腰旗橄榄球</h1>
      <p class="trailer-endcard-sub">打开网页 · 3 秒免下载即刻开球</p>
      <div class="trailer-endcard-custom"></div>
    `;
    this.endcardCustomEl = this.endcardEl.querySelector('.trailer-endcard-custom')!;
    this.endcardCustomEl.textContent = this.customFooter;

    this.frame.append(
      this.act1Stage,
      this.captionEl,
      this.endcardEl,
      this.flashEl,
      this.wipeEl,
      this.countdownEl,
    );
  }

  getCustomFooter(): string {
    return this.customFooter;
  }

  setCustomFooter(text: string): void {
    this.customFooter = text.trim();
    saveTrailerCustomFooter(this.customFooter);
    this.endcardCustomEl.textContent = this.customFooter;
  }

  triggerWipe(): void {
    this.wipeEl.classList.remove('active');
    void this.wipeEl.offsetWidth;
    this.wipeEl.classList.add('active');
  }

  triggerFlash(): void {
    this.flashEl.classList.remove('active');
    void this.flashEl.offsetWidth;
    this.flashEl.classList.add('active');
  }

  showCountdown(num: number | null): void {
    if (num === null) {
      this.countdownEl.hidden = true;
      this.countdownEl.innerHTML = '';
      return;
    }
    this.countdownEl.hidden = false;
    this.countdownEl.innerHTML = `<span class="trailer-countdown-num">${num}</span>`;
  }

  showCaption(tag: string | null, main: string | null, cleanMode: boolean): void {
    if (cleanMode || !tag || !main) {
      this.captionEl.hidden = true;
      return;
    }
    this.captionTag.textContent = tag;
    this.captionMain.textContent = main;
    this.captionEl.hidden = false;
    this.captionEl.style.animation = 'none';
    void this.captionEl.offsetWidth;
    this.captionEl.style.animation = '';
  }

  showEndCard(visible: boolean): void {
    this.endcardEl.hidden = !visible;
    if (visible) {
      this.endcardCustomEl.textContent = this.customFooter;
    }
  }

  showAct1Loader(progress: number): void {
    this.act1Stage.hidden = false;
    this.act1Loader.hidden = false;
    this.act1GlobeWrap.hidden = true;
    updateFootballLoading(this.act1Loader, progress, 'FF-HUDDLE · 5V5 街头腰旗橄榄球');
  }

  async showAct1Globe(cleanMode: boolean): Promise<void> {
    this.act1Stage.hidden = false;
    this.act1Loader.hidden = true;
    this.act1GlobeWrap.hidden = false;
    this.act1GlobeWrap.classList.remove('zoom-in');
    this.act1CityPill.hidden = cleanMode;
    this.act1CityPill.textContent = 'WORLD TOUR · 深圳湾海滨球场';

    if (!this.globe) {
      const { TourGlobe } = await import('../../lobby/TourGlobe3D');
      this.act1GlobeHost.replaceChildren();
      this.globe = new TourGlobe(this.act1GlobeHost, () => {});
    }
    this.globe.focusCity('shenzhen');
    requestAnimationFrame(() => {
      this.act1GlobeWrap.classList.add('zoom-in');
    });
  }

  focusAct1City(city: 'shenzhen' | 'xmas', cleanMode: boolean): void {
    this.globe?.focusCity(city);
    this.act1CityPill.hidden = cleanMode;
    this.act1CityPill.textContent =
      city === 'shenzhen' ? 'WORLD TOUR · 深圳湾海滨球场' : 'WORLD TOUR · 圣诞雪景特别场';
  }

  hideAct1(): void {
    this.act1Stage.hidden = true;
    this.act1Loader.hidden = true;
    this.act1GlobeWrap.hidden = true;
    this.act1GlobeWrap.classList.remove('zoom-in');
    this.globe?.dispose();
    this.globe = undefined;
    this.act1GlobeHost.replaceChildren();
  }

  hideAll(): void {
    this.hideAct1();
    this.showCountdown(null);
    this.showCaption(null, null, true);
    this.showEndCard(false);
    this.wipeEl.classList.remove('active');
    this.flashEl.classList.remove('active');
  }

  dispose(): void {
    this.hideAll();
    this.act1Stage.remove();
    this.captionEl.remove();
    this.endcardEl.remove();
    this.flashEl.remove();
    this.wipeEl.remove();
    this.countdownEl.remove();
  }
}
