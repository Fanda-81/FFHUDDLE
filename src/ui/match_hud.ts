import {FIELD} from '../core/match';
import {loadQuality} from '../app/mobile_quality';
import {OUTFIT_PRESETS} from '../render/wardrobe';
import type {AutoMatchOptions} from '../core/auto_match_series';
import { DEF_SLOT_BY_INDEX, type MatchSimulation } from '../core/match';
import {
  DEFENSE_PLANS,
  DEFENSE_SLOTS,
  getOffensePlay,
  OFFENSE_PLAYS,
  ROUTE_OFFSETS,
  type DefensePlan,
  type OffensePlaySpec,
  type OffenseSlot,
} from '../core/playbook';
import {
  clampTacticPoint,
  DEFAULT_TACTIC_BOUNDS,
  fromOffensePlay,
  TacticEditor,
  type Announcement,
  type EditableTactic,
  type ReplayView,
  type SettlementRow,
} from '../logic';
import type { CaptureResult } from '../app/performance';
import { loadOutlineMode, type OutlineMode } from '../render/gamified_pbr';
import { BGM_TRACKS, VinylAudio, type BgmTrackId } from './audio';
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
  // 4: Watermarked Screenshot Share
  svg('<path d="M4 8h4l2-3h4l2 3h4v11H4Z"/><circle cx="12" cy="13.5" r="3.2"/>'),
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
  private activeAnnouncement?: { notice: Announcement; expiresAt: number };
  private currentOffenseId = 'mesh';
  private noRunZone=false;
  private currentDefenseId = 'cover2';
  private currentPossession: 'home' | 'away' = 'home';
  private currentLos = 17;
  private currentDir: 1 | -1 = -1;
  private playbookTab: 'offense' | 'defense' = 'offense';
  private sfxVolume = 0.35;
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
  onSaveCustomTactic = (tactic: EditableTactic) => {
    void tactic;
  };
  onShare = (isFinal: boolean) => {
    void isFinal;
  };
  onEnterReplay = () => {};
  onReplayToggle = () => {};
  onReplayRestart = () => {};
  onReplaySpeed = () => {};
  onReplayCamera = (view: ReplayView) => {
    void view;
  };
  onReplaySeek = (progress: number) => {
    void progress;
  };
  onExitReplay = () => {};
  onShowStats = () => {};
  onSfxVolume = (v: number) => {
    void v;
  };
  onOutlineMode = (mode: OutlineMode) => {
    void mode;
  };
  private outlineMode: OutlineMode = loadOutlineMode();
  onSide = () => {};
  onCapture = () => {};
  onOpenLocker = () => {};
  onOpenMiniGames = () => {};
  onOpenWorldMap = () => {};
  onOpenTutorial = () => {};
  onLangChange = (lang: UiLang) => {
    void lang;
  };
  onAutoPlay = (enabled: boolean) => {
    void enabled;
  };
  onBrightnessChange = (value: number) => {
    void value;
  };
  onNightModeChange = (enabled: boolean) => {
    void enabled;
  };
  private brightness = 1.0;
  private nightMode = false;
  private autoPlayActive = false;
  private autoOptions:AutoMatchOptions={mode:'off',homeKit:0,awayKit:1,rotateHome:false,rotateAway:true,halfSeconds:90};
  onAutoSetup:(options:AutoMatchOptions)=>void=()=>{};

  private lang: UiLang = loadUiLang();
  private stadiumId: StadiumId = 'xmas';
  private streetVibeName = '暖金街区';

  constructor(private container: HTMLElement,private readonly embedded = false) {
    container.innerHTML = `<canvas id="world" tabindex="0" aria-label="FF-HUDDLE 街头腰旗橄榄球比赛"></canvas><canvas id="markers" aria-hidden="true"></canvas>
    <button type="button" class="match-brand" id="open-worldmap-btn" aria-label="切换球场" title="打开世界地图切换球场">${FF_LOGO_SVG}<div class="brand-copy"><b>FF-HUDDLE</b><small id="brand-stadium-label">圣诞特别场 · 切换球场 ▾</small></div></button>
    <div class="trick-callout" id="trick-callout" aria-hidden="true"><b id="callout-big"></b><span id="callout-tag"></span></div>
    <div class="scoreboard">
      <div class="score-row">
        <span class="team-pill home-score"><em id="home-team-identity">YOU</em><b id="score-home">0</b></span>
        <span class="match-clock" id="match-clock">1H · 1:30</span>
        <span class="team-pill away-score"><b id="score-away">0</b><em>AI</em></span>
      </div>
      <div class="down-bar">
        <small id="down-label">1st & 20</small>
        <button type="button" class="playbook-quick-btn" id="playbook-quick-btn" data-live-target="playbook-btn" aria-label="打开战术簿选择本档战术" title="打开战术簿选择本档战术">${icons[2]}<span id="playbook-btn-label">战术簿</span></button>
        <button type="button" class="auto-match-btn" id="auto-match-btn" aria-pressed="false" aria-label="开启或关闭自动比赛" title="AI 自动选战术并托管比赛"><span>🤖 自动比赛</span></button>
      </div>
    </div>
    <div class="right-rail">
      <nav class="quick-nav match-nav" aria-label="核心菜单">
        <button data-menu="5" data-live-target="training-btn" aria-label="训练营小游戏" title="训练营 / MINI-GAMES"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4Z"/><path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3"/></svg></button>
        <button data-menu="1" data-live-target="outfit-btn" aria-label="更衣室" title="更衣室">${icons[1]}</button>
        <button data-menu="4" aria-label="分享战报截图" title="分享战报截图">${icons[4]}</button>
        <button data-menu="3" aria-label="设置" title="设置（明暗 / 夜晚 / 音乐 / 说明书 / 语言）"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg></button>
      </nav>
      <button class="promo-ad" id="promo-ad" aria-label="FF-HUDDLE 主推游戏">
        <span class="promo-badge">主推</span>
        <img src="/assets/ff-huddle-poster.jpg" alt="FF-HUDDLE 官方海报" loading="eager">
        <span class="promo-foot"><b>FF-HUDDLE</b><small>5V5 腰旗</small></span>
      </button>
    </div>
    <div class="match-stick left-stick" id="left-stick" data-live-target="left-joystick" role="application" aria-label="左摇杆：移动"><i></i><span><em></em></span></div>
    <div class="match-stick right-stick" id="right-stick" data-live-target="right-joystick" role="application" aria-label="右摇杆：滑动花式，点按开球"><i></i><span><em></em></span></div>
    <div class="bottom-hud-dock">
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
        this.openAutoMatchPanel();
      },
      { signal },
    );
    this.syncLangLabels();
  }

  /** Stable home-team identity follows selected uniform, never current possession. */
  setAutoOptions(options:AutoMatchOptions):void{this.autoOptions={...options};}
  private openAutoMatchPanel():void{
    const options=OUTFIT_PRESETS.map((p,i)=>'<option value="'+i+'">'+p.name+'</option>').join('');
    this.open('<h2>自动比赛</h2><p>无限模式会跳过赛后结算，按选择换装后继续下一场；可随时打开此菜单停止。</p>'+
      '<label>比赛模式<select id="series-mode"><option value="off">手动比赛</option><option value="single">自动打一场</option><option value="loop">无限自动比赛</option></select></label>'+
      '<label>我方球衣<select id="series-home">'+options+'</select></label>'+
      '<label>新对手球衣<select id="series-away">'+options+'</select></label>'+
      '<label><input type="checkbox" id="series-rotate-home">每场轮换我方球衣</label>'+
      '<label><input type="checkbox" id="series-rotate-away">每场更换对手</label>'+
      '<label>每半场时长<select id="series-half"><option value="30">30秒</option><option value="60">60秒</option><option value="90">90秒</option></select></label>'+
      '<button id="series-start" class="primary">应用并开始</button><button id="series-stop">停止自动比赛</button>');
    const get=<T extends HTMLElement>(id:string)=>this.container.querySelector<T>('#'+id)!;
    get<HTMLSelectElement>('series-mode').value=this.autoOptions.mode;
    get<HTMLSelectElement>('series-home').value=String(this.autoOptions.homeKit);
    get<HTMLSelectElement>('series-away').value=String(this.autoOptions.awayKit);
    get<HTMLInputElement>('series-rotate-home').checked=this.autoOptions.rotateHome;
    get<HTMLInputElement>('series-rotate-away').checked=this.autoOptions.rotateAway;
    get<HTMLSelectElement>('series-half').value=String(this.autoOptions.halfSeconds);
    get('series-start').addEventListener('click',()=>{
      const value:AutoMatchOptions={mode:get<HTMLSelectElement>('series-mode').value as AutoMatchOptions['mode'],
      homeKit:Number(get<HTMLSelectElement>('series-home').value),awayKit:Number(get<HTMLSelectElement>('series-away').value),
      rotateHome:get<HTMLInputElement>('series-rotate-home').checked,rotateAway:get<HTMLInputElement>('series-rotate-away').checked,
      halfSeconds:Number(get<HTMLSelectElement>('series-half').value)};
      this.close();this.autoOptions=value;this.onAutoSetup(value);
    },{signal:this.panelAbort!.signal});
    get('series-stop').addEventListener('click',()=>{this.close();this.autoOptions.mode='off';this.onAutoSetup({...this.autoOptions});},{signal:this.panelAbort!.signal});
  }

  setAwayTeamIdentity(name:string):void{const el=this.container.querySelector('.away-score em');if(el)el.textContent=name;}
  setHomeTeamIdentity(outfitId:string):void{
    const el=this.container.querySelector<HTMLElement>('#home-team-identity')!;
    if(outfitId==='chengdu_nova'){
      el.replaceChildren();
      const img=document.createElement('img');img.src='/assets/uniforms/nova/logo.svg';
      img.alt='成都 NOVA 队徽';img.style.cssText='width:26px;height:26px;object-fit:contain;';
      const name=document.createElement('span');name.textContent='成都 NOVA';
      el.style.cssText='display:flex;align-items:center;gap:5px;font-style:normal;';el.append(img,name);
    }else{const team=OUTFIT_PRESETS.find(p=>p.id===outfitId);el.textContent=team?.kind==='community'?team.name:'YOU';el.style.cssText='';}
  }

  setStadium(stadiumId: StadiumId): void {
    this.stadiumId = stadiumId;
    this.syncLangLabels();
  }

  setStreetVibe(vibeName: string): void {
    this.streetVibeName = vibeName;
    this.syncLangLabels();
  }

  setOutlineMode(mode: OutlineMode): void {
    this.outlineMode = mode;
  }

  setVisualSettings(brightness: number, nightMode: boolean): void {
    this.brightness = brightness;
    this.nightMode = nightMode;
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
        this.lang === 'zh'
          ? `${meta.name.zh} · ${this.streetVibeName} ▾`
          : `${meta.name.en} · ${this.streetVibeName} ▾`;
    }
    const pb = this.container.querySelector('#playbook-btn-label');
    if (pb) pb.textContent = this.lang === 'zh' ? '战术簿' : 'PLAYBOOK';
    this.syncAutoButton();
  }

  private syncAutoButton(): void {
    const btn = this.container.querySelector<HTMLButtonElement>('#auto-match-btn');
    if (!btn) return;
    btn.classList.toggle('active', this.autoPlayActive);
    if(this.autoOptions.mode==='loop'&&this.autoPlayActive){btn.title='无限自动比赛 · 点击调整球衣或停止';}
    btn.setAttribute('aria-pressed', String(this.autoPlayActive));
    btn.querySelector('span')!.textContent =
      this.lang === 'zh'
        ? this.autoPlayActive
          ? (this.autoOptions.mode==='loop'?'♾ 无限比赛':'🤖 自动中')
          : '🤖 自动比赛'
        : this.autoPlayActive
          ? '🤖 AUTO ON'
          : '🤖 AUTO';
  }

  private openPlaybook(): void {
    this.playbookTab = this.currentPossession !== this.viewerTeam ? 'defense' : 'offense';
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
    // 5: Training Camp Mini-Games Hub
    if (index === 5) {
      this.onOpenMiniGames();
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
    // 4: In-Match Watermarked Screenshot Share
    if (index === 4) {
      this.onShare(false);
      return;
    }
    // 3: Unified Settings (Brightness, Night Mode, Theme Music, Language, Game Manual, Quality)
    if (index === 3) {
      this.open(`
        <span class="eyebrow">${zh ? 'SETTINGS & AUDIO' : 'SETTINGS & AUDIO'}</span>
        <h2>${zh ? '游戏设置' : 'Settings'}</h2>
        <section class="vinyl radio-shell">
          <button id="music" class="record ${this.audio.playing ? 'playing' : ''}" aria-label="播放或暂停音乐"><span>${this.audio.playing ? 'Ⅱ' : '▶'}</span></button>
          <div class="radio-screen">
            <b id="bgm-track-title">${zh ? this.audio.currentTrack.label : this.audio.currentTrack.labelEn}</b>
            <small>${getStadiumMeta(this.stadiumId).name[this.lang]} · ${zh ? '单曲循环' : 'LOOP'}</small>
            <div class="eq-bars ${this.audio.playing ? 'active' : ''}"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
          </div>
        </section>
        <label>${zh ? '背景音乐曲目' : 'BGM Track'}<select id="bgm-track">${BGM_TRACKS.map((t) => `<option value="${t.id}" ${t.id === this.audio.trackId ? 'selected' : ''}>${zh ? t.label : t.labelEn}</option>`).join('')}</select></label>
        <label>${zh ? '画面明暗' : 'Brightness'}（<b id="brightness-val">${Math.round(this.brightness * 100)}%</b>）<input id="brightness" type="range" min="0.7" max="1.35" step="0.05" value="${this.brightness}"></label>
        <label>${zh ? '昼夜模式' : 'Time of Day'}<select id="night-mode"><option value="day" ${!this.nightMode ? 'selected' : ''}>${zh ? '☀ 日间晴朗球场' : '☀ Day Stadium'}</option><option value="night" ${this.nightMode ? 'selected' : ''}>${zh ? '🌙 夜晚荧光彩灯' : '🌙 Night Neon'}</option></select></label>
        <label>${zh ? '音乐音量' : 'Music Vol'}<input id="volume" type="range" min="0" max="1" step=".05" value="${this.audio.volume}"></label>
        <label>${zh ? '赛场音效' : 'SFX Vol'}<input id="sfx-volume" type="range" min="0" max="1" step=".05" value="${this.sfxVolume}"></label>
        <label>${zh ? '界面语言' : 'Language'}<select id="ui-lang"><option value="zh" ${this.lang === 'zh' ? 'selected' : ''}>简体中文</option><option value="en" ${this.lang === 'en' ? 'selected' : ''}>English</option></select></label>
        <label>${zh ? '场景描边' : 'Scene Outline'}<select id="scene-outline"><option value="off" ${this.outlineMode === 'off' ? 'selected' : ''}>${zh ? '关闭 · 纯 PBR' : 'Off · Pure PBR'}</option><option value="subtle-ink" ${this.outlineMode === 'subtle-ink' ? 'selected' : ''}>${zh ? '轻描边 · 英雄件' : 'Subtle Ink'}</option><option value="rim-glow" ${this.outlineMode === 'rim-glow' ? 'selected' : ''}>${zh ? '边缘光 · 零损耗' : 'Rim Glow'}</option></select></label>
        <label>${zh ? '画质' : 'Quality'}<select id="quality"><option value="1">${zh ? '省电 · DPR 1' : 'Eco · 1x'}</option><option value="1.35">均衡 · DPR 1.35</option><option value="1.5">${zh ? '标准 · DPR 1.5' : 'Standard · 1.5x'}</option><option value="2" selected>${zh ? '最高 · DPR 2' : 'High · 2x'}</option></select></label>
        <div class="panel-actions">
          <button id="open-manual-from-menu">${zh ? '📖 游戏说明书' : '📖 Manual'}</button>
          <button id="open-tutorial-from-menu">${zh ? '🎓 新手讲解' : '🎓 Tutorial'}</button>
          <button id="open-stats-from-menu">${zh ? '本场数据' : 'Stats'}</button>
          <button id="open-map-from-menu">${zh ? '世界地图' : 'World Map'}</button>
          <button id="restart" class="primary">${zh ? '重新开赛' : 'Restart'}</button>
          <button id="defend">${zh ? '防守开局' : 'Play Defense'}</button>
        </div>
      `);
      const signal = this.panelAbort!.signal;
      this.container.querySelector('#brightness')!.addEventListener(
        'input',
        (e) => {
          this.brightness = Number((e.target as HTMLInputElement).value);
          const lbl = this.container.querySelector('#brightness-val');
          if (lbl) lbl.textContent = `${Math.round(this.brightness * 100)}%`;
          this.onBrightnessChange(this.brightness);
        },
        { signal },
      );
      this.container.querySelector('#night-mode')!.addEventListener(
        'change',
        (e) => {
          this.nightMode = (e.target as HTMLSelectElement).value === 'night';
          this.onNightModeChange(this.nightMode);
        },
        { signal },
      );
      this.container.querySelector('#ui-lang')!.addEventListener(
        'change',
        (e) => {
          this.setLang((e.target as HTMLSelectElement).value as UiLang);
          this.menu(3);
        },
        { signal },
      );
      this.container.querySelector('#open-manual-from-menu')!.addEventListener(
        'click',
        () => this.menu(2),
        { signal },
      );
      this.container.querySelector('#open-tutorial-from-menu')!.addEventListener(
        'click',
        () => {
          this.close();
          this.onOpenTutorial();
        },
        { signal },
      );
      this.container.querySelector('#bgm-track')!.addEventListener(
        'change',
        (e) => {
          const nextId = (e.target as HTMLSelectElement).value as BgmTrackId;
          const wasPlaying = this.audio.playing;
          void this.audio
            .selectTrack(nextId)
            .then(async (on) => {
              const playing = on || (!wasPlaying ? await this.audio.play() : false);
              if (signal.aborted) return;
              const titleEl = this.container.querySelector('#bgm-track-title');
              if (titleEl) titleEl.textContent = zh ? this.audio.currentTrack.label : this.audio.currentTrack.labelEn;
              const b = this.container.querySelector('#music')!;
              b.classList.toggle('playing', playing);
              b.querySelector('span')!.textContent = playing ? 'Ⅱ' : '▶';
              this.container.querySelector('.eq-bars')?.classList.toggle('active', playing);
            })
            .catch(() => {});
        },
        { signal },
      );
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
      this.container.querySelector('#sfx-volume')!.addEventListener(
        'input',
        (e) => {
          this.sfxVolume = Number((e.target as HTMLInputElement).value);
          this.onSfxVolume(this.sfxVolume);
        },
        { signal },
      );
      this.container.querySelector('#scene-outline')!.addEventListener(
        'change',
        (e) => {
          this.outlineMode = (e.target as HTMLSelectElement).value as OutlineMode;
          this.onOutlineMode(this.outlineMode);
        },
        { signal },
      );
      (this.container.querySelector('#quality') as HTMLSelectElement).value=String(loadQuality());
      this.container
        .querySelector('#quality')!
        .addEventListener('change', (e) => this.onQuality(Number((e.target as HTMLSelectElement).value)), { signal });
      this.container.querySelector('#open-stats-from-menu')!.addEventListener(
        'click',
        () => {
          this.close();
          this.onShowStats();
        },
        { signal },
      );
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

  private triggerCallout(spec: CalloutSpec, holdMs?: number): void {
    // Do not let low-priority toast callouts stomp an active extended AnnouncementBus player banner
    if (this.activeAnnouncement && performance.now() < this.activeAnnouncement.expiresAt) return;
    this.calloutBig.textContent = spec.big;
    this.calloutTag.textContent = spec.tag;
    this.calloutEl.dataset.tone = spec.tone;
    this.calloutEl.classList.remove('show');
    void this.calloutEl.offsetWidth;
    this.calloutEl.classList.add('show');
    window.clearTimeout(this.calloutTimer);
    this.calloutTimer = window.setTimeout(() => this.calloutEl.classList.remove('show'), holdMs ?? (spec.tone === 'xmas' ? 2800 : 1850));
  }

  /**
   * Displays an authoritative Codex AnnouncementBus notice with "#number name" + extended holdSeconds
   * (4s catch/flag_pull, 6s interception, 7s touchdown) and priority protection.
   */
  showAnnouncement(notice: Announcement): void {
    const now = performance.now();
    if (this.activeAnnouncement && now < this.activeAnnouncement.expiresAt && notice.priority < this.activeAnnouncement.notice.priority) {
      return;
    }
    const map: Record<Announcement['action'], { big: string; tone: CalloutSpec['tone']; label: string }> = {
      touchdown: { big: 'TD +6', tone: 'xmas', label: '★ 达阵得分 ★' },
      catch: { big: 'CATCH!', tone: 'cobalt', label: '接球成功' },
      flag_pull: { big: 'FLAG!', tone: 'coral', label: '拔旗防守' },
      interception: { big: 'PICK!', tone: 'coral', label: '抄截回攻' },
    };
    const meta = map[notice.action];
    const holdMs = Math.max(3500, Math.round(notice.holdSeconds * 1000));
    this.activeAnnouncement = { notice, expiresAt: now + holdMs };
    // Plain textContent only (never innerHTML) for player names!
    this.calloutBig.textContent = `#${notice.number} ${notice.name}`;
    this.calloutTag.textContent = `${meta.big} · ${meta.label}`;
    this.calloutEl.dataset.tone = meta.tone;
    this.calloutEl.classList.remove('show');
    void this.calloutEl.offsetWidth;
    this.calloutEl.classList.add('show');
    window.clearTimeout(this.calloutTimer);
    this.calloutTimer = window.setTimeout(() => {
      this.calloutEl.classList.remove('show');
      this.activeAnnouncement = undefined;
    }, holdMs);
  }

  /** Refreshes an active announcement's displayed player name immediately when renamed in Locker Room. */
  refreshAnnouncementName(playerId: string, newName: string): void {
    if (this.activeAnnouncement && this.activeAnnouncement.notice.id === playerId) {
      this.calloutBig.textContent = `#${this.activeAnnouncement.notice.number} ${newName}`;
    }
  }

  /** Renders the expanded current-match stats panel with YOU / AI team toggle (no share button). */
  showSettlement(rows: readonly SettlementRow[], score: { home: number; away: number }, isFinal = true): void {
    const zh = this.lang === 'zh';
    const sorted = [...rows].sort(
      (a, b) =>
        b.touchdowns * 100 + b.advancementYards + b.passingYards * 0.6 + b.flagPulls * 12 + b.interceptions * 25 -
        (a.touchdowns * 100 + a.advancementYards + a.passingYards * 0.6 + a.flagPulls * 12 + a.interceptions * 25),
    );
    const mvp = sorted[0];
    let activeTeam: 'home' | 'away' = 'home';

    this.open(
      `
      <div class="settlement-panel settlement-wide">
        <div class="settlement-head">
          <span class="eyebrow">${isFinal ? (zh ? '本场终场数据' : 'FINAL MATCH STATS') : (zh ? '本场实时数据' : 'CURRENT MATCH STATS')}</span>
          <div class="settlement-score">
            <span class="st-team home">YOU <b>${score.home}</b></span>
            <span class="st-vs">:</span>
            <span class="st-team away"><b>${score.away}</b> AI</span>
          </div>
          <div class="settlement-mvp" id="settlement-mvp"></div>
          <div class="settlement-tabs" role="tablist">
            <button type="button" class="settlement-tab active" data-steam="home">${zh ? '己方球员 (10人)' : 'YOUR TEAM (10)'}</button>
            <button type="button" class="settlement-tab" data-steam="away">${zh ? 'AI 球员 (10人)' : 'AI TEAM (10)'}</button>
          </div>
        </div>
        <div class="settlement-table-wrap">
          <table class="settlement-table">
            <thead>
              <tr>
                <th>${zh ? '球员' : 'Player'}</th>
                <th>${zh ? '传球' : 'Pass'}</th>
                <th>${zh ? '传码' : 'PYd'}</th>
                <th>${zh ? '接球' : 'Rec'}</th>
                <th>${zh ? '推进' : 'Adv'}</th>
                <th>TD</th>
                <th>${zh ? '拔旗' : 'Flag'}</th>
                <th>INT</th>
              </tr>
            </thead>
            <tbody id="settlement-tbody"></tbody>
          </table>
        </div>
        <div class="panel-actions settlement-actions">
          <button type="button" id="settlement-restart" data-live-target="rematch-btn" class="primary">${isFinal ? (zh ? '再来一局' : 'Play Again') : (zh ? '重新开赛' : 'Restart Match')}</button>
          <button type="button" id="settlement-close" data-live-target="stats-done">${zh ? '关闭' : 'Close'}</button>
        </div>
      </div>
    `,
      true,
    );

    const mvpEl = this.container.querySelector('#settlement-mvp')!;
    if (mvp) {
      mvpEl.textContent = `🏆 本场 MVP · #${mvp.number} ${mvp.name} (${mvp.touchdowns} TD · ${Math.round(mvp.advancementYards)} 码 · ${mvp.flagPulls} 拔旗)`;
    }

    const tbody = this.container.querySelector('#settlement-tbody')!;
    const renderRows = () => {
      tbody.replaceChildren();
      const teamRows = sorted.filter((r) => r.team === activeTeam);
      for (const r of teamRows) {
        const tr = document.createElement('tr');
        tr.className = r.team === 'home' ? 'row-home' : 'row-away';
        const tdName = document.createElement('td');
        tdName.className = 'col-name';
        const unitTag = r.id.includes('-O-') ? '攻' : '防';
        tdName.textContent = `[${unitTag}] #${r.number} ${r.name}`;
        tr.appendChild(tdName);

        const vals = [
          r.passAttempts > 0 ? `${r.passCompletions}/${r.passAttempts}` : '-',
          r.passingYards ? `${Math.round(r.passingYards)}` : '0',
          String(r.receptions),
          `${Math.round(r.advancementYards)}`,
          String(r.touchdowns),
          String(r.flagPulls),
          String(r.interceptions),
        ];
        for (const v of vals) {
          const td = document.createElement('td');
          td.textContent = v;
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }
    };
    renderRows();

    const signal = this.panelAbort!.signal;
    this.container.querySelectorAll<HTMLButtonElement>('[data-steam]').forEach((btn) =>
      btn.addEventListener(
        'click',
        () => {
          activeTeam = btn.dataset.steam === 'away' ? 'away' : 'home';
          this.container.querySelectorAll<HTMLButtonElement>('[data-steam]').forEach((b) =>
            b.classList.toggle('active', b === btn),
          );
          renderRows();
        },
        { signal },
      ),
    );
    this.container.querySelector('#settlement-restart')!.addEventListener(
      'click',
      () => {
        this.close();
        this.onReset();
      },
      { signal },
    );
    this.container.querySelector('#settlement-close')!.addEventListener(
      'click',
      () => this.close(),
      { signal },
    );
  }

  /** Displays a brief bottom toast override (e.g. after screenshot download/share). */
  flashToast(text: string): void {
    const el = this.container.querySelector('#match-toast');
    if (el) el.textContent = text;
  }

  setReplayAvailable(_available: boolean): void {
    // Replay mechanism disabled
  }

  setReplayOpen(_open: boolean): void {
    // Replay mechanism disabled
  }

  updateReplayBar(state: { playing: boolean; speed: number; time: number; duration: number; progress: number }, view: ReplayView): void {
    const toggle = this.container.querySelector('#replay-toggle');
    if (toggle) toggle.textContent = state.playing ? '⏸ 暂停' : '▶ 播放';
    const spd = this.container.querySelector('#replay-speed');
    if (spd) spd.textContent = `${state.speed.toFixed(1)}x`;
    const timeEl = this.container.querySelector('#replay-time');
    if (timeEl) timeEl.textContent = `${state.time.toFixed(1)}s / ${state.duration.toFixed(1)}s`;
    const scrub = this.container.querySelector<HTMLInputElement>('#replay-scrub');
    if (scrub && document.activeElement !== scrub) {
      scrub.value = String(Math.round(state.progress * 1000));
    }
    this.container.querySelector('#replay-cam-1')?.classList.toggle('active', view === 'broadcast');
    this.container.querySelector('#replay-cam-2')?.classList.toggle('active', view === 'cinematic');
  }

  private bumpScore(el: HTMLElement): void {
    el.classList.remove('score-pop');
    void el.offsetWidth;
    el.classList.add('score-pop');
  }

  private renderPaperPlaybook(): void {
    const isOff = this.playbookTab === 'offense';
    const cards = isOff
      ? OFFENSE_PLAYS.filter(p=>!this.noRunZone||p.kind!=='run')
          .map(
            (p, idx) => `
          <button type="button" class="paper-card ${p.id === this.currentOffenseId ? 'active' : ''}" data-off="${p.id}" data-live-target="play-card-${idx}">
            <span class="paper-idx">${String(idx + 1).padStart(2,'0')}</span>
            ${drawOffensePlaySvg(p)}
            <b>${p.name}</b>
            <small>${p.hint}</small>
          </button>`,
          )
          .join('')
      : DEFENSE_PLANS.slice(0, 9)
          .map(
            (d, idx) => `
          <button type="button" class="paper-card ${d.id === this.currentDefenseId ? 'active' : ''}" data-def="${d.id}" data-live-target="play-card-${idx}">
            <span class="paper-idx">${String(idx + 1).padStart(2,'0')}</span>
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

  /**
   * Interactive Coach Paper Route Editor powered by Codex's pure TacticEditor,
   * fromOffensePlay, and clampTacticPoint! Supports dragging waypoints, dragging formation spots,
   * adding/removing route nodes, and saving directly onto the live match pitch.
   */
  openTacticEditor(): void {
    const play = getOffensePlay(this.currentOffenseId);
    const slotIds: Record<OffenseSlot, string> = {
      QB: 'home-O-QB',
      C: 'home-O-C',
      X: 'home-O-X',
      Y: 'home-O-Y',
      Z: 'home-O-Z',
    };
    const initial = fromOffensePlay(play, slotIds, this.currentLos, this.currentDir, DEFAULT_TACTIC_BOUNDS);
    const editor = new TacticEditor(initial, DEFAULT_TACTIC_BOUNDS);
    let selectedSlot: 'C' | 'X' | 'Y' | 'Z' = 'X';
    const slots: ('C' | 'X' | 'Y' | 'Z')[] = ['C', 'X', 'Y', 'Z'];

    const W = 560;
    const H = 310;
    const zMin = this.currentLos - 20;
    const zMax = this.currentLos + 7;
    const toSvgX = (wx: number) => ((wx - DEFAULT_TACTIC_BOUNDS.minX) / (DEFAULT_TACTIC_BOUNDS.maxX - DEFAULT_TACTIC_BOUNDS.minX)) * (W - 44) + 22;
    const toSvgY = (wz: number) => ((wz - zMin) / (zMax - zMin)) * (H - 36) + 18;
    const toWorld = (sx: number, sy: number) =>
      clampTacticPoint(
        {
          x: DEFAULT_TACTIC_BOUNDS.minX + ((sx - 22) / (W - 44)) * (DEFAULT_TACTIC_BOUNDS.maxX - DEFAULT_TACTIC_BOUNDS.minX),
          z: zMin + ((sy - 18) / (H - 36)) * (zMax - zMin),
        },
        DEFAULT_TACTIC_BOUNDS,
      );

    this.open(
      `<div class="paper-sheet tactic-editor-sheet">
        <div class="paper-holes" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
        <div class="paper-header">
          <div class="paper-title">
            <span class="paper-stamp">TACTIC EDITOR</span>
            <h2>编辑战术：${play.name}（拖拽节点 / 阵型）</h2>
          </div>
          <div class="paper-tabs">
            <button type="button" class="paper-tab" id="te-back">← 返回战术板</button>
            <button type="button" class="paper-tab active" id="te-save">✓ 保存并应用</button>
          </div>
        </div>
        <div class="te-toolbar">
          <div class="te-slots" id="te-slots">
            ${slots.map((s) => `<button type="button" data-eslot="${s}" class="${s === selectedSlot ? 'active' : ''}" style="--slot-col:${SLOT_INK[s]}">${s} 路线</button>`).join('')}
          </div>
          <div class="te-ops">
            <button type="button" id="te-add-node">+ 添点</button>
            <button type="button" id="te-del-node">- 删末点</button>
            <button type="button" id="te-reset">重置预设</button>
          </div>
        </div>
        <svg class="te-canvas" id="te-svg" viewBox="0 0 ${W} ${H}" aria-label="交互式战术路线画板"></svg>
        <div class="paper-footer"><span>拖拽彩色圆点调整路线折点 · 拖拽球员圆圈调整站位 · 点击“保存并应用”立即同步到 3D 球场</span></div>
      </div>`,
      true,
    );

    const svgEl = this.container.querySelector<SVGSVGElement>('#te-svg')!;
    const signal = this.panelAbort!.signal;
    let dragging: { kind: 'node'; playerId: string; index: number } | { kind: 'formation'; playerId: string } | null = null;

    const renderSvg = () => {
      const snap = editor.snapshot();
      const losY = toSvgY(this.currentLos);
      const parts: string[] = [
        `<rect x="10" y="10" width="${W - 20}" height="${H - 20}" rx="6" fill="rgba(255,252,240,0.72)" stroke="#2b2118" stroke-width="2"/>`,
        `<line x1="16" y1="${losY.toFixed(1)}" x2="${W - 16}" y2="${losY.toFixed(1)}" stroke="#2563eb" stroke-width="2.4" stroke-dasharray="7 5"/>`,
        `<text x="24" y="${(losY - 6).toFixed(1)}" fill="#1d4ed8" font-size="11" font-weight="900">LOS 启球线</text>`,
      ];

      // Draw routes
      for (const slot of slots) {
        const pid = slotIds[slot];
        const col = SLOT_INK[slot];
        const route = snap.routes.find((r) => r.playerId === pid);
        const start = snap.formation?.[pid];
        if (!route || !start) continue;
        const pts = [start, ...route.waypoints];
        const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${toSvgX(p.x).toFixed(1)} ${toSvgY(p.z).toFixed(1)}`).join(' ');
        const isSel = slot === selectedSlot;
        parts.push(
          `<path d="${d}" fill="none" stroke="${col}" stroke-width="${isSel ? 4.2 : 2.6}" stroke-linecap="round" stroke-linejoin="round" opacity="${isSel ? 1 : 0.62}"/>`,
        );
        route.waypoints.forEach((wp, idx) => {
          const cx = toSvgX(wp.x).toFixed(1);
          const cy = toSvgY(wp.z).toFixed(1);
          parts.push(
            `<circle cx="${cx}" cy="${cy}" r="${isSel ? 8.5 : 6}" fill="#ffffff" stroke="${col}" stroke-width="3" data-drag-node="${pid}" data-node-idx="${idx}" style="cursor:grab"/>`,
          );
        });
      }

      // Draw formation players
      for (const slot of ['QB', 'C', 'X', 'Y', 'Z'] as const) {
        const pid = slotIds[slot];
        const pt = snap.formation?.[pid];
        if (!pt) continue;
        const cx = toSvgX(pt.x).toFixed(1);
        const cy = toSvgY(pt.z).toFixed(1);
        const col = slot === 'QB' ? '#1e293b' : SLOT_INK[slot];
        parts.push(
          `<g data-drag-form="${pid}" style="cursor:grab">
            <circle cx="${cx}" cy="${cy}" r="11" fill="${col}" stroke="#1b1230" stroke-width="2.4"/>
            <text x="${cx}" y="${(Number(cy) + 4).toFixed(1)}" text-anchor="middle" fill="#ffffff" font-size="10" font-weight="900" pointer-events="none">${slot}</text>
          </g>`,
        );
      }
      svgEl.innerHTML = parts.join('');
    };

    const clientToSvg = (e: PointerEvent) => {
      const rect = svgEl.getBoundingClientRect();
      return {
        x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * W,
        y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * H,
      };
    };

    svgEl.addEventListener(
      'pointerdown',
      (e) => {
        const target = (e.target as Element | null)?.closest('[data-drag-node],[data-drag-form]');
        if (!target) return;
        const nodePid = target.getAttribute('data-drag-node');
        if (nodePid) {
          dragging = { kind: 'node', playerId: nodePid, index: Number(target.getAttribute('data-node-idx')) };
          svgEl.setPointerCapture(e.pointerId);
          return;
        }
        const formPid = target.getAttribute('data-drag-form');
        if (formPid) {
          dragging = { kind: 'formation', playerId: formPid };
          svgEl.setPointerCapture(e.pointerId);
        }
      },
      { signal },
    );
    svgEl.addEventListener(
      'pointermove',
      (e) => {
        if (!dragging) return;
        const pt = clientToSvg(e);
        const w = toWorld(pt.x, pt.y);
        try {
          if (dragging.kind === 'node') editor.moveNode(dragging.playerId, dragging.index, w);
          else editor.setFormation(dragging.playerId, w);
          renderSvg();
        } catch {
          // Reject overlapping adjacent points cleanly without corrupting draft
        }
      },
      { signal },
    );
    for (const ev of ['pointerup', 'pointercancel'] as const) {
      svgEl.addEventListener(ev, () => (dragging = null), { signal });
    }

    this.container.querySelectorAll<HTMLButtonElement>('[data-eslot]').forEach((btn) =>
      btn.addEventListener(
        'click',
        () => {
          selectedSlot = btn.dataset.eslot as 'C' | 'X' | 'Y' | 'Z';
          this.container.querySelectorAll('[data-eslot]').forEach((b) => b.classList.toggle('active', b === btn));
          renderSvg();
        },
        { signal },
      ),
    );
    this.container.querySelector('#te-add-node')!.addEventListener(
      'click',
      () => {
        const pid = slotIds[selectedSlot];
        const snap = editor.snapshot();
        const route = snap.routes.find((r) => r.playerId === pid);
        const last = route?.waypoints[route.waypoints.length - 1] ?? snap.formation?.[pid] ?? { x: 0, z: this.currentLos };
        const nextPt = clampTacticPoint({ x: last.x + (last.x >= 0 ? -1.8 : 1.8), z: last.z + this.currentDir * 3.2 }, DEFAULT_TACTIC_BOUNDS);
        try {
          editor.insertNode(pid, route ? route.waypoints.length : 0, nextPt);
          renderSvg();
        } catch {
          // ignore if too close
        }
      },
      { signal },
    );
    this.container.querySelector('#te-del-node')!.addEventListener(
      'click',
      () => {
        const pid = slotIds[selectedSlot];
        const route = editor.snapshot().routes.find((r) => r.playerId === pid);
        if (route && route.waypoints.length > 0) {
          editor.removeNode(pid, route.waypoints.length - 1);
          renderSvg();
        }
      },
      { signal },
    );
    this.container.querySelector('#te-reset')!.addEventListener(
      'click',
      () => {
        this.openTacticEditor();
      },
      { signal },
    );
    this.container.querySelector('#te-back')!.addEventListener(
      'click',
      () => this.renderPaperPlaybook(),
      { signal },
    );
    this.container.querySelector('#te-save')!.addEventListener(
      'click',
      () => {
        const saved = editor.snapshot();
        editor.save(saved);
        this.onSaveCustomTactic(saved);
        this.close();
      },
      { signal },
    );
    renderSvg();
  }

  open(html: string, paper = false): void {
    this.onPause();
    this.paused = true;
    this.panelAbort?.abort();
    this.panelAbort = new AbortController();
    this.dialog.classList.toggle('paper-dialog', paper);
    this.container.querySelector('#match-panel')!.innerHTML = html;
    if (!this.dialog.open) {if(this.embedded)this.dialog.show();else this.dialog.showModal();}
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

  private viewerTeam: 'home'|'away' = 'home';
  update(m: MatchSimulation, ownTeam: 'home'|'away' = 'home'): void {
    this.noRunZone=m.defensiveCoordinator.rules.noRun(m.los,m.direction(),FIELD.goal,FIELD.yard);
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
    this.viewerTeam = ownTeam;
    this.currentPossession = m.possession;
    this.currentLos = m.los;
    this.currentDir = m.direction(m.possession) as 1 | -1;
    if (this.autoPlayActive !== m.autoPlay) {
      this.autoPlayActive = m.autoPlay;
      this.syncAutoButton();
    }
    this.container.querySelector('#match-clock')!.textContent = `${m.half}H · ${Math.floor(m.clock / 60)}:${String(Math.ceil(m.clock) % 60).padStart(2, '0')}`;
    const playTag = m.possession === ownTeam ? m.activeOffensePlay.name : m.activeDefensePlan.name.split('·').pop()?.trim() ?? '';
    this.container.querySelector('#down-label')!.textContent =
      m.phase === 'over'
        ? 'FINAL'
        : `${m.possession === ownTeam ? '进攻' : '防守'} · ${m.extra ? '附加分' : `第 ${m.down} 档 · ${Math.ceil(m.distanceYards)} 码`} · ${playTag}`;
    this.container.querySelector('#match-toast')!.textContent = m.message;

    if (m.message !== this.lastMessage) {
      this.lastMessage = m.message;
      const spec = CALLOUTS[m.message] ?? (m.message.includes('安全分') ? CALLOUTS['安全分'] : undefined);
      if (spec) this.triggerCallout(spec);
    }

    const p = m.players[m.controlled];
    const roleLabel =
      m.possession !== ownTeam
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
