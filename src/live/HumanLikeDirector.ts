/**
 * Human-Like Aperiodic Random Interaction Engine (src/live/HumanLikeDirector.ts)
 *
 * Dev-only Live Studio module (`live.html`; 100% excluded from production `dist/`).
 * Replaces fixed-period scripted loops with authentic human PC-keyboard gameplay habits:
 *   - 80% ~ 85% pure match gameplay with randomized pre-snap hesitation (0.8s ~ 4.2s)
 *   - Cursor 100% HIDDEN during active keyboard play; only enters smoothly from edge for UI clicks
 *   - Aperiodic UI micro-breaks separated by 2.5 min ~ 8.0 min random intervals:
 *       1. Playbook hesitation across 2~3 plays (0.8s ~ 2.5s), ~25% spontaneous hand-drawn route/9-zone edit
 *       2. Low-frequency Locker Room peeks (10% ~ 15% only after TD or turnover, random 2.5s ~ 11s & 1~5 clicks)
 *       3. Occasional dead-ball mouse-wheel cameraZoom nudges between sideline & broadcast framing
 *       4. Organic ball-carrier Juke / Duck evades during live runs
 */

import type { MatchGame } from '../app/match_game';
import { FIELD } from '../core/sim/match_simulation';
import { HumanCursorSim } from './HumanCursorSim';

export const HUMAN_DIRECTOR_CONFIG = {
  /** Pre-snap human decision hesitation window (ms): 0.8s ~ 4.2s */
  preSnapMinMs: 800,
  preSnapMaxMs: 4200,
  /** Aperiodic gap between major UI excursions (playbook deep browse / drawer / locker): 2.5 min ~ 8.0 min */
  uiBreakMinMs: 150_000,
  uiBreakMaxMs: 480_000,
  /** Probability of opening Playbook on an offensive ready state (natural play-calling) */
  playbookOpenProb: 0.34,
  /** Probability of hesitating and switching mind between 2~3 plays inside Playbook */
  playbookHesitateMinMs: 800,
  playbookHesitateMaxMs: 2500,
  /** Probability of clicking into Hand-Drawn Playbook when Playbook is open */
  handDrawWhenPlaybookOpenProb: 0.25,
  /** Probability of naturally toggling Mirror (25% ~ 35%) when browsing Playbook or drawing custom plays */
  playbookMirrorProb: 0.30,
  /** Low-frequency Locker Room visit probability ONLY after TD or turnover */
  lockerAfterEventProb: 0.13,
  /** Quick peek (2.5s~3.8s) vs casual outfit browse (6s~11s) */
  lockerQuickMinMs: 2500,
  lockerQuickMaxMs: 3800,
  lockerBrowseMinMs: 6000,
  lockerBrowseMaxMs: 11000,
  /** Random camera wheel zoom nudge cooldown during dead-ball gaps (45s ~ 140s) */
  zoomNudgeMinMs: 45_000,
  zoomNudgeMaxMs: 140_000,
  /** Idle seconds before engine gently resumes if real player takes over manually */
  humanIdleResumeMs: 22_000,
} as const;

/** Sample a human-like skewed random interval in [min, max] (clusters naturally rather than robotic uniform). */
export function sampleHumanRange(min: number, max: number, rand: () => number = Math.random): number {
  const u = (rand() + rand()) * 0.5; // triangular bell-like distribution
  return min + u * (max - min);
}

/** Sample realistic pre-snap hesitation: sometimes snappy (~0.9s), sometimes reading defense (~3.5s). */
export function samplePreSnapDelayMs(rand: () => number = Math.random): number {
  const quickSnap = rand() < 0.38;
  if (quickSnap) {
    return HUMAN_DIRECTOR_CONFIG.preSnapMinMs + rand() * 750;
  }
  return sampleHumanRange(1550, HUMAN_DIRECTOR_CONFIG.preSnapMaxMs, rand);
}

/** Sample next aperiodic UI break cooldown strictly inside [2.5 min, 8.0 min]. */
export function sampleNextUiBreakMs(rand: () => number = Math.random): number {
  return (
    HUMAN_DIRECTOR_CONFIG.uiBreakMinMs +
    rand() * (HUMAN_DIRECTOR_CONFIG.uiBreakMaxMs - HUMAN_DIRECTOR_CONFIG.uiBreakMinMs)
  );
}

