import { PLAYER_ATHLETICS } from './player_athletics';
import type { PlayerIntent } from '../contracts';
import { angleDelta, clamp, effectiveMaxSpeed, type PlayerState } from './simulation';

export const MOVE = {
  acceleration: 9,
  driveAcceleration: 11.2, // 44047200 §2.2 three-phase drive burst
  minAcceleration: 2.2,
  deceleration: 14,
  hardDeceleration: 23,
  reverseDeceleration: 18,
  plantDuration: 0.1,
  plantRatio: 0.58,
  turnRate: 10,
  pivotRate: 18,
  recoveryTurnRate: Math.PI / 0.12,
  backpedalSpeedRatio: 0.64,
};

export type MovementPhase = 'idle' | 'accelerating' | 'cruising' | 'braking' | 'planting' | 'pivoting' | 'action';

function brake(p: PlayerState, rate: number, dt: number): void {
  const speed = Math.hypot(p.velocity.x, p.velocity.z),
    next = Math.max(0, speed - rate * dt);
  if (speed > 0.0001) {
    p.velocity.x *= next / speed;
    p.velocity.z *= next / speed;
  } else {
    p.velocity.x = 0;
    p.velocity.z = 0;
  }
  p.speed = next;
}

function integrate(p: PlayerState, dt: number, prevYaw: number, prevSpeed: number): void {
  const x = p.position.x + p.velocity.x * dt,
    z = p.position.z + p.velocity.z * dt;
  p.position.x = clamp(x, -(p.bounds?.x ?? 9.2), p.bounds?.x ?? 9.2);
  p.position.z = clamp(z, -(p.bounds?.z ?? 15.2), p.bounds?.z ?? 15.2);
  if (x !== p.position.x) p.velocity.x = 0;
  if (z !== p.position.z) p.velocity.z = 0;
  p.speed = Math.hypot(p.velocity.x, p.velocity.z);
  p.yawRate = angleDelta(prevYaw, p.yaw) / Math.max(dt, 0.001);
  p.longitudinalAccel = (p.speed - prevSpeed) / Math.max(dt, 0.001);
  if (p.defenseBackpedal && p.speed > 0.2) p.motion = 'backpedal';
  else p.motion = p.speed < 0.15 ? 'idle' : (p.recoveryChase && p.speed > 0.35) || p.speed > 3.5 ? 'run' : 'jog';
}

/**
 * Numeric movement authority combining FF 0.3.4/0.3.5 momentum/rusher/backpedal rules
 * and 44047200 §2.2-2.3 three-phase drive curve, angle-routed cuts & stagger reactions.
 */
