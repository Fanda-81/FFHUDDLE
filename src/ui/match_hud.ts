import { DEF_SLOT_BY_INDEX, type MatchSimulation } from '../core/match';
import {
  DEFENSE_PLANS,
  DEFENSE_SLOTS,
  OFFENSE_PLAYS,
  ROUTE_OFFSETS,
  type DefensePlan,
  type OffensePlaySpec,
} from '../core/playbook';
import type { CaptureResult } from '../app/performance';
import { VinylAudio } from './audio';
import { getStadiumMeta, loadUiLang, saveUiLang, type StadiumId, type UiLang } from './stadiums';

const svg = (s: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${s}</svg>`;
const icons = [
  // 0: Language switch
  svg('<path d="M4 5h8M8 3v2m-2 0c0 4 2 7 6 9m-2-9c-.5 3.5-2.5 6.5-6 8M13 20l4-10 4 10m-6.8-3h5.6"/>'),
  // 1: Locker Room
  svg('<path d="m8 4-5 3 3 5 2-1v9h8v-9l2 1 3-5-5-3c-1 3-7 3-8 0Z"/>'),
  // 2: Game Manual / Guide
  svg('<path d="M4 4h7l1 2 1-2h7v16h-7l-1 1-1-1H4Z M12 6v14 M7 10h2 M15 10h2 M7 14h2 M15 14h2"/>'),
  // 3: Theme Music & Settings
  svg('<path d="M9 18V6l11-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>'),
];

/** Exact stylized FF-HUDDLE flag-wing & belt-buckle vector mark (from user Image 1) */
const FF_LOGO_SVG = `<svg class="ff-emblem" viewBox="0 0 200 200" aria-hidden="true">
  <path fill="#ffffff" d="M32 104C36 62 62 42 110 38C140 36 166 32 184 24C175 44 167 58 154 62C136 66 104 66 76 75C56 81 42 92 32 104Z"/>
  <path fill="#f75e0c" d="M79 118C84 93 94 82 116 80C138 78 158 74 173 66C165 86 158 101 143 105C124 109 100 108 79 118Z"/>
  <path fill="#ffffff" d="M78 88C56 92 42 102 36 118L28 176L66 148L74 112Z"/>
  <g transform="translate(53 125) rotate(-8)">
    <rect x="-16" y="-12" width="32" height="23" rx="5" fill="#120c20"/>
    <rect x="-9" y="-6" width="18" height="11" rx="2" fill="#ffffff"/>
  </g>
</svg>`;

interface CalloutSpec {
  big: string;
  tag: string;
  tone: 'gold' | 'cobalt' | 'coral' | 'plum' | 'xmas';
}

const CALLOUTS: Record<string, CalloutSpec> = {
  '达阵 +6': { big: 'TD +6', tag: '★ XMAS TOUCHDOWN ★', tone: 'xmas' },
  '加分成功': { big: '+1', tag: '★ XMAS EXTRA POINT ★', tone: 'xmas' },
  '安全分': { big: '+2', tag: 'SAFETY', tone: 'coral' },
  '抄截 · 回攻': { big: 'PICK!', tag: 'INTERCEPTION', tone: 'coral' },
  '破坏传球后接回 · 回攻': { big: 'PICK!', tag: 'TIP & GRAB', tone: 'coral' },
  '单手接球': { big: 'CLUTCH', tag: 'ONE-HAND CATCH', tone: 'cobalt' },
  '花式接球': { big: 'STYLE', tag: 'JUMP CATCH', tone: 'cobalt' },
  '平快传球': { big: 'LASER', tag: 'BULLET PASS', tone: 'cobalt' },
  '吊高传球': { big: 'ARC', tag: 'LOB PASS', tone: 'gold' },
  '跑锋交递 · 突破推进': { big: 'HANDOFF', tag: 'RB BREAKOUT', tone: 'gold' },
  '躲过拔旗': { big: 'ANKLES!', tag: 'FLAG EVADED', tone: 'gold' },
  '拔旗': { big: 'PULL!', tag: 'FLAG GRAB', tone: 'coral' },
  '破坏传球': { big: 'SWAT!', tag: 'PASS BREAKUP', tone: 'coral' },
  '转髋': { big: 'SPIN', tag: 'HIP TURN', tone: 'plum' },
  '左侧跳': { big: 'JUKE', tag: 'SIDE HOP L', tone: 'plum' },
  '右侧跳': { big: 'JUKE', tag: 'SIDE HOP R', tone: 'plum' },
  '左晃右突': { big: 'CUT!', tag: 'CROSSOVER R', tone: 'cobalt' },
  '右晃左突': { big: 'CUT!', tag: 'CROSSOVER L', tone: 'cobalt' },
  '急停': { big: 'STOP!', tag: 'HARD BRAKE', tone: 'plum' },
  '鸭子步': { big: 'DUCK', tag: 'LOW PROFILE', tone: 'plum' },
};

const SLOT_INK: Record<'C' | 'X' | 'Y' | 'Z', string> = {
  C: '#d97706',
  X: '#0284c7',
  Y: '#7c3aed',
  Z: '#e11d48',
};

/** Draws a crisp hand-sketched coach chalkboard/paper SVG diagram of an Offense play. */
function drawOffensePlaySvg(play: OffensePlaySpec): string {
  // Paper field coords: x in [-13..13] -> [12..148], depth y from LOS (y=74) up to top (y=12)
  const sx = (x: number) => 80 + (x / 13.5) * 66;
  const losY = 74;
  const sy = (depthYards: number) => Math.max(10, Math.min(92, losY - depthYards * 2.55));

  const routes: string[] = [];
  for (const slot of ['C', 'X', 'Y', 'Z'] as const) {
    const start = play.formation[slot];
    const p0x = sx(start.x);
    const p0y = losY - start.dz * 2.6;
    const pts: [number, number][] = [[p0x, p0y]];
    const offsets = ROUTE_OFFSETS[play.routes[slot]] ?? ROUTE_OFFSETS.go;
    for (const [ox, oy] of offsets) {
      pts.push([Math.max(8, Math.min(152, sx(start.x + ox))), sy(oy)]);
    }
    const d = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
    const last = pts[pts.length - 1];
    const prev = pts[pts.length - 2] ?? pts[0];
    const ang = Math.atan2(last[1] - prev[1], last[0] - prev[0]);
    const a1x = last[0] - Math.cos(ang - 0.55) * 6.5;
    const a1y = last[1] - Math.sin(ang - 0.55) * 6.5;
    const a2x = last[0] - Math.cos(ang + 0.55) * 6.5;
    const a2y = last[1] - Math.sin(ang + 0.55) * 6.5;
    const col = play.kind === 'run' && play.rbSlot === slot ? '#dc2626' : SLOT_INK[slot];
    const dash = play.kind === 'run' && play.rbSlot === slot ? ' stroke-dasharray="4 2.5"' : '';
    routes.push(
      `<path d="${d}" fill="none" stroke="${col}" stroke-width="${play.kind === 'run' && play.rbSlot === slot ? 2.6 : 2.1}" stroke-linecap="round" stroke-linejoin="round"${dash}/>`,
      `<path d="M${a1x.toFixed(1)} ${a1y.toFixed(1)}L${last[0].toFixed(1)} ${last[1].toFixed(1)}L${a2x.toFixed(1)} ${a2y.toFixed(1)}" fill="none" stroke="${col}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>`,
    );
  }

  // Hand-drawn RB handoff dotted arc from QB to RB on run plays
  let handoff = '';
  if (play.kind === 'run' && play.rbSlot) {
    const qb = play.formation.QB;
    const rb = play.formation[play.rbSlot];
    handoff = `<path d="M${sx(qb.x).toFixed(1)} ${(losY - qb.dz * 2.6).toFixed(1)} Q ${((sx(qb.x) + sx(rb.x)) / 2 + 8).toFixed(1)} ${(losY - rb.dz * 2.4).toFixed(1)} ${sx(rb.x).toFixed(1)} ${(losY - rb.dz * 2.6).toFixed(1)}" fill="none" stroke="#dc2626" stroke-width="1.6" stroke-dasharray="2.5 2"/>`;
  }

  const players = (['QB', 'C', 'X', 'Y', 'Z'] as const)
    .map((slot) => {
      const f = play.formation[slot];
      const cx = sx(f.x).toFixed(1);
      const cy = (losY - f.dz * 2.6).toFixed(1);
      const col = slot === 'QB' ? '#1e293b' : SLOT_INK[slot];
      return `<circle cx="${cx}" cy="${cy}" r="4.6" fill="#fcf7e8" stroke="${col}" stroke-width="2.1"/>`;
    })
    .join('');

  return `<svg class="play-sketch" viewBox="0 0 160 98" aria-hidden="true">
    <line x1="6" y1="${losY}" x2="154" y2="${losY}" stroke="#2563eb" stroke-width="1.6" stroke-dasharray="5 3.5" opacity="0.72"/>
    ${handoff}${routes.join('')}${players}
  </svg>`;
}

