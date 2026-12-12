/**
 * Generic Zero-GC Open-Space Ball-Carrier Steering Engine
 *
 * Serves BOTH:
 * - Run-play ball carriers (Inside Zone Draw / Jet Sweep / Outside Stretch)
 * - Post-catch YAC receivers (all pass completions in Auto-Play, AI Opponent, Live Studio, and un-steered fallback)
 *
 * Performance guarantee:
 * - All vector math reuses pre-allocated `THREE.Vector3` scratch objects — ZERO `new Vector3()` allocations per frame!
 *
 * Algorithm:
 * - Evaluates 11 candidate headings across [-75°, +75°] (auto-expanding to ±90° when >=2 defenders congest front 3.5m).
 * - Scores every corridor on:
 *     1. forwardScore (downfield progress motivation; never retreats toward own endzone)
 *     2. openSpaceScore (high-weight inverse-square avoidance + 8m corridor & 0.42s intercept-risk clearance)
 *     3. sidelinePenalty (smooth inward correction within 1.8m of left/right sidelines)
 *     4. headingContinuity (anti-jitter momentum bias + exponential angular smoothing)
 * - Emits crisp `shouldHardCut` + `cutSide` whenever a sharp (>=35°) open-lane break occurs with a defender < 3.0m ahead.
 */

import { Vector3 } from 'three';

export interface CarrierKinematicSample {
  x: number;
  z: number;
  vx: number;
  vz: number;
}

export interface OpenSpaceSteeringInput {
  carrier: CarrierKinematicSample;
  defenders: readonly CarrierKinematicSample[];
  /** +1 when attacking toward +Z endzone, -1 when attacking toward -Z endzone. */
  attackDirection: 1 | -1;
  halfWidth: number;
  dt: number;
  /** Optional strong-side bias (-1 left, 0 neutral, +1 right) used during initial sweep launch. */
  preferredSideBias?: number;
}

export interface OpenSpaceSteeringOutput {
  dirX: number;
  dirZ: number;
  bestAngleDeg: number;
  angleDeltaDeg: number;
  shouldHardCut: boolean;
  cutSide: 'left' | 'right';
  inOpenField: boolean;
  nearestThreatDist: number;
  expandedTo90: boolean;
}

