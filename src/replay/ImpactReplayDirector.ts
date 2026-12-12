/**
 * Anime Impact Highlight Replay Director & Hero Camera Rig (Round 3)
 *
 * State Machine: IDLE -> PREPARING -> PLAYING -> EXITING -> IDLE
 *
 * Guarantees:
 * - Only 5 whitelisted hype highlight types trigger close-up replays (with anti-fatigue 2-down cooldown for non-TD/INT).
 * - Only 1-2 hero actors are swapped to HQ via HighlightActorSwapper; remaining background actors stay Field low-poly.
 * - Weak-network zero-stall fallback: if HQ isn't ready within 180ms, plays immediately with Field model while warming HQ.
 * - 4-stage variable slow-mo + Hit-Stop curve (2.60s total):
 *     [0.00-0.45s] 0.85x surge -> [0.45-1.35s] ease to 0.18x stretch -> [1.35-1.47s] 0.02x Hit-Stop -> [1.47-2.60s] 0.55x exit
 * - Low-angle hero camera (0.8m-1.3m height, 34°-38° FOV, 16°-24° orbit, 3.5°-5° Dutch Tilt & 0.08s micro shake).
 * - 100% deterministic restoration of lights, rim boost, camera, and Field actors on finish OR instant skip.
 */

import { PerspectiveCamera, Quaternion, Vector3, type Group, type Light } from 'three';
import type { HighlightEvent } from '../core/sim/match_rules';
import { FIELD } from '../core/sim/match_rules';
import { angleDelta, clamp } from '../core/simulation';
import type { ActorView } from '../render/actors';
import { characterAssetManager } from '../assets/CharacterAssetManager';
import type {
  FlagActorKinematics,
  FlagRibbonState,
  FlagRibbonSystem,
  PulledFlagSnapshot,
} from '../physics/FlagRibbonSim';
import type { HighlightFrame, HighlightRecorder } from './HighlightRecorder';
import type { HighlightActorSwapper } from './HighlightActorSwapper';

export type ImpactReplayState = 'IDLE' | 'PREPARING' | 'PLAYING' | 'EXITING';
export type ImpactReplayMode = 'all' | 'major' | 'off';

export type CanonicalImpactType =
  | 'DIVING_FLAG_PULL'
  | 'ONE_HANDED_CATCH'
  | 'DIVING_CATCH'
  | 'INTERCEPTION'
  | 'SACK'
  | 'TOUCHDOWN';

export interface ReplayCameraPreset {
  height: number;       // 0.8m ~ 1.3m hero low angle
  radius: number;       // distance from focus point
  fov: number;          // 34° ~ 38° telephoto compression
  orbitDeg: number;     // 16° ~ 24° arc sweep
  dutchTiltDeg: number; // 3.5° ~ 5.0° hit-stop roll
  focusY: number;       // target height offset
  sideAngleDeg: number; // initial azimuth offset from hero facing
  stampEn: string;
  stampZh: string;
  accentHex: string;
}

export const IMPACT_CAMERA_PRESETS: Readonly<Record<CanonicalImpactType, ReplayCameraPreset>> = {
  DIVING_FLAG_PULL: {
    height: 0.86,
    radius: 3.7,
    fov: 35,
    orbitDeg: 22,
    dutchTiltDeg: 4.5,
    focusY: 0.78,
    sideAngleDeg: 52,
    stampEn: 'DIVING PULL!',
    stampZh: '飞扑绝杀拔旗',
    accentHex: '#ff5a1f',
  },
  ONE_HANDED_CATCH: {
    height: 1.08,
    radius: 3.5,
    fov: 34,
    orbitDeg: -20,
    dutchTiltDeg: -4.2,
    focusY: 1.32,
    sideAngleDeg: 42,
    stampEn: 'ONE-HANDED!',
    stampZh: '神仙单手接球',
    accentHex: '#ffb703',
  },
  DIVING_CATCH: {
    height: 0.82,
    radius: 3.6,
    fov: 35,
    orbitDeg: -22,
    dutchTiltDeg: -4.6,
    focusY: 0.72,
    sideAngleDeg: 48,
    stampEn: 'DIVING CATCH!',
    stampZh: '鱼跃飞扑接球',
    accentHex: '#ff6b2b',
  },
  INTERCEPTION: {
    height: 1.12,
    radius: 3.9,
    fov: 36,
    orbitDeg: 24,
    dutchTiltDeg: 4.8,
    focusY: 1.28,
    sideAngleDeg: -38,
    stampEn: 'PICKED OFF!',
    stampZh: '预判霸气抄截',
    accentHex: '#ff2e63',
  },
  SACK: {
    height: 0.94,
    radius: 3.65,
    fov: 35,
    orbitDeg: -18,
    dutchTiltDeg: 5.0,
    focusY: 0.92,
    sideAngleDeg: 56,
    stampEn: 'BACKFIELD SACK!',
    stampZh: '后场窒息擒杀',
    accentHex: '#ff4500',
  },
  TOUCHDOWN: {
    height: 1.24,
    radius: 4.15,
    fov: 38,
    orbitDeg: 24,
    dutchTiltDeg: -3.6,
    focusY: 1.22,
    sideAngleDeg: 32,
    stampEn: 'TOUCHDOWN!',
    stampZh: '势不可挡达阵',
    accentHex: '#ff7b00',
  },
};

export interface ImpactReplayInfo {
  type: CanonicalImpactType;
  primaryActorId: number;
  secondaryActorId?: number;
  playerName: string;
  jerseyNumber: number;
  stampEn: string;
  stampZh: string;
  accentHex: string;
  usedHq: boolean;
}

export interface ImpactReplayOverlayBridge {
  showSlash(direction: 'in' | 'out'): void;
  enter(info: ImpactReplayInfo, isPc: boolean): void;
  triggerClimaxHit(info: ImpactReplayInfo): void;
  exit(): void;
  hideImmediate(): void;
}

export interface ImpactReplayAudioBridge {
  playReplayWhoosh(): void;
  playReplayImpact(): void;
}