/** Draws a crisp hand-sketched coach paper SVG diagram of a Defense plan. */
function drawDefensePlanSvg(plan: DefensePlan): string {
  const sx = (x: number) => 80 + (x / 13.5) * 66;
  const losY = 76;
  const sy = (depthYards: number) => Math.max(10, Math.min(84, losY - depthYards * 2.35));

  const zones: string[] = [];
  const marks: string[] = [];
  for (const slot of DEFENSE_SLOTS) {
    const [x, d] = plan.starts[slot];
    const px = sx(x);
    const py = sy(d);
    const asg = plan.assignments[slot];
    const isBlitz = plan.blitzers.includes(slot);
    if (asg.zone) {
      const x1 = sx(Math.min(asg.zone.a[0], asg.zone.b[0]));
      const x2 = sx(Math.max(asg.zone.a[0], asg.zone.b[0]));
      const y1 = sy(Math.min(asg.zone.a[1], asg.zone.b[1]));
      const y2 = sy(Math.max(asg.zone.a[1], asg.zone.b[1]));
      const cx = (x1 + x2) * 0.5;
      const cy = (y1 + y2) * 0.5;
      const rx = Math.max(10, (x2 - x1) * 0.48);
      const ry = Math.max(8, Math.abs(y1 - y2) * 0.45);
      const fill = asg.deep ? 'rgba(59, 130, 246, 0.22)' : 'rgba(16, 185, 129, 0.22)';
      const stroke = asg.deep ? '#2563eb' : '#059669';
      zones.push(`<ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" fill="${fill}" stroke="${stroke}" stroke-width="1.5" stroke-dasharray="3 2"/>`);
      zones.push(`<line x1="${px.toFixed(1)}" y1="${py.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${cy.toFixed(1)}" stroke="${stroke}" stroke-width="1.5"/>`);
    } else if (isBlitz) {
      zones.push(`<path d="M${px.toFixed(1)} ${py.toFixed(1)} L${(px + 3).toFixed(1)} ${((py + losY) / 2).toFixed(1)} L80 ${(losY + 8).toFixed(1)}" fill="none" stroke="#dc2626" stroke-width="2.2" stroke-linecap="round"/>`);
      zones.push(`<path d="M76 ${(losY + 3).toFixed(1)} L80 ${(losY + 8).toFixed(1)} L84 ${(losY + 3).toFixed(1)}" fill="none" stroke="#dc2626" stroke-width="2.1" stroke-linecap="round"/>`);
    } else {
      zones.push(`<line x1="${px.toFixed(1)}" y1="${py.toFixed(1)}" x2="${px.toFixed(1)}" y2="${(losY - 3).toFixed(1)}" stroke="#9333ea" stroke-width="1.7" stroke-dasharray="3 2"/>`);
    }
    const col = isBlitz ? '#dc2626' : asg.deep ? '#1d4ed8' : '#1e293b';
    marks.push(
      `<path d="M${(px - 3.8).toFixed(1)} ${(py - 3.8).toFixed(1)}L${(px + 3.8).toFixed(1)} ${(py + 3.8).toFixed(1)}M${(px + 3.8).toFixed(1)} ${(py - 3.8).toFixed(1)}L${(px - 3.8).toFixed(1)} ${(py + 3.8).toFixed(1)}" stroke="${col}" stroke-width="2.2" stroke-linecap="round"/>`,
    );
  }

  return `<svg class="play-sketch" viewBox="0 0 160 98" aria-hidden="true">
    <line x1="6" y1="${losY}" x2="154" y2="${losY}" stroke="#dc2626" stroke-width="1.6" stroke-dasharray="5 3.5" opacity="0.72"/>
    ${zones.join('')}${marks.join('')}
  </svg>`;
}

