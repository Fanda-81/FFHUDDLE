/**
 * Open-Receiver Tactical Replay System (Task 3)
 *
 * Reuses `HighlightRecorder` (zero extra memory overhead):
 * - Captures the 1.0s pre-release route-running slice + exact QB pass-release snapshot.
 * - Analyzes all eligible receivers at QB release to find the widest-open teammate (`nearestDefenderDist >= 2.2 yards`).
 * - Plays a crisp ~2.8s high-angle overhead tactical replay:
 *     [0.0s .. 1.4s] 0.6x-0.7x slow playback of the 1.0s pre-release route development
 *     [1.4s .. 2.8s] 1.4s release-moment freeze highlighting the open receiver with an animated green dashed halo + tag
 *       - PC:     `大空位！刚才按 [Z/X/C/V] 传这里`
 *       - Mobile: `大空位！刚才点 [C/X/Y/Z] 传这里`
 *       - All covered (< 2.2 yds): `对方全盯死！刚才可自己带球跑或稍等变向出空位`
 * - Driven by `rawDt` (never double-scaled by 0.65x slow-mo!) and instantly skippable by click/tap/Space/Escape.
 */

import { PerspectiveCamera, Quaternion, Vector3, type Group } from 'three';
import { FIELD } from '../core/sim/match_rules';
import { angleDelta, clamp } from '../core/simulation';
import type { ActorView } from '../render/actors';
import type { FlagActorKinematics, FlagRibbonState, FlagRibbonSystem } from '../physics/FlagRibbonSim';
import type { HighlightFrame, HighlightRecorder } from '../replay/HighlightRecorder';
import { resolveOffenseSlotKeyLabel } from '../controllers/match_input';

export const OPEN_RECEIVER_THRESHOLD_YARDS = 2.2;
export const OPEN_REPLAY_REWIND_DURATION = 1.4; // replays ~1.0s pre-release at ~0.7x
export const OPEN_REPLAY_FREEZE_DURATION = 1.4; // exact 1.4s freeze on QB release
export const OPEN_REPLAY_TOTAL_DURATION = OPEN_REPLAY_REWIND_DURATION + OPEN_REPLAY_FREEZE_DURATION; // 2.8s

const OFFENSE_BADGES = ['QB', 'C', 'X', 'Y', 'Z'] as const;

export interface OpenReceiverAnalysis {
  hasOpenReceiver: boolean;
  bestActorIndex: number;
  bestSlot: number;
  separationYards: number;
  mobileBadge: string;
  pcKeyLabel: string;
  worldX: number;
  worldZ: number;
}

/**
 * Pure release-moment open-receiver evaluator:
 * finds the eligible receiver with the largest distance to their nearest defender.
 */
export function analyzeOpenReceiversAtRelease(
  frame: HighlightFrame,
  offenseBase: number,
  defenseBase: number,
  passerIndex: number,
  yardMeters = FIELD.yard,
): OpenReceiverAnalysis {
  const passerSlot = clamp(passerIndex - offenseBase, 0, 4);
  let bestIdx = -1;
  let bestSlot = -1;
  let bestDistMeters = -1;
  let bestX = 0;
  let bestZ = 0;

  for (let s = 0; s < 5; s++) {
    const idx = offenseBase + s;
    if (idx === passerIndex) continue;
    const rec = frame.actors[idx];
    if (!rec) continue;
    let nearestDef = Infinity;
    for (let d = 0; d < 5; d++) {
      const def = frame.actors[defenseBase + d];
      if (!def) continue;
      const dist = Math.hypot(def.x - rec.x, def.z - rec.z);
      if (dist < nearestDef) nearestDef = dist;
    }
    if (nearestDef > bestDistMeters) {
      bestDistMeters = nearestDef;
      bestIdx = idx;
      bestSlot = s;
      bestX = rec.x;
      bestZ = rec.z;
    }
  }

  const sepYards = bestDistMeters > 0 ? bestDistMeters / Math.max(0.1, yardMeters) : 0;
  const mobileBadge = OFFENSE_BADGES[bestSlot] ?? 'Y';
  const pcKeyLabel = resolveOffenseSlotKeyLabel(bestSlot, passerSlot) ?? mobileBadge;

  return {
    hasOpenReceiver: bestIdx >= 0 && sepYards >= OPEN_RECEIVER_THRESHOLD_YARDS,
    bestActorIndex: bestIdx,
    bestSlot,
    separationYards: sepYards,
    mobileBadge,
    pcKeyLabel,
    worldX: bestX,
    worldZ: bestZ,
  };
}