export interface ImpactReplayLights {
  hemi?: Light;
  ambient?: Light;
  sun?: Light;
}

export interface ImpactReplayDirectorHost {
  camera: PerspectiveCamera;
  recorder: HighlightRecorder;
  swapper: HighlightActorSwapper;
  overlay: ImpactReplayOverlayBridge;
  audio?: ImpactReplayAudioBridge;
  lights: ImpactReplayLights;
  getActors: () => readonly ActorView[];
  getBall: () => Group | undefined;
  getFlagSystem?: () => FlagRibbonSystem | undefined;
  getActorIdentity: (actorId: number) => { name: string; number: number };
  getPlaySerial: () => number;
  isPcMode: () => boolean;
  isTdCelebrationActive?: () => boolean;
  hasFoamPit?: () => boolean;
  restoreCameraViewOffset: () => void;
  onReplayStateChange?: (active: boolean) => void;
}

const STORAGE_KEY = 'ff-impact-replay-mode-v1';

export function loadImpactReplayMode(): ImpactReplayMode {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === 'all' || raw === 'major' || raw === 'off') return raw;
  } catch {
    // ignore storage errors in restricted contexts
  }
  return 'all';
}

export function saveImpactReplayMode(mode: ImpactReplayMode): void {
  try {
    localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // ignore
  }
}

/** Normalizes both MatchRules snake_case types and UpperCase test trigger names to the 5-category whitelist. */
export function normalizeImpactType(raw: string): CanonicalImpactType | null {
  switch (raw) {
    case 'diving_flag_pull':
    case 'DIVING_FLAG_PULL':
      return 'DIVING_FLAG_PULL';
    case 'one_hand_catch':
    case 'ONE_HANDED_CATCH':
      return 'ONE_HANDED_CATCH';
    case 'dive_catch':
    case 'DIVING_CATCH':
      return 'DIVING_CATCH';
    case 'interception':
    case 'INTERCEPTION':
      return 'INTERCEPTION';
    case 'sack':
    case 'SACK':
      return 'SACK';
    case 'touchdown':
    case 'TOUCHDOWN':
      return 'TOUCHDOWN';
    default:
      return null;
  }
}

export function isMajorHighlight(type: CanonicalImpactType): boolean {
  return type === 'TOUCHDOWN' || type === 'INTERCEPTION';
}

/**
 * 4-Stage Anime Variable Slow-Mo + Hit-Stop Timeline (total = 2.60s, within 2.4s ~ 2.9s):
 * - [0.00, 0.45): 0.85x fast entry surge
 * - [0.45, 1.35): smooth cubic deceleration down to 0.18x slow-mo stretch (integrates to ~0.70s recorded pre-climax!)
 * - [1.35, 1.47): 0.02x Hit-Stop freeze frame (0.12s)
 * - [1.47, 2.60]: smooth ramp up to 0.55x follow-through exit
 */
export const REPLAY_TIMING = {
  preWaitSeconds: 0.35,      // post-whistle breath before slash
  slashInSeconds: 0.12,      // diagonal flash transition
  entryEnd: 0.45,
  slowEnd: 1.35,
  hitStopEnd: 1.47,          // 0.12s hit-stop duration
  playDuration: 2.60,        // strictly within 2.4s ~ 2.9s
  exitDuration: 0.14,
  preClimaxWindow: 0.70,     // 0.7s before climax
  postClimaxWindow: 0.80,    // 0.8s after climax
  hqSwapTimeoutMs: 180,      // zero-stall weak-network budget
} as const;

export function evaluateReplayTimeScale(playElapsed: number): number {
  const t = clamp(playElapsed, 0, REPLAY_TIMING.playDuration);
  if (t < REPLAY_TIMING.entryEnd) return 0.85;
  if (t < REPLAY_TIMING.slowEnd) {
    const u = (t - REPLAY_TIMING.entryEnd) / (REPLAY_TIMING.slowEnd - REPLAY_TIMING.entryEnd);
    // Cubic ease-out: drops quickly toward 0.18x so average speed is ~0.353 -> integrates cleanly to 0.70s pre-climax!
    const eased = 1 - Math.pow(1 - u, 3);
    return 0.85 + (0.18 - 0.85) * eased;
  }
  if (t < REPLAY_TIMING.hitStopEnd) return 0.02;
  const u = (t - REPLAY_TIMING.hitStopEnd) / (REPLAY_TIMING.playDuration - REPLAY_TIMING.hitStopEnd);
  const eased = Math.min(1, u * 3.5);
  return 0.02 + (0.55 - 0.02) * eased;
}

/**
 * Hero Low-Angle Anime Camera Rig:
 * - Low height (0.8m ~ 1.3m), telephoto FOV (34° ~ 38°), 16° ~ 24° orbit arc around focus point
 * - Dutch Tilt (3.5° ~ 5.0°) + 0.08s damped micro shake on Hit-Stop, smoothly zeroed on exit
 * - Field bounds & ground clearance clamping so camera never clips turf or sideline rails
 */
export class ReplayCameraRig {
  private readonly focus = new Vector3();
  private readonly desiredPos = new Vector3();
  private readonly shakeOffset = new Vector3();
  private readonly lookDir = new Vector3();
  private readonly rollQuat = new Quaternion();
  private readonly baseUp = new Vector3(0, 1, 0);
  private baseAzimuth = 0;
  private initialized = false;

  reset(): void {
    this.initialized = false;
  }

  configure(heroYaw: number, preset: ReplayCameraPreset): void {
    this.baseAzimuth = heroYaw + (preset.sideAngleDeg * Math.PI) / 180;
    this.initialized = true;
  }

