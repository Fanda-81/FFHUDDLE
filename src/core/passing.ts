import type { Vec2 } from '../contracts';

/**
 * Ported verbatim from FF scripts/pass_charge.gd & scripts/pass_tuning.gd:
 *   charge = 0 (quick tap)  -> Lob (20 m/s, high arc 2.1x, clears underneath coverage)
 *   charge = 1 (full hold)  -> Bullet (36 m/s, flat fast arc 1.0x, fires into tight windows)
 *   0 < charge < 1          -> Smooth Touch Pass interpolation
 */
export const PASS_CHARGE = {
  tapMs: 120,
  maxMs: 750,
  minFlightLob: 0.55,
  minFlightBullet: 0.12,
  maxFlight: 2.2,
  lobSpeed: 20.0,
  bulletSpeed: 36.0,
  lobArc: 2.1,
  bulletArc: 1.0,
  leadIterations: 2,
  leadScale: 1.0,
} as const;

/** Standard yard-to-meter conversion constant matching FIELD.yard (0.9144m). */
export const YARDS_TO_WORLD = 0.9144;

/** Hard physical QB pass range limits (in yards). */
export const PASS_RANGE_LIMITS = {
  /** Flat bullet passes beyond 15 yards are automatically converted to a standard Lob. */
  bulletMaxYards: 15,
  /** Maximum horizontal flight distance for any pass (including Lob); longer targets underthrow to 40 yards. */
  lobMaxYards: 40,
} as const;