export function stepMovement(p: PlayerState, intent: PlayerIntent, dt: number): void {
  const prevYaw = p.yaw;
  const prevSpeed = Math.hypot(p.velocity.x, p.velocity.z);
  const magnitude = Math.min(1, Math.hypot(intent.move.x, intent.move.z)),
    moving = magnitude > 0.05;
  const request = moving ? Math.atan2(intent.move.x, intent.move.z) : p.yaw,
    delta = angleDelta(p.yaw, request),
    speed = prevSpeed;

  p.turn = delta;
  p.overshootCooldown = Math.max(0, p.overshootCooldown - dt);
  p.overshootTimer = Math.max(0, p.overshootTimer - dt);

  const baseMax = effectiveMaxSpeed(p);
  const agility = p.athleticGender ? PLAYER_ATHLETICS[p.athleticGender].agility : 1;
  let aim = request;
  let ceiling = intent.sprint ? baseMax : Math.min(2.8, baseMax * 0.55);

  // 44047200 Ankle-Breaker / Juke stumble penalty
  if (p.staggerTimer > 0) {
    ceiling = Math.min(ceiling, 2.2);
  }

  // FF 0.3.4 Backpedal facing & speed ratio (55%-65% of max speed while facing offense)
  if (p.defenseBackpedal && !p.recoveryChase && p.defenseFacing !== undefined) {
    aim = p.defenseFacing;
    ceiling = Math.min(ceiling, baseMax * MOVE.backpedalSpeedRatio);
  }

  // Pass-rusher target lock, slow approach on reverse pull, & overshoot brake
  if (p.role === 'rusher' && intent.faceTarget) {
    const dx = intent.faceTarget.x - p.position.x,
      dz = intent.faceTarget.z - p.position.z,
      distance = Math.hypot(dx, dz);
    aim = distance > 0.08 ? Math.atan2(dx, dz) : p.yaw;
    if (!intent.rushThroughLine && distance > p.focusDistance + 0.005 && p.focusDistance < 1 && speed > 1.2 && p.velocity.x * dx + p.velocity.z * dz < 0 && p.overshootCooldown <= 0) {
      p.overshootTimer = Math.max(0.18, speed / MOVE.hardDeceleration + 0.04);
      p.overshootCooldown = 1;
    }
    p.focusDistance = distance;
    const toward = intent.move.x * dx + intent.move.z * dz;
    if (toward <= 0) ceiling = Math.min(ceiling, 2.5);
    else if (!intent.rushThroughLine) ceiling = Math.min(ceiling, 0.8 + Math.max(0, distance - 0.55) * 1.5);
  }

  const baseTurnRate = p.role === 'rusher' ? 13 : p.recoveryChase ? MOVE.recoveryTurnRate : MOVE.turnRate;
  const face = (rate: number) => {
    if (p.recoveryChase && p.role !== 'rusher' && Math.hypot(p.velocity.x, p.velocity.z) > 0.05)
      aim = Math.atan2(p.velocity.x, p.velocity.z);
    p.yaw += clamp(angleDelta(p.yaw, aim), -rate * dt * agility, rate * dt * agility);
  };

  if (intent.brake) p.hardStopping = true;
  if (intent.rushThroughLine && !p.hardStopping) {
    p.plantRemaining = 0;
    p.reverseBraking = false;
    p.overshootTimer = 0;
    if (p.movementPhase === 'pivoting') p.movementPhase = 'accelerating';
  }
  if (!moving || p.hardStopping || p.overshootTimer > 0) {
    p.reverseBraking = false;
    p.plantRemaining = 0;
    brake(p, p.hardStopping || p.overshootTimer > 0 ? MOVE.hardDeceleration * agility : MOVE.deceleration, dt);
    p.movementPhase = p.speed > 0.05 ? 'braking' : 'idle';
    if (p.speed < 0.05) p.hardStopping = false;
    if (p.role === 'rusher' || p.defenseBackpedal || p.recoveryChase) face(baseTurnRate);
    integrate(p, dt, prevYaw, prevSpeed);
    return;
  }

  const dot = speed > 0.05 ? (p.velocity.x * intent.move.x + p.velocity.z * intent.move.z) / (speed * magnitude) : 1;
  if (p.reverseBraking && dot > 0.45) p.reverseBraking = false;

  // 44047200 §2.3 Branch 3: θ >= ~110° at speed -> Hard brake + 180° pivot
  if (!intent.rushThroughLine && ((dot < -0.35 && speed > 0.55) || p.reverseBraking)) {
    p.reverseBraking = true;
    p.movementPhase = 'braking';
    brake(p, MOVE.reverseDeceleration * agility, dt);
    if (p.role === 'rusher' || p.defenseBackpedal || p.recoveryChase) face(baseTurnRate);
    if (p.speed <= 0.3) {
      p.velocity.x = 0;
      p.velocity.z = 0;
      p.speed = 0;
      p.reverseBraking = false;
      p.movementPhase = 'pivoting';
      p.plantRemaining = 0.055;
    }
    p.lastIntentYaw = request;
    integrate(p, dt, prevYaw, prevSpeed);
    return;
  }

  if (p.movementPhase === 'pivoting') {
    p.plantRemaining = Math.max(0, p.plantRemaining - dt);
    if (p.plantRemaining === 0) face(p.recoveryChase || p.role === 'rusher' ? baseTurnRate : MOVE.pivotRate);
    p.velocity.x = 0;
    p.velocity.z = 0;
    p.speed = 0;
    if (p.plantRemaining === 0 && (p.role === 'rusher' || p.defenseBackpedal || Math.abs(angleDelta(p.yaw, aim)) < 0.1))
      p.movementPhase = 'accelerating';
    p.lastIntentYaw = request;
    integrate(p, dt, prevYaw, prevSpeed);
    return;
  }

  // 44047200 §2.3 Branch 2: sharp ~50°-110° cut at speed -> single-cached plant speed (no per-frame compound decay!)
  if (!intent.rushThroughLine && speed > 2.1 && Math.abs(angleDelta(p.lastIntentYaw, request)) > 0.9 && dot > -0.35 && p.plantRemaining <= 0) {
    p.plantRemaining = MOVE.plantDuration;
    p.plantSpeed = Math.max(1.3, speed * MOVE.plantRatio);
  }
  p.lastIntentYaw = request;

  if (p.plantRemaining > 0) {
    p.plantRemaining = Math.max(0, p.plantRemaining - dt);
    ceiling = Math.min(ceiling, p.plantSpeed);
    p.movementPhase = 'planting';
  } else {
    p.movementPhase = speed < ceiling * magnitude - 0.15 ? 'accelerating' : 'cruising';
  }

  // 44047200 §2.2 Three-phase nonlinear drive acceleration curve: a(r) = a_drive * (1 - r)^0.75 + a_min
  const speedRatio = clamp(speed / Math.max(0.5, ceiling), 0, 1);
  const driveRate = MOVE.driveAcceleration * Math.pow(Math.max(0, 1 - speedRatio), 0.75) + MOVE.minAcceleration;
  const accelRate = Math.max(MOVE.acceleration, driveRate);

  const turnPenalty = p.role === 'rusher' || p.defenseBackpedal || p.recoveryChase
    ? 1 : 1 - 0.3 * Math.min(1, Math.abs(delta) / Math.PI);
  const target = ceiling * magnitude * turnPenalty;
  const dx = (intent.move.x / Math.max(magnitude, 0.001)) * target - p.velocity.x;
  const dz = (intent.move.z / Math.max(magnitude, 0.001)) * target - p.velocity.z;
  const difference = Math.hypot(dx, dz);
  const rate = p.movementPhase === 'planting' ? 24 : target < speed ? MOVE.deceleration : accelRate;
  const scale = difference > 0 ? Math.min(1, (rate * dt) / difference) : 0;
  p.velocity.x += dx * Math.min(1, scale * (intent.lateralAcceleration ?? 1));
  p.velocity.z += dz * scale;
  face(baseTurnRate);
  integrate(p, dt, prevYaw, prevSpeed);
}