  update(
    camera: PerspectiveCamera,
    focusX: number,
    focusZ: number,
    heroYaw: number,
    preset: ReplayCameraPreset,
    playElapsed: number,
    hitStopElapsed: number,
    foamPitEndSign?: -1 | 1,
  ): void {
    if (!this.initialized) this.configure(heroYaw, preset);

    const progress = clamp(playElapsed / REPLAY_TIMING.playDuration, 0, 1);
    // Gentle zoom-in punch right at Hit-Stop
    const hitPunch = hitStopElapsed >= 0 ? Math.exp(-hitStopElapsed * 4.5) * 0.35 : 0;
    const maxX = FIELD.halfWidth - 0.85;
    const maxZ = FIELD.halfLength - 0.85;
    let camX: number;
    let camZ: number;
    let camY: number;
    let targetX = focusX;
    let targetY = preset.focusY;
    let targetZ = focusZ;
    let targetFov = preset.fov;

    if (foamPitEndSign) {
      // Christmas Foam-Pit TD Replay: 45° side-front slightly low angle framing front cushion wall & all 3 vaulting divers!
      const pitCenterZ = foamPitEndSign * (17.75 * (FIELD.halfLength / 16.5));
      const pitFrontZ = foamPitEndSign * ((17.75 - 1.02) * (FIELD.halfLength / 16.5));
      const sweepRad = (45 + (progress - 0.5) * 14) * (Math.PI / 180);
      const pitRadius = Math.max(6.2, 8.2 - hitPunch * 0.8);
      targetX = clamp(focusX * 0.25, -1.2, 1.2);
      targetY = 1.42;
      targetZ = pitCenterZ - foamPitEndSign * 0.75;
      camX = clamp(targetX + Math.sin(sweepRad) * pitRadius, -maxX, maxX);
      camZ = clamp(pitFrontZ - foamPitEndSign * Math.cos(sweepRad) * pitRadius, -maxZ, maxZ);
      camY = clamp(1.95 - hitPunch * 0.14, 1.55, 2.35);
      targetFov = 41;
    } else {
      const orbitRad = ((preset.orbitDeg * Math.PI) / 180) * (progress - 0.5);
      const azimuth = this.baseAzimuth + orbitRad;
      const radius = Math.max(2.6, preset.radius - hitPunch);
      camX = clamp(focusX + Math.sin(azimuth) * radius, -maxX, maxX);
      camZ = clamp(focusZ + Math.cos(azimuth) * radius, -maxZ, maxZ);
      camY = clamp(preset.height - hitPunch * 0.12, 0.72, 1.35);
      // Guarantee minimum distance to hero even when hero is on the sideline
      const dx = camX - focusX;
      const dz = camZ - focusZ;
      const horizDist = Math.hypot(dx, dz);
      if (horizDist < 2.2) {
        const inwardX = focusX > 0 ? -1 : 1;
        camX = clamp(focusX + inwardX * 2.8, -maxX, maxX);
      }
    }

    // 0.08s crisp damped Micro Shake during Hit-Stop climax
    this.shakeOffset.set(0, 0, 0);
    if (hitStopElapsed >= 0 && hitStopElapsed < 0.08) {
      const decay = 1 - hitStopElapsed / 0.08;
      const freq = hitStopElapsed * 240;
      this.shakeOffset.set(
        Math.sin(freq) * 0.055 * decay,
        Math.cos(freq * 1.3) * 0.045 * decay,
        Math.sin(freq * 0.7) * 0.035 * decay,
      );
    }

    this.focus.set(targetX, targetY, targetZ);
    this.desiredPos.set(camX, camY, camZ).add(this.shakeOffset);

    camera.clearViewOffset();
    camera.fov = targetFov - hitPunch * 2.2;
    camera.up.copy(this.baseUp);
    camera.position.copy(this.desiredPos);
    camera.lookAt(this.focus);

    // Dutch Tilt (3.5° ~ 5.0°) kicks in sharply at Hit-Stop and eases back to 0° during follow-through
    let tiltFactor = 0;
    if (playElapsed >= REPLAY_TIMING.slowEnd && playElapsed < REPLAY_TIMING.hitStopEnd) {
      tiltFactor = 1;
    } else if (playElapsed >= REPLAY_TIMING.hitStopEnd) {
      const exitU = clamp((playElapsed - REPLAY_TIMING.hitStopEnd) / 0.75, 0, 1);
      tiltFactor = 1 - exitU * exitU * (3 - 2 * exitU);
    }
    if (tiltFactor > 0.001) {
      const rollRad = ((preset.dutchTiltDeg * Math.PI) / 180) * tiltFactor;
      camera.getWorldDirection(this.lookDir);
      this.rollQuat.setFromAxisAngle(this.lookDir, rollRad);
      camera.quaternion.premultiply(this.rollQuat);
    }
    camera.updateProjectionMatrix();
  }
}

interface PendingHighlight {
  type: CanonicalImpactType;
  primaryActorId: number;
  secondaryActorId?: number;
  climaxTime: number;
  waitTimer: number;
  awaitPlayEnd: boolean;
  awaitTdCelebration?: boolean;
  playSerial: number;
  fallbackPos: { x: number; y: number; z: number };
}

interface SavedCameraState {
  position: Vector3;
  quaternion: Quaternion;
  up: Vector3;
  fov: number;
}

interface SavedLightState {
  hemi?: number;
  ambient?: number;
  sun?: number;
}

export class ImpactReplayDirector {
  private _state: ImpactReplayState = 'IDLE';
  private mode: ImpactReplayMode = loadImpactReplayMode();
  private lastReplayPlaySerial = -99;

  private pending?: PendingHighlight;
  private activeInfo?: ImpactReplayInfo;
  private activePreset?: ReplayCameraPreset;
  private activeFrames: HighlightFrame[] = [];
  private activeHeroIds: number[] = [];

  private stateElapsed = 0;
  private recordedCursor = 0;
  private climaxRecordedTime = 0;
  private climaxTriggered = false;
  private hitStopAge = -1;
  private hqReady = false;
  private runToken = 0;

  private readonly cameraRig = new ReplayCameraRig();
  private savedCamera?: SavedCameraState;
  private savedLights?: SavedLightState;
  private readonly qa = new Quaternion();
  private readonly qb = new Quaternion();
  private readonly qOut = new Quaternion();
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
  private readonly replayPulledFlag: PulledFlagSnapshot = {
    active: false,
    actorId: -1,
    side: 'right',
    state: 'ATTACHED',
    colorHex: 0xfacc15,
    points: new Float32Array(12),
  };
  private savedFlagBackup?: {
    states: FlagRibbonState[];
    visibles: boolean[];
    colors: number[];
    points: Float32Array;
  };