export const OPEN_SPACE_STEERING_CONFIG = {
  baseAnglesDeg: [-75, -60, -45, -30, -15, 0, 15, 30, 45, 60, 75] as readonly number[],
  expandedAnglesDeg: [-90, -75, -60, -45, -30, -15, 0, 15, 30, 45, 60, 75, 90] as readonly number[],
  congestionRadius: 3.5,
  corridorLength: 8.0,
  defenderLeadSeconds: 0.36,
  sidelineMargin: 1.8,
  forwardWeight: 2.65,
  openSpaceWeight: 3.25,
  interceptPenaltyWeight: 1.75,
  sidelinePenaltyWeight: 3.4,
  continuityWeight: 0.45,
  hardCutAngleDeg: 35,
  hardCutThreatRadius: 3.0,
  openFieldClearRadius: 5.5,
  smoothTurnRate: 11.0,
} as const;

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export class OpenSpaceCarrierSteering {
  // Pre-allocated THREE.Vector3 scratch pool (ZERO heap allocations inside steer()!)
  private readonly prevDir = new Vector3(0, 0, 1);
  private readonly smoothedDir = new Vector3(0, 0, 1);
  private readonly candDir = new Vector3();
  private readonly bestDir = new Vector3(0, 0, 1);
  private readonly defPos = new Vector3();
  private readonly defFuture = new Vector3();
  private readonly rel = new Vector3();
  private readonly closest = new Vector3();
  private hasHeading = false;

  reset(attackDirection: 1 | -1 = 1): void {
    this.prevDir.set(0, 0, attackDirection);
    this.smoothedDir.set(0, 0, attackDirection);
    this.bestDir.set(0, 0, attackDirection);
    this.hasHeading = false;
  }

  /**
   * Computes optimal open-space carrier steering direction directly into `out` (zero allocations).
   */
  steer(input: OpenSpaceSteeringInput, out: OpenSpaceSteeringOutput): OpenSpaceSteeringOutput {
    const { carrier, defenders, attackDirection, halfWidth, dt } = input;
    const cfg = OPEN_SPACE_STEERING_CONFIG;
    const bias = input.preferredSideBias ?? 0;

    if (!this.hasHeading) {
      const spd = Math.hypot(carrier.vx, carrier.vz);
      if (spd > 0.6 && carrier.vz * attackDirection >= -0.2 * spd) {
        this.prevDir.set(carrier.vx / spd, 0, carrier.vz / spd);
      } else {
        this.prevDir.set(0, 0, attackDirection);
      }
      this.smoothedDir.copy(this.prevDir);
      this.hasHeading = true;
    }

    // 1. Inspect frontal defenders: detect congestion (expand to ±90°) & open-field breakaway!
    let frontalCrowded = 0;
    let nearestThreatDist = Infinity;
    let nearestAheadThreatDist = Infinity;
    for (let i = 0; i < defenders.length; i++) {
      const d = defenders[i];
      const rx = d.x - carrier.x;
      const rz = d.z - carrier.z;
      const dist = Math.hypot(rx, rz);
      if (dist < nearestThreatDist) nearestThreatDist = dist;
      const fwdDot = dist > 1e-4 ? (rz * attackDirection) / dist : 1;
      if (dist <= cfg.congestionRadius && fwdDot > 0.25) {
        frontalCrowded++;
      }
      if (fwdDot > 0.15 && dist < nearestAheadThreatDist) {
        nearestAheadThreatDist = dist;
      }
    }

    const expandedTo90 = frontalCrowded >= 2 || nearestAheadThreatDist < 2.2;
    const angles = expandedTo90 ? cfg.expandedAnglesDeg : cfg.baseAnglesDeg;
    const inOpenField = nearestAheadThreatDist >= cfg.openFieldClearRadius;

    // 2. Score each candidate direction across the open-space potential field
    let bestScore = -Infinity;
    let bestAngleDeg = 0;

    for (let aIdx = 0; aIdx < angles.length; aIdx++) {
      const deg = angles[aIdx];
      const rad = deg * DEG2RAD;
      // Angle 0° = straight toward attacking endzone (0, 0, attackDirection); +deg = +X right, -deg = -X left
      const dirX = Math.sin(rad);
      const dirZ = Math.cos(rad) * attackDirection;
      this.candDir.set(dirX, 0, dirZ);

      // (a) Forward progress score (keeps downfield momentum, never reverses toward own goal)
      const forwardScore = Math.cos(rad) * cfg.forwardWeight;

      // (b) Open-space & defender avoidance score over 8m corridor + 0.42s predicted intercept
      let hazardPenalty = 0;
      let minCorridorClearance: number = cfg.corridorLength;

      for (let j = 0; j < defenders.length; j++) {
        const def = defenders[j];
        this.defPos.set(def.x, 0, def.z);
        this.defFuture.set(
          def.x + def.vx * cfg.defenderLeadSeconds,
          0,
          def.z + def.vz * cfg.defenderLeadSeconds,
        );

        // Current defender position vs 8m candidate corridor ray
        this.rel.set(this.defPos.x - carrier.x, 0, this.defPos.z - carrier.z);
        const proj = this.rel.x * dirX + this.rel.z * dirZ;
        if (proj > -0.6 && proj <= cfg.corridorLength + 1.5) {
          const clampedProj = Math.max(0, Math.min(cfg.corridorLength, proj));
          this.closest.set(carrier.x + dirX * clampedProj, 0, carrier.z + dirZ * clampedProj);
          const dx = this.defPos.x - this.closest.x;
          const dz = this.defPos.z - this.closest.z;
          const distSq = dx * dx + dz * dz;
          const dist = Math.sqrt(distSq);
          if (dist < minCorridorClearance) minCorridorClearance = dist;

          // Strong inverse-square repulsion weighted higher when defender is close ahead
          const depthDecay = 1 - Math.min(0.65, Math.max(0, proj) / (cfg.corridorLength * 1.4));
          hazardPenalty += (cfg.openSpaceWeight * depthDecay) / (distSq + 0.45);
        }

        // Predicted intercept risk (0.42s future defender position vs 3.5m future carrier point)
        const futureCarryX = carrier.x + dirX * 2.8;
        const futureCarryZ = carrier.z + dirZ * 2.8;
        const idx = this.defFuture.x - futureCarryX;
        const idz = this.defFuture.z - futureCarryZ;
        const interDistSq = idx * idx + idz * idz;
        if (interDistSq < 18) {
          hazardPenalty += cfg.interceptPenaltyWeight / (interDistSq + 0.55);
        }
      }

      // Bonus for wide-open highway corridors (> 4.5m clear)
      const clearLaneBonus = Math.min(minCorridorClearance, 5.5) * 0.42;

      // (c) Sideline containment protection (smooth inward push when projected path enters < 1.8m margin)
      const lookX = carrier.x + dirX * 3.4;
      const edgeDist = halfWidth - Math.abs(lookX);
      let sidelinePenalty = 0;
      if (edgeDist < cfg.sidelineMargin) {
        const excess = (cfg.sidelineMargin - edgeDist) / cfg.sidelineMargin;
        sidelinePenalty = excess * excess * cfg.sidelinePenaltyWeight;
        if (edgeDist < 0.25) sidelinePenalty += 4.5;
      }

      // (d) Heading continuity (prevents left-right oscillation)
      const continuity = (dirX * this.prevDir.x + dirZ * this.prevDir.z) * cfg.continuityWeight;

      // (e) Optional launch sweep bias (only gently nudges toward called outside edge when open)
      const sideBonus = bias !== 0 ? Math.sign(bias) * dirX * Math.abs(bias) * 0.55 : 0;

      // Open-field breakaway bonus: once clear of all defenders, straighten smoothly toward endzone!
      const breakawayStraight = inOpenField ? Math.cos(rad) * 1.15 : 0;

      const totalScore =
        forwardScore + clearLaneBonus + continuity + sideBonus + breakawayStraight - hazardPenalty - sidelinePenalty;

      if (totalScore > bestScore) {
        bestScore = totalScore;
        bestAngleDeg = deg;
        this.bestDir.copy(this.candDir);
      }
    }

    // 3. Measure sharp-cut trigger before smoothing
    const dotPrev = Math.max(-1, Math.min(1, this.bestDir.x * this.prevDir.x + this.bestDir.z * this.prevDir.z));
    const angleDeltaDeg = Math.acos(dotPrev) * RAD2DEG;
    const crossY = this.prevDir.x * this.bestDir.z - this.prevDir.z * this.bestDir.x;
    const cutSide: 'left' | 'right' = crossY >= 0 ? 'left' : 'right';
    const shouldHardCut = !inOpenField && angleDeltaDeg >= cfg.hardCutAngleDeg && nearestAheadThreatDist <= cfg.hardCutThreatRadius;

    // 4. Exponential angular smoothing (snappier on hard cuts, silky on cruise)
    const safeDt = Math.max(0.001, Math.min(0.05, dt));
    const turnRate = shouldHardCut ? cfg.smoothTurnRate * 1.9 : cfg.smoothTurnRate;
    const blend = 1 - Math.exp(-safeDt * turnRate);
    this.smoothedDir.lerp(this.bestDir, blend);
    if (this.smoothedDir.lengthSq() < 1e-6) {
      this.smoothedDir.copy(this.bestDir);
    } else {
      this.smoothedDir.normalize();
    }
    this.prevDir.copy(this.smoothedDir);

    out.dirX = this.smoothedDir.x;
    out.dirZ = this.smoothedDir.z;
    out.bestAngleDeg = bestAngleDeg;
    out.angleDeltaDeg = angleDeltaDeg;
    out.shouldHardCut = shouldHardCut;
    out.cutSide = cutSide;
    out.inOpenField = inOpenField;
    out.nearestThreatDist = nearestThreatDist;
    out.expandedTo90 = expandedTo90;
    return out;
  }
}

export function createSteeringOutput(): OpenSpaceSteeringOutput {
  return {
    dirX: 0,
    dirZ: 1,
    bestAngleDeg: 0,
    angleDeltaDeg: 0,
    shouldHardCut: false,
    cutSide: 'left',
    inOpenField: false,
    nearestThreatDist: Infinity,
    expandedTo90: false,
  };
}