export class MatchHud {
  readonly canvas: HTMLCanvasElement;
  readonly overlay: HTMLCanvasElement;
  readonly left: HTMLElement;
  readonly right: HTMLElement;
  private audio = new VinylAudio();
  private abort = new AbortController();
  private panelAbort?: AbortController;
  private loading: HTMLElement;
  private dialog: HTMLDialogElement;
  private calloutEl: HTMLElement;
  private calloutBig: HTMLElement;
  private calloutTag: HTMLElement;
  private homeScoreEl: HTMLElement;
  private awayScoreEl: HTMLElement;
  private lastHome = 0;
  private lastAway = 0;
  private lastMessage = '';
  private calloutTimer = 0;
  private currentOffenseId = 'mesh';
  private currentDefenseId = 'cover2';
  private currentPossession: 'home' | 'away' = 'home';
  private playbookTab: 'offense' | 'defense' = 'offense';
  paused = false;
  onReset = () => {};
  onPause = () => {};
  onQuality = (v: number) => {
    void v;
  };
  onStars = (v: 1 | 2 | 3) => {
    void v;
  };
  onOffensePlay = (id: string) => {
    void id;
  };
  onDefensePlan = (id: string) => {
    void id;
  };
  onSide = () => {};
  onCapture = () => {};
  onOpenLocker = () => {};
  onOpenWorldMap = () => {};
  onLangChange = (lang: UiLang) => {
    void lang;
  };
  onAutoPlay = (enabled: boolean) => {
    void enabled;
  };
  private autoPlayActive = false;
  private lang: UiLang = loadUiLang();
  private stadiumId: StadiumId = 'xmas';