  constructor(private readonly host: ImpactReplayDirectorHost) {}

  get state(): ImpactReplayState {
    return this._state;
  }

  /** True whenever replay is actively controlling the camera/scene (PREPARING/PLAYING/EXITING). */
  get isActive(): boolean {
    return this._state !== 'IDLE';
  }

  get currentMode(): ImpactReplayMode {
    return this.mode;
  }

  get currentInfo(): ImpactReplayInfo | undefined {
    return this.activeInfo;
  }

  setMode(mode: ImpactReplayMode): void {
    this.mode = mode;
    saveImpactReplayMode(mode);
    if (mode === 'off') {
      this.pending = undefined;
      if (this.isActive) this.skip();
    }
  }

  /** Resets the 2-down anti-fatigue cooldown (used by Trailer Studio so scripted Act 3B diving pull ALWAYS replays). */
  resetCooldown(): void {
    this.lastReplayPlaySerial = -99;
  }

  /**
   * Handles Round 1's `onHighlightEvent`. Filters through the 5-type whitelist, user setting,
   * and anti-fatigue 2-down cooldown (bypassed for Touchdown / Interception).
   */
  onHighlightEvent(ev: HighlightEvent): boolean {
    if (this.mode === 'off') return false;
    const type = normalizeImpactType(ev.type);
    if (!type) return false;
    // Module 2.3: Never trigger slow-mo foam-pit TD replay on Christmas stadium (keep live 3-player celebration crisp!)
    if (type === 'TOUCHDOWN' && this.host.hasFoamPit?.()) return false;
    if (this.mode === 'major' && !isMajorHighlight(type)) return false;

    const serial = this.host.getPlaySerial();
    if (!isMajorHighlight(type) && serial - this.lastReplayPlaySerial < 2) {
      return false;
    }

    const latestTime = this.host.recorder.getLatestFrame()?.time ?? 0;
    const isMidPlayCatch = type === 'ONE_HANDED_CATCH' || type === 'DIVING_CATCH';

    // Don't overwrite a higher-priority pending major highlight (TD / INT)
    if (this.pending && isMajorHighlight(this.pending.type) && !isMajorHighlight(type)) {
      return false;
    }

    const isTd = type === 'TOUCHDOWN';
    this.pending = {
      type,
      primaryActorId: ev.actorIndex,
      secondaryActorId: ev.secondaryActorIndex,
      climaxTime: latestTime,
      waitTimer: isTd ? 0.02 : REPLAY_TIMING.preWaitSeconds,
      awaitPlayEnd: isMidPlayCatch,
      awaitTdCelebration: isTd && Boolean(this.host.isTdCelebrationActive),
      playSerial: serial,
      fallbackPos: { ...ev.position },
    };
    return true;
  }

  /** Called when a live play whistles dead so queued mid-play catch highlights can trigger cleanly. */
  notifyPlayEnded(): void {
    if (this.pending && this.pending.awaitPlayEnd) {
      this.pending.awaitPlayEnd = false;
      this.pending.waitTimer = REPLAY_TIMING.preWaitSeconds;
    }
  }

