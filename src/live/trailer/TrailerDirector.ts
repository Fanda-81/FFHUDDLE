/**
 * 35-Second 5-Act Automated Sports Trailer Director (src/live/trailer/TrailerDirector.ts)
 *
 * Strictly isolated inside local Live Studio (`live.html?mode=trailer`; excluded from production `dist/`).
 * Guarantees 100% deterministic hero shots via scripted MatchGame hooks (zero RNG luck):
 *   Act 1 (0:00–0:05): 1.2s Flame-Orange Football Fill -> 3.8s White-Ocean/Pastel-Green 3D Globe (zero black-gap wipe)
 *   Act 2 (0:05–0:11): Shenzhen Bay Low Sweep -> Playbook -> Low-Angle Dynamic Follow Forced 22yd JUMP_CATCH Lob
 *   Act 3 (0:11–0:23): 3A Jet Sweep Low Waist-Flag Follow -> 3B Full HQ Diving Flag Pull Anime Replay -> 3C Close-Up Red Zone TD Spike + 2.0s Celebration
 *   Act 4 (0:23–0:30): 4A Pre-warmed HQ OOTD Runway (1.2s push-in/look, zero flash) -> 4B Xmas Snow + 3D Footwork Drill
 *   Act 5 (0:30–0:35): Empty-Stadium High-Altitude Slow Aerial Pull-Back (zero player clipping) + Brand End-Card
 */

import './trailer.css';
import type { MatchGame } from '../../app/match_game';
import type { PlayerLook } from '../../render/wardrobe';
import { TrailerOverlays } from './TrailerOverlays';
import { TrailerRecorder } from './TrailerRecorder';

export type TrailerAct = 1 | 2 | 3 | 4 | 5;
export type TrailerFormat = 'landscape' | 'portrait';
export type TrailerFootageMode = 'clean' | 'captioned';

export interface TrailerConfig {
  format: TrailerFormat;
  footageMode: TrailerFootageMode;
  ultraQuality: boolean;
  showCursorDemo: boolean;
  customFooter: string;
}

export const TRAILER_ACT_META: ReadonlyArray<{ act: TrailerAct; label: string; span: string }> = [
  { act: 1, label: '第1幕 地球开场', span: '0:00-0:05' },
  { act: 2, label: '第2幕 深圳球场+跳接', span: '0:05-0:11' },
  { act: 3, label: '第3幕 跑球+拔旗慢放+达阵', span: '0:11-0:23' },
  { act: 4, label: '第4幕 OOTD换装+圣诞/训练营', span: '0:23-0:30' },
  { act: 5, label: '第5幕 结尾空镜落版', span: '0:30-0:35' },
];