  constructor(private container: HTMLElement) {
    container.innerHTML = `<canvas id="world" tabindex="0" aria-label="FF-HUDDLE 街头腰旗橄榄球比赛"></canvas><canvas id="markers" aria-hidden="true"></canvas>
    <button type="button" class="match-brand" id="open-worldmap-btn" aria-label="切换球场" title="打开世界地图切换球场">${FF_LOGO_SVG}<div class="brand-copy"><b>FF-HUDDLE</b><small id="brand-stadium-label">圣诞特别场 · 切换球场 ▾</small></div></button>
    <div class="trick-callout" id="trick-callout" aria-hidden="true"><b id="callout-big"></b><span id="callout-tag"></span></div>
    <div class="scoreboard">
      <div class="score-row">
        <span class="team-pill home-score"><em>YOU</em><b id="score-home">0</b></span>
        <span class="match-clock" id="match-clock">1H · 1:30</span>
        <span class="team-pill away-score"><b id="score-away">0</b><em>AI</em></span>
      </div>
      <div class="down-bar">
        <small id="down-label">1st & 20</small>
        <button type="button" class="playbook-quick-btn" id="playbook-quick-btn" aria-label="打开战术簿选择本档战术" title="打开战术簿选择本档战术">${icons[2]}<span id="playbook-btn-label">战术簿</span></button>
        <button type="button" class="auto-match-btn" id="auto-match-btn" aria-pressed="false" aria-label="开启或关闭自动比赛" title="AI 自动选战术并托管比赛"><span>🤖 自动比赛</span></button>
      </div>
    </div>
    <div class="right-rail">
      <nav class="quick-nav match-nav" aria-label="核心菜单">${['语言切换', '更衣室', '游戏说明书', '主题音乐']
        .map((name, i) => `<button data-menu="${i}" aria-label="${name}" title="${name}">${icons[i]}</button>`)
        .join('')}</nav>
      <button class="promo-ad" id="promo-ad" aria-label="FF-HUDDLE 主推游戏">
        <span class="promo-badge">主推</span>
        <img src="/assets/ff-huddle-poster.jpg" alt="FF-HUDDLE 官方海报" loading="eager">
        <span class="promo-foot"><b>FF-HUDDLE</b><small>5V5 腰旗</small></span>
      </button>
    </div>
    <div class="match-stick left-stick" id="left-stick" role="application" aria-label="左摇杆：移动"><i></i><span><em></em></span></div>
    <div class="match-stick right-stick" id="right-stick" role="application" aria-label="右摇杆：滑动花式，点按开球"><i></i><span><em></em></span></div>
    <div class="bottom-hud-dock">
      <div class="flag-status" id="flag-status" aria-label="持球人左右腰旗状态">
        <span class="flag-pip" id="flag-left" title="左腰旗">⚑L</span>
        <span class="flag-pip" id="flag-right" title="右腰旗">⚑R</span>
      </div>
      <span class="control-info" id="control-info"><em id="control-role">QB ★★★</em><span class="cd-meter" id="cd-meter" hidden><i id="cd-fill"></i></span></span>
      <div class="match-toast" id="match-toast" role="status">准备球场…</div>
    </div>
    <div class="portrait-gate"><div class="rotate-phone">↻</div><h2>转动屏幕，进入球场。</h2><p>FF-HUDDLE 圣诞特别版仅支持横屏游玩</p></div>
    <div class="loading" id="loading"><div class="load-emblem">${FF_LOGO_SVG}</div><div class="load-title">FF-HUDDLE</div><h2>圣诞特别版 · 街头开战</h2><p id="load-detail">准备比赛…</p><div class="loader"></div></div>
    <dialog id="match-dialog"><button class="close" aria-label="关闭">×</button><div id="match-panel"></div></dialog>`;

    const get = <T extends HTMLElement>(id: string) => container.querySelector<T>('#' + id)!;
    this.canvas = get('world');
    this.overlay = get('markers');
    this.left = get('left-stick');
    this.right = get('right-stick');
    this.loading = get('loading');
    this.dialog = get('match-dialog');
    this.calloutEl = get('trick-callout');
    this.calloutBig = get('callout-big');
    this.calloutTag = get('callout-tag');
    this.homeScoreEl = get('score-home');
    this.awayScoreEl = get('score-away');

    const signal = this.abort.signal;
    container.querySelector('.close')!.addEventListener('click', () => this.close(), { signal });
    this.dialog.addEventListener(
      'cancel',
      () => {
        this.paused = false;
        this.panelAbort?.abort();
      },
      { signal },
    );
    this.dialog.addEventListener(
      'click',
      (e) => {
        if (e.target === this.dialog) this.close();
      },
      { signal },
    );
    container.querySelectorAll<HTMLButtonElement>('[data-menu]').forEach((b) =>
      b.addEventListener('click', () => this.menu(Number(b.dataset.menu)), { signal }),
    );
    container.querySelector('#promo-ad')!.addEventListener('click', () => this.openPromo(), { signal });
    container.querySelector('#open-worldmap-btn')!.addEventListener('click', () => this.onOpenWorldMap(), { signal });
    container.querySelector('#playbook-quick-btn')!.addEventListener('click', () => this.openPlaybook(), { signal });
    container.querySelector('#auto-match-btn')!.addEventListener(
      'click',
      () => {
        this.autoPlayActive = !this.autoPlayActive;
        this.onAutoPlay(this.autoPlayActive);
        this.syncAutoButton();
      },
      { signal },
    );
    this.syncLangLabels();
  }