export function formatOpenReceiverCallout(analysis: OpenReceiverAnalysis, isPc: boolean): string {
  if (!analysis.hasOpenReceiver) {
    return '对方全盯死！刚才可自己带球跑或稍等变向出空位';
  }
  return isPc
    ? `大空位！刚才按 [${analysis.pcKeyLabel}] 传这里`
    : `大空位！刚才点 [${analysis.mobileBadge}] 传这里`;
}

export interface PassReleaseSnapshot {
  frames: HighlightFrame[];
  analysis: OpenReceiverAnalysis;
  attackDirection: 1 | -1;
  playSerial: number;
}

export interface OpenReceiverReplayHost {
  container: HTMLElement;
  camera: PerspectiveCamera;
  recorder: HighlightRecorder;
  getActors: () => readonly ActorView[];
  getBall: () => Group | undefined;
  getFlagSystem: () => FlagRibbonSystem;
  isPcMode: () => boolean;
  restoreCameraViewOffset: () => void;
  onStateChange?: (active: boolean) => void;
}

function cloneHighlightFrame(f: HighlightFrame): HighlightFrame {
  return {
    time: f.time,
    actors: f.actors.map((a) => ({ ...a })),
    ball: { ...f.ball },
    pulledFlag: {
      active: f.pulledFlag.active,
      actorId: f.pulledFlag.actorId,
      side: f.pulledFlag.side,
      state: f.pulledFlag.state,
      colorHex: f.pulledFlag.colorHex,
      points: new Float32Array(f.pulledFlag.points),
    },
  };
}

export class OpenReceiverReplayDirector {
  private active = false;
  private elapsed = 0;
  private snapshot?: PassReleaseSnapshot;
  private lastSnapshot?: PassReleaseSnapshot;

  private readonly banner: HTMLDivElement;
  private readonly calloutEl: HTMLDivElement;
  private readonly skipBtn: HTMLButtonElement;
  private readonly abort = new AbortController();

  private savedCamPos = new Vector3();
  private savedCamQuat = new Quaternion();
  private savedCamUp = new Vector3();
  private savedCamFov = 48;
  private readonly qa = new Quaternion();
  private readonly qb = new Quaternion();
  private readonly qOut = new Quaternion();
  private readonly projScratch = new Vector3();
  private readonly ballSocketPos = new Vector3();
  private readonly ballSocketQuat = new Quaternion();
  private readonly replayKinematics: FlagActorKinematics[] = Array.from({ length: 10 }, () => ({
    visible: true,
    socketL: new Vector3(),
    socketR: new Vector3(),
    hips: new Vector3(),
    leftUpLeg: new Vector3(),
    leftLeg: new Vector3(),
    rightUpLeg: new Vector3(),
    rightLeg: new Vector3(),
    velocity: new Vector3(),
    facingYaw: 0,
    rightHand: new Vector3(),
  }));
  private readonly replayLeftStates: FlagRibbonState[] = new Array(10).fill('ATTACHED');
  private readonly replayRightStates: FlagRibbonState[] = new Array(10).fill('ATTACHED');