/** Curated high-fashion male/female OOTD showcase presets for Act 4A (1.2s smooth push-in each). */
const OOTD_SHOWCASE_LOOKS: readonly Partial<PlayerLook>[] = [
  {
    gender: 'male',
    outfit: 0, // FLAMES
    topStyle: 'vest',
    bottomStyle: 'shorts_long',
    hairStyle: 1,
    hairColor: 0,
    shoeStyle: 2,
    gloveStyle: 2,
    headgear: 0,
    number: 7,
  },
  {
    gender: 'female',
    outfit: 1, // LUG
    topStyle: 'short_sleeve',
    bottomStyle: 'shorts_ankle',
    hairStyle: 2,
    hairColor: 4,
    shoeStyle: 3,
    gloveStyle: 3,
    headgear: 0,
    number: 11,
  },
  {
    gender: 'male',
    outfit: 9, // Lions blue
    topStyle: 'short_sleeve',
    bottomStyle: 'pants',
    hairStyle: 3,
    hairColor: 1,
    shoeStyle: 4,
    gloveStyle: 4,
    headgear: 1,
    number: 34,
  },
];

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export class TrailerDirector {
  private readonly overlays: TrailerOverlays;
  private readonly recorder: TrailerRecorder;
  private abort?: AbortController;
  private playing = false;

  private config: TrailerConfig;
  onStatusChange?: (status: string, playing: boolean, recording: boolean) => void;

  constructor(
    private readonly game: MatchGame,
    private readonly frame: HTMLElement,
    private readonly onBeforeAutoHideDock?: () => void,
  ) {
    this.overlays = new TrailerOverlays(frame);
    this.recorder = new TrailerRecorder(frame);
    this.config = {
      format: frame.dataset.format === 'portrait' ? 'portrait' : 'landscape',
      footageMode: 'clean',
      ultraQuality: true,
      showCursorDemo: false,
      customFooter: this.overlays.getCustomFooter(),
    };
  }

  get currentConfig(): Readonly<TrailerConfig> {
    return this.config;
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  get isRecording(): boolean {
    return this.recorder.isRecording;
  }

  setFormat(format: TrailerFormat): void {
    this.config.format = format;
    this.frame.dataset.format = format;
    this.game.setTrailerPortraitTighten(format === 'portrait');
    window.dispatchEvent(new Event('resize'));
    this.emitStatus(format === 'portrait' ? '已切换 9:16 竖屏电影低机位画框' : '已切换 16:9 横屏电影画框');
  }

  setFootageMode(mode: TrailerFootageMode): void {
    this.config.footageMode = mode;
    this.syncFrameClasses();
    this.emitStatus(mode === 'clean' ? '纯净素材模式（隐藏所有字幕/脚圈/路线/UI，适合剪映二剪）' : '带字幕成片模式（叠加潮流体育大字与结尾落版）');
  }

  setUltraQuality(ultra: boolean): void {
    this.config.ultraQuality = ultra;
    this.game.setTrailerQuality(ultra);
    this.emitStatus(ultra ? '录片极清画质已锁定（DPR 2 + 高精边缘光）' : '已切换标准画质');
  }

  setShowCursorDemo(show: boolean): void {
    this.config.showCursorDemo = show;
    this.syncFrameClasses();
  }

  setCustomFooter(text: string): void {
    this.config.customFooter = text;
    this.overlays.setCustomFooter(text);
  }

  enterTrailerMode(): void {
    this.frame.classList.add('trailer-mode-active');
    this.syncFrameClasses();
    this.game.setTrailerQuality(this.config.ultraQuality);
    this.game.setTrailerPortraitTighten(this.config.format === 'portrait');
    this.emitStatus('宣传片导演就绪 · 按 F9 可随时隐藏/恢复控制台');
  }

  exitTrailerMode(): void {
    this.stop();
    this.frame.classList.remove(
      'trailer-mode-active',
      'trailer-clean-footage',
      'trailer-hide-cursor',
      'trailer-clean-locker',
      'trailer-ootd-push',
      'trailer-clean-drill',
    );
    this.game.setTrailerCinemaPurify(false);
    this.game.setTrailerHideFieldPlayers(false);
    this.game.setTrailerCameraOverride(null);
    this.game.setTrailerPortraitTighten(false);
    this.game.trailerRestoreReplayMode();
  }

  /**
   * OBS 60fps Lossless Continuous Mode:
   * Forces clean footage + DPR=2 + hides all UI/dock + skips browser MediaRecorder completely
   * (zero CPU/GPU encoding contention), runs 3-2-1 countdown, and smoothly plays all 5 acts.
   */
  async playObsSmoothContinuous(): Promise<void> {
    this.config.footageMode = 'clean';
    this.config.ultraQuality = true;
    this.config.showCursorDemo = false;
    this.syncFrameClasses();
    this.game.setTrailerQuality(true);
    await this.playFullTrailer(false);
  }

  /** Plays 3-2-1 countdown, hides dock, and runs the complete 35-second 5-act trailer (optionally recording WebM). */
  async playFullTrailer(recordWebM = false): Promise<void> {
    this.stop();
    this.enterTrailerMode();
    const ctrl = new AbortController();
    this.abort = ctrl;
    this.playing = true;
    this.onBeforeAutoHideDock?.();

    try {
      // Pre-warm HQ models in background before countdown finishes
      void this.game.trailerPrewarmHqModels();

      // Non-intrusive 3 - 2 - 1 countdown (convenient for pressing OBS Record!)
      for (const n of [3, 2, 1]) {
        if (ctrl.signal.aborted) return;
        this.overlays.showCountdown(n);
        this.emitStatus(`即将开拍… ${n}`);
        await this.sleep(850, ctrl.signal);
      }
      this.overlays.showCountdown(null);
      if (ctrl.signal.aborted) return;

      if (recordWebM) {
        const started = this.recorder.start(this.config.format);
        if (!started) {
          this.emitStatus('当前浏览器不支持 MediaRecorder，已继续播放（请用 OBS 录制）');
        } else {
          this.emitStatus('⏺ 正在 60fps 录制 35s 宣传片…');
        }
      }

      await this.runAct1(ctrl.signal);
      await this.runAct2(ctrl.signal);
      await this.runAct3(ctrl.signal);
      await this.runAct4(ctrl.signal);
      await this.runAct5(ctrl.signal);

      if (!ctrl.signal.aborted) {
        this.emitStatus(recordWebM ? '✅ 35 秒宣传片录制完成！正在下载 WebM…' : '✅ 35 秒宣传片 60fps 连播完成！');
      }
    } finally {
      if (this.recorder.isRecording) this.recorder.stop();
      this.cleanupAfterRun();
    }
  }

  /** Plays a single act immediately for targeted B-roll re-recording. */
  async playSingleAct(act: TrailerAct, recordWebM = false): Promise<void> {
    this.stop();
    this.enterTrailerMode();
    const ctrl = new AbortController();
    this.abort = ctrl;
    this.playing = true;
    this.onBeforeAutoHideDock?.();

    try {
      if (recordWebM) this.recorder.start(this.config.format);
      if (act === 1) await this.runAct1(ctrl.signal);
      else if (act === 2) await this.runAct2(ctrl.signal);
      else if (act === 3) await this.runAct3(ctrl.signal);
      else if (act === 4) await this.runAct4(ctrl.signal);
      else await this.runAct5(ctrl.signal);
      if (!ctrl.signal.aborted) {
        this.emitStatus(`✅ 第 ${act} 幕单幕演出完成`);
      }
    } finally {
      if (this.recorder.isRecording) this.recorder.stop();
      this.cleanupAfterRun();
    }
  }

  stop(): void {
    this.abort?.abort();
    this.abort = undefined;
    if (this.recorder.isRecording) this.recorder.stop();
    this.cleanupAfterRun();
    this.emitStatus('已停止演出');
  }

  private cleanupAfterRun(): void {
    this.playing = false;
    this.overlays.hideAll();
    this.game.setTrailerHideFieldPlayers(false);
    this.game.setTrailerCameraOverride(null);
    this.game.trailerOpenPlaybook(false);
    this.game.trailerShowcaseLocker(false);
    this.game.trailerOpenFootworkDrill(false);
    this.game.trailerRestoreReplayMode();
    this.frame.classList.remove('trailer-clean-locker', 'trailer-ootd-push', 'trailer-clean-drill');
    this.emitStatus(this.playing ? '演出中…' : '宣传片导演待机');
  }

  private syncFrameClasses(): void {
    if (!this.frame.classList.contains('trailer-mode-active')) return;
    const clean = this.config.footageMode === 'clean';
    this.frame.classList.toggle('trailer-clean-footage', clean);
    this.frame.classList.toggle('trailer-hide-cursor', !this.config.showCursorDemo);
    this.game.setTrailerCinemaPurify(clean);
  }

  private emitStatus(msg: string): void {
    this.onStatusChange?.(msg, this.playing, this.recorder.isRecording);
  }

  private isClean(): boolean {
    return this.config.footageMode === 'clean';
  }

  // =========================================================================
  // ACT 1 (0:00 - 0:05 · 5.0s): Football Fill Loader + White/Green 3D Globe
  // =========================================================================
  private async runAct1(signal: AbortSignal): Promise<void> {
    this.emitStatus('🎬 第 1 幕 · 品牌与全球巡回开场 (0:00-0:05)');
    this.game.setTrailerHideFieldPlayers(false);
    this.game.setTrailerCinemaPurify(this.isClean());
    // Pre-switch Shenzhen Bay underneath so wipe reveals live 3D pitch with ZERO black gap
    this.game.trailerSwitchStadium('shenzhen');
    this.overlays.showCaption(null, null, true);

    // 1.15s Flame-Orange Football Fill animation
    await this.animate(1150, signal, (u) => {
      this.overlays.showAct1Loader(Math.round(easeInOutCubic(u) * 100));
    });
    if (signal.aborted) return;

    // 3.6s White-Ocean / Pastel-Green 3D Globe centered & smoothly rotating to focus Shenzhen
    await this.overlays.showAct1Globe(this.isClean());
    this.overlays.showCaption('WORLD TOUR · 全球街头巡回', '深圳湾 · 圣诞特别场 即刻开球', this.isClean());
    await this.sleep(2150, signal);
    if (signal.aborted) return;

    this.overlays.focusAct1City('xmas', this.isClean());
    await this.sleep(1400, signal);
    if (signal.aborted) return;

    // Overlap diagonal wipe BEFORE hiding globe so zero black gap ever appears
    this.overlays.triggerWipe();
    await this.sleep(145, signal);
    this.overlays.hideAct1();
    await this.sleep(120, signal);
  }

  // =========================================================================
  // ACT 2 (0:05 - 0:11 · 6.0s): Low-Angle Shenzhen Sweep + Dynamic Jump Catch
  // =========================================================================
  private async runAct2(signal: AbortSignal): Promise<void> {
    this.emitStatus('🎬 第 2 幕 · 深圳湾低机位运镜 + 高空回身跳接 (0:05-0:11)');
    this.game.setTrailerHideFieldPlayers(false);
    this.game.setTrailerCinemaPurify(this.isClean());
    this.game.trailerSwitchStadium('shenzhen');
    this.game.trailerStageJumpCatchPass();
    this.overlays.showCaption('SHENZHEN BAY · 实景海滨球场', '高抛制导 · 空中最高点回身摘球！', this.isClean());

    const portrait = this.config.format === 'portrait';
    const sweepFov = portrait ? 41 : 39;

    // 1.85s Low-angle hero sweep across turf, white coastal wall, orange pylons & sea horizon
    await this.animate(1850, signal, (u) => {
      const e = easeInOutCubic(u);
      const px = lerp(portrait ? -8.5 : -12.5, portrait ? 1.8 : 2.8, e);
      const py = lerp(1.9, 2.55, e);
      const pz = lerp(14.5, 19.2, e);
      const lx = lerp(-1.5, 0.2, e);
      const ly = lerp(1.15, 1.35, e);
      const lz = lerp(-6.0, -2.5, e);
      this.game.setTrailerCameraOverride({ pos: [px, py, pz], look: [lx, ly, lz], fov: sweepFov });
    });
    if (signal.aborted) return;

    // 0.7s Coach's Paper Playbook quick flash (only in captioned mode; pure footage stays 100% 3D pitch)
    if (!this.isClean()) {
      this.game.trailerOpenPlaybook(true);
      await this.sleep(700, signal);
      this.game.trailerOpenPlaybook(false);
      if (signal.aborted) return;
    }

    // Snap + 3-step QB drop + 100% forced 22-yard JUMP_CATCH Lob with cinematic low-angle follow!
    this.game.trailerStageJumpCatchPass();
    let camPos: [number, number, number] = [2.6, 1.95, 18.8];
    let camLook: [number, number, number] = [0, 1.35, 8.0];
    const followFov = portrait ? 40 : 38;

    await this.animate(680, signal, () => {
      const m = this.game.demoMatch;
      const qb = m ? m.players[m.quarterback] : undefined;
      if (!qb) return;
      const side = portrait ? 2.1 : 3.0;
      const targetPos: [number, number, number] = [qb.position.x + side, 1.85, qb.position.z + 5.2];
      const targetLook: [number, number, number] = [qb.position.x, 1.4, qb.position.z - 6.0];
      camPos = [lerp(camPos[0], targetPos[0], 0.22), lerp(camPos[1], targetPos[1], 0.22), lerp(camPos[2], targetPos[2], 0.22)];
      camLook = [lerp(camLook[0], targetLook[0], 0.22), lerp(camLook[1], targetLook[1], 0.22), lerp(camLook[2], targetLook[2], 0.22)];
      this.game.setTrailerCameraOverride({ pos: camPos, look: camLook, fov: followFov });
    });
    if (signal.aborted) return;

    this.game.trailerLaunchForcedJumpPass();
    await this.animate(2400, signal, (u) => {
      const m = this.game.demoMatch;
      if (!m) return;
      // Track the receiver or in-flight ball with tight low-angle hero follow
      const targetId = m.flight?.target ?? (m.owner !== null ? m.owner : m.offenseBase + 1);
      const wr = m.players[targetId];
      if (!wr) return;
      const sideSign = wr.position.x >= 0 ? -1 : 1;
      const side = sideSign * (portrait ? 2.4 : 3.4);
      const back = portrait ? 5.6 : 5.2;
      const h = lerp(1.85, 2.25, Math.sin(u * Math.PI));
      const ballY = m.ball.y;
      const focusY = Math.max(1.2, Math.min(2.35, ballY * 0.55 + 0.8));
      const targetPos: [number, number, number] = [wr.position.x + side, h, wr.position.z + back];
      const targetLook: [number, number, number] = [
        lerp(wr.position.x, m.ball.x, 0.35),
        focusY,
        lerp(wr.position.z, m.ball.z, 0.35),
      ];
      camPos = [lerp(camPos[0], targetPos[0], 0.16), lerp(camPos[1], targetPos[1], 0.16), lerp(camPos[2], targetPos[2], 0.16)];
      camLook = [lerp(camLook[0], targetLook[0], 0.22), lerp(camLook[1], targetLook[1], 0.22), lerp(camLook[2], targetLook[2], 0.22)];
      this.game.setTrailerCameraOverride({ pos: camPos, look: camLook, fov: followFov });
    });
    if (signal.aborted) return;

    this.game.setTrailerCameraOverride(null);
    this.overlays.triggerWipe();
    await this.sleep(140, signal);
  }

  // =========================================================================
  // ACT 3 (0:11 - 0:23 · 12.0s): Low Follow Run Burst + Full HQ Replay + Close-Up TD!
  // =========================================================================
  private async runAct3(signal: AbortSignal): Promise<void> {
    this.game.setTrailerHideFieldPlayers(false);
    this.game.setTrailerCinemaPurify(this.isClean());
    this.game.trailerSwitchStadium('shenzhen');
    const portrait = this.config.format === 'portrait';

    // --- 3A (3.4s): Outside Jet Sweep Burst + Low Hero Follow highlighting whipping waist flags ---
    this.emitStatus('🎬 第 3A 幕 · 外侧跑球爆发 + 低机位腰旗飘动');
    this.overlays.showCaption('JET SWEEP · 起步爆发变向', '甩开首防 · 真实物理腰旗飘动', this.isClean());
    this.game.trailerStageRunBurst();

    let camPos: [number, number, number] = [3.0, 1.85, 16.0];
    let camLook: [number, number, number] = [0, 1.05, 10.0];
    let firstFrame = true;

    await this.animate(3350, signal, (u) => {
      const m = this.game.demoMatch;
      if (!m) return;
      const carrier = m.owner !== null ? m.players[m.owner] : m.players[m.offenseBase + 3];
      if (!carrier) return;
      const side = portrait ? 2.1 : 3.2;
      const back = portrait ? 5.6 : 5.2;
      const height = lerp(1.95, 1.68, u);
      const targetPos: [number, number, number] = [carrier.position.x + side, height, carrier.position.z + back];
      const targetLook: [number, number, number] = [carrier.position.x, 1.0, carrier.position.z - 1.4];
      if (firstFrame) {
        camPos = targetPos;
        camLook = targetLook;
        firstFrame = false;
      } else {
        camPos = [lerp(camPos[0], targetPos[0], 0.18), lerp(camPos[1], targetPos[1], 0.18), lerp(camPos[2], targetPos[2], 0.18)];
        camLook = [lerp(camLook[0], targetLook[0], 0.22), lerp(camLook[1], targetLook[1], 0.22), lerp(camLook[2], targetLook[2], 0.22)];
      }
      this.game.setTrailerCameraOverride({
        pos: camPos,
        look: camLook,
        fov: portrait ? 40 : 38,
      });
    });
    if (signal.aborted) return;

    // Ensure HQ models are hot in memory right before Diving Flag Pull Anime Replay!
    await this.game.trailerPrewarmHqModels();
    if (signal.aborted) return;

    // --- 3B (~4.8s): Forced Diving Flag Pull -> Full Round 3 HQ Anime Impact Replay ---
    this.emitStatus('🎬 第 3B 幕 · 飞扑拔旗 + 高精动漫慢放顿帧');
    this.overlays.showCaption('ANIME IMPACT REPLAY', '高精特写顿帧 · 腰旗扯落飘飞', this.isClean());
    this.game.setTrailerCameraOverride(null);
    if (!this.game.trailerStageDivingFlagReplay()) {
      this.game.trailerStageRunBurst();
      await this.sleep(850, signal);
      if (signal.aborted) return;
      this.game.trailerStageDivingFlagReplay();
    }

    // Wait for ImpactReplayDirector to actually engage (up to 1.4s), then wait until it completes cleanly!
    const waitStart = performance.now();
    while (!signal.aborted && !this.game.isImpactReplayActive && performance.now() - waitStart < 1400) {
      await this.sleep(60, signal);
    }
    if (this.game.isImpactReplayActive) {
      const replayStart = performance.now();
      while (!signal.aborted && this.game.isImpactReplayActive && performance.now() - replayStart < 4400) {
        await this.sleep(70, signal);
      }
      await this.sleep(320, signal);
    } else {
      await this.sleep(2400, signal);
    }
    if (signal.aborted) return;

    this.overlays.triggerFlash();

    // --- 3C (4.2s): Red Zone TD -> Ball Spike/Toss Turf Bounce -> Tight Close-Up 2.0s Celebration ---
    this.emitStatus('🎬 第 3C 幕 · 红区达阵砸球 + 近景 2 秒庆祝');
    this.overlays.showCaption('TOUCHDOWN +6!', '冲线砸球弹滚 · 完整 2 秒达阵庆祝', this.isClean());
    this.game.trailerStageRedZoneTouchdown();

    let tdCamPos: [number, number, number] = [2.4, 1.75, -14.0];
    let tdCamLook: [number, number, number] = [0, 1.15, -18.5];
    let tdFirst = true;
    let celebStartMs: number | null = null;

    await this.animate(4200, signal, (u) => {
      const m = this.game.demoMatch;
      if (!m) return;
      const scorer = m.players[m.offenseBase + 1];
      if (!scorer) return;
      const celebrating = m.phase === 'dead' || u > 0.30;
      if (celebrating && celebStartMs === null) celebStartMs = performance.now();

      let targetPos: [number, number, number];
      let targetLook: [number, number, number];
      let fov = portrait ? 39 : 37;

      if (!celebrating) {
        // Tight low-angle sprint follow into endzone
        const side = portrait ? 1.85 : 2.7;
        targetPos = [scorer.position.x + side, 1.72, scorer.position.z + 4.6];
        targetLook = [scorer.position.x, 1.12, scorer.position.z - 1.2];
      } else {
        // Close-up hero orbit capturing ball spike/bounce + full 2.0s celebration (never cut wide!)
        const cu = Math.min(1, ((performance.now() - (celebStartMs ?? performance.now())) / 2600));
        const angle = lerp(-0.38, 0.32, easeInOutCubic(cu));
        const radius = portrait ? 3.8 : 3.5;
        targetPos = [
          scorer.position.x + Math.sin(angle) * radius,
          lerp(1.52, 1.66, cu),
          scorer.position.z + Math.cos(angle) * radius,
        ];
        targetLook = [scorer.position.x, 1.18, scorer.position.z];
        fov = portrait ? 38 : 36;
      }

      if (tdFirst) {
        tdCamPos = targetPos;
        tdCamLook = targetLook;
        tdFirst = false;
      } else {
        tdCamPos = [lerp(tdCamPos[0], targetPos[0], 0.14), lerp(tdCamPos[1], targetPos[1], 0.14), lerp(tdCamPos[2], targetPos[2], 0.14)];
        tdCamLook = [lerp(tdCamLook[0], targetLook[0], 0.18), lerp(tdCamLook[1], targetLook[1], 0.18), lerp(tdCamLook[2], targetLook[2], 0.18)];
      }
      this.game.setTrailerCameraOverride({ pos: tdCamPos, look: tdCamLook, fov });
    });
    if (signal.aborted) return;

    this.game.setTrailerCameraOverride(null);
    this.overlays.triggerWipe();
    await this.sleep(140, signal);
  }

  // =========================================================================
  // ACT 4 (0:23 - 0:30 · 7.0s): Pre-warmed HQ OOTD Runway + Xmas + 3D Drill
  // =========================================================================
  private async runAct4(signal: AbortSignal): Promise<void> {
    // --- 4A (3.8s): Pre-warm both male & female HQ models BEFORE opening Locker (zero gray flash!) ---
    this.emitStatus('🎬 第 4A 幕 · OOTD 潮流舞台高精换装快切');
    await this.game.trailerPrewarmHqModels();
    if (signal.aborted) return;

    this.overlays.showCaption('STREET OOTD · 自由穿搭', '男女球星高精造型 · 球衣鞋套随心搭', this.isClean());
    this.frame.classList.add('trailer-clean-locker');

    for (let i = 0; i < OOTD_SHOWCASE_LOOKS.length; i++) {
      if (signal.aborted) return;
      const preset = OOTD_SHOWCASE_LOOKS[i];
      this.frame.classList.remove('trailer-ootd-push');
      this.game.trailerShowcaseLocker(true, preset, 1.0);
      // Let one frame render the new pre-warmed HQ outfit before flashing out
      await this.sleep(36, signal);
      if (i > 0) this.overlays.triggerFlash();
      requestAnimationFrame(() => {
        if (!signal.aborted) this.frame.classList.add('trailer-ootd-push');
      });
      // Smooth 1.2s dolly push-in per look
      await this.animate(1200, signal, (u) => {
        this.game.trailerShowcaseLocker(true, undefined, 1.0 + u * 0.10);
      });
    }
    this.game.trailerShowcaseLocker(false);
    this.frame.classList.remove('trailer-clean-locker', 'trailer-ootd-push');
    if (signal.aborted) return;

    this.overlays.triggerWipe();
    await this.sleep(135, signal);

    // --- 4B-1 (1.35s): Christmas Snow Special Stadium Low Hero Sweep ---
    this.emitStatus('🎬 第 4B 幕 · 圣诞雪景特别场 + 3D 脚步训练营');
    this.overlays.showCaption('MULTI-MODES · 多球场与训练营', '圣诞雪景特场 · 3D 实景脚步训练', this.isClean());
    this.game.setTrailerHideFieldPlayers(false);
    this.game.trailerSwitchStadium('xmas');
    this.game.trailerStageRunBurst();
    const portrait = this.config.format === 'portrait';
    await this.animate(1350, signal, (u) => {
      const m = this.game.demoMatch;
      const carrier = m && m.owner !== null ? m.players[m.owner] : m?.players[m.offenseBase + 3];
      if (!carrier) return;
      this.game.setTrailerCameraOverride({
        pos: [carrier.position.x - (portrait ? 2.2 : 3.4), lerp(2.1, 1.8, u), carrier.position.z + 5.8],
        look: [carrier.position.x, 1.15, carrier.position.z - 1.5],
        fov: portrait ? 41 : 39,
      });
    });
    this.game.setTrailerCameraOverride(null);
    if (signal.aborted) return;

    this.overlays.triggerFlash();

    // --- 4B-2 (1.3s): 3D Training Camp Footwork Cone Drill + Dust FX ---
    this.frame.classList.add('trailer-clean-drill');
    this.game.trailerOpenFootworkDrill(true);
    await this.sleep(1300, signal);
    this.game.trailerOpenFootworkDrill(false);
    this.frame.classList.remove('trailer-clean-drill');
    if (signal.aborted) return;

    this.overlays.triggerWipe();
    await this.sleep(140, signal);
  }

  // =========================================================================
  // ACT 5 (0:30 - 0:35 · 5.0s): Empty Shenzhen Bay Aerial Pull-Back (Zero Clipping!)
  // =========================================================================
  private async runAct5(signal: AbortSignal): Promise<void> {
    this.emitStatus('🎬 第 5 幕 · 无人穿模高空拉远深圳湾空镜 (0:30-0:35)');
    this.overlays.showCaption(null, null, true);
    this.game.trailerSwitchStadium('shenzhen');
    // Hide all 10 players, waist flags & ball so ZERO player ever clips into the ending camera!
    this.game.setTrailerHideFieldPlayers(true);
    // In captioned mode show the Brand End-Card over the live aerial; in clean mode keep 100% pure empty aerial!
    this.overlays.showEndCard(!this.isClean());

    const portrait = this.config.format === 'portrait';
    const fov = portrait ? 44 : 40;
    await this.animate(5000, signal, (u) => {
      const e = easeInOutCubic(u);
      const px = lerp(-3.5, 4.5, e);
      const py = lerp(12.2, 21.5, e);
      const pz = lerp(17.5, 30.0, e);
      const lx = lerp(0, 0, e);
      const ly = lerp(1.6, 2.4, e);
      const lz = lerp(-6.5, -10.5, e);
      this.game.setTrailerCameraOverride({ pos: [px, py, pz], look: [lx, ly, lz], fov });
    });
  }

  private sleep(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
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
      }, ms);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  private animate(ms: number, signal: AbortSignal, step: (u: number) => void): Promise<void> {
    return new Promise((resolve) => {
      if (signal.aborted) {
        resolve();
        return;
      }
      const start = performance.now();
      let raf = 0;
      const done = () => {
        cancelAnimationFrame(raf);
        signal.removeEventListener('abort', done);
        resolve();
      };
      signal.addEventListener('abort', done, { once: true });
      const tick = (now: number) => {
        if (signal.aborted) {
          done();
          return;
        }
        const u = Math.min(1, (now - start) / Math.max(1, ms));
        step(u);
        if (u >= 1) done();
        else raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    });
  }

  dispose(): void {
    this.exitTrailerMode();
    this.recorder.dispose();
    this.overlays.dispose();
  }
}
