import {DefensePlayDrawerModal} from '../playbook/DefensePlayDrawerModal';
import {loadDefenses,removeDefense} from '../playbook/defenseStorage';
import {mirrorDefense,type CustomDefensivePlay} from '../playbook/customDefenseTypes';
import {compileDefense} from '../defense/CustomDefenseExecutor';
import {paintDefense} from '../playbook/defenseDiagram';
import { DEFAULT_KEYS, keyLabel, type KeyBindings } from '../controllers/pc_controls';
import {FIELD} from '../core/match';
import {loadQuality} from '../app/mobile_quality';
import { detectIpadPwaEnvironment } from '../app/viewport';
import {OUTFIT_PRESETS} from '../render/wardrobe';
import type {AutoMatchOptions} from '../core/auto_match_series';
import type { MatchSimulation } from '../core/match';
import type { HighlightEvent } from '../core/sim/match_simulation';
import {
  DEFENSE_PLANS,
  DEFENSE_SLOTS,
  getOffensePlay,
  mirrorDefensePlan,
  mirrorOffensePlay,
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
import { computeScoreboardContrast } from '../logic/uniform_colors';
import { loadOutlineMode, type OutlineMode } from '../render/gamified_pbr';
import { loadImpactReplayMode, type ImpactReplayMode } from '../replay/ImpactReplayDirector';
import {
  deleteCustomPlay,
  loadCustomPlays,
  mirrorPlay,
  NO_RUN_ZONE_LOCK_ERR,
  type CustomOffensivePlay,
} from '../playbook/customPlayTypes';
import { drawCustomPlaySvg, PlayDrawerModal } from '../playbook/PlayDrawerModal';
import type { PlaybookExportScope } from '../playbook/PlaybookImageExporter';
import { defaultBeginnerSettings, type BeginnerCoachSettings } from '../tutorial/BeginnerCoach';
import { BGM_TRACKS, broadcastAudio, type BgmTrackId } from './audio';
import { openInstallAppDialog } from './install_app';
import { footballLoadingMarkup, updateFootballLoading, wipeFootballLoading } from './football_loading';
import { loadUiLang, saveUiLang, type StadiumId, type UiLang } from './stadiums';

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
  '达阵 +6': { big: 'TD +6', tag: '★ 达阵得分 ★', tone: 'xmas' },
  '加分成功': { big: '+1', tag: '★ 附加分成功 ★', tone: 'xmas' },
  '安全分': { big: '+2', tag: '安全分 SAFETY', tone: 'coral' },
  '抄截 · 回攻': { big: 'PICK!', tag: '预判抄截！攻防转换！', tone: 'coral' },
  '破坏传球后接回 · 回攻': { big: 'PICK!', tag: '拍球接回 · 抄截回攻！', tone: 'coral' },
  '单手接球': { big: 'CLUTCH!', tag: '神仙单手接球！', tone: 'gold' },
  '飞身接球': { big: 'DIVE!', tag: '飞身鱼跃接球！', tone: 'gold' },
  '花式接球': { big: 'STYLE', tag: '高空跳接', tone: 'cobalt' },
  '平快传球': { big: 'LASER', tag: '平快子弹球', tone: 'cobalt' },
  '吊高传球': { big: 'ARC', tag: '高抛吊球', tone: 'gold' },
  '跑锋交递 · 突破推进': { big: 'HANDOFF', tag: '跑锋交递突破', tone: 'gold' },
  '躲过拔旗': { big: 'ANKLES!', tag: '极限躲过拔旗！', tone: 'gold' },
  '拔旗': { big: 'FLAG!', tag: '成功拔旗', tone: 'coral' },
  '破坏传球': { big: 'SWAT!', tag: '关键拍飞破坏！', tone: 'cobalt' },
  '传球未完成': { big: 'INCOMPLETE', tag: '传球未完成', tone: 'plum' },
  '弃球出界': { big: 'THROW AWAY', tag: '果断弃球出界', tone: 'plum' },
  '前向跳步': { big: 'HOP!', tag: '前向跳步躲旗', tone: 'cobalt' },
  '过中线 · 新的四档': { big: '1ST DOWN!', tag: '过中线 · 新的四档', tone: 'gold' },
  '七秒出球超时': { big: '7S CLOCK', tag: '七秒出球超时', tone: 'coral' },
  '转髋': { big: 'SPIN', tag: '转髋闪避', tone: 'plum' },
  '左侧跳': { big: 'JUKE', tag: '左侧闪跳', tone: 'plum' },
  '右侧跳': { big: 'JUKE', tag: '右侧闪跳', tone: 'plum' },
  '左晃右突': { big: 'CUT!', tag: '左晃右突', tone: 'cobalt' },
  '右晃左突': { big: 'CUT!', tag: '右晃左突', tone: 'cobalt' },
  '急停': { big: 'STOP!', tag: '急停变向', tone: 'plum' },
  '鸭子步': { big: 'DUCK', tag: '鸭子步', tone: 'plum' },
  '本档已使用': { big: 'LIMIT', tag: '鸭子步本档已使用', tone: 'plum' },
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
    const mirrorMul = play.mirrored ? -1 : 1;
    const offsets = ROUTE_OFFSETS[play.routes[slot]] ?? ROUTE_OFFSETS.go;
    for (const [ox, oy] of offsets) {
      pts.push([Math.max(8, Math.min(152, sx(start.x + ox * mirrorMul))), sy(oy)]);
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

/** Draws a crisp hand-sketched coach paper SVG diagram of a Defense plan (non-crossing zone shells & blitzes). */
function drawDefensePlanSvg(plan: DefensePlan): string {
  const sx = (x: number) => 80 + (x / 13.5) * 66;
  const losY = 78;
  const sy = (depthYards: number) => Math.max(10, Math.min(86, losY - depthYards * 2.15));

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
      const dLow = Math.min(asg.zone.a[1], asg.zone.b[1]);
      const dHigh = Math.min(26, Math.max(asg.zone.a[1], asg.zone.b[1]));
      const yTop = sy(dHigh);
      const yBot = sy(dLow);
      const cx = (x1 + x2) * 0.5;
      const cy = (yTop + yBot) * 0.5;
      const rx = Math.max(11, (x2 - x1) * 0.45);
      const ry = Math.max(8, Math.abs(yBot - yTop) * 0.44);
      const isRobber = !asg.deep && Math.abs((asg.zone.a[0] + asg.zone.b[0]) * 0.5) < 1.5;
      const fill = asg.deep ? 'rgba(37, 99, 235, 0.22)' : isRobber ? 'rgba(245, 158, 11, 0.24)' : 'rgba(16, 185, 129, 0.22)';
      const stroke = asg.deep ? '#1d4ed8' : isRobber ? '#d97706' : '#059669';
      zones.push(`<ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" fill="${fill}" stroke="${stroke}" stroke-width="1.5" stroke-dasharray="3 2"/>`);
      if (Math.hypot(cx - px, cy - py) > 3.5) {
        const ang = Math.atan2(cy - py, cx - px);
        const ax1 = cx - Math.cos(ang - 0.55) * 4.5, ay1 = cy - Math.sin(ang - 0.55) * 4.5;
        const ax2 = cx - Math.cos(ang + 0.55) * 4.5, ay2 = cy - Math.sin(ang + 0.55) * 4.5;
        zones.push(`<line x1="${px.toFixed(1)}" y1="${py.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${cy.toFixed(1)}" stroke="${stroke}" stroke-width="1.6"/>`);
        zones.push(`<path d="M${ax1.toFixed(1)} ${ay1.toFixed(1)}L${cx.toFixed(1)} ${cy.toFixed(1)}L${ax2.toFixed(1)} ${ay2.toFixed(1)}" fill="none" stroke="${stroke}" stroke-width="1.5" stroke-linecap="round"/>`);
      }
    } else if (isBlitz) {
      zones.push(`<path d="M${px.toFixed(1)} ${py.toFixed(1)} L${(px + 3).toFixed(1)} ${((py + losY) / 2).toFixed(1)} L80 ${(losY + 8).toFixed(1)}" fill="none" stroke="#dc2626" stroke-width="2.2" stroke-linecap="round"/>`);
      zones.push(`<path d="M76 ${(losY + 3).toFixed(1)} L80 ${(losY + 8).toFixed(1)} L84 ${(losY + 3).toFixed(1)}" fill="none" stroke="#dc2626" stroke-width="2.1" stroke-linecap="round"/>`);
    } else {
      zones.push(`<line x1="${px.toFixed(1)}" y1="${py.toFixed(1)}" x2="${px.toFixed(1)}" y2="${(losY - 3).toFixed(1)}" stroke="#9333ea" stroke-width="1.7" stroke-dasharray="3 2"/>`);
    }
    const col = isBlitz ? '#dc2626' : asg.deep ? '#1d4ed8' : '#1e293b';
    marks.push(
      `<path d="M${(px - 3.6).toFixed(1)} ${(py - 3.6).toFixed(1)}L${(px + 3.6).toFixed(1)} ${(py + 3.6).toFixed(1)}M${(px + 3.6).toFixed(1)} ${(py - 3.6).toFixed(1)}L${(px - 3.6).toFixed(1)} ${(py + 3.6).toFixed(1)}" stroke="${col}" stroke-width="2.2" stroke-linecap="round"/>`,
    );
  }

  const endzoneStrip = plan.isRedZonePlay
    ? `<rect x="6" y="10" width="148" height="44" fill="rgba(239, 68, 68, 0.08)" stroke="none"/>
       <line x1="6" y1="54" x2="154" y2="54" stroke="#f59e0b" stroke-width="1.5" stroke-dasharray="4 3" opacity="0.85"/>
       <text x="150" y="21" text-anchor="end" font-size="7.5" font-weight="900" fill="#dc2626" opacity="0.68">RED ZONE</text>`
    : '';

  return `<svg class="play-sketch" viewBox="0 0 160 98" aria-hidden="true">
    ${endzoneStrip}
    <line x1="6" y1="${losY}" x2="154" y2="${losY}" stroke="#dc2626" stroke-width="1.6" stroke-dasharray="5 3.5" opacity="0.72"/>
    ${zones.join('')}${marks.join('')}
  </svg>`;
}

