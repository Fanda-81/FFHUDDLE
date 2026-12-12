/**
 * Zero-GC 30Hz Ring Buffer Highlight Recorder (Round 2 Replay Foundation)
 *
 * Pre-allocates 105 frames (3.5 seconds @ 30Hz) × 10 player records + 1 football record
 * up front so recording during live 5v5 gameplay produces ZERO heap allocations and ZERO GC pressure.
 */

import type { Object3D } from 'three';
import type { BallSocketPose } from '../render/actors';
import type { FlagRibbonState, FlagRibbonSystem, PulledFlagSnapshot } from '../physics/FlagRibbonSim';

export type RecordedBallMode = 'ATTACHED' | 'FREE';

export interface RecordedBallMeta {
  mode: RecordedBallMode;
  actorId: number;
  pose: BallSocketPose;
  twoHanded: boolean;
}

export interface RecordedActorSample {
  x: number;
  y: number;
  z: number;
  yaw: number;
  clipName: string;
  clipTime: number;
  timeScale: number;
  appearanceIndex: number;
  ballPose: BallSocketPose;
  leftFlagState: FlagRibbonState;
  rightFlagState: FlagRibbonState;
}

export interface RecordedBallSample {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  rw: number;
  visible: boolean;
  mode: RecordedBallMode;
  attachedActorId: number;
  attachedPose: BallSocketPose;
  twoHanded: boolean;
}

export interface HighlightFrame {
  time: number;
  actors: readonly RecordedActorSample[];
  ball: RecordedBallSample;
  pulledFlag: PulledFlagSnapshot;
}

export interface RecordableActorSource {
  root: Object3D;
  clip: string;
  clipTime: number;
  clipTimeScale: number;
  currentBallPose?: BallSocketPose;
}

export const HIGHLIGHT_RECORD_HZ = 30;
export const HIGHLIGHT_WINDOW_SECONDS = 3.5;
export const HIGHLIGHT_ACTOR_COUNT = 10;
export const HIGHLIGHT_RING_CAPACITY = Math.ceil(HIGHLIGHT_RECORD_HZ * HIGHLIGHT_WINDOW_SECONDS); // 105 frames

function createEmptyActorSample(): RecordedActorSample {
  return {
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    clipName: 'idle',
    clipTime: 0,
    timeScale: 1,
    appearanceIndex: 0,
    ballPose: 'NONE',
    leftFlagState: 'ATTACHED',
    rightFlagState: 'ATTACHED',
  };
}

function createEmptyFrame(actorCount: number): {
  time: number;
  actors: RecordedActorSample[];
  ball: RecordedBallSample;
  pulledFlag: PulledFlagSnapshot;
} {
  const actors: RecordedActorSample[] = new Array(actorCount);
  for (let i = 0; i < actorCount; i++) actors[i] = createEmptyActorSample();
  return {
    time: 0,
    actors,
    ball: {
      x: 0,
      y: 0,
      z: 0,
      rx: 0,
      ry: 0,
      rz: 0,
      rw: 1,
      visible: false,
      mode: 'FREE',
      attachedActorId: -1,
      attachedPose: 'NONE',
      twoHanded: false,
    },
    pulledFlag: {
      active: false,
      actorId: -1,
      side: 'right',
      state: 'ATTACHED',
      colorHex: 0xfacc15,
      points: new Float32Array(12),
    },
  };
}

export class HighlightRecorder {
  readonly sampleHz: number;
  readonly sampleInterval: number;
  readonly capacity: number;
  readonly actorCount: number;

  private readonly ring: {
    time: number;
    actors: RecordedActorSample[];
    ball: RecordedBallSample;
    pulledFlag: PulledFlagSnapshot;
  }[];
  private writeIndex = 0;
  private count = 0;
  private accumulator = 0;
  private elapsed = 0;

  constructor(
    sampleHz = HIGHLIGHT_RECORD_HZ,
    windowSeconds = HIGHLIGHT_WINDOW_SECONDS,
    actorCount = HIGHLIGHT_ACTOR_COUNT,
  ) {
    this.sampleHz = sampleHz;
    this.sampleInterval = 1 / sampleHz;
    this.capacity = Math.max(2, Math.ceil(sampleHz * windowSeconds));
    this.actorCount = actorCount;
    this.ring = new Array(this.capacity);
    for (let i = 0; i < this.capacity; i++) {
      this.ring[i] = createEmptyFrame(actorCount);
    }
  }

  /** Resets ring pointers without reallocating any buffers. */
  reset(): void {
    this.writeIndex = 0;
    this.count = 0;
    this.accumulator = 0;
    this.elapsed = 0;
  }

  get frameCount(): number {
    return this.count;
  }

  get recordedSeconds(): number {
    if (this.count < 2) return 0;
    const oldest = this.getChronologicalFrame(0);
    const newest = this.getChronologicalFrame(this.count - 1);
    return oldest && newest ? Math.max(0, newest.time - oldest.time) : 0;
  }

  /**
   * Advances the 30Hz sampler. Writes directly into pre-allocated ring slots with zero allocations.
   * Returns true if a frame was captured on this call.
   */
  recordStep(
    dt: number,
    actors: readonly RecordableActorSource[],
    ball: Object3D | undefined,
    appearanceIndices?: readonly number[],
    matchTime?: number,
    ballMeta?: RecordedBallMeta,
    flagSystem?: FlagRibbonSystem,
  ): boolean {
    if (dt <= 0 || actors.length === 0) return false;
    this.elapsed += dt;
    this.accumulator += dt;
    if (this.count > 0 && this.accumulator < this.sampleInterval) {
      return false;
    }
    this.accumulator = this.accumulator >= this.sampleInterval ? this.accumulator % this.sampleInterval : 0;
    this.writeFrame(matchTime ?? this.elapsed, actors, ball, appearanceIndices, ballMeta, flagSystem);
    return true;
  }

