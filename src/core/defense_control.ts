import type { Vec2 } from '../contracts';

export const DEFENSE_CONTROL = {
  assistRange: 1.95, pullRange: 1.35, pullContactRange: 1.52, diveRange: 1.85,
  diveCooldown: 2.5, diveAccuracy: .92, diveMinAlignment: .78, strideSeconds: .28, awayDot: -.42,
  promptMin: .55, promptMax: .70, reachYards: 2.4, perfectTime: .075, goodTime: .2,
  lateTime: .045, bulletTime: .35, restoreTime: .12,
} as const;

export function closestDefender(
  players: readonly { position: Vec2; recovery: number; action?: unknown; attempt?: unknown }[],
  base: number, target: Vec2,
): number | undefined {
  let nearest: number | undefined, best = Infinity;
  for (let i = base; i < base + 5; i++) {
    const p = players[i];
    if (!p || p.recovery > 0 || p.action || p.attempt) continue;
    const distance = Math.hypot(p.position.x - target.x, p.position.z - target.z);
    if (distance < best) { best = distance; nearest = i; }
  }
  return nearest;
}

export function interceptionCandidate(
  players: readonly { position: Vec2; velocity: Vec2; recovery: number; action?: unknown; attempt?: unknown }[],
  base: number, target: Vec2, remaining: number, radius: number, speedAt: (index: number) => number,
): number | undefined {
  if (remaining < DEFENSE_CONTROL.promptMin) return undefined;
  let candidate: number | undefined, best = Infinity;
  for (let i = base; i < base + 5; i++) {
    const p = players[i];
    if (!p || p.recovery > 0 || p.action || p.attempt) continue;
    const dx = target.x - p.position.x, dz = target.z - p.position.z;
    const gap = Math.hypot(dx, dz);
    const approaching = gap > .01 ? (p.velocity.x * dx + p.velocity.z * dz) / gap : 0;
    const timeToMove = Math.max(0, remaining - .14 - Math.max(0, -approaching) * .028);
    const effectiveSpeed = Math.max(.1, speedAt(i) * .72);
    const arrival = Math.max(0, gap - radius) / effectiveSpeed;
    if (arrival > timeToMove) continue;
    const score = arrival * 5 + gap * .18;
    if (score < best) { best = score; candidate = i; }
  }
  return candidate;
}

export function flagAssist(move: Vec2, player: Vec2, carrier: Vec2): boolean {
  const dx = carrier.x - player.x, dz = carrier.z - player.z;
  const distance = Math.hypot(dx, dz);
  if (distance > DEFENSE_CONTROL.assistRange) return false;
  const strength = Math.hypot(move.x, move.z);
  if (strength >= .25 && move.x * dx + move.z * dz < strength * distance * DEFENSE_CONTROL.awayDot) return false;
  if (distance > .01) {
    const correction = .42 * Math.max(.25, 1 - distance / (DEFENSE_CONTROL.assistRange + .35));
    move.x += dx * correction / distance;
    move.z += dz * correction / distance;
  }
  return true;
}

export type InterceptionGrade = 'perfect' | 'good' | 'miss';
export type InterceptionOutcome = 'interception' | 'breakup' | 'miss';
export function interceptionGrade(remaining: number): InterceptionGrade {
  if (remaining >= -DEFENSE_CONTROL.lateTime && remaining <= DEFENSE_CONTROL.perfectTime) return 'perfect';
  if (remaining > DEFENSE_CONTROL.perfectTime && remaining <= DEFENSE_CONTROL.goodTime) return 'good';
  return 'miss';
}

export function interceptionOutcome(grade: InterceptionGrade, stars: 1 | 2 | 3, roll: number): InterceptionOutcome {
  if (grade === 'perfect') return roll < [.88, .92, .95][stars - 1] ? 'interception' : 'miss';
  if (grade === 'good') return roll < .4 ? 'interception' : roll < .9 ? 'breakup' : 'miss';
  return 'miss';
}

export function interceptionScale(base: number, current: number, active: boolean, realDt: number): number {
  const target = active ? Math.min(base, DEFENSE_CONTROL.bulletTime) : base;
  const speed = (1 - DEFENSE_CONTROL.bulletTime) / DEFENSE_CONTROL.restoreTime;
  return current + Math.sign(target - current) * Math.min(Math.abs(target - current), Math.max(0, realDt) * speed);
}