  setStadium(stadiumId: StadiumId): void {
    this.stadiumId = stadiumId;
    this.syncLangLabels();
  }

  setLang(lang: UiLang): void {
    this.lang = lang;
    saveUiLang(lang);
    this.syncLangLabels();
    this.onLangChange(lang);
  }

  private syncLangLabels(): void {
    const meta = getStadiumMeta(this.stadiumId);
    const label = this.container.querySelector('#brand-stadium-label');
    if (label) {
      label.textContent =
        this.lang === 'zh' ? `${meta.name.zh} · 切换球场 ▾` : `${meta.name.en} · MAP ▾`;
    }
    const pb = this.container.querySelector('#playbook-btn-label');
    if (pb) pb.textContent = this.lang === 'zh' ? '战术簿' : 'PLAYBOOK';
    this.syncAutoButton();
  }

  private syncAutoButton(): void {
    const btn = this.container.querySelector<HTMLButtonElement>('#auto-match-btn');
    if (!btn) return;
    btn.classList.toggle('active', this.autoPlayActive);
    btn.setAttribute('aria-pressed', String(this.autoPlayActive));
    btn.querySelector('span')!.textContent =
      this.lang === 'zh'
        ? this.autoPlayActive
          ? '🤖 自动中'
          : '🤖 自动比赛'
        : this.autoPlayActive
          ? '🤖 AUTO ON'
          : '🤖 AUTO';
  }

  private openPlaybook(): void {
    this.playbookTab = this.currentPossession === 'away' ? 'defense' : 'offense';
    this.renderPaperPlaybook();
  }

  private openPromo(): void {
    const zh = this.lang === 'zh';
    this.open(`
      <span class="eyebrow">FF-HUDDLE</span>
      <h2>${zh ? '5V5 街头腰旗橄榄球' : '5V5 STREET FLAG FOOTBALL'}</h2>
      <div class="promo-modal-body">
        <img class="promo-hero-img" src="/assets/ff-huddle-poster.jpg" alt="FF-HUDDLE">
        <div class="promo-copy">
          <div class="promo-icon-row">${FF_LOGO_SVG}<div><b>FF-HUDDLE</b><small>${zh ? '五城巡回 · 圣诞特别版' : 'WORLD TOUR · XMAS'}</small></div></div>
          <p>${zh ? '双摇杆花式变向 · 头顶点传 · 泡沫池达阵庆祝 · 3D 自由更衣室。' : 'Dual-stick jukes · Head-tap passing · Foam-pit celebrations · 3D Locker Room.'}</p>
        </div>
      </div>
    `);
  }