const SESSION_MATCH_KEY = 'ff-live-match-count';
const target = (name: string) => document.querySelector<HTMLElement>(`[data-live-target="${name}"]`);

const SPONTANEOUS_STROKES: readonly {
  slot: 'X' | 'Z' | 'Y';
  points: readonly [number, number][];
}[] = [
  // Slant polyline from X
  { slot: 'X', points: [[0.18, 0.74], [0.18, 0.52], [0.39, 0.33]] },
  // Out polyline from X
  { slot: 'X', points: [[0.20, 0.74], [0.20, 0.46], [0.09, 0.45]] },
  // Wheel smooth curve from Z
  { slot: 'Z', points: [[0.82, 0.74], [0.89, 0.63], [0.90, 0.50], [0.85, 0.38], [0.75, 0.27], [0.63, 0.19]] },
  // Post polyline from Z
  { slot: 'Z', points: [[0.82, 0.74], [0.82, 0.48], [0.58, 0.24]] },
];

export class HumanLikeDirector {
  readonly cursor: HumanCursorSim;
  private readonly banner = document.createElement('div');
  private readonly events = new AbortController();
  private job?: AbortController;
  private raf = 0;
  private running = false;
  private driverActive = false;
  private initialized = false;
  private lastHumanInput = -Infinity;
  private matchCount = 0;

  // Per-down & aperiodic scheduling trackers
  private handledPlaySerial = -1;
  private lastPossession: 'home' | 'away' = 'home';
  private lastScoreSum = 0;
  private nextUiBreakAt = 0;
  private nextZoomNudgeAt = 0;
  private nextCarrierSkillAt = 0;
  private pendingLockerChance = false;
  private passQueuedAt = -1;
  private passTargetIndex = -1;
  private passCharge = 0.2;

  constructor(
    private readonly game: MatchGame,
    private readonly frame: HTMLElement,
  ) {
    this.cursor = new HumanCursorSim(frame);
    this.banner.className = 'studio-banner';
    this.banner.setAttribute('role', 'status');
    // Default HIDDEN: zero bottom script narration bar on livestream!
    this.banner.hidden = true;
    frame.append(this.banner);

    try {
      this.matchCount = Math.max(0, Number(sessionStorage.getItem(SESSION_MATCH_KEY)) || 0);
    } catch {
      // ignore storage restrictions
    }

    const now = performance.now();
    this.nextUiBreakAt = now + sampleNextUiBreakMs();
    this.nextZoomNudgeAt =
      now + sampleHumanRange(HUMAN_DIRECTOR_CONFIG.zoomNudgeMinMs, HUMAN_DIRECTOR_CONFIG.zoomNudgeMaxMs);

    // Yield immediately whenever the real player touches mouse or keyboard outside the hidden dock
    const onRealActivity = (event: Event) => {
      if (!event.isTrusted) return;
      if (event instanceof KeyboardEvent && (event.code === 'F9' || event.code === 'KeyH')) return;
      if (event.target instanceof Element && event.target.closest('[data-owner-dock], .match-brand')) return;
      if (!this.running && !this.job) return;
      this.lastHumanInput = performance.now();
      if (this.job || this.driverActive) {
        this.cancelJob();
        this.setDriver(false);
        this.cursor.hideImmediately();
      }
    };
    for (const name of ['pointerdown', 'keydown']) {
      window.addEventListener(name, onRealActivity, { capture: true, signal: this.events.signal });
    }
    this.raf = requestAnimationFrame(this.tick);
  }

  get isRunning(): boolean {
    return this.running;
  }

  toggle(): boolean {
    this.setRunning(!this.running);
    return this.running;
  }

  setRunning(value: boolean): void {
    this.running = value;
    this.lastHumanInput = -Infinity;
    if (value) {
      this.handledPlaySerial = -1;
      const now = performance.now();
      if (this.nextUiBreakAt < now) this.nextUiBreakAt = now + sampleNextUiBreakMs();
    } else {
      this.cancelJob();
      this.game.closeDemoPanels();
      this.setDriver(false);
      this.game.demoCloseTraining();
      this.cursor.hideImmediately();
    }
  }

  showBanner(visible: boolean): void {
    this.banner.hidden = !visible;
  }

