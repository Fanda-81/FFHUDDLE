import { PLAYER_ATHLETICS, type AthleticGender } from './player_athletics';
import {skillTuning,GAMEPLAY_V21} from './gameplay_v21';
import type { ClipSpec, MotionKind, PlayerIntent, Skill, Team, Vec2 } from '../contracts';
import { stepMovement, type MovementPhase } from './movement';

export interface ActionState {
  kind: Skill;
  elapsed: number;
  startYaw: number;
  origin: Vec2;
  serial: number;
}

export interface PlayerState {
  bounds?: { x: number; z: number };
  visual?: { kind: MotionKind; elapsed: number; serial: number; rate?: number };
  id: string;
  team: Team;
  position: Vec2;
  velocity: Vec2;
  yaw: number;
  speed: number;
  turn: number;
  action?: ActionState;
  cooldown: number;
  motion: MotionKind;
  actionSerial: number;
  movementPhase: MovementPhase;
  lastIntentYaw: number;
  plantRemaining: number;
  plantSpeed: number;
  reverseBraking: boolean;
  role: 'runner' | 'rusher';
  focusDistance: number;
  overshootTimer: number;
  overshootCooldown: number;
  bufferedSkill?: Skill;
  skillBufferTime: number;
  hardStopping: boolean;
  // 44047200 biomechanical kinematics & FF 0.3.4/0.3.5 defense/route telemetry
  maxSpeed?: number;
  athleticGender?: AthleticGender;
  yawRate: number;
  longitudinalAccel: number;
  defenseBackpedal: boolean;
  defenseFacing?: number;
  recoveryChase: boolean;
  staggerTimer: number;
  lookTarget?: Vec2;
  routeBurstUntil: number;
  lookbackUntil: number;
  /** World vertical height override during Christmas foam-pit parabolic wall-clearing vault & pit settle. */
  foamVaultY?: number;
  /** True once a Christmas foam-pit diver has landed and clamped on the final in-pit frame (never pops back to idle). */
  foamClamped?: boolean;
  /** True when carrier is blocked by defenders (<50% speed on impact or forward 1.5m cone sealed). */
  isBlockedByDefenders?: boolean;
  /** Brief tactile body-check hesitation timer (seconds) on direct defender impact. */
  bodyCheckTimer?: number;
  /** Subtle procedural hip-swivel impulse [-1..1] driven by rapid left-stick lateral micro-shifts during running. */
  hipSwivel?: number;
}

export const STEP = 1 / 60;
export const angleDelta = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
export const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

export function createPlayer(id: string, team: Team, x: number, z: number): PlayerState {
  return {
    id,
    team,
    position: { x, z },
    velocity: { x: 0, z: 0 },
    yaw: Math.PI,
    speed: 0,
    turn: 0,
    cooldown: 0,
    motion: 'idle',
    actionSerial: 0,
    movementPhase: 'idle',
    lastIntentYaw: Math.PI,
    plantRemaining: 0,
    plantSpeed: 0,
    reverseBraking: false,
    role: 'runner',
    focusDistance: Infinity,
    overshootTimer: 0,
    overshootCooldown: 0,
    skillBufferTime: 0,
    hardStopping: false,
    yawRate: 0,
    longitudinalAccel: 0,
    defenseBackpedal: false,
    recoveryChase: false,
    staggerTimer: 0,
    routeBurstUntil: 0,
    lookbackUntil: 0,
  };
}

export function sampleRoot(spec: ClipSpec, time: number): Vec2 {
  if (!spec.root_path.length) return { x: 0, z: 0 };
  const frame = clamp(time * spec.root_hz, 0, spec.root_path.length - 1),
    i = Math.floor(frame),
    k = frame - i;
  const a = spec.root_path[i],
    b = spec.root_path[Math.min(i + 1, spec.root_path.length - 1)],
    o = spec.root_path[0];
  return { x: a[0] + (b[0] - a[0]) * k - o[0], z: a[1] + (b[1] - a[1]) * k - o[1] };
}

export function sampleYaw(spec: ClipSpec, time: number): number {
  const curve = spec.root_yaw;
  if (!curve?.length) return 0;
  const frame = clamp(time * spec.root_hz, 0, curve.length - 1),
    i = Math.floor(frame);
  return curve[i] + angleDelta(curve[i], curve[Math.min(i + 1, curve.length - 1)]) * (frame - i);
}