  private menu(index: number): void {
    const zh = this.lang === 'zh';
    // 0: Language Switcher (clean, minimal)
    if (index === 0) {
      this.open(`
        <span class="eyebrow">LANGUAGE</span>
        <h2>${zh ? '语言切换' : 'Language'}</h2>
        <div class="lang-grid">
          <button type="button" class="lang-btn ${this.lang === 'zh' ? 'active' : ''}" data-lang="zh"><b>简体中文</b><small>Chinese</small></button>
          <button type="button" class="lang-btn ${this.lang === 'en' ? 'active' : ''}" data-lang="en"><b>English</b><small>英文界面</small></button>
        </div>
      `);
      const signal = this.panelAbort!.signal;
      this.container.querySelectorAll<HTMLButtonElement>('[data-lang]').forEach((btn) =>
        btn.addEventListener(
          'click',
          () => {
            this.setLang(btn.dataset.lang as UiLang);
            this.close();
          },
          { signal },
        ),
      );
      return;
    }
    // 1: 3D Locker Room
    if (index === 1) {
      this.onOpenLocker();
      return;
    }
    // 2: Game Manual (clean, scannable 4-card visual cheat sheet — zero bloat!)
    if (index === 2) {
      this.open(`
        <span class="eyebrow">${zh ? 'MANUAL' : 'GUIDE'}</span>
        <h2>${zh ? '游戏说明书' : 'How to Play'}</h2>
        <div class="manual-grid">
          <div class="manual-card"><b>${zh ? '左摇杆' : 'Left Stick'}</b><span>${zh ? '移动与冲刺（WASD / 方向键）' : 'Move & sprint (WASD / Arrows)'}</span></div>
          <div class="manual-card"><b>${zh ? '右摇杆' : 'Right Stick'}</b><span>${zh ? '点按开球 · 滑转髋/侧跳 · 下按鸭子步' : 'Tap snap · Swipe juke · Hold down duck'}</span></div>
          <div class="manual-card"><b>${zh ? '头顶点传' : 'Tap to Pass'}</b><span>${zh ? '轻点=吊高球 · 长按=平快子弹球' : 'Tap = Lob · Hold = Bullet pass'}</span></div>
          <div class="manual-card"><b>${zh ? '防守拔旗' : 'Defense Pull'}</b><span>${zh ? '点选防守队员 · 右摇杆滑向持球人拔旗' : 'Tap defender · Swipe toward carrier'}</span></div>
        </div>
      `);
      return;
    }
    // 3: Theme Music & Quick Settings (streamlined!)
    if (index === 3) {
      this.open(`
        <span class="eyebrow">${zh ? 'AUDIO & SETTINGS' : 'MUSIC & SETTINGS'}</span>
        <h2>${zh ? '主题音乐与设置' : 'Theme Music'}</h2>
        <section class="vinyl radio-shell">
          <button id="music" class="record ${this.audio.playing ? 'playing' : ''}" aria-label="播放或暂停音乐"><span>${this.audio.playing ? 'Ⅱ' : '▶'}</span></button>
          <div class="radio-screen">
            <b>FF-HUDDLE THEME</b>
            <small>${getStadiumMeta(this.stadiumId).name[this.lang]} · CH-01</small>
            <div class="eq-bars ${this.audio.playing ? 'active' : ''}"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
          </div>
        </section>
        <label>${zh ? '音量' : 'Volume'}<input id="volume" type="range" min="0" max="1" step=".05" value="${this.audio.volume}"></label>
        <label>${zh ? '画质' : 'Quality'}<select id="quality"><option value="1">${zh ? '省电 · DPR 1' : 'Eco · 1x'}</option><option value="1.5" selected>${zh ? '标准 · DPR 1.5' : 'Standard · 1.5x'}</option><option value="2">${zh ? '清晰 · DPR 2' : 'High · 2x'}</option></select></label>
        <div class="panel-actions">
          <button id="open-map-from-menu">${zh ? '世界地图' : 'World Map'}</button>
          <button id="restart" class="primary">${zh ? '重新开赛' : 'Restart'}</button>
          <button id="defend">${zh ? '防守开局' : 'Play Defense'}</button>
        </div>
      `);
      const signal = this.panelAbort!.signal;
      this.container.querySelector('#music')!.addEventListener(
        'click',
        () => {
          void this.audio
            .toggle()
            .then((on) => {
              if (signal.aborted) return;
              const b = this.container.querySelector('#music')!;
              b.classList.toggle('playing', on);
              b.querySelector('span')!.textContent = on ? 'Ⅱ' : '▶';
              this.container.querySelector('.eq-bars')?.classList.toggle('active', on);
            })
            .catch(() => {});
        },
        { signal },
      );
      this.container
        .querySelector('#volume')!
        .addEventListener('input', (e) => this.audio.setVolume(Number((e.target as HTMLInputElement).value)), { signal });
      this.container
        .querySelector('#quality')!
        .addEventListener('change', (e) => this.onQuality(Number((e.target as HTMLSelectElement).value)), { signal });
      this.container.querySelector('#open-map-from-menu')!.addEventListener(
        'click',
        () => {
          this.close();
          this.onOpenWorldMap();
        },
        { signal },
      );
      this.container.querySelector('#restart')!.addEventListener(
        'click',
        () => {
          this.onReset();
          this.close();
        },
        { signal },
      );
      this.container.querySelector('#defend')!.addEventListener(
        'click',
        () => {
          this.onSide();
          this.close();
        },
        { signal },
      );
    }
  }

  private triggerCallout(spec: CalloutSpec): void {
    this.calloutBig.textContent = spec.big;
    this.calloutTag.textContent = spec.tag;
    this.calloutEl.dataset.tone = spec.tone;
    this.calloutEl.classList.remove('show');
    void this.calloutEl.offsetWidth;
    this.calloutEl.classList.add('show');
    window.clearTimeout(this.calloutTimer);
    this.calloutTimer = window.setTimeout(() => this.calloutEl.classList.remove('show'), spec.tone === 'xmas' ? 2100 : 1450);
  }

  private bumpScore(el: HTMLElement): void {
    el.classList.remove('score-pop');
    void el.offsetWidth;
    el.classList.add('score-pop');
  }