  showTips(visible: boolean): void {
    this.cursor.tips = visible;
    if (!visible) this.cursor.label('');
  }

  toggleSpeed(): number {
    this.game.timeScale = this.game.timeScale === 1 ? 0.75 : 1;
    return this.game.timeScale;
  }

  defense(): void {
    this.cancelJob();
    this.game.demoDefense();
    this.handledPlaySerial = -1;
  }

  // On-demand manual scene triggers from the hidden control panel
  demoPlaybook(): void {
    if (this.game.demoMatch) this.launchJob((s) => this.browsePlaybookNaturally(s, false));
  }
  demoPlayDrawer(): void {
    if (this.game.demoMatch) this.launchJob((s) => this.browsePlaybookNaturally(s, true));
  }
  demoOutfit(): void {
    if (this.game.demoMatch) this.launchJob((s) => this.browseLockerRandomly(s));
  }
  demoDoublePass(): void {
    if (this.game.demoMatch) this.launchJob((s) => this.runPresetCustomPlay(s, 'custom_double_pass'));
  }
  demoNoRunZone(): void {
    if (this.game.demoMatch) this.launchJob((s) => this.previewRedZoneNoRun(s));
  }
  demoZoneRoam(): void {
    if (this.game.demoMatch) this.launchJob((s) => this.runPresetCustomPlay(s, 'custom_9zone_roam'));
  }
  demoControls(): void {
    if (this.game.demoMatch) this.launchJob((s) => this.peekSettingsBriefly(s));
  }
  demoAllNewFeatures(): void {
    if (!this.game.demoMatch) return;
    this.launchJob(async (s) => {
      await this.browsePlaybookNaturally(s, true);
      if (s.aborted) return;
      await this.sleep(1600, s);
      await this.runPresetCustomPlay(s, 'custom_double_pass');
      if (s.aborted) return;
      await this.sleep(1200, s);
      await this.browseLockerRandomly(s);
    });
  }

  private cancelJob(): void {
    this.job?.abort();
    this.job = undefined;
    this.passQueuedAt = -1;
    this.passTargetIndex = -1;
    this.cursor.hideImmediately();
    this.game.demoTraining();
    this.game.resetDemoInput();
  }

  private launchJob(work: (signal: AbortSignal) => Promise<void>): void {
    this.cancelJob();
    const ctrl = new AbortController();
    this.job = ctrl;
    void work(ctrl.signal)
      .catch((err) => {
        if (!ctrl.signal.aborted) console.error('Live Studio', err);
      })
      .finally(() => {
        if (this.job !== ctrl) return;
        this.job = undefined;
        this.cursor.hideImmediately();
      });
  }

  private setDriver(on: boolean): void {
    if (this.driverActive === on) return;
    this.driverActive = on;
    // Zero visual touch fingers & hidden cursor during keyboard gameplay!
    this.game.setDemoDriver(
      on,
      undefined,
      (index, charge) => {
        // Queue a natural slightly-jittered keyboard pass release (no visible mouse/touch!)
        if (this.passQueuedAt < 0) {
          this.passTargetIndex = index;
          this.passCharge = charge;
          // Human reaction delay 120ms ~ 340ms before pressing Q/W/E/R
          this.passQueuedAt = performance.now() + 120 + Math.random() * 220;
        }
        return true;
      },
    );
  }

