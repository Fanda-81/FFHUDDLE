import type { Team, Vec2 } from '../contracts';

export const COLLISION_CONFIG = {
  capsuleRadius: 0.42,
  minCenterDist: 0.84,
  iterations: 2,
  /** Slightly trimmed carrier brush radius ONLY during peak frames of an active evasion skill. */
  evadeBrushRadius: 0.31,
  evadePeakStartSec: 0.06,
  evadePeakEndSec: 0.28,
  /** Normal-velocity attenuation against a blocking defender (within 65% ~ 85%). */
  carrierNormalDamp: 0.76,
  /** Brief tactile body-check hesitation (seconds) when running squarely into a defender. */
  bodyCheckSeconds: 0.065,
  /** Carrier speed ratio threshold below which defender collision marks lane as blocked (< 50%). */
  blockedSpeedRatio: 0.50,
  /** Forward cone distance (meters) checked for defender lane seal. */
  blockedConeDist: 1.50,
  /** Forward cone cosine threshold (~44 deg half-angle) so side defenders never falsely trigger blocked-lane. */
  blockedConeMinDot: 0.72,
  /** Shortened auto-pull contact window (<= 0.12s) when carrier is blocked by defenders. */
  blockedPullWindowSec: 0.10,
  /** High flag-pull accuracy (95% ~ 98%) when carrier is blocked in a dead lane. */
  blockedPullAccuracy: 0.965,
} as const;

export interface CollisionActor {
  team: Team;
  position: Vec2;
  velocity: Vec2;
  yaw: number;
  speed: number;
  duck?: boolean;
  evadeStartTime?: number;
  evadeUntil?: number;
  isBlockedByDefenders?: boolean;
  bodyCheckTimer?: number;
}

export interface CollisionSolveContext {
  ownerIndex: number | null;
  possessionTeam: Team;
  attackDirection: number;
  normalCarrierSpeed: number;
  halfWidth: number;
  halfLength: number;
  dt: number;
  totalTime: number;
  /** Skip same-team push during active QB-RB handoff mesh so RB cleanly receives the ball. */
  skipSameTeam?: boolean;
  /** True while RB is in post-handoff launch burst (don't falsely mark open mesh gap as blocked). */
  carrierInBurst?: boolean;
}

export interface CollisionSolveResult {
  isBlockedByDefenders: boolean;
  collidedWithDefender: boolean;
  collidedDefenderIndex: number;
  blockedFrontX: number;
  blockedFrontZ: number;
}

export function createCollisionResult(): CollisionSolveResult {
  return {
    isBlockedByDefenders: false,
    collidedWithDefender: false,
    collidedDefenderIndex: -1,
    blockedFrontX: 0,
    blockedFrontZ: 0,
  };
}