export { detectIpadPwaEnvironment };

export class MatchHud {
  readonly canvas: HTMLCanvasElement;
  readonly overlay: HTMLCanvasElement;
  readonly left: HTMLElement;
  readonly right: HTMLElement;
  private audio = broadcastAudio;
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
  private noRunZone = false;
  private inRedZone = false;
  private currentDefenseId = 'cover2';
  private currentPossession: 'home' | 'away' = 'home';
  private currentLos = 17;
  private currentDir: 1 | -1 = -1;
  private playbookTab: 'offense' | 'custom' | 'defense' = 'offense';
  private playbookPage = 0;
  private playbookMirrored = false;
  private activeDrawerModal?: PlayDrawerModal | DefensePlayDrawerModal;
  onSelectDefenseDrawing?: (play:CustomDefensivePlay,mirrored:boolean)=>void;
  private openDefenseDrawer(initial?:CustomDefensivePlay){
    this.panelAbort?.abort();
    if(this.dialog.open)this.dialog.close();
    this.paused=true;
    this.onPause();
    this.activeDrawerModal=new DefensePlayDrawerModal(this.container,{
      initial,goal:(FIELD.goal-this.currentLos*this.currentDir)/FIELD.yard,
      cancel:()=>{this.activeDrawerModal=undefined;this.renderPaperPlaybook()},
      save:play=>{
        this.activeDrawerModal=undefined;
        this.playbookMirrored=false;
        this.close();
        this.onSelectDefenseDrawing?.(play,false);
      },
    });
  }
  private sfxVolume = 0.35;
  paused = false;
  onReset = () => {};
  onPause = () => {};
  controlKeys: KeyBindings = { ...DEFAULT_KEYS };
  defenseAutoPilot = false;
  bindControlSettings?: (host: HTMLElement, signal: AbortSignal) => void;
  onDefenseAutoPilot?: (enabled: boolean) => void;
  onQuality = (v: number) => {
    void v;
  };
  onStars = (v: 1 | 2 | 3) => {
    void v;
  };
  onOffensePlay = (id: string, mirrored = false) => {
    void id;
    void mirrored;
  };
  onDefensePlan = (id: string, mirrored = false) => {
    void id;
    void mirrored;
  };
  onSaveCustomTactic = (tactic: EditableTactic) => {
    void tactic;
  };
  onSelectCustomPlay = (play: CustomOffensivePlay, mirrored = false) => {
    void play;
    void mirrored;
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
  onImpactReplayMode = (mode: ImpactReplayMode) => {
    void mode;
  };
  private impactReplayMode: ImpactReplayMode = loadImpactReplayMode();
  onToggleCoachHelp = () => {};
  onBeginnerSettingsChange = (patch: Partial<BeginnerCoachSettings>) => {
    void patch;
  };
  private beginnerSettings: BeginnerCoachSettings = defaultBeginnerSettings();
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

  constructor(private container: HTMLElement,private readonly embedded = false) {
    const ipadTopBar = detectIpadPwaEnvironment();
    document.documentElement.classList.toggle('ipad-pwa-mode', ipadTopBar);
    container.innerHTML = `<canvas id="world" tabindex="0" aria-label="FF-HUDDLE 街头腰旗橄榄球比赛"></canvas><canvas id="markers" aria-hidden="true"></canvas>
    <div class="ipad-top-brand-bar" id="ipad-top-brand-bar" ${ipadTopBar ? '' : 'hidden'} aria-hidden="true">
      <div class="ipad-brand-track">
        <span class="ipad-brand-item">${FF_LOGO_SVG}<b>FF-HUDDLE</b><i>·</i><span>5V5 FLAG FOOTBALL</span></span>
        <span class="ipad-brand-item">${FF_LOGO_SVG}<b>FF-HUDDLE</b><i>·</i><span>WORLD TOUR EDITION</span></span>
        <span class="ipad-brand-item">${FF_LOGO_SVG}<b>FF-HUDDLE</b><i>·</i><span>5V5 FLAG FOOTBALL</span></span>
        <span class="ipad-brand-item">${FF_LOGO_SVG}<b>FF-HUDDLE</b><i>·</i><span>WORLD TOUR EDITION</span></span>
      </div>
    </div>
    <button type="button" class="match-brand" id="open-worldmap-btn" aria-label="返回球场大厅" title="返回球场大厅">${FF_LOGO_SVG}<div class="brand-copy"><b>FF-HUDDLE</b></div></button>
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
    <div class="right-rail" id="right-rail">
      <div class="right-rail-top">
        <button type="button" class="tools-drawer-toggle" id="tools-drawer-toggle" aria-expanded="false" aria-label="展开更多工具" title="更多工具">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
        </button>
      </div>
      <nav class="quick-nav match-nav" id="match-tools-drawer" aria-label="核心菜单">
        <button type="button" id="pc-mode-quick" title="PC 操作模式" aria-label="切换 PC 操作模式">⌨</button>
        <button type="button" id="camera-zoom-quick" title="镜头档位" aria-label="切换镜头档位">◈</button>
        <button data-menu="5" data-live-target="training-btn" aria-label="训练营小游戏" title="训练营 / MINI-GAMES"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4Z"/><path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3"/></svg></button>
        <button data-menu="6" aria-label="下载APP到手机桌面" title="下载APP（安卓/苹果添加到桌面）"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M12 7v7m-3-3 3 3 3-3M10 18h4"/></svg></button>
        <button data-menu="1" data-live-target="outfit-btn" aria-label="更衣室" title="更衣室">${icons[1]}</button>
        <button data-menu="4" aria-label="分享战报截图" title="分享战报截图">${icons[4]}</button>
        <button data-menu="7" id="coach-help-btn" aria-label="新手教练提示" title="新手教练提示（开/关）"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9.2"/><path d="M9.4 9.2a2.8 2.8 0 0 1 5.3 1c0 1.8-2.7 2.2-2.7 3.6"/><circle cx="12" cy="17.2" r="0.9" fill="currentColor" stroke="none"/></svg></button>
        <button data-menu="3" aria-label="设置" title="设置（明暗 / 夜晚 / 音乐 / 说明书 / 语言）"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg></button>
      </nav>
    </div>
    <div class="match-stick left-stick" id="left-stick" data-live-target="left-joystick" role="application" aria-label="左摇杆：移动"><i></i><span><em></em></span></div>
    <div class="match-stick right-stick" id="right-stick" data-live-target="right-joystick" role="application" aria-label="右摇杆：滑动花式，点按开球"><i></i><span><em></em></span></div>
    <div class="pc-key-hint" id="pc-key-hint" aria-hidden="true"></div>
    <div class="portrait-gate"><div class="rotate-phone">↻</div><h2>转动屏幕，进入球场。</h2><p>FF-HUDDLE 仅支持横屏游玩</p></div>
    <div class="football-loading" id="loading">${footballLoadingMarkup('正在载入球场与球员…', 12)}</div>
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
    const rightRail = container.querySelector<HTMLElement>('#right-rail');
    const drawerToggle = container.querySelector<HTMLButtonElement>('#tools-drawer-toggle');
    const setDrawerOpen = (open: boolean) => {
      if (!rightRail || !drawerToggle) return;
      rightRail.classList.toggle('tools-open', open);
      drawerToggle.setAttribute('aria-expanded', String(open));
    };
    drawerToggle?.addEventListener(
      'click',
      (e) => {
        e.stopPropagation();
        setDrawerOpen(!rightRail?.classList.contains('tools-open'));
      },
      { signal },
    );
    document.addEventListener(
      'pointerdown',
      (e) => {
        if (!rightRail?.classList.contains('tools-open')) return;
        if (e.target instanceof Node && rightRail.contains(e.target)) return;
        setDrawerOpen(false);
      },
      { signal },
    );
    container.querySelectorAll<HTMLButtonElement>('[data-menu]').forEach((b) =>
      b.addEventListener(
        'click',
        () => {
          setDrawerOpen(false);
          this.menu(Number(b.dataset.menu));
        },
        { signal },
      ),
    );
    container.querySelectorAll<HTMLButtonElement>('#pc-mode-quick, #camera-zoom-quick').forEach((b) =>
      b.addEventListener('click', () => setDrawerOpen(false), { signal }),
    );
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
  /** Dynamically binds home & away scoreboard pill colors to active team jersey primary colors with YIQ auto-contrast. */
  setTeamScoreboardColors(homeHex: string, awayHex: string): void {
    const applyPill = (selector: string, hex: string) => {
      const pill = this.container.querySelector<HTMLElement>(selector);
      if (!pill) return;
      const c = computeScoreboardContrast(hex);
      pill.style.backgroundImage = 'none';
      pill.style.backgroundColor = c.bg;
      pill.style.color = c.text;
      pill.style.textShadow = c.textShadow;
      pill.dataset.jerseyBg = c.bg;
      pill.dataset.contrastTone = c.isLight ? 'light' : 'dark';
    };
    applyPill('.home-score', homeHex);
    applyPill('.away-score', awayHex);
  }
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

  setStadium(_stadiumId: StadiumId): void {
    this.syncLangLabels();
  }

  setStreetVibe(_vibeName: string): void {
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

  /** PC keyboard Q key: toggles Coach's Playbook open or closed cleanly. */
  togglePlaybook(): void {
    if (this.dialog.open && this.dialog.classList.contains('paper-dialog')) {
      this.close();
      return;
    }
    this.openPlaybook();
  }

  private openPlaybook(): void {
    this.playbookTab = this.currentPossession !== this.viewerTeam ? 'defense' : 'offense';
    this.playbookPage = this.pageForActivePlay();
    this.renderPaperPlaybook();
  }

  private orderedDefensePlans(): DefensePlan[] {
    const drawings=loadDefenses().map(p=>compileDefense(p));
    if (!this.inRedZone) return [...drawings,...DEFENSE_PLANS];
    const rz = DEFENSE_PLANS.filter((d) => d.isRedZonePlay);
    const mid = DEFENSE_PLANS.filter((d) => !d.isRedZonePlay && !d.forbidInRedZone);
    const forbid = DEFENSE_PLANS.filter((d) => !d.isRedZonePlay && d.forbidInRedZone);
    return [...rz,...drawings, ...mid, ...forbid];
  }

  private pageForActivePlay(): number {
    const pageSize = 6;
    if (this.playbookTab === 'offense') {
      const idx = OFFENSE_PLAYS.findIndex((p) => p.id === this.currentOffenseId);
      return idx >= 0 ? Math.floor(idx / pageSize) : 0;
    }
    if (this.playbookTab === 'custom') {
      const list = loadCustomPlays();
      const idx = list.findIndex((p) => p.id === this.currentOffenseId);
      return idx >= 0 ? Math.floor(idx / pageSize) : 0;
    }
    const defList = this.orderedDefensePlans();
    const idx = defList.findIndex((d) => d.id === this.currentDefenseId);
    return idx >= 0 ? Math.floor(idx / pageSize) : 0;
  }

  openPlayDrawer(existing?: CustomOffensivePlay): void {
    this.activeDrawerModal?.dispose();
    this.activeDrawerModal = undefined;
    if (this.dialog.open) this.dialog.close();
    this.panelAbort?.abort();
    this.paused = true;
    this.onPause();
    this.activeDrawerModal = new PlayDrawerModal(this.container, {
      initialPlay: existing,
      noRunZone: this.noRunZone,
      onSaveAndApply: (play) => {
        this.activeDrawerModal = undefined;
        this.currentOffenseId = play.id;
        this.playbookTab = 'custom';
        this.paused = false;
        this.onPause();
        this.onSelectCustomPlay(play);
      },
      onClose: () => {
        this.activeDrawerModal = undefined;
        this.playbookTab = 'custom';
        this.renderPaperPlaybook();
      },
      onDelete: () => {
        this.flashToast('已删除手绘战术');
      },
    });
  }

  getHelpButton(): HTMLElement | null {
    return this.container.querySelector<HTMLElement>('#coach-help-btn');
  }

  setBeginnerSettings(settings: BeginnerCoachSettings): void {
    this.beginnerSettings = { ...settings };
  }

  private menu(index: number): void {
    if (index === 7) {
      this.onToggleCoachHelp();
      return;
    }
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
    // 6: Install Web App to Mobile/Desktop Home Screen
    if (index === 6) {
      openInstallAppDialog(this.lang);
      return;
    }
    // 1: 3D Locker Room
    if (index === 1) {
      this.onOpenLocker();
      return;
    }
    // 2: Game Manual (clean, scannable 4-card visual cheat sheet — updated PC keyboard + mobile layout!)
    if (index === 2) {
      this.open(`
        <span class="eyebrow">${zh ? 'MANUAL' : 'GUIDE'}</span>
        <h2>${zh ? '游戏说明书' : 'How to Play'}</h2>
        <div class="manual-grid">
          <div class="manual-card"><b>${zh ? '方向移动' : 'Movement'}</b><span>${zh ? '电脑：↑↓←→ 移动（2 加速）· 手机：左摇杆' : 'PC: Arrows move (2 to sprint) · Mobile: Left Stick'}</span></div>
          <div class="manual-card"><b>${zh ? '花式动作' : 'Skill Moves'}</b><span>${zh ? '电脑：1 鸭子步 · 方向键变向· 手机：右摇杆' : 'PC: 1 duck step · arrows to cut · Mobile: Right Stick'}</span></div>
          <div class="manual-card"><b>${zh ? '传球与弃球' : 'Pass & Throw Away'}</b><span>${zh ? '电脑：Q / W / E / R 传球（短按吊高 · 长按平快）· 空格开球/接球 · 3 战术簿' : 'PC: Q/W/E/R pass (tap lob, hold bullet) · Space snap/catch · 3 playbook'}</span></div>
          <div class="manual-card"><b>${zh ? '防守切人与拔旗' : 'Defense & Pull'}</b><span>${zh ? '电脑：Q / W / E / R 切防 · F 切冲传手 · 空格点绿点抄截 · 2 冲刺 · 贴身自动拔旗' : 'PC: Q/W/E/R switch · F rusher · Space intercept · 2 sprint · close-range auto pull'}</span></div>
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
<section id="pc-control-settings"></section>
<label>防守全 AI 托管<select id="defense-auto"><option value="off">关闭</option><option value="on" ${this.defenseAutoPilot ? 'selected' : ''}>开启</option></select></label>
        <section class="vinyl radio-shell">
          <button id="music" class="record ${this.audio.playing ? 'playing' : ''}" aria-label="播放或暂停音乐"><span>${this.audio.playing ? 'Ⅱ' : '▶'}</span></button>
          <div class="radio-screen">
            <b id="bgm-track-title">${zh ? this.audio.currentTrack.label : this.audio.currentTrack.labelEn}</b>
            <small>${zh ? '背景音乐 · 单曲循环' : 'BGM · LOOP'}</small>
            <div class="eq-bars ${this.audio.playing ? 'active' : ''}"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
          </div>
        </section>
        <label>${zh ? '背景音乐曲目' : 'BGM Track'}<select id="bgm-track">${BGM_TRACKS.map((t) => `<option value="${t.id}" ${t.id === this.audio.trackId ? 'selected' : ''}>${zh ? t.label : t.labelEn}</option>`).join('')}</select></label>
        <label>${zh ? '画面明暗' : 'Brightness'}（<b id="brightness-val">${Math.round(this.brightness * 100)}%</b>）<input id="brightness" type="range" min="0.7" max="1.35" step="0.05" value="${this.brightness}"></label>
        <label>${zh ? '昼夜模式' : 'Time of Day'}<select id="night-mode"><option value="day" ${!this.nightMode ? 'selected' : ''}>${zh ? '☀ 日间晴朗球场' : '☀ Day Stadium'}</option><option value="night" ${this.nightMode ? 'selected' : ''}>${zh ? '🌙 夜晚荧光彩灯' : '🌙 Night Neon'}</option></select></label>
        <label>${zh ? '音乐音量' : 'Music Vol'}<input id="volume" type="range" min="0" max="1" step=".01" value="${this.audio.volume}"></label>
        <label>${zh ? '赛场音效' : 'SFX Vol'}<input id="sfx-volume" type="range" min="0" max="1" step=".05" value="${this.sfxVolume}"></label>
        <label>${zh ? '界面语言' : 'Language'}<select id="ui-lang"><option value="zh" ${this.lang === 'zh' ? 'selected' : ''}>简体中文</option><option value="en" ${this.lang === 'en' ? 'selected' : ''}>English</option></select></label>
        <label>${zh ? '场景描边' : 'Scene Outline'}<select id="scene-outline"><option value="off" ${this.outlineMode === 'off' ? 'selected' : ''}>${zh ? '关闭 · 纯 PBR' : 'Off · Pure PBR'}</option><option value="subtle-ink" ${this.outlineMode === 'subtle-ink' ? 'selected' : ''}>${zh ? '轻描边 · 英雄件' : 'Subtle Ink'}</option><option value="rim-glow" ${this.outlineMode === 'rim-glow' ? 'selected' : ''}>${zh ? '边缘光 · 零损耗' : 'Rim Glow'}</option></select></label>
        <label>${zh ? '高光动画回放' : 'Impact Replay'}<select id="impact-replay-mode"><option value="all" ${this.impactReplayMode === 'all' ? 'selected' : ''}>${zh ? '全部高光（默认）' : 'All Highlights (Default)'}</option><option value="major" ${this.impactReplayMode === 'major' ? 'selected' : ''}>${zh ? '仅达阵与抄截' : 'TD & INT Only'}</option><option value="off" ${this.impactReplayMode === 'off' ? 'selected' : ''}>${zh ? '关闭' : 'Off'}</option></select></label>
        <label>${zh ? '新手操作提示' : 'Beginner Coach Tips'}<select id="beginner-tips-toggle"><option value="on" ${this.beginnerSettings.tipsEnabled ? 'selected' : ''}>${zh ? '开启' : 'On'}</option><option value="off" ${!this.beginnerSettings.tipsEnabled ? 'selected' : ''}>${zh ? '关闭' : 'Off'}</option></select></label>
        <label>${zh ? '失误空位复盘' : 'Open-Receiver Replay'}<select id="beginner-replay-toggle"><option value="on" ${this.beginnerSettings.openReplayEnabled ? 'selected' : ''}>${zh ? '开启' : 'On'}</option><option value="off" ${!this.beginnerSettings.openReplayEnabled ? 'selected' : ''}>${zh ? '关闭' : 'Off'}</option></select></label>
        <label>${zh ? '新手慢动作模式 (0.65x)' : 'Beginner Slow-Mo (0.65x)'}<select id="beginner-slowmo-toggle"><option value="on" ${this.beginnerSettings.slowMoEnabled ? 'selected' : ''}>${zh ? '开启 (0.65x)' : 'On (0.65x)'}</option><option value="off" ${!this.beginnerSettings.slowMoEnabled ? 'selected' : ''}>${zh ? '关闭 (1.0x 原速)' : 'Off (1.0x Normal)'}</option></select></label>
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
      this.bindControlSettings?.(this.container.querySelector<HTMLElement>('#pc-control-settings')!, signal);
      this.container.querySelector<HTMLSelectElement>('#defense-auto')?.addEventListener('change', (event) => {
        this.defenseAutoPilot = (event.target as HTMLSelectElement).value === 'on';
        this.onDefenseAutoPilot?.(this.defenseAutoPilot);
      }, { signal });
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
      const track = this.container.querySelector<HTMLSelectElement>('#bgm-track')!;
      const music = this.container.querySelector<HTMLButtonElement>('#music')!;
      const volume = this.container.querySelector<HTMLInputElement>('#volume')!;
      this.audio.subscribe(() => {
        track.value = this.audio.trackId;
        volume.value = String(this.audio.volume);
        this.container.querySelector('#bgm-track-title')!.textContent = zh ? this.audio.currentTrack.label : this.audio.currentTrack.labelEn;
        music.classList.toggle('playing',this.audio.playing);
        music.querySelector('span')!.textContent = this.audio.playing ? 'Ⅱ' : '▶';
        this.container.querySelector('.eq-bars')?.classList.toggle('active',this.audio.playing);
      },signal);
      this.container.querySelector('#bgm-track')!.addEventListener(
        'change',
        (e) => {
          const nextId = (e.target as HTMLSelectElement).value as BgmTrackId;
          void this.audio.selectTrack(nextId);
        },
        { signal },
      );
      this.container.querySelector('#music')!.addEventListener(
        'click',
        () => {
          void this.audio.toggle();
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
      this.container.querySelector('#impact-replay-mode')!.addEventListener(
        'change',
        (e) => {
          this.impactReplayMode = (e.target as HTMLSelectElement).value as ImpactReplayMode;
          this.onImpactReplayMode(this.impactReplayMode);
        },
        { signal },
      );
      this.container.querySelector('#beginner-tips-toggle')!.addEventListener(
        'change',
        (e) => {
          const on = (e.target as HTMLSelectElement).value === 'on';
          this.beginnerSettings.tipsEnabled = on;
          this.onBeginnerSettingsChange({ tipsEnabled: on });
        },
        { signal },
      );
      this.container.querySelector('#beginner-replay-toggle')!.addEventListener(
        'change',
        (e) => {
          const on = (e.target as HTMLSelectElement).value === 'on';
          this.beginnerSettings.openReplayEnabled = on;
          this.onBeginnerSettingsChange({ openReplayEnabled: on });
        },
        { signal },
      );
      this.container.querySelector('#beginner-slowmo-toggle')!.addEventListener(
        'change',
        (e) => {
          const on = (e.target as HTMLSelectElement).value === 'on';
          this.beginnerSettings.slowMoEnabled = on;
          this.onBeginnerSettingsChange({ slowMoEnabled: on });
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

  private triggerCallout(spec: CalloutSpec, holdMs = 1500): void {
    // Any new announcement immediately overrides the previous callout and holds for 1.5s
    this.activeAnnouncement = undefined;
    this.calloutBig.textContent = spec.big;
    this.calloutTag.textContent = spec.tag;
    this.calloutEl.dataset.tone = spec.tone;
    this.calloutEl.classList.remove('show');
    void this.calloutEl.offsetWidth;
    this.calloutEl.classList.add('show');
    window.clearTimeout(this.calloutTimer);
    this.calloutTimer = window.setTimeout(() => this.calloutEl.classList.remove('show'), holdMs);
  }

  /**
   * Displays an authoritative AnnouncementBus notice on the left banner for 1.5s;
   * newer announcements immediately replace the previous banner and reset the 1.5s timer.
   */
  showAnnouncement(notice: Announcement): void {
    const now = performance.now();
    const map: Record<Announcement['action'], { big: string; tone: CalloutSpec['tone']; label: string }> = {
      touchdown: { big: 'TD +6', tone: 'xmas', label: '★ 达阵得分 ★' },
      catch: { big: 'CATCH!', tone: 'cobalt', label: '接球成功' },
      flag_pull: { big: 'FLAG!', tone: 'coral', label: '拔旗防守' },
      interception: { big: 'PICK!', tone: 'coral', label: '抄截回攻' },
    };
    const meta = map[notice.action];
    const holdMs = 1500;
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

  /** Displays a high-impact left-side highlight banner (YAC / One-Hand Catch / INT / PBU / Diving Flag / Sack). */
  showHighlight(ev: HighlightEvent): void {
    this.triggerCallout({ big: ev.title, tag: ev.subtitle, tone: ev.tone }, 1500);
  }

  /** Displays a brief left-side status notification (replaces removed bottom bar). */
  flashToast(text: string): void {
    this.triggerCallout({ big: 'NOTICE', tag: text, tone: 'plum' }, 1500);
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

  private renderPaperPlaybook(flipDir: 'next' | 'prev' | 'none' = 'none'): void {
    const isOff = this.playbookTab === 'offense';
    const isCustom = this.playbookTab === 'custom';
    const isDef = this.playbookTab === 'defense';
    const pageSize = 6;
    const offList = [...OFFENSE_PLAYS];
    const customList = loadCustomPlays();
    const defList = this.orderedDefensePlans();
    const redZoneDefCount = defList.filter((d) => d.isRedZonePlay).length;
    const totalItems = isOff ? offList.length : isCustom ? customList.length : defList.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    this.playbookPage = Math.max(0, Math.min(totalPages - 1, this.playbookPage));
    const start = this.playbookPage * pageSize;

    const mirrored = this.playbookMirrored;
    const mirrorBadge = mirrored ? '<span class="paper-mirror-badge">⇄ 镜像</span>' : '';
    const cards = isOff
      ? offList
          .slice(start, start + pageSize)
          .map((p, localIdx) => {
            const lockedNoRun = this.noRunZone && p.kind === 'run';
            const displayPlay = mirrored ? mirrorOffensePlay(p) : p;
            return `
          <button type="button" class="paper-card ${p.id === this.currentOffenseId ? 'active' : ''}${lockedNoRun ? ' locked-norun' : ''}" data-off="${p.id}" data-mirrored="${mirrored ? '1' : '0'}" data-norun-locked="${lockedNoRun ? '1' : '0'}" ${lockedNoRun ? 'disabled' : ''} data-live-target="play-card-${localIdx}">
            <span class="paper-idx">${String(start + localIdx + 1).padStart(2, '0')}</span>
            ${mirrorBadge}
            ${lockedNoRun ? `<span class="paper-norun-lock">🔒 ${NO_RUN_ZONE_LOCK_ERR}</span>` : ''}
            ${drawOffensePlaySvg(displayPlay)}
            <b>${p.name}</b>
            <small>${lockedNoRun ? NO_RUN_ZONE_LOCK_ERR : p.hint}</small>
          </button>`;
          })
          .join('')
      : isCustom
        ? customList
            .slice(start, start + pageSize)
            .map((cp, localIdx) => {
              const lockedNoRun = this.noRunZone && cp.isRunPlay;
              const displayCp = mirrored ? mirrorPlay(cp) : cp;
              const roamCount = displayCp.players.filter((pl) => pl.role === 'ZONE_ROAM').length;
              const metaSub = lockedNoRun
                ? NO_RUN_ZONE_LOCK_ERR
                : `开球→${displayCp.snapTargetSlot}${displayCp.isRunPlay ? ' · 含跑球' : ''}${roamCount ? ` · ${displayCp.zoneGridMode === '9-zone' ? '9区' : '6区'}寻空×${roamCount}` : ''}`;
              return `
          <div class="paper-card ${cp.id === this.currentOffenseId ? 'active' : ''}${lockedNoRun ? ' locked-norun' : ''}" data-custom-card="${cp.id}" data-mirrored="${mirrored ? '1' : '0'}" data-norun-locked="${lockedNoRun ? '1' : '0'}" role="button" tabindex="0">
            <span class="paper-idx">${String(start + localIdx + 1).padStart(2, '0')}</span>
            ${mirrorBadge}
            ${lockedNoRun ? `<span class="paper-norun-lock">🔒 ${NO_RUN_ZONE_LOCK_ERR}</span>` : ''}
            ${drawCustomPlaySvg(displayCp)}
            <b>${cp.name}</b>
            <small>${metaSub}</small>
            <div class="paper-custom-actions">
              <button type="button" class="paper-mini-btn edit" data-custom-edit="${cp.id}">✏ 编辑</button>
              <button type="button" class="paper-mini-btn del" data-custom-del="${cp.id}">删除</button>
            </div>
          </div>`;
            })
            .join('')
        : defList
          .slice(start, start + pageSize)
          .map((d, localIdx) => {
            if(d.custom)return `<div class="paper-card ${d.id===this.currentDefenseId?'active':''}" data-def="${d.id}" data-drawing="1" role="button" tabindex="0">
              <span class="paper-idx">D</span>${mirrorBadge}
              <canvas class="df-thumb" width="480" height="290"></canvas><b></b>
              <small>手绘防守 · ${d.blitzers.length} 冲传</small>
              <div class="paper-custom-actions"><button class="paper-mini-btn edit" data-dedit>编辑</button>
              <button class="paper-mini-btn del" data-ddel>删除</button></div></div>`;
            const displayDef = mirrored ? mirrorDefensePlan(d) : d;
            const isRzRec = this.inRedZone && Boolean(d.isRedZonePlay);
            const isRzWarn = this.inRedZone && Boolean(d.forbidInRedZone);
            const badgeHtml = isRzRec
              ? `<span class="paper-rz-badge">红区推荐</span>`
              : d.isRedZonePlay
                ? `<span class="paper-rz-badge subtle">红区专用</span>`
                : isRzWarn
                  ? `<span class="paper-rz-badge warn">红区禁用</span>`
                  : '';
            const desc =
              d.subtitle ?? (d.blitzers.length ? '突袭施压' : d.deepShell ? '深区防长传' : '区域/盯人');
            return `
          <button type="button" class="paper-card ${d.id === this.currentDefenseId ? 'active' : ''}${isRzRec ? ' rz-rec' : ''}${isRzWarn ? ' rz-warn' : ''}" data-def="${d.id}" ${isRzWarn?"disabled":""} data-mirrored="${mirrored ? '1' : '0'}" data-rz-recommended="${isRzRec ? '1' : '0'}" data-live-target="play-card-${localIdx}">
            <span class="paper-idx">${String(start + localIdx + 1).padStart(2, '0')}</span>
            ${mirrorBadge}
            ${badgeHtml}
            ${drawDefensePlanSvg(displayDef)}
            <b>${d.name}</b>
            <small>${desc}</small>
          </button>`;
          })
          .join('');

    const dots = Array.from(
      { length: totalPages },
      (_, i) =>
        `<button type="button" class="paper-page-dot ${i === this.playbookPage ? 'active' : ''}" data-ppage="${i}" aria-label="第 ${i + 1} 页">${i + 1}</button>`,
    ).join('');

    const flipClass = flipDir === 'next' ? ' flip-next' : flipDir === 'prev' ? ' flip-prev' : '';
    const rzHeaderNote = isDef && this.inRedZone ? ' · 红区防守推荐已置顶' : this.noRunZone && !isDef ? ' · ⚠ 5码禁跑区：跑球已上锁' : '';
    this.open(
      `<div class="paper-sheet" data-playbook-page="${this.playbookPage}" data-playbook-pages="${totalPages}" data-playbook-total="${totalItems}" data-redzone-count="${redZoneDefCount}" data-norun-zone="${this.noRunZone ? '1' : '0'}">
        <div class="paper-holes" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
        <div class="paper-header">
          <div class="paper-title">
            <span class="paper-stamp">COACH'S PLAYBOOK</span>
            <h2>纸质战术板 · 点击即选本档战术${rzHeaderNote}</h2>
          </div>
          <div class="paper-tabs" role="tablist">
            <button type="button" class="paper-tab ${isOff ? 'active' : ''}" data-ptab="offense">进攻 ${offList.length}</button>
            <button type="button" class="paper-tab ${isCustom ? 'active' : ''}" data-ptab="custom">手绘进攻 ${customList.length}</button>
            <button type="button" class="paper-tab ${isDef ? 'active' : ''}" data-ptab="defense">防守 ${defList.length}</button>
            <button type="button" class="paper-tab paper-mirror-btn ${this.playbookMirrored ? 'active' : ''}" id="paper-mirror-btn" data-live-target="playbook-mirror-btn" aria-pressed="${this.playbookMirrored ? 'true' : 'false'}">⇄ 镜像</button>
            <button type="button" class="paper-tab paper-export-btn" id="paper-export-btn" data-live-target="playbook-export-btn">导出战术图</button>
            <button type="button" class="paper-tab paper-new-btn" id="paper-new-custom-btn">${isDef?'+ 手绘防守':'+ 手绘进攻'}</button>
          </div>
        </div>
        <div class="paper-grid${flipClass}" id="paper-grid">${cards}</div>
        <div class="paper-pager" aria-label="战术板翻页">
          <button type="button" class="paper-page-btn" data-pdir="-1" data-live-target="play-page-prev" ${this.playbookPage <= 0 ? 'disabled' : ''}>◀ 上一页</button>
          <div class="paper-page-dots">${dots}<span class="paper-page-info">${this.playbookPage + 1} / ${totalPages}</span></div>
          <button type="button" class="paper-page-btn" data-pdir="1" data-live-target="play-page-next" ${this.playbookPage >= totalPages - 1 ? 'disabled' : ''}>下一页 ▶</button>
        </div>
        <div class="paper-footer">
          <span>电脑：<b>↑↓←→</b> 移动 · <b>1</b> 闪避 · <b>Q/W/E/R</b> 传球/切防 · <b>F</b> 冲传手 · <b>空格</b> 开球/接球 · <b>3</b> 战术簿</span>
        </div>
      </div>`,
      true,
    );

    const signal = this.panelAbort!.signal;
    const goPage = (nextPage: number, dir: 'next' | 'prev') => {
      const clamped = Math.max(0, Math.min(totalPages - 1, nextPage));
      if (clamped === this.playbookPage) return;
      this.playbookPage = clamped;
      this.renderPaperPlaybook(dir);
    };
    this.container.querySelectorAll<HTMLButtonElement>('[data-ptab]').forEach((btn) =>
      btn.addEventListener(
        'click',
        () => {
          this.playbookTab = btn.dataset.ptab as 'offense' | 'custom' | 'defense';
          this.playbookPage = this.pageForActivePlay();
          this.renderPaperPlaybook();
        },
        { signal },
      ),
    );
    this.container.querySelector('#paper-mirror-btn')?.addEventListener(
      'click',
      () => {
        this.playbookMirrored = !this.playbookMirrored;
        this.renderPaperPlaybook();
      },
      { signal },
    );
    this.container.querySelector('#paper-export-btn')?.addEventListener(
      'click',
      () => this.openPlaybookExportDialog(),
      { signal },
    );
    this.container.querySelector('#paper-new-custom-btn')?.addEventListener(
      'click',
      () => isDef?this.openDefenseDrawer():this.openPlayDrawer(),
      { signal },
    );
    this.container.querySelectorAll<HTMLButtonElement>('[data-pdir]').forEach((btn) =>
      btn.addEventListener(
        'click',
        () => {
          const step = Number(btn.dataset.pdir);
          goPage(this.playbookPage + step, step > 0 ? 'next' : 'prev');
        },
        { signal },
      ),
    );
    this.container.querySelectorAll<HTMLButtonElement>('[data-ppage]').forEach((btn) =>
      btn.addEventListener(
        'click',
        () => {
          const target = Number(btn.dataset.ppage);
          goPage(target, target > this.playbookPage ? 'next' : 'prev');
        },
        { signal },
      ),
    );
    // Horizontal touch swipe to turn playbook pages smoothly on mobile/tablet
    const gridEl = this.container.querySelector<HTMLElement>('#paper-grid');
    if (gridEl && totalPages > 1) {
      let swipeX = 0;
      let swipeActive = false;
      gridEl.addEventListener(
        'pointerdown',
        (e) => {
          swipeX = e.clientX;
          swipeActive = true;
        },
        { signal },
      );
      gridEl.addEventListener(
        'pointerup',
        (e) => {
          if (!swipeActive) return;
          swipeActive = false;
          const dx = e.clientX - swipeX;
          if (dx < -48 && this.playbookPage < totalPages - 1) goPage(this.playbookPage + 1, 'next');
          else if (dx > 48 && this.playbookPage > 0) goPage(this.playbookPage - 1, 'prev');
        },
        { signal },
      );
    }
    this.container.querySelectorAll<HTMLButtonElement>('[data-off]').forEach((b) =>
      b.addEventListener(
        'click',
        () => {
          if (b.dataset.norunLocked === '1') {
            this.flashToast(NO_RUN_ZONE_LOCK_ERR);
            return;
          }
          this.currentOffenseId = b.dataset.off!;
          this.onOffensePlay(this.currentOffenseId, this.playbookMirrored);
          this.container.querySelectorAll('[data-off]').forEach((el) => el.classList.toggle('active', el === b));
          window.setTimeout(() => {
            if (this.dialog.open) this.close();
          }, 160);
        },
        { signal },
      ),
    );
    this.container.querySelectorAll<HTMLElement>('[data-custom-card]').forEach((card) =>
      card.addEventListener(
        'click',
        (e) => {
          const target = e.target as HTMLElement | null;
          if (target?.closest('[data-custom-edit], [data-custom-del]')) return;
          if (card.dataset.norunLocked === '1') {
            this.flashToast(NO_RUN_ZONE_LOCK_ERR);
            return;
          }
          const found = customList.find((c) => c.id === card.dataset.customCard);
          if (!found) return;
          this.currentOffenseId = found.id;
          this.onSelectCustomPlay(found, this.playbookMirrored);
          this.container.querySelectorAll('[data-custom-card]').forEach((el) => el.classList.toggle('active', el === card));
          window.setTimeout(() => {
            if (this.dialog.open) this.close();
          }, 160);
        },
        { signal },
      ),
    );
    this.container.querySelectorAll<HTMLButtonElement>('[data-custom-edit]').forEach((b) =>
      b.addEventListener(
        'click',
        (e) => {
          e.stopPropagation();
          const found = customList.find((c) => c.id === b.dataset.customEdit);
          if (found) this.openPlayDrawer(found);
        },
        { signal },
      ),
    );
    this.container.querySelectorAll<HTMLButtonElement>('[data-custom-del]').forEach((b) =>
      b.addEventListener(
        'click',
        (e) => {
          e.stopPropagation();
          deleteCustomPlay(b.dataset.customDel!);
          this.renderPaperPlaybook();
        },
        { signal },
      ),
    );
    this.container.querySelectorAll<HTMLElement>('[data-drawing]').forEach(b=>{
      const play=defList.find(d=>d.id===b.dataset.def)?.custom;
      if(!play)return;
      const canvas=b.querySelector('canvas')!;
      paintDefense(canvas.getContext('2d')!,mirrored?mirrorDefense(play):play,canvas.width,canvas.height);
      b.querySelector('b')!.textContent=play.name;
      b.querySelector('[data-dedit]')!.addEventListener('click',e=>{
        e.stopPropagation();this.openDefenseDrawer(play);
      },{signal});
      b.querySelector('[data-ddel]')!.addEventListener('click',e=>{
        e.stopPropagation();
        if(!confirm('删除防守战术「'+play.name+'」？'))return;
        removeDefense(play.id);
        if(this.currentDefenseId===play.id)this.onDefensePlan(this.inRedZone?'D10':'D01');
        this.playbookPage=0;this.renderPaperPlaybook();
      },{signal});
      b.addEventListener('keydown',e=>{if(e.target===b&&e.key==='Enter')b.click()},{signal});
    });
    this.container.querySelectorAll<HTMLButtonElement>('[data-def]').forEach((b) =>
      b.addEventListener(
        'click',
        () => {
          this.currentDefenseId = b.dataset.def!;
          const drawing=defList.find(d=>d.id===this.currentDefenseId)?.custom;
          if(drawing)this.onSelectDefenseDrawing?.(drawing,this.playbookMirrored);
          else this.onDefensePlan(this.currentDefenseId, this.playbookMirrored);
          this.container.querySelectorAll('[data-def]').forEach((el) => el.classList.toggle('active', el === b));
          window.setTimeout(() => {
            if (this.dialog.open) this.close();
          }, 160);
        },
        { signal },
      ),
    );
  }

  /** Clean scope-selection overlay for 2x PNG playbook export ('custom' vs 'all'). */
  private openPlaybookExportDialog(): void {
    const customList = loadCustomPlays();
    const customCount=customList.length+loadDefenses().length;
    const allCount = customCount + OFFENSE_PLAYS.length + DEFENSE_PLANS.length;
    const backdrop = document.createElement('div');
    backdrop.className = 'paper-export-backdrop';
    backdrop.innerHTML = `
      <div class="paper-export-modal" role="dialog" aria-modal="true" aria-label="导出战术图">
        <div class="paper-export-head">
          <h3>📷 导出战术手册长图 (2× 高清 PNG)</h3>
          <button type="button" class="paper-export-close" id="pe-close">✕</button>
        </div>
        <button type="button" class="paper-export-option primary" data-export-scope="custom">
          <b>✏ 仅导出手绘攻防战术（${customCount} 套）</b>
          <small>包含进攻路线、防守分工、冲传路径和覆盖区域</small>
        </button>
        <button type="button" class="paper-export-option" data-export-scope="all">
          <b>📘 导出全部战术（${allCount} 套）</b>
          <small>合并导出系统全部预设攻防战术 + 全部玩家手绘战术</small>
        </button>
        <div class="paper-export-msg" id="pe-msg" hidden></div>
      </div>
    `;
    const msgEl = backdrop.querySelector<HTMLElement>('#pe-msg')!;
    const closeModal = () => backdrop.remove();
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal();
    });
    backdrop.querySelector('#pe-close')!.addEventListener('click', closeModal);
    backdrop.querySelectorAll<HTMLButtonElement>('[data-export-scope]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const scope = btn.dataset.exportScope as PlaybookExportScope;
        if (btn.disabled) return;
        const options = backdrop.querySelectorAll<HTMLButtonElement>('[data-export-scope]');
        options.forEach(option => option.disabled = true);
        msgEl.textContent = '正在生成高清 PNG…';
        msgEl.hidden = false;
        try {
          const { exportPlaybookAsPng } = await import('../playbook/PlaybookImageExporter');
          if (!backdrop.isConnected) return;
          const res = await exportPlaybookAsPng(scope, customList, this.playbookMirrored);
          if (!res.ok) {
            msgEl.textContent = res.reason ?? '导出失败';
            return;
          }
          closeModal();
          this.flashToast('已导出 ' + res.filename + '（共 ' + res.count + ' 套）');
        } catch (error) {
          msgEl.textContent = '导出失败，请重试';
          console.error('Playbook PNG export failed', error);
        } finally {
          options.forEach(option => option.disabled = false);
        }
      }),
    );
    this.dialog.append(backdrop);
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
    this.activeDrawerModal?.dispose();
    this.activeDrawerModal = undefined;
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

  progress(text: string, percent = 25): void {
    updateFootballLoading(this.loading,percent,text);
  }
  ready(): void {
    updateFootballLoading(this.loading,100);
    wipeFootballLoading(this.loading, () => { this.loading.hidden = true; });
  }
  fail(message: string): void {
    this.loading.querySelector('[data-load-detail]')!.textContent = message;
    this.loading.querySelector('.football-load-ball')?.remove();
    this.loading.querySelector('.football-load-percent')?.remove();
    if (!this.loading.querySelector('.football-fail-actions')) {
      const box = document.createElement('div');
      box.className = 'football-fail-actions';
      box.innerHTML = `<button type="button" class="ff-fail-retry">↻ 重新载入</button><a class="ff-fail-repair" href="./recover.html">🛠 清理缓存修复</a>`;
      box.querySelector('.ff-fail-retry')?.addEventListener('click', () => location.reload());
      this.loading.append(box);
    }
  }

  private viewerTeam: 'home'|'away' = 'home';
  update(m: MatchSimulation, ownTeam: 'home'|'away' = 'home'): void {
    this.noRunZone=m.defensiveCoordinator.rules.noRun(m.los,m.direction(),FIELD.goal,FIELD.yard);
    this.inRedZone = m.inRedZone;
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
    const playTag = m.possession === ownTeam ? m.activeOffenseDisplayName : m.activeDefensePlan.name.split('·').pop()?.trim() ?? '';
    this.container.querySelector('#down-label')!.textContent =
      m.phase === 'over'
        ? 'FINAL'
        : `${m.possession === ownTeam ? '进攻' : '防守'} · ${m.extra ? '附加分' : `第 ${m.down} 档 · ${Math.ceil(m.distanceYards)} 码`} · ${playTag}`;

    if (m.message !== this.lastMessage) {
      this.lastMessage = m.message;
      const spec = CALLOUTS[m.message] ?? (m.message.includes('安全分') ? CALLOUTS['安全分'] : undefined);
      if (spec) this.triggerCallout(spec);
    }
    // Independent Left/Right Flag UI icons (pulled side disappears; both pulled -> both disappear)
    const flagLeft = this.container.querySelector<HTMLElement>('#flag-left');
    const flagRight = this.container.querySelector<HTMLElement>('#flag-right');
    if (flagLeft && flagRight) {
      flagLeft.classList.toggle('pulled', !m.carrierFlags.leftFlag);
      flagRight.classList.toggle('pulled', !m.carrierFlags.rightFlag);
    }
    const pcHint = this.container.querySelector<HTMLElement>('#pc-key-hint');
    if (pcHint) {
      const isOff = m.possession === ownTeam;
      const k = this.controlKeys;
      const mode = isOff ? 'off' : 'def';
      if (pcHint.dataset.mode !== mode) {
        pcHint.dataset.mode = mode;
        const directions = [k.up,k.down,k.left,k.right].map(keyLabel).join('');
        const targets = [k.first,k.second,k.third,k.fourth].map(keyLabel).join('/');
        pcHint.textContent = isOff
          ? `${directions} 移动 · ${targets} 传球（长按平快） · ${keyLabel(k.evade)} 闪避 · ${keyLabel(k.sprint)} 冲刺 · ${keyLabel(k.action)} 开球/接球 · ${keyLabel(k.playbook)} 战术`
          : `${directions} 移动 · ${targets} 切防 · ${keyLabel(k.rusher)} 冲传手 · ${keyLabel(k.sprint)} 冲刺 · ${keyLabel(k.action)} 抄截 · 贴身自动拔旗`;
      }
    }
    // Module 4.5: Combat-State HUD Auto-Yield during active ball-in-play (smoothly fades non-core HUD to 0.35!)
    const combatYield = (m.phase === 'live' || m.phase === 'flight') && !this.paused && !this.dialog.open;
    this.container.classList.toggle('hud-combat-yield', combatYield);
    this.canvas.dataset.result = m.lastResult;
    this.canvas.dataset.phase = m.phase;
    this.canvas.dataset.owner = String(m.owner);
    this.canvas.dataset.possession = m.possession;
    this.canvas.dataset.controlled = String(m.controlled);
    this.canvas.dataset.flags = `${m.carrierFlags.leftFlag ? 'L' : '-'}${m.carrierFlags.rightFlag ? 'R' : '-'}`;
  }

  dispose(): void {
    this.activeDrawerModal?.dispose();
    this.activeDrawerModal = undefined;
    window.clearTimeout(this.calloutTimer);
    this.abort.abort();
    this.panelAbort?.abort();
  }
}