  private renderPaperPlaybook(): void {
    const isOff = this.playbookTab === 'offense';
    const cards = isOff
      ? OFFENSE_PLAYS.slice(0, 9)
          .map(
            (p, idx) => `
          <button type="button" class="paper-card ${p.id === this.currentOffenseId ? 'active' : ''}" data-off="${p.id}">
            <span class="paper-idx">0${idx + 1}</span>
            ${drawOffensePlaySvg(p)}
            <b>${p.name}</b>
            <small>${p.hint}</small>
          </button>`,
          )
          .join('')
      : DEFENSE_PLANS.slice(0, 9)
          .map(
            (d, idx) => `
          <button type="button" class="paper-card ${d.id === this.currentDefenseId ? 'active' : ''}" data-def="${d.id}">
            <span class="paper-idx">0${idx + 1}</span>
            ${drawDefensePlanSvg(d)}
            <b>${d.name}</b>
            <small>${d.blitzers.length ? '突袭施压' : d.deepShell ? '深区防长传' : '区域/盯人'}</small>
          </button>`,
          )
          .join('');

    this.open(
      `<div class="paper-sheet">
        <div class="paper-holes" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
        <div class="paper-header">
          <div class="paper-title">
            <span class="paper-stamp">COACH'S PLAYBOOK</span>
            <h2>纸质战术板 · 点击即选本档战术</h2>
          </div>
          <div class="paper-tabs" role="tablist">
            <button type="button" class="paper-tab ${isOff ? 'active' : ''}" data-ptab="offense">进攻 9 战术</button>
            <button type="button" class="paper-tab ${!isOff ? 'active' : ''}" data-ptab="defense">防守 9 阵型</button>
          </div>
        </div>
        <div class="paper-grid">${cards}</div>
        <div class="paper-footer">
          <span>传球：<b>轻点</b>队友头顶=吊高球 · <b>长按蓄力</b>=平快子弹球 · 亮绿外圈=空位</span>
          <details class="paper-guide-toggle"><summary>双摇杆花式说明</summary>
            <div class="gesture-guide"><b>持球 · 1 星</b><span>左右滑：转髋闪腰 · 同向双滑：侧跳躲旗</span><b>持球 · 2 星</b><span>下滑：急停 · 左右/右左连滑：90°锐切</span><b>持球 · 3 星</b><span>下滑按住：鸭子步减速，松手起身</span><b>防守 / 冲传</b><span>朝拔旗方向滑动；被超 0.8m 自动翻髋追击</span></div>
          </details>
        </div>
      </div>`,
      true,
    );

    const signal = this.panelAbort!.signal;
    this.container.querySelectorAll<HTMLButtonElement>('[data-ptab]').forEach((btn) =>
      btn.addEventListener(
        'click',
        () => {
          this.playbookTab = btn.dataset.ptab as 'offense' | 'defense';
          this.renderPaperPlaybook();
        },
        { signal },
      ),
    );
    this.container.querySelectorAll<HTMLButtonElement>('[data-off]').forEach((b) =>
      b.addEventListener(
        'click',
        () => {
          this.currentOffenseId = b.dataset.off!;
          this.onOffensePlay(this.currentOffenseId);
          this.container.querySelectorAll('[data-off]').forEach((el) => el.classList.toggle('active', el === b));
          window.setTimeout(() => {
            if (this.dialog.open) this.close();
          }, 160);
        },
        { signal },
      ),
    );
    this.container.querySelectorAll<HTMLButtonElement>('[data-def]').forEach((b) =>
      b.addEventListener(
        'click',
        () => {
          this.currentDefenseId = b.dataset.def!;
          this.onDefensePlan(this.currentDefenseId);
          this.container.querySelectorAll('[data-def]').forEach((el) => el.classList.toggle('active', el === b));
          window.setTimeout(() => {
            if (this.dialog.open) this.close();
          }, 160);
        },
        { signal },
      ),
    );
  }

  open(html: string, paper = false): void {
    this.onPause();
    this.paused = true;
    this.panelAbort?.abort();
    this.panelAbort = new AbortController();
    this.dialog.classList.toggle('paper-dialog', paper);
    this.container.querySelector('#match-panel')!.innerHTML = html;
    if (!this.dialog.open) this.dialog.showModal();
  }

  close(): void {
    this.dialog.classList.remove('paper-dialog');
    this.dialog.close();
    this.paused = false;
    this.panelAbort?.abort();
    this.canvas.focus({ preventScroll: true });
  }

  showCapture(r: CaptureResult): void {
    this.open(
      `<span class="eyebrow">本机浏览器采样</span><h2>10人 · ${r.durationSeconds.toFixed(1)} 秒</h2><p>帧间隔 P50 / P95 / P99<br><b>${r.p50.toFixed(1)} / ${r.p95.toFixed(1)} / ${r.p99.toFixed(1)} ms</b></p><p>JS 提交 P95：${r.cpuP95.toFixed(1)} ms<br>整帧最高绘制：${r.maxCalls}<br>三角面：${r.maxTriangles.toLocaleString()}<br>几何 / 纹理：${r.memoryStart.geometries} / ${r.memoryStart.textures} → ${r.memoryEnd.geometries} / ${r.memoryEnd.textures}</p><p>JS 时间不含异步 GPU。此记录不是手机真机帧率验收。</p><pre id="performance-json" hidden></pre>`,
    );
    this.container.querySelector('#performance-json')!.textContent = JSON.stringify(r, null, 2);
  }