/** Numeric authority. No Three.js objects, frame-rate-dependent multiplication, or DOM. */
export function stepPlayer(p: PlayerState, intent: PlayerIntent, dt: number, specs: ReadonlyMap<MotionKind, ClipSpec>): void {
  p.cooldown = Math.max(0, p.cooldown - dt);
  p.staggerTimer = Math.max(0, p.staggerTimer - dt);
  p.skillBufferTime = Math.max(0, p.skillBufferTime - dt);
  if (p.skillBufferTime === 0) p.bufferedSkill = undefined;
  if (intent.skill) {
    p.bufferedSkill = intent.skill;
    p.skillBufferTime = 0.15; // 44047200 §4.3 150ms input buffer
  }
  if (intent.brake) {
    p.hardStopping = true;
    p.bufferedSkill = undefined;
    p.skillBufferTime = 0;
  }
  if (p.bufferedSkill && !p.action && p.cooldown <= 0) {
    p.action = { kind: p.bufferedSkill, elapsed: 0, startYaw: p.yaw, origin: { ...p.position }, serial: ++p.actionSerial };
    p.bufferedSkill = undefined;
    p.skillBufferTime = 0;
    p.cooldown = 1.6;
    p.movementPhase = 'action';
    p.hardStopping = false;
    p.plantRemaining = 0;
    p.reverseBraking = false;
  }
  if (p.action) {
    const prevYaw = p.yaw;
    const prevSpeed = p.speed;
    const a = p.action,
      spec = specs.get(a.kind)!;
    const tuning = skillTuning(a.kind);
    const animRate = tuning?.animation ?? 1;
    const effectiveLength = spec.length;
    a.elapsed = Math.min(a.elapsed + dt, effectiveLength);

    if (a.kind === 'dive') {
      // Module 2: Zero wind-up pause high-speed dive — bursts off ground on frame 0 at 1.44x top sprint speed for 0.28s, then slides cleanly!
      const fwdX = Math.sin(a.startYaw);
      const fwdZ = Math.cos(a.startYaw);
      const topSprint = effectiveMaxSpeed(p);
      const burstWindow = 0.28;
      let diveSpeed: number;
      if (a.elapsed <= burstWindow) {
        const u = clamp(a.elapsed / burstWindow, 0, 1);
        diveSpeed = topSprint * (1.44 - 0.26 * u);
      } else {
        const slideT = a.elapsed - burstWindow;
        diveSpeed = topSprint * 1.18 * Math.exp(-5.4 * slideT);
      }
      p.velocity.x = fwdX * diveSpeed;
      p.velocity.z = fwdZ * diveSpeed;
      p.position.x = clamp(p.position.x + p.velocity.x * dt, -(p.bounds?.x ?? 9.2), p.bounds?.x ?? 9.2);
      p.position.z = clamp(p.position.z + p.velocity.z * dt, -(p.bounds?.z ?? 15.2), p.bounds?.z ?? 15.2);
      p.speed = Math.hypot(p.velocity.x, p.velocity.z);
      p.motion = a.kind;
      p.turn = 0;
      p.yaw = a.startYaw;
      p.yawRate = angleDelta(prevYaw, p.yaw) / Math.max(dt, 0.001);
      p.longitudinalAccel = (p.speed - prevSpeed) / Math.max(dt, 0.001);
      if (a.elapsed >= effectiveLength) {
        const cap = effectiveMaxSpeed(p);
        p.action = undefined;
        p.speed = Math.min(cap, p.speed);
        p.movementPhase = 'accelerating';
      }
      return;
    }

    const sampledTime = Math.min(spec.length, a.elapsed * animRate);
    const d = sampleRoot(spec, sampledTime),
      c = Math.cos(a.startYaw),
      s = Math.sin(a.startYaw);
    // Tier 2 Side Hop gets crisp 1.4m ~ 1.8m lateral leap; Tier 1 Hip Swivel keeps high forward flow
    const isHipSwivel = a.kind === 'spin_left' || a.kind === 'spin_right';
    const lateralScale = a.kind === 'juke' ? 1.66 : a.kind === 'hop_right' ? 1.60 : isHipSwivel ? 1.18 : 1.0;
    const dxRoot = d.x * lateralScale;
    const fwdBoost = isHipSwivel ? Math.max(d.z, a.elapsed * effectiveMaxSpeed(p) * 0.90) : d.z;
    const nx = clamp(a.origin.x + dxRoot * c + fwdBoost * s, -(p.bounds?.x ?? 9.2), p.bounds?.x ?? 9.2),
      nz = clamp(a.origin.z - dxRoot * s + fwdBoost * c, -(p.bounds?.z ?? 15.2), p.bounds?.z ?? 15.2);
    const deltaX = nx - p.position.x,
      deltaZ = nz - p.position.z;
    const cap = tuning ? (effectiveMaxSpeed(p) / GAMEPLAY_V21.normalRun) * tuning.peak : Infinity;
    const limited = Math.min(1, (cap * dt) / Math.max(0.00001, Math.hypot(deltaX, deltaZ)));
    p.velocity.x = (deltaX * limited) / dt;
    p.velocity.z = (deltaZ * limited) / dt;
    p.position.x += p.velocity.x * dt;
    p.position.z += p.velocity.z * dt;
    p.speed = Math.hypot(p.velocity.x, p.velocity.z);
    p.motion = a.kind;
    p.turn = 0;
    if (p.role === 'rusher' && intent.faceTarget) {
      const aim = Math.atan2(intent.faceTarget.x - p.position.x, intent.faceTarget.z - p.position.z);
      p.yaw += clamp(angleDelta(p.yaw, aim), -13 * dt, 13 * dt);
    } else p.yaw = a.startYaw + sampleYaw(spec, sampledTime);
    p.yawRate = angleDelta(prevYaw, p.yaw) / Math.max(dt, 0.001);
    p.longitudinalAccel = (p.speed - prevSpeed) / Math.max(dt, 0.001);

    // Module 3: Last-15% Cancel Window (progress >= 0.85 or spec.interrupt_after) so evasions chain seamlessly into sprint/next move with ZERO idle flash!
    const progress = a.elapsed / effectiveLength;
    const cancelGate = Math.min(spec.interrupt_after, 0.85);
    const hasMove = Math.hypot(intent.move.x, intent.move.z) > 0.2;
    const canCancel = (progress >= cancelGate && (hasMove || Boolean(p.bufferedSkill))) || (p.hardStopping && progress >= spec.interrupt_after);
    if (a.elapsed >= effectiveLength || canCancel) {
      const speedCap = effectiveMaxSpeed(p);
      p.action = undefined;
      p.speed = Math.min(speedCap, p.speed);
      const speed = Math.hypot(p.velocity.x, p.velocity.z);
      if (speed > speedCap) {
        p.velocity.x *= speedCap / speed;
        p.velocity.z *= speedCap / speed;
      }
      p.lastIntentYaw = hasMove ? Math.atan2(intent.move.x, intent.move.z) : p.yaw;
      p.movementPhase = 'accelerating';
      p.motion = p.speed > 3.2 ? 'run' : hasMove ? 'jog' : 'run';
      if (p.bufferedSkill && p.cooldown <= 0) {
        p.action = { kind: p.bufferedSkill, elapsed: 0, startYaw: p.yaw, origin: { ...p.position }, serial: ++p.actionSerial };
        p.bufferedSkill = undefined;
        p.skillBufferTime = 0;
        p.movementPhase = 'action';
      }
    }
    return;
  }
  const prevMoveYaw = p.yaw;
  stepMovement(p, intent, dt);
  // Subtle procedural left-stick micro-shift hip swivel while running
  const moveMag = Math.hypot(intent.move.x, intent.move.z);
  const lateralShift = moveMag > 0.25 && p.speed > 2.2 ? clamp(angleDelta(prevMoveYaw, Math.atan2(intent.move.x, intent.move.z)) * 1.4, -1, 1) : 0;
  const decay = Math.exp(-11 * dt);
  p.hipSwivel = (p.hipSwivel ?? 0) * decay + lateralShift * (1 - decay);
}

export function effectiveMaxSpeed(p: PlayerState): number {
  return (p.maxSpeed ?? 5.4) * (p.athleticGender ? PLAYER_ATHLETICS[p.athleticGender].speed : 1);
}