  private tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick);
    const m = this.game.demoMatch;
    if (!m) return;

    if (!this.initialized) {
      this.initialized = true;
      m.uniformPlayCalling = true;
      const seconds = Number(new URLSearchParams(location.search).get('roundSeconds'));
      if (seconds >= 5 && seconds <= 90) {
        m.halfSeconds = seconds;
        m.clock = seconds;
      }
      this.game.demoTeams(this.matchCount);
      this.lastPossession = m.possession;
      this.lastScoreSum = m.score.home + m.score.away;
    }

    // Detect TD or possession turnover -> marks eligible window for low-frequency 10%~15% Locker Room peek!
    const scoreSum = m.score.home + m.score.away;
    if (scoreSum !== this.lastScoreSum || m.possession !== this.lastPossession) {
      this.lastScoreSum = scoreSum;
      this.lastPossession = m.possession;
      this.pendingLockerChance = true;
    }

    // If real user interacted, stay hands-off until idle timeout
    if (this.running && this.lastHumanInput !== -Infinity) {
      const idleMs = now - this.lastHumanInput;
      if (idleMs >= HUMAN_DIRECTOR_CONFIG.humanIdleResumeMs) {
        this.lastHumanInput = -Infinity;
        this.game.closeDemoPanels();
        this.handledPlaySerial = -1;
      } else {
        return;
      }
    }

    if (!this.running && !this.job) return;

    // Hide cursor completely during Anime Impact Highlight Replay
    if (this.game.isImpactReplayActive) {
      this.cursor.hideImmediately();
      return;
    }

    if (this.running && !this.job) this.setDriver(true);
    if (!this.banner.hidden) {
      const playName = m.possession === 'home' ? m.activeOffenseDisplayName : m.activeDefensePlan.name;
      if (this.banner.textContent !== playName) this.banner.textContent = playName;
    }

    if (this.job || !this.running) return;

    // === PHASE: READY (Pre-snap decision, aperiodic UI moments, natural hesitation) ===
    if (m.phase === 'ready') {
      this.passQueuedAt = -1;
      this.cursor.hideImmediately();

      if (this.handledPlaySerial !== m.playSerial) {
        const serial = m.playSerial;
        this.handledPlaySerial = serial;
        this.launchJob((signal) => this.handlePreSnapNaturally(serial, signal));
      }
      return;
    }

    // === PHASE: OVER (End of match -> natural brief pause on scoreboard, then start fresh match) ===
    if (m.phase === 'over') {
      this.passQueuedAt = -1;
      this.launchJob((signal) => this.handleMatchEndNaturally(signal));
      return;
    }

    // === PHASE: DEAD (Natural dead-ball gap -> occasional subtle wheel cameraZoom nudge!) ===
    if (m.phase === 'dead') {
      this.passQueuedAt = -1;
      if (now >= this.nextZoomNudgeAt && !m.tdCelebrationActive) {
        this.nextZoomNudgeAt =
          now + sampleHumanRange(HUMAN_DIRECTOR_CONFIG.zoomNudgeMinMs, HUMAN_DIRECTOR_CONFIG.zoomNudgeMaxMs);
        this.nudgeCameraZoomWheel();
      }
      return;
    }

    // === PHASE: LIVE / FLIGHT (100% pure keyboard player feel — zero cursor!) ===
    this.cursor.hideImmediately();

    // Execute queued natural-timing keyboard pass
    if (this.passQueuedAt > 0 && now >= this.passQueuedAt && m.phase === 'live') {
      const idx = this.passTargetIndex;
      const charge = this.passCharge;
      this.passQueuedAt = -1;
      this.passTargetIndex = -1;
      if (m.owner === m.quarterback && m.eligible(idx)) {
        m.requestPass(idx, false, charge);
      }
    } else if (m.phase === 'flight') {
      this.passQueuedAt = -1;
    }

    // Occasional organic ball-carrier evasive skill (Juke / single-shot Duck) so runs look human!
    if (m.phase === 'live' && m.owner !== null && now >= this.nextCarrierSkillAt) {
      const carrier = m.players[m.owner];
      const isRunner = m.owner !== m.quarterback || m.hasHandedOffOrLateraledBehindLOS;
      if (carrier && carrier.team === m.possession && isRunner && carrier.speed > 2.6 && carrier.cooldown <= 0 && !carrier.duck) {
        // Check if a defender is closing within 2.2m ~ 3.4m
        let nearest = Infinity;
        for (let d = m.defenseBase; d < m.defenseBase + 5; d++) {
          const def = m.players[d];
          const gap = Math.hypot(def.position.x - carrier.position.x, def.position.z - carrier.position.z);
          if (gap < nearest) nearest = gap;
        }
        if (nearest >= 1.9 && nearest <= 3.3 && Math.random() < 0.35) {
          this.nextCarrierSkillAt = now + sampleHumanRange(2400, 5800);
          const roll = Math.random();
          if (roll < 0.34) {
            m.gesture('down'); // single-shot Duck step
          } else if (roll < 0.67) {
            m.requestKeyboardCut('left');
          } else {
            m.requestKeyboardCut('right');
          }
        }
      }
    }
  };

  /**
   * Handles each pre-snap state with natural non-periodic human rhythm:
   * - Low-frequency (10%~15%) Locker Room peek ONLY after TD or turnover (and respecting 2.5~8 min UI cooldown)
   * - Organic Playbook open (~34% on home offense, or when UI break cooldown opens) with 0.8s~2.5s hesitation
   * - ~25% spontaneous Hand-Drawn route / 9-Zone edit when Playbook is open
   * - Randomized 0.8s ~ 4.2s pre-snap hesitation before snapping with Space!
   */
  private async handlePreSnapNaturally(serial: number, signal: AbortSignal): Promise<void> {
    const m = this.game.demoMatch;
    if (!m || m.phase !== 'ready' || m.playSerial !== serial) return;
    const now = performance.now();

    // 1. Low-frequency Locker Room browse ONLY after TD or turnover + cooldown satisfied
    if (this.pendingLockerChance && now >= this.nextUiBreakAt) {
      this.pendingLockerChance = false;
      if (Math.random() < HUMAN_DIRECTOR_CONFIG.lockerAfterEventProb) {
        this.nextUiBreakAt = now + sampleNextUiBreakMs();
        await this.browseLockerRandomly(signal);
        if (signal.aborted) return;
      }
    } else {
      this.pendingLockerChance = false;
    }

    // 2. Natural Playbook browsing (hesitate between 2~3 plays, ~25% chance to draw custom route/9-zone)
    const canOpenPlaybook = Math.random() < (m.localDefense ? (m.inRedZone ? .7 : .24) : HUMAN_DIRECTOR_CONFIG.playbookOpenProb);
    const dueForDeepBreak = m.possession === 'home' && now >= this.nextUiBreakAt;
    if (canOpenPlaybook || dueForDeepBreak) {
      const doDraw = dueForDeepBreak
        ? Math.random() < 0.45
        : Math.random() < HUMAN_DIRECTOR_CONFIG.handDrawWhenPlaybookOpenProb;
      if (doDraw || dueForDeepBreak) {
        this.nextUiBreakAt = performance.now() + sampleNextUiBreakMs();
      }
      await this.browsePlaybookNaturally(signal, doDraw);
      if (signal.aborted) return;
      // A play selection re-runs lineup, incrementing the serial on this very down.
      if (this.game.demoMatch === m && m.phase === 'ready') {
        this.handledPlaySerial = serial = m.playSerial;
      }
    }

    // 3. Human pre-snap hesitation (0.8s ~ 4.2s) — cursor stays completely hidden!
    this.cursor.hideImmediately();
    const waitMs = samplePreSnapDelayMs();
    await this.sleep(waitMs, signal);
    if (signal.aborted) return;

    const cur = this.game.demoMatch;
    if (cur && cur.phase === 'ready' && cur.playSerial === serial) {
      // Simulate real keyboard Space snap (zero visible mobile touch circles!)
      cur.snap();
    }
  }

  /**
   * Authentic human Playbook browsing:
   * - Cursor enters smoothly from edge, clicks Playbook button
   * - Hovers/hesitates across 2~3 plays for 0.8s ~ 2.5s (sometimes changing mind!)
   * - Optionally (~25%) enters Hand-Drawn Playbook to sketch a route or click a 9-zone cell
   * - Drifts smoothly back toward edge and fades out!
   */
  private async browsePlaybookNaturally(signal: AbortSignal, drawCustom: boolean): Promise<void> {
    if (!(await this.cursor.clickElement(target('playbook-btn'), signal))) {
      await this.cursor.driftOutAndHide(signal);
      return;
    }
    await this.sleep(240 + Math.random() * 260, signal);
    if (signal.aborted) return;

    const match=this.game.demoMatch;
    if(match?.localDefense){
      const cards=Array.from(this.frame.querySelectorAll<HTMLElement>('[data-def]:not(:disabled)'));
      const ids=match.yardsToGoal<=5?['D11','D09']:['D09','D10'];
      const preferred=match.inRedZone?cards.filter(c=>ids.includes(c.dataset.def!)):cards;
      const pool=preferred.length?preferred:cards;
      if(pool.length){
        await this.sleep(650+Math.random()*480,signal);
        if(!signal.aborted)await this.cursor.clickElement(pool[Math.floor(Math.random()*pool.length)],signal);
      }else this.game.closeDemoPanels();
      await this.cursor.driftOutAndHide(signal);
      return;
    }
    if (drawCustom && this.game.demoMatch?.possession === 'home') {
      const customTab = this.frame.querySelector<HTMLElement>('[data-ptab="custom"]');
      if (customTab) await this.cursor.clickElement(customTab, signal);
      await this.sleep(420 + Math.random() * 480, signal);
      if (signal.aborted) return;

      // 65% draw/edit a quick spontaneous route in PlayDrawerModal, 35% directly pick an existing custom play!
      const openDrawer = Math.random() < 0.65;
      const newBtn = this.frame.querySelector<HTMLElement>('#paper-new-custom-btn');
      if (openDrawer && newBtn && (await this.cursor.clickElement(newBtn, signal))) {
        await this.sleep(420 + Math.random() * 340, signal);
        const stage = this.frame.querySelector<HTMLElement>('#pd-svg-stage');
        const q = (sel: string) => this.frame.querySelector<HTMLElement>(sel);

        // Draw 1 natural route (Slant / Out / Wheel / Post)
        const stroke = SPONTANEOUS_STROKES[Math.floor(Math.random() * SPONTANEOUS_STROKES.length)];
        await this.cursor.clickElement(q(`[data-select-slot="${stroke.slot}"]`), signal);
        if (stage) await this.cursor.dragStroke(stage, stroke.points, signal);
        await this.sleep(450 + Math.random() * 500, signal);

        // 55% chance to also assign a 9-zone free-roam cell to Y
        if (!signal.aborted && Math.random() < 0.55) {
          await this.cursor.clickElement(q('[data-select-slot="Y"]'), signal);
          await this.cursor.clickElement(q('[data-assign-role="ZONE_ROAM"]'), signal);
          const zones = ['Z9_D_M', 'Z9_M_R', 'Z9_M_L', 'Z9_D_L', 'Z9_D_R'];
          const zId = zones[Math.floor(Math.random() * zones.length)];
          await this.cursor.clickElement(q(`[data-zone-cell="${zId}"]`), signal);
          await this.sleep(360 + Math.random() * 420, signal);
        }

        // ~30% (25%~35%) natural chance to click Horizontal Mirror after drawing to try flipped formation!
        if (!signal.aborted && Math.random() < HUMAN_DIRECTOR_CONFIG.playbookMirrorProb) {
          await this.cursor.clickElement(q('#pd-mirror-btn'), signal);
          await this.sleep(450 + Math.random() * 320, signal);
        }

        await this.cursor.clickElement(q('#pd-save-btn'), signal);
        await this.cursor.driftOutAndHide(signal);
        return;
      }

      const legalCustom = Array.from(
        this.frame.querySelectorAll<HTMLElement>('[data-custom-card][data-norun-locked="0"]'),
      );
      if (legalCustom.length) {
        const pick = legalCustom[Math.floor(Math.random() * legalCustom.length)];
        await this.cursor.clickElement(pick, signal);
        await this.cursor.driftOutAndHide(signal);
        return;
      }
    }

    // ~30% (25%~35%) natural chance to toggle Playbook Mirror to experience mirrored plays!
    if (!signal.aborted && Math.random() < HUMAN_DIRECTOR_CONFIG.playbookMirrorProb) {
      const mirrorBtn = target('playbook-mirror-btn');
      if (mirrorBtn) {
        await this.cursor.clickElement(mirrorBtn, signal);
        await this.sleep(380 + Math.random() * 280, signal);
      }
    }

    // Optionally flip a page casually (~40% chance)
    if (Math.random() < 0.40) {
      const nextBtn = target('play-page-next');
      if (nextBtn && !(nextBtn as HTMLButtonElement).disabled) {
        await this.cursor.clickElement(nextBtn, signal);
        await this.sleep(320 + Math.random() * 360, signal);
      }
    }

    // Hesitate across 2~3 legal play cards before clicking final choice (0.8s ~ 2.5s total hesitation)
    const cards = Array.from(
      this.frame.querySelectorAll<HTMLElement>(
        '[data-off][data-norun-locked="0"], [data-def]',
      ),
    );
    if (!cards.length) {
      this.game.closeDemoPanels();
      await this.cursor.driftOutAndHide(signal);
      return;
    }

    const hoverCount = Math.min(cards.length, 2 + (Math.random() < 0.45 ? 1 : 0));
    const totalHesitate = sampleHumanRange(
      HUMAN_DIRECTOR_CONFIG.playbookHesitateMinMs,
      HUMAN_DIRECTOR_CONFIG.playbookHesitateMaxMs,
    );
    const perHover = totalHesitate / hoverCount;
    let finalCard = cards[Math.floor(Math.random() * cards.length)];

    for (let h = 0; h < hoverCount && !signal.aborted; h++) {
      const cand = cards[Math.floor(Math.random() * cards.length)];
      finalCard = cand;
      const r = cand.getBoundingClientRect();
      await this.cursor.moveTo(() => ({ x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 }), signal);
      await this.sleep(Math.max(240, perHover * (0.75 + Math.random() * 0.45)), signal);
    }

    await this.cursor.clickElement(finalCard, signal);
    await this.cursor.driftOutAndHide(signal);
  }

  /**
   * Low-frequency randomized Locker Room browsing:
   * - Completely varied stay duration & click count:
   *     * ~40% quick peek (2.5s ~ 3.8s, 1~2 taps)
   *     * ~60% casual styling browse (6.0s ~ 11.0s, 2~5 random category clicks, occasional RANDOM + 1 tweak)
   */
  private async browseLockerRandomly(signal: AbortSignal): Promise<void> {
    if (!(await this.cursor.clickElement(target('outfit-btn'), signal))) {
      await this.cursor.driftOutAndHide(signal);
      return;
    }
    const waitReady = performance.now();
    while (!signal.aborted && !target('outfit-done-btn') && performance.now() - waitReady < 6500) {
      await this.sleep(140, signal);
    }
    if (signal.aborted) return;

    const q = (sel: string) => this.frame.querySelector<HTMLElement>(sel);
    const isQuickPeek = Math.random() < 0.40;
    const budgetMs = isQuickPeek
      ? sampleHumanRange(HUMAN_DIRECTOR_CONFIG.lockerQuickMinMs, HUMAN_DIRECTOR_CONFIG.lockerQuickMaxMs)
      : sampleHumanRange(HUMAN_DIRECTOR_CONFIG.lockerBrowseMinMs, HUMAN_DIRECTOR_CONFIG.lockerBrowseMaxMs);
    const maxClicks = isQuickPeek ? 1 + (Math.random() < 0.45 ? 1 : 0) : 2 + Math.floor(Math.random() * 4);
    const startedAt = performance.now();

    const poolSelectors = [
      '[data-field="outfit"][data-dir="1"]',
      '[data-field="outfit"][data-dir="-1"]',
      '[data-field="glove"][data-dir="1"]',
      'button[data-row="0"][data-dir="1"]', // Hair
      'button[data-row="1"][data-dir="1"]', // Top
      'button[data-row="2"][data-dir="1"]', // Bottom
      'button[data-row="3"][data-dir="1"]', // Shoes
      '[data-gender]:not(.active)',
    ];

    let clicksDone = 0;
    // Occasional RANDOM button followed by a manual adjustment
    if (!isQuickPeek && Math.random() < 0.35) {
      await this.cursor.clickElement(target('outfit-random-btn'), signal);
      clicksDone++;
      await this.sleep(1200 + Math.random() * 1400, signal);
    }

    while (!signal.aborted && clicksDone < maxClicks && performance.now() - startedAt < budgetMs - 900) {
      const sel = poolSelectors[Math.floor(Math.random() * poolSelectors.length)];
      const el = q(sel);
      if (el) {
        await this.cursor.clickElement(el, signal);
        clicksDone++;
      }
      const remain = budgetMs - (performance.now() - startedAt) - 700;
      if (remain <= 200) break;
      await this.sleep(Math.min(remain, 850 + Math.random() * 1550), signal);
    }

    await this.cursor.clickElement(target('outfit-done-btn'), signal);
    await this.cursor.driftOutAndHide(signal);
  }

  /** Gently nudges MatchGame cameraZoom via a synthetic WheelEvent during dead-ball gaps. */
  private nudgeCameraZoomWheel(): void {
    const canvas = this.frame.querySelector<HTMLCanvasElement>('#world');
    if (!canvas) return;
    const current = Number(localStorage.getItem('ff.camera.zoom') ?? '1');
    // Alternate subtly between low sideline feel (~0.88) and mid broadcast view (~1.12)
    const deltaY = current > 1.04 ? -110 - Math.random() * 70 : current < 0.92 ? 110 + Math.random() * 70 : (Math.random() < 0.5 ? -1 : 1) * (65 + Math.random() * 65);
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY, deltaMode: 0, bubbles: true, cancelable: true }));
  }

  /** Natural match-end transition: view stats briefly (2.2s ~ 4.2s), occasional Locker Room peek, then start next match. */
  private async handleMatchEndNaturally(signal: AbortSignal): Promise<void> {
    if (!target('stats-done')) this.game.demoStats();
    await this.sleep(sampleHumanRange(2200, 4200), signal);
    if (signal.aborted) return;

    const next = this.matchCount + 1;
    this.matchCount = next;
    try {
      sessionStorage.setItem(SESSION_MATCH_KEY, String(next));
    } catch {
      // ignore
    }

    if (target('stats-done')) {
      await this.cursor.clickElement(target('stats-done'), signal);
      await this.cursor.driftOutAndHide(signal);
    }
    if (signal.aborted) return;

    // Occasional ~25% post-game Locker Room refresh
    if (Math.random() < 0.25) {
      await this.browseLockerRandomly(signal);
      if (signal.aborted) return;
    }

    this.game.demoRematch();
    this.game.demoTeams(next);
    this.handledPlaySerial = -1;
  }

  /** Manual dock helper: select and run a preset custom play cleanly. */
  private async runPresetCustomPlay(signal: AbortSignal, playId: string): Promise<void> {
    const m = this.game.demoMatch;
    if (!m) return;
    this.game.closeDemoPanels();
    m.restart('home');
    m.los = 12 * FIELD.yard;
    if (!(await this.cursor.clickElement(target('playbook-btn'), signal))) return;
    await this.cursor.clickElement(this.frame.querySelector<HTMLElement>('[data-ptab="custom"]'), signal);
    await this.sleep(320, signal);
    await this.cursor.clickElement(this.frame.querySelector<HTMLElement>(`[data-custom-card="${playId}"]`), signal);
    await this.cursor.driftOutAndHide(signal);
    if (signal.aborted) return;
    await this.sleep(700 + Math.random() * 600, signal);
    this.game.demoMatch?.snap();
  }

  /** Manual dock helper: preview 5-yard No-Run Zone locking inside Playbook. */
  private async previewRedZoneNoRun(signal: AbortSignal): Promise<void> {
    const m = this.game.demoMatch;
    if (!m) return;
    this.game.closeDemoPanels();
    m.restart('home');
    m.los = -FIELD.goal + 3.2 * FIELD.yard;
    m.setOffensePlay('O16');
    await this.sleep(350, signal);
    if (!(await this.cursor.clickElement(target('playbook-btn'), signal))) return;
    await this.cursor.clickElement(this.frame.querySelector<HTMLElement>('[data-ptab="custom"]'), signal);
    await this.sleep(1600, signal);
    const legal = this.frame.querySelector<HTMLElement>('[data-custom-card][data-norun-locked="0"]');
    if (legal) await this.cursor.clickElement(legal, signal);
    else this.game.closeDemoPanels();
    await this.cursor.driftOutAndHide(signal);
  }

  /** Manual dock helper: briefly peek at custom keyboard settings. */
  private async peekSettingsBriefly(signal: AbortSignal): Promise<void> {
    this.game.closeDemoPanels();
    const gear = this.frame.querySelector<HTMLElement>('[data-menu="3"]');
    if (await this.cursor.clickElement(gear, signal)) {
      await this.sleep(2400, signal);
      this.game.closeDemoPanels();
    }
    await this.cursor.driftOutAndHide(signal);
  }

  private sleep(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise<void>((resolve) => {
      if (signal.aborted) {
        resolve();
        return;
      }
      const onAbort = () => {
        window.clearTimeout(timer);
        resolve();
      };
      const timer = window.setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      }, Math.max(0, ms));
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  dispose(): void {
    this.cancelJob();
    this.events.abort();
    cancelAnimationFrame(this.raf);
    this.cursor.dispose();
    this.banner.remove();
  }
}