function clampVal(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Lightweight 2-iteration horizontal soft-capsule collision & blocked-lane solver.
 * Zero per-frame allocations (mutates `out` in place when supplied).
 */
export function solvePlayerCollisions(
  players: readonly CollisionActor[],
  ctx: CollisionSolveContext,
  out: CollisionSolveResult = createCollisionResult(),
): CollisionSolveResult {
  const n = players.length;
  const maxX = ctx.halfWidth - 0.35;
  const maxZ = ctx.halfLength - 0.45;
  const ownerIdx = ctx.ownerIndex;

  out.isBlockedByDefenders = false;
  out.collidedWithDefender = false;
  out.collidedDefenderIndex = -1;
  out.blockedFrontX = 0;
  out.blockedFrontZ = 0;

  for (let i = 0; i < n; i++) {
    const p = players[i];
    p.isBlockedByDefenders = false;
    if (p.bodyCheckTimer && p.bodyCheckTimer > 0) {
      p.bodyCheckTimer = Math.max(0, p.bodyCheckTimer - ctx.dt);
    }
  }

  let carrierInEvadePeak = false;
  if (ownerIdx !== null && ownerIdx >= 0 && ownerIdx < n) {
    const c = players[ownerIdx];
    const evadeElapsed = ctx.totalTime - (c.evadeStartTime ?? -99);
    carrierInEvadePeak =
      !c.duck &&
      (c.evadeUntil ?? 0) > ctx.totalTime &&
      evadeElapsed >= COLLISION_CONFIG.evadePeakStartSec &&
      evadeElapsed <= COLLISION_CONFIG.evadePeakEndSec;
  }

  for (let iter = 0; iter < COLLISION_CONFIG.iterations; iter++) {
    for (let i = 0; i < n; i++) {
      const a = players[i];
      for (let j = i + 1; j < n; j++) {
        const b = players[j];
        let dx = b.position.x - a.position.x;
        let dz = b.position.z - a.position.z;
        let dist = Math.hypot(dx, dz);

        const isCarrierDefenderPair =
          ownerIdx !== null &&
          ((i === ownerIdx && b.team !== a.team) || (j === ownerIdx && a.team !== b.team));

        const isBrushBypass = carrierInEvadePeak || Boolean(ctx.carrierInBurst);
        const minDist =
          isCarrierDefenderPair && isBrushBypass
            ? COLLISION_CONFIG.evadeBrushRadius + COLLISION_CONFIG.capsuleRadius
            : COLLISION_CONFIG.minCenterDist;

        if (dist >= minDist) continue;

        if (dist < 1e-4) {
          dx = (i + j) % 2 === 0 ? 1 : -1;
          dz = 0;
          dist = 1;
        }
        const nx = dx / dist;
        const nz = dz / dist;
        const overlap = minDist - dist;

        if (a.team === b.team) {
          if (ctx.skipSameTeam) continue;
          // Same-team gentle soft separation + subtle tangential slide so teammates never stack
          const push = overlap * 0.45;
          a.position.x = clampVal(a.position.x - nx * push, -maxX, maxX);
          a.position.z = clampVal(a.position.z - nz * push, -maxZ, maxZ);
          b.position.x = clampVal(b.position.x + nx * push, -maxX, maxX);
          b.position.z = clampVal(b.position.z + nz * push, -maxZ, maxZ);
          continue;
        }

        if (isCarrierDefenderPair) {
          const carrierIsA = i === ownerIdx;
          const carrier = carrierIsA ? a : b;
          const defender = carrierIsA ? b : a;
          const defIdx = carrierIsA ? j : i;
          // Normal pointing from carrier -> defender
          const c2dX = carrierIsA ? nx : -nx;
          const c2dZ = carrierIsA ? nz : -nz;

          // Zero ghost-through: solid positional separation (carrier absorbs 68%, defender braces 32%)
          const carrierPush = overlap * 0.68;
          const defenderPush = overlap * 0.32;
          carrier.position.x = clampVal(carrier.position.x - c2dX * carrierPush, -maxX, maxX);
          carrier.position.z = clampVal(carrier.position.z - c2dZ * carrierPush, -maxZ, maxZ);
          defender.position.x = clampVal(defender.position.x + c2dX * defenderPush, -maxX, maxX);
          defender.position.z = clampVal(defender.position.z + c2dZ * defenderPush, -maxZ, maxZ);

          // Attenuate carrier velocity component driving into defender by 76% (within 65% ~ 85%)
          const vn = carrier.velocity.x * c2dX + carrier.velocity.z * c2dZ;
          if (vn > 0.05) {
            const damp = isBrushBypass ? 0.22 : COLLISION_CONFIG.carrierNormalDamp;
            carrier.velocity.x -= c2dX * vn * damp;
            carrier.velocity.z -= c2dZ * vn * damp;

            // Subtle tangential shoulder rub deflection
            const tx = -c2dZ;
            const tz = c2dX;
            const vt = carrier.velocity.x * tx + carrier.velocity.z * tz;
            const sideSign = Math.abs(vt) > 0.08 ? (vt >= 0 ? 1 : -1) : (carrier.position.x >= defender.position.x ? 1 : -1);
            const shoulderKick = isBrushBypass ? 0.55 : 0.24;
            carrier.velocity.x += tx * sideSign * vn * shoulderKick * 0.35;
            carrier.velocity.z += tz * sideSign * vn * shoulderKick * 0.35;
            carrier.speed = Math.hypot(carrier.velocity.x, carrier.velocity.z);

            if (!isBrushBypass) {
              carrier.bodyCheckTimer = Math.max(carrier.bodyCheckTimer ?? 0, COLLISION_CONFIG.bodyCheckSeconds);
              out.collidedWithDefender = true;
              out.collidedDefenderIndex = defIdx;
              out.blockedFrontX = c2dX;
              out.blockedFrontZ = c2dZ;
            }
          } else if (!isBrushBypass && overlap > 0.04) {
            out.collidedWithDefender = true;
            out.collidedDefenderIndex = defIdx;
            out.blockedFrontX = c2dX;
            out.blockedFrontZ = c2dZ;
          }
          continue;
        }

        // Non-carrier opposing pair (e.g., rusher slipping past Center at LOS or WR vs DB):
        // Slip laterally in X so rushers NEVER get body-blocked backward at the line of scrimmage!
        const latSign = Math.abs(nx) > 0.05 ? Math.sign(nx) : (i % 2 === 0 ? 1 : -1);
        const latPush = overlap * 0.42;
        a.position.x = clampVal(a.position.x - latSign * latPush, -maxX, maxX);
        b.position.x = clampVal(b.position.x + latSign * latPush, -maxX, maxX);
      }
    }
  }

  // Evaluate `isBlockedByDefenders` for active ball carrier:
  // (1) Speed dropped < 50% due to defender body collision, OR
  // (2) Opposing defender seals forward 1.5m cone in front of carrier.
  if (ownerIdx !== null && ownerIdx >= 0 && ownerIdx < n) {
    const carrier = players[ownerIdx];
    const normalSpeed = Math.max(1.0, ctx.normalCarrierSpeed);
    const speedBlocked = out.collidedWithDefender && carrier.speed < normalSpeed * COLLISION_CONFIG.blockedSpeedRatio;

    let fwdX = carrier.speed > 0.35 ? carrier.velocity.x / carrier.speed : Math.sin(carrier.yaw);
    let fwdZ = carrier.speed > 0.35 ? carrier.velocity.z / carrier.speed : Math.cos(carrier.yaw);
    const fLen = Math.hypot(fwdX, fwdZ);
    if (fLen < 1e-3) {
      fwdX = 0;
      fwdZ = ctx.attackDirection;
    } else {
      fwdX /= fLen;
      fwdZ /= fLen;
    }

    let coneBlocked = false;
    let nearestConeDist = Infinity;
    let coneDefenderCount = 0;
    const carrierEvading = !carrier.duck && (carrier.evadeUntil ?? 0) > ctx.totalTime;
    for (let k = 0; k < n; k++) {
      if (k === ownerIdx) continue;
      const def = players[k];
      if (def.team === carrier.team) continue;
      const dx = def.position.x - carrier.position.x;
      const dz = def.position.z - carrier.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist <= COLLISION_CONFIG.blockedConeDist && dist > 1e-4) {
        const dot = (dx * fwdX + dz * fwdZ) / dist;
        if (dot >= COLLISION_CONFIG.blockedConeMinDot) {
          coneDefenderCount++;
          const headOnSeal = dist <= 1.22 && dot >= 0.84;
          if ((headOnSeal || coneDefenderCount >= 2) && dist < nearestConeDist) {
            nearestConeDist = dist;
            coneBlocked = true;
            if (!out.collidedWithDefender) {
              out.collidedDefenderIndex = k;
              out.blockedFrontX = dx / dist;
              out.blockedFrontZ = dz / dist;
            }
          }
        }
      }
    }

    const blocked = !carrierInEvadePeak && !carrierEvading && !ctx.carrierInBurst && (speedBlocked || coneBlocked);
    carrier.isBlockedByDefenders = blocked;
    out.isBlockedByDefenders = blocked;
  }

  return out;
}