  constructor(private readonly host: OpenReceiverReplayHost) {
    const banner = document.createElement('div');
    banner.className = 'open-replay-banner';
    banner.id = 'open-replay-banner';
    banner.hidden = true;
    banner.innerHTML = `
      <div class="open-replay-pill">
        <span>🎯 空位战术复盘</span>
        <button type="button" class="open-replay-skip" id="open-replay-skip">跳过 (Space)</button>
      </div>
      <div class="open-replay-callout" id="open-replay-callout" hidden></div>
    `;
    host.container.appendChild(banner);
    this.banner = banner;
    this.calloutEl = banner.querySelector<HTMLDivElement>('#open-replay-callout')!;
    this.skipBtn = banner.querySelector<HTMLButtonElement>('#open-replay-skip')!;

    const signal = this.abort.signal;
    this.skipBtn.addEventListener('click', () => this.skip(), { signal });
    window.addEventListener(
      'keydown',
      (e) => {
        if (!this.active) return;
        if (e.code === 'Space' || e.code === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          this.skip();
        }
      },
      { capture: true, signal },
    );
    window.addEventListener(
      'pointerdown',
      (e) => {
        if (!this.active) return;
        if (e.target === this.skipBtn) return;
        this.skip();
      },
      { signal },
    );
  }

  get isActive(): boolean {
    return this.active;
  }

  get hasLastSnapshot(): boolean {
    return Boolean(this.lastSnapshot && this.lastSnapshot.frames.length >= 2);
  }

  get lastAnalysis(): OpenReceiverAnalysis | undefined {
    return this.lastSnapshot?.analysis;
  }

  /**
   * Captures the 1.0s pre-release route slice from `HighlightRecorder` right as QB throws.
   * Stored safely so the exact release snapshot survives subsequent ball flight & bounce.
   */
  capturePassRelease(offenseBase: number, defenseBase: number, passerIndex: number, attackDirection: 1 | -1, playSerial: number): void {
    const allFrames = this.host.recorder.collectChronologicalFrames();
    if (allFrames.length < 2) return;
    const latest = allFrames[allFrames.length - 1];
    const minT = latest.time - 1.05;
    const slice: HighlightFrame[] = [];
    for (const f of allFrames) {
      if (f.time >= minT) slice.push(cloneHighlightFrame(f));
    }
    if (slice.length < 2) {
      const start = Math.max(0, allFrames.length - 24);
      for (let i = start; i < allFrames.length; i++) slice.push(cloneHighlightFrame(allFrames[i]));
    }
    if (slice.length < 2) return;
    const releaseFrame = slice[slice.length - 1];
    const analysis = analyzeOpenReceiversAtRelease(releaseFrame, offenseBase, defenseBase, passerIndex, FIELD.yard);
    this.lastSnapshot = {
      frames: slice,
      analysis,
      attackDirection,
      playSerial,
    };
  }

  /** Starts the 2.8s overhead Open-Receiver Tactical Replay using the most recent pass release snapshot. */
  startLastPassReplay(): boolean {
    if (!this.lastSnapshot || this.lastSnapshot.frames.length < 2) return false;
    if (this.active) this.skip();
    this.snapshot = this.lastSnapshot;
    this.active = true;
    this.elapsed = 0;

    const cam = this.host.camera;
    this.savedCamPos.copy(cam.position);
    this.savedCamQuat.copy(cam.quaternion);
    this.savedCamUp.copy(cam.up);
    this.savedCamFov = cam.fov;

    this.skipBtn.textContent = this.host.isPcMode() ? '按空格跳过' : '点击屏幕跳过';
    this.calloutEl.hidden = true;
    this.banner.hidden = false;
    this.host.onStateChange?.(true);
    return true;
  }

  skip(): void {
    if (!this.active) return;
    this.active = false;
    this.elapsed = 0;
    this.snapshot = undefined;
    this.banner.hidden = true;
    this.calloutEl.hidden = true;

    const cam = this.host.camera;
    cam.position.copy(this.savedCamPos);
    cam.quaternion.copy(this.savedCamQuat);
    cam.up.copy(this.savedCamUp);
    cam.fov = this.savedCamFov;
    cam.updateProjectionMatrix();
    this.host.restoreCameraViewOffset();
    this.host.onStateChange?.(false);
  }