  /** Immediately writes one frame into the ring buffer without waiting for the 30Hz accumulator. */
  writeFrame(
    timestamp: number,
    actors: readonly RecordableActorSource[],
    ball: Object3D | undefined,
    appearanceIndices?: readonly number[],
    ballMeta?: RecordedBallMeta,
    flagSystem?: FlagRibbonSystem,
    pulledFlagOverride?: PulledFlagSnapshot,
  ): void {
    const slot = this.ring[this.writeIndex];
    slot.time = timestamp;

    const limit = Math.min(this.actorCount, actors.length);
    for (let i = 0; i < limit; i++) {
      const src = actors[i];
      const dst = slot.actors[i];
      dst.x = src.root.position.x;
      dst.y = src.root.position.y;
      dst.z = src.root.position.z;
      dst.yaw = src.root.rotation.y;
      dst.clipName = src.clip;
      dst.clipTime = src.clipTime;
      dst.timeScale = src.clipTimeScale;
      dst.appearanceIndex = appearanceIndices ? (appearanceIndices[i] ?? i) : i;
      dst.ballPose = src.currentBallPose ?? 'NONE';
      if (flagSystem) {
        dst.leftFlagState = flagSystem.getRibbon(i, 'left')?.state ?? 'ATTACHED';
        dst.rightFlagState = flagSystem.getRibbon(i, 'right')?.state ?? 'ATTACHED';
      } else if (pulledFlagOverride && pulledFlagOverride.active && pulledFlagOverride.actorId === i) {
        dst.leftFlagState = pulledFlagOverride.side === 'left' ? pulledFlagOverride.state : 'ATTACHED';
        dst.rightFlagState = pulledFlagOverride.side === 'right' ? pulledFlagOverride.state : 'ATTACHED';
      } else {
        dst.leftFlagState = 'ATTACHED';
        dst.rightFlagState = 'ATTACHED';
      }
    }

    if (pulledFlagOverride) {
      slot.pulledFlag.active = pulledFlagOverride.active;
      slot.pulledFlag.actorId = pulledFlagOverride.actorId;
      slot.pulledFlag.side = pulledFlagOverride.side;
      slot.pulledFlag.state = pulledFlagOverride.state;
      slot.pulledFlag.colorHex = pulledFlagOverride.colorHex;
      slot.pulledFlag.points.set(pulledFlagOverride.points);
    } else if (flagSystem) {
      flagSystem.capturePulledSnapshot(slot.pulledFlag);
    } else {
      slot.pulledFlag.active = false;
      slot.pulledFlag.actorId = -1;
      slot.pulledFlag.state = 'ATTACHED';
    }

    const b = slot.ball;
    if (ball) {
      b.x = ball.position.x;
      b.y = ball.position.y;
      b.z = ball.position.z;
      b.rx = ball.quaternion.x;
      b.ry = ball.quaternion.y;
      b.rz = ball.quaternion.z;
      b.rw = ball.quaternion.w;
      b.visible = ball.visible;
    } else {
      b.visible = false;
    }
    if (ballMeta) {
      b.mode = ballMeta.mode;
      b.attachedActorId = ballMeta.mode === 'ATTACHED' ? ballMeta.actorId : -1;
      b.attachedPose = ballMeta.mode === 'ATTACHED' ? ballMeta.pose : 'NONE';
      b.twoHanded = ballMeta.mode === 'ATTACHED' ? ballMeta.twoHanded : false;
    } else {
      b.mode = 'FREE';
      b.attachedActorId = -1;
      b.attachedPose = 'NONE';
      b.twoHanded = false;
    }

    this.writeIndex = (this.writeIndex + 1) % this.capacity;
    if (this.count < this.capacity) this.count++;
  }

  /** Reads frame `i` in chronological order (0 = oldest, frameCount - 1 = newest). Zero allocations. */
  getChronologicalFrame(index: number): HighlightFrame | undefined {
    if (index < 0 || index >= this.count) return undefined;
    const start = this.count < this.capacity ? 0 : this.writeIndex;
    return this.ring[(start + index) % this.capacity];
  }

  /** Returns the most recently recorded frame (zero allocation). */
  getLatestFrame(): HighlightFrame | undefined {
    return this.count > 0 ? this.getChronologicalFrame(this.count - 1) : undefined;
  }

  /** Returns the frame closest to `secondsAgo` before the latest captured frame. */
  getFrameSecondsAgo(secondsAgo: number): HighlightFrame | undefined {
    const latest = this.getLatestFrame();
    if (!latest) return undefined;
    const targetTime = latest.time - Math.max(0, secondsAgo);
    let best = latest;
    let bestDiff = Math.abs(latest.time - targetTime);
    for (let i = this.count - 2; i >= 0; i--) {
      const f = this.getChronologicalFrame(i)!;
      const diff = Math.abs(f.time - targetTime);
      if (diff <= bestDiff) {
        bestDiff = diff;
        best = f;
      } else {
        break;
      }
    }
    return best;
  }

  /** Copies references to all chronological frames into `out` (reusable array to avoid GC). */
  collectChronologicalFrames(out: HighlightFrame[] = []): HighlightFrame[] {
    out.length = 0;
    for (let i = 0; i < this.count; i++) {
      out.push(this.getChronologicalFrame(i)!);
    }
    return out;
  }
}