  progress(text: string): void {
    this.container.querySelector('#load-detail')!.textContent = text;
  }
  ready(): void {
    this.loading.hidden = true;
  }
  fail(message: string): void {
    this.progress(message);
    this.loading.querySelector('.loader')?.remove();
  }

  update(m: MatchSimulation): void {
    if (m.score.home !== this.lastHome) {
      this.homeScoreEl.textContent = String(m.score.home);
      if (m.score.home > this.lastHome) this.bumpScore(this.homeScoreEl);
      this.lastHome = m.score.home;
    }
    if (m.score.away !== this.lastAway) {
      this.awayScoreEl.textContent = String(m.score.away);
      if (m.score.away > this.lastAway) this.bumpScore(this.awayScoreEl);
      this.lastAway = m.score.away;
    }
    this.currentOffenseId = m.userOffensePlayId;
    this.currentDefenseId = m.userDefensePlanId;
    this.currentPossession = m.possession;
    if (this.autoPlayActive !== m.autoPlay) {
      this.autoPlayActive = m.autoPlay;
      this.syncAutoButton();
    }
    this.container.querySelector('#match-clock')!.textContent = `${m.half}H · ${Math.floor(m.clock / 60)}:${String(Math.ceil(m.clock) % 60).padStart(2, '0')}`;
    const playTag = m.possession === 'home' ? m.activeOffensePlay.name : m.activeDefensePlan.name.split('·').pop()?.trim() ?? '';
    this.container.querySelector('#down-label')!.textContent =
      m.phase === 'over'
        ? 'FINAL'
        : `${m.possession === 'home' ? '进攻' : '防守'} · ${m.extra ? '附加分' : `第 ${m.down} 档 · ${Math.ceil(m.distanceYards)} 码`} · ${playTag}`;
    this.container.querySelector('#match-toast')!.textContent = m.message;

    if (m.message !== this.lastMessage) {
      this.lastMessage = m.message;
      const spec = CALLOUTS[m.message] ?? (m.message.includes('安全分') ? CALLOUTS['安全分'] : undefined);
      if (spec) this.triggerCallout(spec);
    }

    const p = m.players[m.controlled];
    const roleLabel =
      m.possession === 'away'
        ? (DEF_SLOT_BY_INDEX[p.slot] ?? 'DEF')
        : m.rbIndex === m.controlled && m.rbTask === 'carrying'
          ? 'RB'
          : (['QB', 'C', 'X', 'Y', 'Z'][p.slot] ?? 'WR');
    const fancyStatus = m.skillCooldowns.status('fancy');
    const activeCd = Math.max(p.cooldown, fancyStatus.remaining);
    const roleEl = this.container.querySelector('#control-role');
    if (roleEl) {
      roleEl.textContent = `${roleLabel} ${'★'.repeat(p.stars)}${activeCd > 0.05 ? ' · ' + activeCd.toFixed(1) + 's' : ''}`;
    }
    const cdMeter = this.container.querySelector<HTMLElement>('#cd-meter');
    const cdFill = this.container.querySelector<HTMLElement>('#cd-fill');
    if (cdMeter && cdFill) {
      const cooling = activeCd > 0.05;
      cdMeter.hidden = !cooling;
      if (cooling) {
        const pct = fancyStatus.remaining > 0 ? Math.round(fancyStatus.progress * 100) : Math.max(5, Math.min(100, Math.round((1 - activeCd / 2.2) * 100)));
        cdFill.style.width = `${pct}%`;
      }
    }
    // Independent Left/Right Flag UI icons (pulled side disappears; both pulled -> both disappear)
    const flagLeft = this.container.querySelector<HTMLElement>('#flag-left');
    const flagRight = this.container.querySelector<HTMLElement>('#flag-right');
    if (flagLeft && flagRight) {
      flagLeft.classList.toggle('pulled', !m.carrierFlags.leftFlag);
      flagRight.classList.toggle('pulled', !m.carrierFlags.rightFlag);
    }
    this.canvas.dataset.result = m.lastResult;
    this.canvas.dataset.phase = m.phase;
    this.canvas.dataset.owner = String(m.owner);
    this.canvas.dataset.possession = m.possession;
    this.canvas.dataset.controlled = String(m.controlled);
    this.canvas.dataset.flags = `${m.carrierFlags.leftFlag ? 'L' : '-'}${m.carrierFlags.rightFlag ? 'R' : '-'}`;
  }

  dispose(): void {
    window.clearTimeout(this.calloutTimer);
    this.abort.abort();
    this.panelAbort?.abort();
    this.audio.dispose();
  }
}