  /**
   * Dev-only quick preview entry (`?testReplay=1` or `window.__triggerTestReplay('DIVING_FLAG_PULL')`).
   * Works immediately even pre-snap by using recorded frames or synthesizing a short action slice from current actors.
   */
  triggerTestReplay(rawType: string = 'DIVING_FLAG_PULL', respectModeSetting = false): boolean {
    if (respectModeSetting && this.mode === 'off') return false;
    const type = normalizeImpactType(rawType) ?? 'DIVING_FLAG_PULL';
    if (respectModeSetting && this.mode === 'major' && !isMajorHighlight(type)) return false;

    if (this.isActive) this.skip();
    const actors = this.host.getActors();
    if (actors.length === 0) return false;

    const primaryActorId = type === 'SACK' || type === 'DIVING_FLAG_PULL' || type === 'INTERCEPTION' ? Math.min(5, actors.length - 1) : Math.min(2, actors.length - 1);
    const secondaryActorId = type === 'SACK' || type === 'DIVING_FLAG_PULL' ? 0 : undefined;

    // Ensure recorder has at least a minimal 1.5s clip even if invoked immediately pre-snap
    if (this.host.recorder.frameCount < 15) {
      const ball = this.host.getBall();
      const baseTime = (this.host.recorder.getLatestFrame()?.time ?? 0) + 0.033;
      const demoClip =
        type === 'DIVING_FLAG_PULL' || type === 'SACK'
          ? 'dive'
          : type === 'ONE_HANDED_CATCH'
            ? 'one_hand'
            : type === 'DIVING_CATCH'
              ? 'catch_dive_left'
              : type === 'INTERCEPTION'
                ? 'jump_catch'
                : 'celebrate';
      const origActor = actors[primaryActorId];
      const baseX = origActor.root.position.x;
      const baseZ = origActor.root.position.z;
      const baseYaw = origActor.root.rotation.y;
      const ballHolderId = type === 'SACK' || type === 'DIVING_FLAG_PULL' ? (secondaryActorId ?? 0) : primaryActorId;
      const isPullDemo = type === 'DIVING_FLAG_PULL' || type === 'SACK';
      const carrierBaseX = actors[ballHolderId]?.root.position.x ?? baseX;
      const carrierBaseZ = actors[ballHolderId]?.root.position.z ?? baseZ;
      const demoFlagSnap: PulledFlagSnapshot = {
        active: false,
        actorId: ballHolderId,
        side: 'right',
        state: 'ATTACHED',
        colorHex: 0xfacc15,
        points: new Float32Array(12),
      };
      for (let i = 0; i < 48; i++) {
        const t = baseTime + i / 30;
        const stepProgress = i / 47;
        const isTdFreeBall = type === 'TOUCHDOWN' && i >= 28;
        const holderPose =
          isTdFreeBall
            ? 'NONE'
            : type === 'ONE_HANDED_CATCH' || type === 'DIVING_CATCH' || type === 'INTERCEPTION'
              ? i < 24
                ? 'NONE'
                : 'CATCH_HOLD'
              : 'CARRY_TUCK';
        origActor.applyHighlightPose(
          baseX,
          0,
          baseZ - stepProgress * 2.2,
          baseYaw,
          isTdFreeBall ? 'celebrate' : demoClip,
          stepProgress * 0.9,
          1,
          primaryActorId === ballHolderId ? holderPose : 'NONE',
        );
        if (ballHolderId !== primaryActorId && actors[ballHolderId]) {
          actors[ballHolderId].setBallPose(holderPose, true);
        }
        if (ball && isTdFreeBall) {
          const dropT = (i - 28) / 30;
          ball.visible = true;
          ball.position.set(baseX + 0.4 + dropT * 1.4, Math.max(0.14, 1.25 - 6.8 * dropT * dropT + (dropT > 0.35 ? Math.abs(Math.sin((dropT - 0.35) * 14)) * 0.55 : 0)), baseZ - stepProgress * 2.2 - 0.4);
        }
        if (isPullDemo && i >= 18) {
          demoFlagSnap.active = true;
          if (i <= 22) {
            // Stage A: taut velcro yank off carrier's right hip
            demoFlagSnap.state = 'BEING_PULLED';
            const u = (i - 18) / 4;
            for (let n = 0; n < 4; n++) {
              const o = n * 3;
              demoFlagSnap.points[o] = carrierBaseX - 0.22 - u * 0.45 + n * 0.09;
              demoFlagSnap.points[o + 1] = 0.96 - n * 0.09 + u * 0.06;
              demoFlagSnap.points[o + 2] = carrierBaseZ - u * 0.28 + n * 0.06;
            }
          } else if (i <= 42) {
            // Stage B: lightweight nylon flutter fall
            demoFlagSnap.state = 'FALLING';
            const u = (i - 22) / 20;
            const sway = Math.sin(u * Math.PI * 2.4) * 0.14;
            for (let n = 0; n < 4; n++) {
              const o = n * 3;
              const y = Math.max(0.016 + n * 0.0012, (1.02 - n * 0.09) * (1 - u * u) + 0.016);
              demoFlagSnap.points[o] = carrierBaseX - 0.67 - u * 0.32 + sway + n * 0.11 * u;
              demoFlagSnap.points[o + 1] = y;
              demoFlagSnap.points[o + 2] = carrierBaseZ - 0.28 - u * 0.24 + Math.cos(u * 5 + n) * 0.05;
            }
          } else {
            // Stage C: settled flat on the grass
            demoFlagSnap.state = 'GROUNDED';
            for (let n = 0; n < 4; n++) {
              const o = n * 3;
              demoFlagSnap.points[o] = carrierBaseX - 0.99 + n * 0.115;
              demoFlagSnap.points[o + 1] = 0.016 + n * 0.0012;
              demoFlagSnap.points[o + 2] = carrierBaseZ - 0.52 + Math.sin(n * 0.9) * 0.04;
            }
          }
        } else {
          demoFlagSnap.active = false;
          demoFlagSnap.state = 'ATTACHED';
        }
        this.host.recorder.writeFrame(
          t,
          actors,
          ball,
          undefined,
          holderPose !== 'NONE'
            ? { mode: 'ATTACHED', actorId: ballHolderId, pose: holderPose, twoHanded: holderPose === 'CATCH_HOLD' }
            : { mode: 'FREE', actorId: -1, pose: 'NONE', twoHanded: false },
          undefined,
          isPullDemo ? demoFlagSnap : undefined,
        );
      }
      origActor.root.position.set(baseX, 0, baseZ);
      origActor.root.rotation.set(0, baseYaw, 0);
    }

    const frames = this.host.recorder.collectChronologicalFrames();
    const midFrame = frames[Math.floor(frames.length * 0.5)] ?? frames[frames.length - 1];
    this.beginReplay({
      type,
      primaryActorId,
      secondaryActorId,
      climaxTime: midFrame.time,
      waitTimer: 0,
      awaitPlayEnd: false,
      playSerial: this.host.getPlaySerial(),
      fallbackPos: {
        x: actors[primaryActorId].root.position.x,
        y: 1.0,
        z: actors[primaryActorId].root.position.z,
      },
    });
    return true;
  }

  /** Instant zero-latency skip (click / Space / Escape). Always leaves camera, lights & actors 100% restored. */
  skip(): void {
    this.pending = undefined;
    if (this._state === 'IDLE') return;
    this.finishAndRestore();
  }