  /**
   * Advances tactical replay using `rawDt` (immune to 0.65x slow-mo!) and draws the
   * pulsing green dashed halo + callout tag directly onto the 2D overlay canvas during freeze.
   */
  update(rawDt: number, overlayCtx: CanvasRenderingContext2D, viewW: number, viewH: number): boolean {
    if (!this.active || !this.snapshot) return false;
    const safeDt = clamp(rawDt, 0.001, 0.05);
    this.elapsed += safeDt;

    if (this.elapsed >= OPEN_REPLAY_TOTAL_DURATION) {
      this.skip();
      return false;
    }

    const frames = this.snapshot.frames;
    const t0 = frames[0].time;
    const tEnd = frames[frames.length - 1].time;
    const isFrozen = this.elapsed >= OPEN_REPLAY_REWIND_DURATION;
    const progress = isFrozen ? 1 : clamp(this.elapsed / OPEN_REPLAY_REWIND_DURATION, 0, 1);
    const targetTime = t0 + (tEnd - t0) * progress;

    // 1. Interpolate actors & football cleanly
    let idx = 0;
    while (idx < frames.length - 2 && frames[idx + 1].time < targetTime) idx++;
    const a = frames[idx];
    const b = frames[Math.min(frames.length - 1, idx + 1)];
    const span = b.time - a.time;
    const alpha = span > 1e-5 ? clamp((targetTime - a.time) / span, 0, 1) : 0;

    const actors = this.host.getActors();
    const count = Math.min(actors.length, a.actors.length);
    for (let i = 0; i < count; i++) {
      const sa = a.actors[i];
      const sb = b.actors[i];
      const x = sa.x + (sb.x - sa.x) * alpha;
      const y = sa.y + (sb.y - sa.y) * alpha;
      const z = sa.z + (sb.z - sa.z) * alpha;
      const yaw = sa.yaw + angleDelta(sa.yaw, sb.yaw) * alpha;
      const clipName = alpha < 0.5 ? sa.clipName : sb.clipName;
      const clipTime = sa.clipName === sb.clipName ? sa.clipTime + (sb.clipTime - sa.clipTime) * alpha : alpha < 0.5 ? sa.clipTime : sb.clipTime;
      const ballPose = alpha < 0.5 ? sa.ballPose : sb.ballPose;
      actors[i].applyHighlightPose(x, y, z, yaw, clipName, clipTime, 1, ballPose);
      actors[i].sampleFlagKinematics(this.replayKinematics[i], 0, 0, true);
      this.replayLeftStates[i] = 'ATTACHED';
      this.replayRightStates[i] = 'ATTACHED';
    }
    this.host.getFlagSystem().applyReplayFrame(
      this.replayKinematics,
      this.replayLeftStates,
      this.replayRightStates,
      undefined,
      isFrozen ? 0.001 : safeDt * 0.65,
      targetTime,
    );

    const ball = this.host.getBall();
    if (ball) {
      const ba = a.ball;
      const bb = b.ball;
      const curBall = alpha < 0.5 ? ba : bb;
      if (curBall.mode === 'ATTACHED' && curBall.attachedActorId >= 0 && actors[curBall.attachedActorId]?.sampleBallSocket(this.ballSocketPos, this.ballSocketQuat, curBall.attachedPose, curBall.twoHanded)) {
        ball.position.copy(this.ballSocketPos);
        ball.quaternion.copy(this.ballSocketQuat);
        ball.visible = true;
      } else {
        ball.visible = curBall.visible;
        ball.position.set(ba.x + (bb.x - ba.x) * alpha, ba.y + (bb.y - ba.y) * alpha, ba.z + (bb.z - ba.z) * alpha);
        this.qa.set(ba.rx, ba.ry, ba.rz, ba.rw);
        this.qb.set(bb.rx, bb.ry, bb.rz, bb.rw);
        this.qOut.copy(this.qa).slerp(this.qb, alpha);
        ball.quaternion.copy(this.qOut);
      }
    }

    // 2. High-altitude clear tactical overhead camera framing all receivers & defenders
    const releaseFrame = frames[frames.length - 1];
    let avgZ = 0;
    for (let i = 0; i < count; i++) avgZ += releaseFrame.actors[i].z;
    avgZ = count > 0 ? avgZ / count : 0;
    const d = this.snapshot.attackDirection;
    const cam = this.host.camera;
    cam.clearViewOffset();
    cam.fov = 46;
    cam.up.set(0, 1, 0);
    cam.position.set(0, 25.5, avgZ - d * 15.5);
    cam.lookAt(0, 0.3, avgZ + d * 2.5);
    cam.updateProjectionMatrix();

    // 3. Draw 2D tactical overlay (pulsing green dashed ground ring + floating open-receiver callout during 1.4s freeze)
    overlayCtx.clearRect(0, 0, viewW, viewH);
    const analysis = this.snapshot.analysis;
    const isPc = this.host.isPcMode();
    if (isFrozen) {
      const text = formatOpenReceiverCallout(analysis, isPc);
      if (analysis.hasOpenReceiver) {
        this.calloutEl.hidden = true;
        this.projScratch.set(analysis.worldX, 0.08, analysis.worldZ).project(cam);
        const sx = (this.projScratch.x * 0.5 + 0.5) * viewW;
        const sy = (-this.projScratch.y * 0.5 + 0.5) * viewH;
        const pulse = 0.5 + 0.5 * Math.sin(this.elapsed * 9);
        const rx = 30 + pulse * 6;
        const ry = 17 + pulse * 3.5;

        overlayCtx.save();
        // Outer glow fill
        overlayCtx.beginPath();
        overlayCtx.ellipse(sx, sy, rx, ry, 0, 0, Math.PI * 2);
        overlayCtx.fillStyle = 'rgba(34, 197, 94, 0.24)';
        overlayCtx.fill();
        // Animated rotating green dashed halo
        overlayCtx.setLineDash([7, 5]);
        overlayCtx.lineDashOffset = -this.elapsed * 32;
        overlayCtx.lineWidth = 3.5;
        overlayCtx.strokeStyle = '#22c55e';
        overlayCtx.stroke();
        overlayCtx.setLineDash([]);

        // Floating high-contrast callout pill right above the open receiver
        overlayCtx.font = '900 13px system-ui, -apple-system, sans-serif';
        const metrics = overlayCtx.measureText(text);
        const padX = 12;
        const pillW = metrics.width + padX * 2;
        const pillH = 28;
        const pillX = clamp(sx - pillW * 0.5, 10, viewW - pillW - 10);
        const pillY = clamp(sy - 68, 56, viewH - pillH - 12);

        // Connector line from pill to green halo
        overlayCtx.beginPath();
        overlayCtx.moveTo(sx, sy - ry);
        overlayCtx.lineTo(sx, pillY + pillH);
        overlayCtx.strokeStyle = '#22c55e';
        overlayCtx.lineWidth = 2.2;
        overlayCtx.stroke();

        // Rounded street pill
        overlayCtx.fillStyle = 'rgba(12, 18, 32, 0.92)';
        overlayCtx.strokeStyle = '#22c55e';
        overlayCtx.lineWidth = 2.2;
        overlayCtx.beginPath();
        overlayCtx.roundRect(pillX, pillY, pillW, pillH, 8);
        overlayCtx.fill();
        overlayCtx.stroke();

        overlayCtx.fillStyle = '#86efac';
        overlayCtx.textAlign = 'center';
        overlayCtx.textBaseline = 'middle';
        overlayCtx.fillText(text, pillX + pillW * 0.5, pillY + pillH * 0.5 + 0.5);
        overlayCtx.restore();
      } else {
        // Everyone tightly covered -> show centered tactical guidance pill
        this.calloutEl.textContent = text;
        this.calloutEl.hidden = false;
      }
    }

    return true;
  }

  dispose(): void {
    this.skip();
    this.abort.abort();
    this.banner.remove();
  }
}