export interface PassTrajectorySolution {
  target: Vec2;
  duration: number;
  high: boolean;
  arcHeight: number;
  charge: number;
  drag:number;
  gravityScale:number;
  /** True when a Bullet pass (>15 yards) was forcibly converted into a Lob. */
  forcedLob: boolean;
  /** True when the predicted target exceeded 40 yards and was clipped along the throw vector (underthrow). */
  underthrown: boolean;
  /** Horizontal throw distance in yards after range clamping. */
  throwDistYards: number;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function chargeFromHoldMs(holdMs: number): number {
  if (holdMs <= PASS_CHARGE.tapMs) return 0;
  return clamp01(holdMs / PASS_CHARGE.maxMs);
}

export function passFlightTime(distance: number, charge: number): number {
  const c = clamp01(charge);
  const yards = distance / YARDS_TO_WORLD;
  const lob = yards <= 15 ? 0.55 + yards / 30 : 1.05 + (yards - 15) * .04 + Math.max(0, yards - 25) ** 2 / 4500;
  const bullet = Math.max(PASS_CHARGE.minFlightBullet, distance / PASS_CHARGE.bulletSpeed);
  return Math.min(PASS_CHARGE.maxFlight, c >= .5 ? lerp(bullet * 1.2, bullet, (c - .5) * 2) : lerp(lob, lob * .83, c * 2));
}

/**
 * Iterative lead-target solver matching FF PassCharge.solve() with hard QB range physics:
 * - Bullet passes (charge >= 0.5) exceeding 15 yards automatically convert to standard Lob (charge = 0).
 * - Any pass exceeding 40 yards clips its actual landing point along the throw vector at exactly 40 yards (underthrow).
 */
export function solvePassTrajectory(
  start: Vec2,
  receiverPos: Vec2,
  receiverVel: Vec2,
  charge: number,
  bounds: { x: number; z: number },
  yardMeters: number = YARDS_TO_WORLD,
): PassTrajectorySolution {
  const vx = receiverVel.x * PASS_CHARGE.leadScale;
  const vz = receiverVel.z * PASS_CHARGE.leadScale;
  const solveForCharge = (c: number) => {
    let dist = Math.hypot(receiverPos.x - start.x, receiverPos.z - start.z);
    let duration = passFlightTime(dist, c);
    let tx = receiverPos.x + vx * duration;
    let tz = receiverPos.z + vz * duration;
    for (let i = 0; i < PASS_CHARGE.leadIterations; i++) {
      dist = Math.hypot(tx - start.x, tz - start.z);
      duration = passFlightTime(dist, c);
      tx = receiverPos.x + vx * duration;
      tz = receiverPos.z + vz * duration;
    }
    tx = Math.max(-bounds.x, Math.min(bounds.x, tx));
    tz = Math.max(-bounds.z, Math.min(bounds.z, tz));
    return { tx, tz, dist: Math.hypot(tx - start.x, tz - start.z) };
  };

  let effectiveCharge = clamp01(charge);
  let forcedLob = false;
  let solved = solveForCharge(effectiveCharge);

  // Rule 1: Bullet pass (> 15 yards) forcibly converts into a standard Lob!
  const bulletLimitMeters = PASS_RANGE_LIMITS.bulletMaxYards * yardMeters;
  if (effectiveCharge >= 0.5 && solved.dist > bulletLimitMeters + 1e-6) {
    forcedLob = true;
    effectiveCharge = 0;
    solved = solveForCharge(effectiveCharge);
  }

  // Rule 2: Hard 40-yard max horizontal flight distance (clip landing spot along throw vector -> underthrow)
  let { tx, tz } = solved;
  let finalDist = solved.dist;
  let underthrown = false;
  const maxLobMeters = PASS_RANGE_LIMITS.lobMaxYards * yardMeters;
  if (finalDist > maxLobMeters + 1e-6) {
    underthrown = true;
    const scale = maxLobMeters / finalDist;
    tx = start.x + (tx - start.x) * scale;
    tz = start.z + (tz - start.z) * scale;
    tx = Math.max(-bounds.x, Math.min(bounds.x, tx));
    tz = Math.max(-bounds.z, Math.min(bounds.z, tz));
    finalDist = Math.hypot(tx - start.x, tz - start.z);
  }

  const duration = passFlightTime(finalDist, effectiveCharge);
  const high = effectiveCharge < 0.5;
  const arcScale = Math.min(lerp(PASS_CHARGE.lobArc, PASS_CHARGE.bulletArc, effectiveCharge), 64 / (9.8 * duration * duration));
  const arcHeight = 9.8 * arcScale * duration * duration / 8;

  return {
    target: { x: tx, z: tz },
    duration,
    high,
    arcHeight,
    charge: effectiveCharge,
    drag: lerp(.22, 4.5, effectiveCharge),
    gravityScale: arcScale,
    forcedLob,
    underthrown,
    throwDistYards: finalDist / Math.max(0.1, yardMeters),
  };
}

/**
 * Receiver pass-window openness score in [0, 1] (FF 0.3.5 pass_icon_layer >= 0.6 = open green!).
 * Combines nearest defender separation, throwing-lane clearance, route-break lookback bonus, and distance.
 */
export function computeReceiverOpenness(
  qbPos: Vec2,
  receiverPos: Vec2,
  defenders: readonly { position: Vec2; velocity: Vec2 }[],
  lookbackBonus = false,
): number {
  let minSep = 12;
  let laneClearance = 12;
  const dx = receiverPos.x - qbPos.x;
  const dz = receiverPos.z - qbPos.z;
  const distSq = dx * dx + dz * dz;
  const dist = Math.sqrt(distSq);

  for (let i = 0; i < defenders.length; i++) {
    const d = defenders[i].position;
    const sep = Math.hypot(d.x - receiverPos.x, d.z - receiverPos.z);
    if (sep < minSep) minSep = sep;
    if (distSq > 1.0) {
      const t = Math.max(0.15, Math.min(0.95, ((d.x - qbPos.x) * dx + (d.z - qbPos.z) * dz) / distSq));
      const px = qbPos.x + dx * t;
      const pz = qbPos.z + dz * t;
      const gap = Math.hypot(d.x - px, d.z - pz);
      if (gap < laneClearance) laneClearance = gap;
    }
  }

  const sepScore = clamp01((minSep - 0.85) / 3.4);
  const laneScore = clamp01((laneClearance - 0.6) / 2.6);
  const distPenalty = clamp01((dist - 24) / 22) * 0.25;
  const bonus = lookbackBonus ? 0.14 : 0;
  return clamp01(sepScore * 0.68 + laneScore * 0.32 + bonus - distPenalty);
}

/**
 * Ported verbatim from FF scripts/flag_contact.gd:
 * Swept segment-to-point check in the horizontal waist plane for reliable flag pulls at sprint speed.
 */
export function sweptFlagContact(
  relative: Vec2,
  velocity: Vec2,
  radius: number,
  frameSeconds: number,
  predictionSeconds = 0.08,
): boolean {
  const clampLen = (x: number, z: number, maxLen: number): [number, number] => {
    const len = Math.hypot(x, z);
    if (len <= maxLen || len < 1e-6) return [x, z];
    return [(x / len) * maxLen, (z / len) * maxLen];
  };
  const dtBack = Math.min(frameSeconds, 0.05);
  const dtFwd = Math.max(0, Math.min(0.12, predictionSeconds));
  const [bxOff, bzOff] = clampLen(velocity.x * dtBack, velocity.z * dtBack, 0.35);
  const [axOff, azOff] = clampLen(velocity.x * dtFwd, velocity.z * dtFwd, 0.35);
  const bx = relative.x - bxOff;
  const bz = relative.z - bzOff;
  const ax = relative.x + axOff;
  const az = relative.z + azOff;

  const abx = ax - bx;
  const abz = az - bz;
  const abLenSq = abx * abx + abz * abz;
  const t = abLenSq > 1e-6 ? Math.max(0, Math.min(1, -(bx * abx + bz * abz) / abLenSq)) : 0;
  const cx = bx + abx * t;
  const cz = bz + abz * t;
  return cx * cx + cz * cz <= radius * radius;
}


/** Exact scripts/football.gd quadratic Bezier with exponential horizontal progress.
 * Coordinates AND velocity share the same curve; apex above chord = g*scale*T²/8. */
export function sampleGodotPass(from:{x:number;y:number;z:number},to:{x:number;y:number;z:number},duration:number,elapsed:number,drag:number,gravityScale:number){
 const T=Math.max(.05,duration),t=Math.max(0,Math.min(T,elapsed));
 const decay=Math.exp(-drag*t),span=-Math.expm1(-drag*T);
 const u=drag>.0001?-Math.expm1(-drag*t)/span:t/T;
 const rate=drag>.0001?drag*decay/span:1/T,g=9.8*gravityScale;
 return {position:{x:from.x+(to.x-from.x)*u,y:from.y+(to.y-from.y)*u+g*T*T*.5*u*(1-u),z:from.z+(to.z-from.z)*u},
 velocity:{x:(to.x-from.x)*rate,y:((to.y-from.y)+g*T*T*.5*(1-2*u))*rate,z:(to.z-from.z)*rate},progress:u};
}
export function chooseQbPass(distance:number,charge:number,relativeAngle:number,variant:number=0){
 if(charge<.5||distance>40)return variant<.5?'lob_pass':'lob_pass_2';
 if(distance<=10)return 'quick_pass';
 if(Math.abs(relativeAngle)>Math.PI/4)return relativeAngle>0?'pass_left':'pass_right';
 return 'pass';
}