  /** Advances the replay director each animation frame. Returns true if replay owns camera/scene this frame. */
  update(dt: number, playPhase: string): boolean {
    const safeDt = clamp(dt, 0.0001, 0.05);

    // 1. IDLE: tick pending post-whistle breath (0.35s) before launching slash transition
    if (this._state === 'IDLE') {
      if (!this.pending) return false;
      if (this.pending.awaitPlayEnd) {
        if (playPhase === 'dead' || playPhase === 'over') {
          this.pending.awaitPlayEnd = false;
        } else {
          return false;
        }
      }
      if (this.pending.awaitTdCelebration) {
        if (this.host.isTdCelebrationActive?.()) {
          return false;
        }
        this.pending.awaitTdCelebration = false;
      }
      this.pending.waitTimer -= safeDt;
      if (this.pending.waitTimer <= 0) {
        const next = this.pending;
        this.pending = undefined;
        this.beginReplay(next);
        return true;
      }
      return false;
    }

    // 2. PREPARING: 0.12s diagonal flash slash while racing HQ swap (zero-stall if HQ is slow)
    if (this._state === 'PREPARING') {
      this.stateElapsed += safeDt;
      if (this.stateElapsed >= REPLAY_TIMING.slashInSeconds) {
        this.enterPlayingState();
      }
      return true;
    }

    // 3. PLAYING: 2.60s 4-stage variable slow-mo + Hit-Stop + hero camera rig
    if (this._state === 'PLAYING') {
      this.stateElapsed += safeDt;
      const scale = evaluateReplayTimeScale(this.stateElapsed);
      this.recordedCursor += safeDt * scale;

      if (!this.climaxTriggered && this.stateElapsed >= REPLAY_TIMING.slowEnd) {
        this.climaxTriggered = true;
        this.hitStopAge = 0;
        if (this.activeInfo) {
          this.host.overlay.triggerClimaxHit(this.activeInfo);
        }
        this.host.audio?.playReplayImpact();
      } else if (this.climaxTriggered) {
        this.hitStopAge += safeDt;
      }

      this.applyInterpolatedReplayFrame(this.recordedCursor, safeDt * scale);

      if (this.stateElapsed >= REPLAY_TIMING.playDuration) {
        this._state = 'EXITING';
        this.stateElapsed = 0;
        this.host.overlay.showSlash('out');
        this.host.overlay.exit();
      }
      return true;
    }

    // 4. EXITING: 0.14s diagonal slash fade back to live broadcast
    if (this._state === 'EXITING') {
      this.stateElapsed += safeDt;
      this.applyInterpolatedReplayFrame(this.recordedCursor, safeDt * 0.25);
      if (this.stateElapsed >= REPLAY_TIMING.exitDuration) {
        this.finishAndRestore();
      }
      return true;
    }

    return false;
  }

  private beginReplay(req: PendingHighlight): void {
    const allFrames = this.host.recorder.collectChronologicalFrames();
    if (allFrames.length < 2) return;

    let effectiveClimax = req.climaxTime;
    if (req.type === 'TOUCHDOWN' && this.host.hasFoamPit?.()) {
      let bestPeakY = 0.55;
      let bestPeakTime = -1;
      for (const f of allFrames) {
        const a = f.actors[req.primaryActorId];
        if (a && a.y > bestPeakY) {
          bestPeakY = a.y;
          bestPeakTime = f.time;
        }
      }
      if (bestPeakTime > 0) effectiveClimax = bestPeakTime;
    }
    const minTime = effectiveClimax - REPLAY_TIMING.preClimaxWindow;
    const maxTime = effectiveClimax + REPLAY_TIMING.postClimaxWindow;

    // Deep-copy the ~1.5s slice so ring buffer mutations can never corrupt playback
    const cloneFrame = (f: HighlightFrame): HighlightFrame => ({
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
    });
    const slice: HighlightFrame[] = [];
    for (const f of allFrames) {
      if (f.time >= minTime - 0.04 && f.time <= maxTime + 0.04) {
        slice.push(cloneFrame(f));
      }
    }
    if (slice.length < 2) {
      // Fallback: use the latest ~1.5s frames available
      const start = Math.max(0, allFrames.length - 45);
      for (let i = start; i < allFrames.length; i++) {
        slice.push(cloneFrame(allFrames[i]));
      }
    }
    if (slice.length < 2) return;

    const preset = IMPACT_CAMERA_PRESETS[req.type];
    const identity = this.host.getActorIdentity(req.primaryActorId);
    const heroIds = [req.primaryActorId];
    if (req.secondaryActorId !== undefined && req.secondaryActorId !== req.primaryActorId) {
      heroIds.push(req.secondaryActorId);
    }

    this.lastReplayPlaySerial = req.playSerial;
    this.activeFrames = slice;
    this.activeHeroIds = heroIds;
    this.activePreset = preset;
    this.climaxRecordedTime = clamp(effectiveClimax, slice[0].time, slice[slice.length - 1].time);
    this.recordedCursor = slice[0].time;
    this.climaxTriggered = false;
    this.hitStopAge = -1;
    this.hqReady = false;
    this.stateElapsed = 0;

    this.activeInfo = {
      type: req.type,
      primaryActorId: req.primaryActorId,
      secondaryActorId: req.secondaryActorId,
      playerName: identity.name,
      jerseyNumber: identity.number,
      stampEn: preset.stampEn,
      stampZh: preset.stampZh,
      accentHex: preset.accentHex,
      usedHq: false,
    };

    // Snapshot live camera & lighting BEFORE any replay mutations
    const cam = this.host.camera;
    this.savedCamera = {
      position: cam.position.clone(),
      quaternion: cam.quaternion.clone(),
      up: cam.up.clone(),
      fov: cam.fov,
    };
    this.savedLights = {
      hemi: this.host.lights.hemi?.intensity,
      ambient: this.host.lights.ambient?.intensity,
      sun: this.host.lights.sun?.intensity,
    };
    const flagSystem = this.host.getFlagSystem?.();
    if (flagSystem) {
      const ribbons = flagSystem.ribbons;
      const pts = new Float32Array(ribbons.length * 12);
      const states: FlagRibbonState[] = new Array(ribbons.length);
      const visibles: boolean[] = new Array(ribbons.length);
      const colors: number[] = new Array(ribbons.length);
      for (let i = 0; i < ribbons.length; i++) {
        states[i] = ribbons[i].state;
        visibles[i] = ribbons[i].visible;
        colors[i] = ribbons[i].colorHex;
        ribbons[i].writeControlPoints(pts, i * 12);
      }
      this.savedFlagBackup = { states, visibles, colors, points: pts };
    } else {
      this.savedFlagBackup = undefined;
    }

    this._state = 'PREPARING';
    this.host.onReplayStateChange?.(true);
    this.host.overlay.showSlash('in');
    this.host.audio?.playReplayWhoosh();

    // Weak-network zero-stall HQ swap: race HQ prepare against 180ms budget; if slow, keep warming HQ in background
    const token = ++this.runToken;
    const actors = this.host.getActors();
    const startFrame = slice[0];
    const preparePromise = this.host.swapper
      .prepareHighPolyReplayActors(heroIds, startFrame)
      .then((entries) => {
        if (token !== this.runToken || this._state === 'IDLE') {
          if (entries.length > 0) this.host.swapper.restoreFieldActors();
          return;
        }
        this.hqReady = entries.length > 0;
        if (this.activeInfo) this.activeInfo.usedHq = this.hqReady;
        for (const e of entries) {
          e.hqActor.setRimBoost(2.25);
        }
      })
      .catch(() => {
        // Fallback silently to Field actors + background warmup for next highlight
        for (const id of heroIds) {
          const g = actors[id]?.gender;
          if (g) void characterAssetManager.loadHighPolyModel(g, 'highlight-warmup').catch(() => {});
        }
      });

    // Never block state machine; preparePromise resolves either during PREPARING or seamlessly upgrades mid-clip
    void preparePromise;
  }

  private enterPlayingState(): void {
    this._state = 'PLAYING';
    this.stateElapsed = 0;

    // Dim ambient/hemi slightly (~18%) so hero actors pop dramatically
    if (this.host.lights.hemi && this.savedLights?.hemi !== undefined) {
      this.host.lights.hemi.intensity = this.savedLights.hemi * 0.82;
    }
    if (this.host.lights.ambient && this.savedLights?.ambient !== undefined) {
      this.host.lights.ambient.intensity = this.savedLights.ambient * 0.80;
    }

    // Boost rim light on hero field actors too (covers weak-network fallback cleanly!)
    const actors = this.host.getActors();
    for (const id of this.activeHeroIds) {
      actors[id]?.setRimBoost(2.25);
    }

    // Configure hero camera initial facing from climax frame
    const climaxFrame = this.findNearestFrame(this.climaxRecordedTime) ?? this.activeFrames[0];
    const heroSample = climaxFrame.actors[this.activeHeroIds[0]];
    if (heroSample && this.activePreset) {
      this.cameraRig.configure(heroSample.yaw, this.activePreset);
    }

    if (this.activeInfo) {
      this.host.overlay.enter(this.activeInfo, this.host.isPcMode());
    }
    this.applyInterpolatedReplayFrame(this.recordedCursor, 1 / 60);
  }

  private findNearestFrame(time: number): HighlightFrame | undefined {
    let best = this.activeFrames[0];
    let bestDiff = best ? Math.abs(best.time - time) : Infinity;
    for (let i = 1; i < this.activeFrames.length; i++) {
      const d = Math.abs(this.activeFrames[i].time - time);
      if (d < bestDiff) {
        bestDiff = d;
        best = this.activeFrames[i];
      }
    }
    return best;
  }

  private applyInterpolatedReplayFrame(targetTime: number, dtScaled = 1 / 60): void {
    const frames = this.activeFrames;
    if (frames.length === 0 || !this.activePreset) return;

    const clampedTime = clamp(targetTime, frames[0].time, frames[frames.length - 1].time);
    let idx = 0;
    while (idx < frames.length - 2 && frames[idx + 1].time < clampedTime) idx++;
    const a = frames[idx];
    const b = frames[Math.min(frames.length - 1, idx + 1)];
    const span = b.time - a.time;
    const alpha = span > 1e-5 ? clamp((clampedTime - a.time) / span, 0, 1) : 0;

    const fieldActors = this.host.getActors();
    const count = Math.min(fieldActors.length, a.actors.length);

    let focusX = 0;
    let focusZ = 0;
    let focusYaw = 0;
    const primaryId = this.activeHeroIds[0] ?? 0;
    const secondaryId = this.activeHeroIds[1];
    let secX = 0;
    let secZ = 0;

    for (let i = 0; i < count; i++) {
      const sa = a.actors[i];
      const sb = b.actors[i];
      const x = sa.x + (sb.x - sa.x) * alpha;
      const y = sa.y + (sb.y - sa.y) * alpha;
      const z = sa.z + (sb.z - sa.z) * alpha;
      const yaw = sa.yaw + angleDelta(sa.yaw, sb.yaw) * alpha;
      const sameClip = sa.clipName === sb.clipName;
      const clipName = alpha < 0.5 ? sa.clipName : sb.clipName;
      const clipTime = sameClip ? sa.clipTime + (sb.clipTime - sa.clipTime) * alpha : alpha < 0.5 ? sa.clipTime : sb.clipTime;
      const timeScale = sa.timeScale + (sb.timeScale - sa.timeScale) * alpha;
      const ballPose = alpha < 0.5 ? sa.ballPose : sb.ballPose;

      fieldActors[i].applyHighlightPose(x, y, z, yaw, clipName, clipTime, timeScale, ballPose);
      if (i === primaryId) {
        focusX = x;
        focusZ = z;
        focusYaw = yaw;
      } else if (i === secondaryId) {
        secX = x;
        secZ = z;
      }
    }

    // Mirror exact interpolated pose + carry arm ballPose onto swapped HQ actor(s)
    if (this.host.swapper.active) {
      this.host.swapper.syncWithLiveFieldActors();
    }

    // Sync permanent 3D waist flags & pulled flutter-fall ribbon (HQ hero sockets + interpolated 4-node curve!)
    const flagSystem = this.host.getFlagSystem?.();
    if (flagSystem) {
      const invDt = span > 1e-4 ? 1 / span : 0;
      for (let i = 0; i < count; i++) {
        const sa = a.actors[i];
        const sb = b.actors[i];
        const actor = this.host.swapper.getSwappedActor?.(i) ?? fieldActors[i];
        const vx = (sb.x - sa.x) * invDt;
        const vz = (sb.z - sa.z) * invDt;
        actor.sampleFlagKinematics(this.replayKinematics[i], vx, vz, true);
        this.replayLeftStates[i] = alpha < 0.5 ? sa.leftFlagState : sb.leftFlagState;
        this.replayRightStates[i] = alpha < 0.5 ? sa.rightFlagState : sb.rightFlagState;
      }

      const fa = a.pulledFlag;
      const fb = b.pulledFlag;
      if (fa.active && fb.active && fa.actorId === fb.actorId && fa.side === fb.side) {
        this.replayPulledFlag.active = true;
        this.replayPulledFlag.actorId = fa.actorId;
        this.replayPulledFlag.side = fa.side;
        this.replayPulledFlag.state = alpha < 0.5 ? fa.state : fb.state;
        this.replayPulledFlag.colorHex = alpha < 0.5 ? fa.colorHex : fb.colorHex;
        for (let k = 0; k < 12; k++) {
          this.replayPulledFlag.points[k] = fa.points[k] + (fb.points[k] - fa.points[k]) * alpha;
        }
      } else if (alpha < 0.5 ? fa.active : fb.active) {
        const src = alpha < 0.5 ? fa : fb;
        this.replayPulledFlag.active = true;
        this.replayPulledFlag.actorId = src.actorId;
        this.replayPulledFlag.side = src.side;
        this.replayPulledFlag.state = src.state;
        this.replayPulledFlag.colorHex = src.colorHex;
        this.replayPulledFlag.points.set(src.points);
      } else {
        this.replayPulledFlag.active = false;
        this.replayPulledFlag.actorId = -1;
        this.replayPulledFlag.state = 'ATTACHED';
      }

      flagSystem.applyReplayFrame(
        this.replayKinematics,
        this.replayLeftStates,
        this.replayRightStates,
        this.replayPulledFlag,
        dtScaled,
        clampedTime,
      );
    }

    // Football replay placement: ATTACHED -> sample exact HQ/Field BallSocket; FREE -> interpolate world flight/bounce!
    const ball = this.host.getBall();
    if (ball) {
      const ba = a.ball;
      const bb = b.ball;
      const activeBall = alpha < 0.5 ? ba : bb;
      let placedFromSocket = false;
      if (activeBall.mode === 'ATTACHED' && activeBall.attachedActorId >= 0) {
        const holder =
          this.host.swapper.getSwappedActor?.(activeBall.attachedActorId) ??
          fieldActors[activeBall.attachedActorId];
        if (holder?.sampleBallSocket?.(this.ballSocketPos, this.ballSocketQuat, activeBall.attachedPose, activeBall.twoHanded)) {
          ball.position.copy(this.ballSocketPos);
          ball.quaternion.copy(this.ballSocketQuat);
          ball.visible = true;
          placedFromSocket = true;
        }
      }
      if (!placedFromSocket) {
        ball.visible = activeBall.visible;
        ball.position.set(
          ba.x + (bb.x - ba.x) * alpha,
          ba.y + (bb.y - ba.y) * alpha,
          ba.z + (bb.z - ba.z) * alpha,
        );
        this.qa.set(ba.rx, ba.ry, ba.rz, ba.rw);
        this.qb.set(bb.rx, bb.ry, bb.rz, bb.rw);
        this.qOut.copy(this.qa).slerp(this.qb, alpha);
        ball.quaternion.copy(this.qOut);
      }
    }

    // Frame both heroes nicely when a 2-hero interaction (Sack / Diving Flag Pull) is active
    if (secondaryId !== undefined) {
      focusX = focusX * 0.62 + secX * 0.38;
      focusZ = focusZ * 0.62 + secZ * 0.38;
    }

    const foamPitEndSign: -1 | 1 | undefined =
      this.activeInfo?.type === 'TOUCHDOWN' && this.host.hasFoamPit?.() && Math.abs(focusZ) >= FIELD.goal - 2
        ? (focusZ < 0 ? -1 : 1)
        : undefined;
    this.cameraRig.update(
      this.host.camera,
      focusX,
      focusZ,
      focusYaw,
      this.activePreset,
      this.stateElapsed,
      this.hitStopAge,
      foamPitEndSign,
    );
  }

  private finishAndRestore(): void {
    this.runToken++;
    this._state = 'IDLE';
    this.stateElapsed = 0;
    this.climaxTriggered = false;
    this.hitStopAge = -1;
    this.cameraRig.reset();

    // 1. Restore hero Rim Boost, live waist flags & Field low-poly actors (disposes HQ instances & releases VRAM)
    const actors = this.host.getActors();
    for (const id of this.activeHeroIds) {
      actors[id]?.setRimBoost(1.0);
    }
    this.host.swapper.restoreFieldActors();
    const flagSystem = this.host.getFlagSystem?.();
    if (flagSystem && this.savedFlagBackup) {
      const ribbons = flagSystem.ribbons;
      const b = this.savedFlagBackup;
      for (let i = 0; i < ribbons.length; i++) {
        ribbons[i].colorHex = b.colors[i];
        ribbons[i].visible = b.visibles[i];
        if (b.states[i] === 'ATTACHED') {
          ribbons[i].resetToAttached();
        } else {
          ribbons[i].applyReplayPoints(b.points, i * 12, b.states[i]);
        }
      }
      this.savedFlagBackup = undefined;
    }

    // 2. Restore original scene lighting 100%
    if (this.savedLights) {
      if (this.host.lights.hemi && this.savedLights.hemi !== undefined) {
        this.host.lights.hemi.intensity = this.savedLights.hemi;
      }
      if (this.host.lights.ambient && this.savedLights.ambient !== undefined) {
        this.host.lights.ambient.intensity = this.savedLights.ambient;
      }
      if (this.host.lights.sun && this.savedLights.sun !== undefined) {
        this.host.lights.sun.intensity = this.savedLights.sun;
      }
      this.savedLights = undefined;
    }

    // 3. Restore main broadcast camera & viewOffset 100%
    if (this.savedCamera) {
      const cam = this.host.camera;
      cam.position.copy(this.savedCamera.position);
      cam.quaternion.copy(this.savedCamera.quaternion);
      cam.up.copy(this.savedCamera.up);
      cam.fov = this.savedCamera.fov;
      cam.updateProjectionMatrix();
      this.savedCamera = undefined;
    }
    this.host.restoreCameraViewOffset();

    // 4. Hide 2D anime overlay and notify host (resumes LiveDirector cursor & normal play flow)
    this.host.overlay.hideImmediate();
    this.activeFrames = [];
    this.activeHeroIds = [];
    this.activeInfo = undefined;
    this.activePreset = undefined;
    this.host.onReplayStateChange?.(false);
  }

  dispose(): void {
    this.skip();
    this.pending = undefined;
  }
}
