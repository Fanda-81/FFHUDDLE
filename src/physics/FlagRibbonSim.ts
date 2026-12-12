/**
 * Ultra-Lightweight 4-Node Verlet/Spring Flag Ribbon System (Polish Step 2)
 *
 * Performance & architecture guarantees:
 * - Each flag ribbon is 4 vertical quads = 8 triangles (well within <= 32 tris/flag budget).
 * - All 20 flags (10 players × L/R) batch into a SINGLE Mesh & BufferGeometry = 1 Draw Call, 160 triangles total!
 * - Zero `new THREE.Vector3()` allocations inside any per-frame `update()` / `rebuildGeometry()` loop.
 * - Supports all 4 lifecycle states: ATTACHED -> BEING_PULLED (0.12s) -> FALLING (flutter) -> GROUNDED (flat on turf).
 * - High-contrast team flag colors auto-checked against jersey & pants colors.
 * - Deterministic snapshot/replay hook for HighlightRecorder & HQ ImpactReplayDirector.
 */

import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Mesh,
  MeshStandardMaterial,
  Vector3,
} from 'three';

export type FlagSide = 'left' | 'right';
export type FlagRibbonState = 'ATTACHED' | 'BEING_PULLED' | 'FALLING' | 'GROUNDED';

export const FLAG_NODE_COUNT = 4;
export const FLAG_SEGMENT_COUNT = 3; // 4 nodes -> 3 physics segments
export const FLAG_SUBDIVISIONS = 4;  // 4 visual quads = 8 triangles per flag
export const FLAG_VERTS_PER_RIBBON = (FLAG_SUBDIVISIONS + 1) * 2; // 10 verts
export const FLAG_TRIS_PER_RIBBON = FLAG_SUBDIVISIONS * 2;        // 8 tris (<= 32 budget)
export const FLAG_INDICES_PER_RIBBON = FLAG_TRIS_PER_RIBBON * 3;  // 24 indices
export const FLAG_SEGMENT_LENGTH = 0.134; // 3 * 0.134 = 0.402m (~40cm realistic flag)
export const FLAG_WIDTH = 0.070;          // 7.0cm wide matte nylon ribbon (crisp from high broadcast cam!)
export const FLAG_PULL_DURATION = 0.12;   // Stage A: 0.12s velcro yank tension
export const FLAG_TURF_Y = 0.016;         // Ground contact height (above turf, zero Z-fight)
export const FLAG_FALL_GRAVITY = 3.7;     // Stage B: lightweight nylon gravity (3.2 ~ 4.2 m/s²)

/** Per-actor pose inputs passed into FlagRibbonSystem each frame (reused caller structs, zero GC). */
export interface FlagActorKinematics {
  visible: boolean;
  socketL: Vector3;
  socketR: Vector3;
  hips: Vector3;
  leftUpLeg: Vector3;
  leftLeg: Vector3;
  rightUpLeg: Vector3;
  rightLeg: Vector3;
  velocity: Vector3;
  facingYaw: number;
  rightHand?: Vector3;
}

export interface PulledFlagSnapshot {
  active: boolean;
  actorId: number;
  side: FlagSide;
  state: FlagRibbonState;
  colorHex: number;
  /** 4 world control points packed as 12 floats: [x0,y0,z0, x1,y1,z1, x2,y2,z2, x3,y3,z3]. */
  points: Float32Array;
}

// ---------------------------------------------------------------------------
// Module-level pre-allocated scratch vectors (ZERO GC in per-frame updates!)
// ---------------------------------------------------------------------------
const _v0 = new Vector3();
const _v1 = new Vector3();
const _v2 = new Vector3();
const _dir = new Vector3();
const _side = new Vector3();
const _norm = new Vector3();
const _refNormal = new Vector3();
const _line = new Vector3();
const _nearest = new Vector3();
const _up = new Vector3(0, 1, 0);
const _spine0 = new Vector3();
const _spine1 = new Vector3();
const _spine2 = new Vector3();
const _spine3 = new Vector3();
const _spine4 = new Vector3();
const _spinePts = [_spine0, _spine1, _spine2, _spine3, _spine4] as const;
const _colorScratchA = new Color();
const _colorScratchB = new Color();
const _colorScratchC = new Color();

// ---------------------------------------------------------------------------
// High-contrast flag color picker (offense: neon yellow/blaze orange, defense: bright cyan/white)
// Avoids clashing with BOTH uniform colors AND green stadium turf!
// ---------------------------------------------------------------------------
const OFFENSE_FLAG_PALETTE = [0xfacc15, 0xff5e1a, 0xff2e93, 0xfbbf24] as const;
const DEFENSE_FLAG_PALETTE = [0x22d3ee, 0xf8fafc, 0x38bdf8, 0xc084fc] as const;
const TURF_GREEN_HEX = 0x5c9445;

function colorContrastDistance(hexA: number, hexB: string | number): number {
  _colorScratchA.setHex(hexA);
  if (typeof hexB === 'string') _colorScratchB.set(hexB);
  else _colorScratchB.setHex(hexB);
  const dr = _colorScratchA.r - _colorScratchB.r;
  const dg = _colorScratchA.g - _colorScratchB.g;
  const db = _colorScratchA.b - _colorScratchB.b;
  const lumA = 0.299 * _colorScratchA.r + 0.587 * _colorScratchA.g + 0.114 * _colorScratchA.b;
  const lumB = 0.299 * _colorScratchB.r + 0.587 * _colorScratchB.g + 0.114 * _colorScratchB.b;
  return Math.hypot(dr * 1.15, dg * 1.35, db * 0.9) + Math.abs(lumA - lumB) * 0.55;
}

/**
 * Picks a vibrant high-contrast nylon flag color for offense or defense that stands out
 * clearly on both green grass and against the player's jersey + pants colors.
 */
export function chooseContrastFlagColor(
  side: 'offense' | 'defense',
  jerseyHex = '#ffffff',
  pantsHex = '#111827',
  avoidHex?: number,
): number {
  const palette = side === 'offense' ? OFFENSE_FLAG_PALETTE : DEFENSE_FLAG_PALETTE;
  let bestHex: number = palette[0];
  let bestScore = -1;
  for (let i = 0; i < palette.length; i++) {
    const candidate = palette[i];
    const dJersey = colorContrastDistance(candidate, jerseyHex);
    const dPants = colorContrastDistance(candidate, pantsHex);
    const dTurf = colorContrastDistance(candidate, TURF_GREEN_HEX);
    const dOpp = avoidHex !== undefined ? colorContrastDistance(candidate, avoidHex) : 1.0;
    // Prefer primary neon yellow / bright cyan unless it clashes heavily with pants/jersey
    const priorityBonus = i === 0 ? 0.24 : i === 1 ? 0.12 : 0;
    const score =
      Math.min(dPants * 1.25, dJersey * 0.95) +
      Math.min(0.85, dTurf * 0.55) +
      Math.min(0.6, dOpp * 0.45) +
      priorityBonus;
    if (score > bestScore) {
      bestScore = score;
      bestHex = candidate;
    }
  }
  return bestHex;
}

// ---------------------------------------------------------------------------
// Single 4-Node Flag Ribbon State & Solver (zero allocations inside step!)
// ---------------------------------------------------------------------------
export class FlagRibbon {
  readonly actorId: number;
  readonly side: FlagSide;
  readonly phase: number;

  state: FlagRibbonState = 'ATTACHED';
  visible = true;
  colorHex: number;

  /** 4 world-space control points P0 (root) -> P3 (tip). */
  readonly points: readonly [Vector3, Vector3, Vector3, Vector3];
  /** Previous Verlet positions for P0..P3. */
  readonly prev: readonly [Vector3, Vector3, Vector3, Vector3];

  private initialized = false;
  private pullTimer = 0;
  private pullDefenderId = -1;
  private readonly pullDir = new Vector3(1, 0.25, 0);
  private readonly pullTarget = new Vector3();
  private fallAge = 0;
  private flutterSpin = 0;
  private groundSettleTime = 0;
  private lastOutwardX = 1;
  private lastOutwardZ = 0;

  constructor(actorId: number, side: FlagSide, colorHex = 0xfacc15) {
    this.actorId = actorId;
    this.side = side;
    this.colorHex = colorHex;
    this.phase = actorId * 1.37 + (side === 'left' ? 0 : 2.13);
    this.points = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
    this.prev = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
  }

  get defenderId(): number {
    return this.pullDefenderId;
  }

  /** Resets ribbon seamlessly back onto the player's waist for a new down. */
  resetToAttached(anchor?: Vector3): void {
    this.state = 'ATTACHED';
    this.pullTimer = 0;
    this.pullDefenderId = -1;
    this.fallAge = 0;
    this.flutterSpin = 0;
    this.groundSettleTime = 0;
    if (anchor) {
      for (let i = 0; i < FLAG_NODE_COUNT; i++) {
        this.points[i].set(anchor.x, Math.max(FLAG_TURF_Y, anchor.y - i * FLAG_SEGMENT_LENGTH), anchor.z);
        this.prev[i].copy(this.points[i]);
      }
      this.initialized = true;
    } else {
      this.initialized = false;
    }
  }

  /**
   * Begins Stage A (0.12s velcro pull tension): detaches P0 from the carrier's waist
   * and pulls it cleanly toward the defender's hand / pull vector.
   */
  startPull(defenderHandPos: Vector3, pullDir?: Vector3, defenderId = -1): void {
    if (this.state !== 'ATTACHED') return;
    this.state = 'BEING_PULLED';
    this.pullTimer = FLAG_PULL_DURATION;
    this.pullDefenderId = defenderId;
    this.fallAge = 0;
    this.groundSettleTime = 0;
    this.pullTarget.copy(defenderHandPos);
    if (pullDir && pullDir.lengthSq() > 1e-6) {
      this.pullDir.copy(pullDir).normalize();
    } else {
      this.pullDir.subVectors(defenderHandPos, this.points[0]);
      if (this.pullDir.lengthSq() < 1e-6) {
        this.pullDir.set(this.side === 'left' ? 1 : -1, 0.2, 0.25);
      }
      this.pullDir.normalize();
    }
    // Give root a crisp initial yank impulse
    this.prev[0].copy(this.points[0]).addScaledVector(this.pullDir, -0.025);
  }

  /**
   * Steps ATTACHED 4-node spring/Verlet chain with gravity, opposite-velocity air drag,
   * stadium breeze, fixed segment constraints, and pelvis/thigh cylinder repulsion.
   */
  stepAttached(dt: number, anchor: Vector3, kin: FlagActorKinematics, time: number): void {
    // Store outward hip direction for natural ribbon face orientation
    const ox = anchor.x - kin.hips.x;
    const oz = anchor.z - kin.hips.z;
    const olen = Math.hypot(ox, oz);
    if (olen > 1e-4) {
      this.lastOutwardX = ox / olen;
      this.lastOutwardZ = oz / olen;
    } else {
      const sideSign = this.side === 'left' ? 1 : -1;
      this.lastOutwardX = Math.cos(kin.facingYaw) * sideSign;
      this.lastOutwardZ = -Math.sin(kin.facingYaw) * sideSign;
    }

    if (!this.initialized || this.points[0].distanceToSquared(anchor) > 1.44) {
      for (let i = 0; i < FLAG_NODE_COUNT; i++) {
        this.points[i].set(
          anchor.x + this.lastOutwardX * (i * 0.008),
          Math.max(FLAG_TURF_Y, anchor.y - i * FLAG_SEGMENT_LENGTH),
          anchor.z + this.lastOutwardZ * (i * 0.008),
        );
        this.prev[i].copy(this.points[i]);
      }
      this.initialized = true;
      return;
    }

    const clampedDt = Math.min(Math.max(dt, 0.0001), 0.05);
    const steps = Math.max(1, Math.ceil(clampedDt * 60));
    const h = clampedDt / steps;
    const h2 = h * h;
    const damping = Math.pow(0.91, h * 60);

    // Pre-compute breeze + drag components
    const vx = kin.velocity.x;
    const vz = kin.velocity.z;
    const speed = Math.hypot(vx, vz);

    for (let s = 0; s < steps; s++) {
      this.points[0].copy(anchor);
      this.prev[0].copy(anchor);

      for (let i = 1; i < FLAG_NODE_COUNT; i++) {
        const p = this.points[i];
        const prev = this.prev[i];
        _v0.copy(p);

        // Inertial Verlet integration
        _dir.subVectors(p, prev).multiplyScalar(damping);
        p.add(_dir);

        // Gravity + opposite-velocity drag + subtle organic wind + tiny outward drape
        const dragGain = 0.58 + i * 0.24;
        const breezeWave = Math.sin(time * 2.6 + this.phase + i * 0.65);
        const breezeCross = Math.cos(time * 1.9 + this.phase * 1.3 + i * 0.45);
        // High-speed flutter ripple near the tip
        const tipRipple = i >= 2 ? Math.sin(time * (8.5 + speed * 1.8) + this.phase + i) * Math.min(2.4, speed * 0.45) : 0;

        const ax = -vx * dragGain + breezeWave * 0.65 + this.lastOutwardX * (0.55 + tipRipple * 0.35);
        const ay = -9.8 + Math.min(1.6, speed * 0.22 * i);
        const az = -vz * dragGain + breezeCross * 0.55 + this.lastOutwardZ * (0.55 + tipRipple * 0.35);

        p.x += ax * h2;
        p.y += ay * h2;
        p.z += az * h2;

        prev.copy(_v0);
      }

      // 3 constraint iterations: exact fixed segment length + pelvis/thigh repulsion
      for (let iter = 0; iter < 3; iter++) {
        for (let i = 0; i < FLAG_SEGMENT_COUNT; i++) {
          const a = this.points[i];
          const b = this.points[i + 1];
          _dir.subVectors(b, a);
          let lenSq = _dir.lengthSq();
          if (lenSq < 1e-9) {
            _dir.set(this.lastOutwardX * 0.1, -1, this.lastOutwardZ * 0.1).normalize();
          } else {
            _dir.multiplyScalar(1 / Math.sqrt(lenSq));
          }
          b.copy(a).addScaledVector(_dir, FLAG_SEGMENT_LENGTH);

          // Anti-clipping repulsion against pelvis + left/right thigh capsules
          this.pushOutsideBody(b, a, kin);
          if (b.y < FLAG_TURF_Y) b.y = FLAG_TURF_Y;
        }
      }
    }
  }

  /**
   * Steps Stage A (BEING_PULLED), Stage B (FALLING flutter), and Stage C (GROUNDED flat settle).
   */
  stepDetached(dt: number, defenderHandPos?: Vector3): void {
    if (this.state === 'GROUNDED') return;
    const clampedDt = Math.min(Math.max(dt, 0.0001), 0.05);
    const steps = Math.max(1, Math.ceil(clampedDt * 60));
    const h = clampedDt / steps;
    const h2 = h * h;

    if (this.state === 'BEING_PULLED') {
      this.pullTimer -= clampedDt;
      if (defenderHandPos) {
        this.pullTarget.lerp(defenderHandPos, Math.min(1, clampedDt * 22));
      } else {
        this.pullTarget.addScaledVector(this.pullDir, clampedDt * 3.2);
      }

      const pullDamp = Math.pow(0.88, h * 60);
      for (let s = 0; s < steps; s++) {
        // Pull root cleanly toward defender hand
        this.prev[0].copy(this.points[0]);
        this.points[0].lerp(this.pullTarget, Math.min(1, h * 26));
        if (this.points[0].y < FLAG_TURF_Y + 0.08) this.points[0].y = FLAG_TURF_Y + 0.08;

        for (let i = 1; i < FLAG_NODE_COUNT; i++) {
          const p = this.points[i];
          const prev = this.prev[i];
          _v0.copy(p);
          _dir.subVectors(p, prev).multiplyScalar(pullDamp);
          p.add(_dir);
          p.y -= 6.5 * h2;
          prev.copy(_v0);
        }

        // Fixed segment length (anchored at pulled root P0)
        for (let iter = 0; iter < 3; iter++) {
          for (let i = 0; i < FLAG_SEGMENT_COUNT; i++) {
            const a = this.points[i];
            const b = this.points[i + 1];
            _dir.subVectors(b, a);
            const lenSq = _dir.lengthSq();
            if (lenSq < 1e-9) _dir.set(0, -1, 0);
            else _dir.multiplyScalar(1 / Math.sqrt(lenSq));
            b.copy(a).addScaledVector(_dir, FLAG_SEGMENT_LENGTH);
            if (b.y < FLAG_TURF_Y) b.y = FLAG_TURF_Y;
          }
        }
      }

      // Transition Stage A -> Stage B (release into lightweight nylon flutter fall!)
      if (this.pullTimer <= 0) {
        this.state = 'FALLING';
        this.fallAge = 0;
        const releaseSpeed = 0.018; // ~1.08 m/s outward + gentle pop
        for (let i = 0; i < FLAG_NODE_COUNT; i++) {
          const tipBoost = 1 - i * 0.14;
          this.prev[i].set(
            this.points[i].x - this.pullDir.x * releaseSpeed * tipBoost,
            this.points[i].y - (0.011 + 0.002 * (3 - i)), // slight upward unfurl
            this.points[i].z - this.pullDir.z * releaseSpeed * tipBoost,
          );
        }
      }
      return;
    }

    // Stage B: FALLING — lightweight nylon flutter (low gravity + strong air drag + lateral leaf flutter)
    if (this.state === 'FALLING') {
      const airDamp = Math.pow(0.935, h * 60);
      const turfFriction = Math.pow(0.54, h * 60);
      const maxFallStep = 1.30 * h; // terminal velocity ~1.30 m/s (~1.0s graceful nylon flutter from waist to grass!)

      // Perpendicular horizontal flutter axis
      let perpX = -this.pullDir.z;
      let perpZ = this.pullDir.x;
      const plen = Math.hypot(perpX, perpZ);
      if (plen > 1e-4) {
        perpX /= plen;
        perpZ /= plen;
      } else {
        perpX = 1;
        perpZ = 0;
      }

      for (let s = 0; s < steps; s++) {
        this.fallAge += h;
        this.flutterSpin += h * 6.4;

        for (let i = 0; i < FLAG_NODE_COUNT; i++) {
          const p = this.points[i];
          const prev = this.prev[i];
          _v0.copy(p);

          const nodeFloor = FLAG_TURF_Y + i * 0.0012;
          const onTurf = p.y <= nodeFloor + 0.004;

          _dir.subVectors(p, prev);
          if (onTurf) {
            _dir.x *= turfFriction;
            _dir.z *= turfFriction;
            _dir.y = 0;
          } else {
            _dir.multiplyScalar(airDamp);
            if (_dir.y < -maxFallStep) _dir.y = -maxFallStep;
          }
          p.add(_dir);

          if (!onTurf) {
            // Leaf / nylon ribbon lateral flutter + gentle wave curl
            const sway = Math.sin(this.fallAge * 5.8 + this.phase + i * 0.85) * 2.15;
            const drift = Math.cos(this.fallAge * 3.7 + this.phase * 1.4 + i * 0.55) * 0.95;
            const liftFlutter = Math.sin(this.fallAge * 7.2 + i * 1.2) * 0.45;
            p.x += (perpX * sway + this.pullDir.x * drift) * h2;
            p.z += (perpZ * sway + this.pullDir.z * drift) * h2;
            p.y += (-FLAG_FALL_GRAVITY + liftFlutter) * h2;
          }

          if (p.y < nodeFloor) p.y = nodeFloor;
          prev.copy(_v0);
        }

        // Symmetric distance constraints so free ribbon keeps exact 0.396m length in midair & on turf
        for (let iter = 0; iter < 4; iter++) {
          for (let i = 0; i < FLAG_SEGMENT_COUNT; i++) {
            const a = this.points[i];
            const b = this.points[i + 1];
            _dir.subVectors(b, a);
            const dist = _dir.length();
            if (dist < 1e-6) {
              _dir.set(perpX, 0, perpZ);
              b.copy(a).addScaledVector(_dir, FLAG_SEGMENT_LENGTH);
            } else {
              const diff = (dist - FLAG_SEGMENT_LENGTH) / dist;
              const aFloor = FLAG_TURF_Y + i * 0.0012;
              const bFloor = FLAG_TURF_Y + (i + 1) * 0.0012;
              const wA = a.y <= aFloor + 0.003 ? 0.35 : 0.5;
              const wB = 1 - wA;
              a.addScaledVector(_dir, diff * wA);
              b.addScaledVector(_dir, -diff * wB);
              if (a.y < aFloor) a.y = aFloor;
              if (b.y < bFloor) b.y = bFloor;
            }
          }
        }
      }

      // Check Stage B -> Stage C (GROUNDED) settle condition
      let allGrounded = true;
      let maxMoveSq = 0;
      for (let i = 0; i < FLAG_NODE_COUNT; i++) {
        const nodeFloor = FLAG_TURF_Y + i * 0.0012;
        if (this.points[i].y > nodeFloor + 0.012) {
          allGrounded = false;
          break;
        }
        const mSq = this.points[i].distanceToSquared(this.prev[i]);
        if (mSq > maxMoveSq) maxMoveSq = mSq;
      }
      if (allGrounded && maxMoveSq < (0.08 * h) * (0.08 * h)) {
        this.groundSettleTime += clampedDt;
        if (this.groundSettleTime >= 0.12) {
          this.state = 'GROUNDED';
          for (let i = 0; i < FLAG_NODE_COUNT; i++) {
            this.points[i].y = FLAG_TURF_Y + i * 0.0012;
            this.prev[i].copy(this.points[i]);
          }
        }
      } else {
        this.groundSettleTime = 0;
      }
    }
  }

  /** Directly copies 4 recorded control points (12 floats) during Highlight Replay slow-mo / Hit-Stop. */
  applyReplayPoints(src: Float32Array, offset = 0, state: FlagRibbonState = 'FALLING'): void {
    this.state = state;
    this.initialized = true;
    for (let i = 0; i < FLAG_NODE_COUNT; i++) {
      const o = offset + i * 3;
      this.points[i].set(src[o], src[o + 1], src[o + 2]);
      this.prev[i].copy(this.points[i]);
    }
  }

  /** Writes the 4 world control points into `out` starting at `offset` (12 floats, zero GC). */
  writeControlPoints(out: Float32Array, offset = 0): void {
    for (let i = 0; i < FLAG_NODE_COUNT; i++) {
      const o = offset + i * 3;
      out[o] = this.points[i].x;
      out[o + 1] = this.points[i].y;
      out[o + 2] = this.points[i].z;
    }
  }

  /** Computes 2D/3D repulsion against hips cylinder & both thigh capsules so flags never penetrate legs. */
  private pushOutsideBody(point: Vector3, origin: Vector3, kin: FlagActorKinematics): void {
    // 1. Pelvis / hips horizontal cylinder repulsion (radius 0.155m)
    const dyHips = point.y - kin.hips.y;
    if (dyHips > -0.22 && dyHips < 0.14) {
      const dx = point.x - kin.hips.x;
      const dz = point.z - kin.hips.z;
      const dSq = dx * dx + dz * dz;
      const r = 0.155;
      if (dSq < r * r) {
        const d = Math.sqrt(dSq);
        const nx = d > 1e-5 ? dx / d : this.lastOutwardX;
        const nz = d > 1e-5 ? dz / d : this.lastOutwardZ;
        point.x = kin.hips.x + nx * r;
        point.z = kin.hips.z + nz * r;
        this.reprojectSegment(point, origin);
      }
    }

    // 2. Left & right upper thigh capsules (radius 0.112m)
    this.pushOutsideCapsule(point, origin, kin.leftUpLeg, kin.leftLeg, 0.112);
    this.pushOutsideCapsule(point, origin, kin.rightUpLeg, kin.rightLeg, 0.112);
  }

  private pushOutsideCapsule(point: Vector3, origin: Vector3, a: Vector3, b: Vector3, radius: number): void {
    _line.subVectors(b, a);
    const lenSq = _line.lengthSq();
    const t = lenSq > 1e-8 ? Math.max(0, Math.min(1, _v1.subVectors(point, a).dot(_line) / lenSq)) : 0;
    _nearest.copy(a).addScaledVector(_line, t);
    _v1.subVectors(point, _nearest);
    const dSq = _v1.lengthSq();
    if (dSq < radius * radius) {
      if (dSq < 1e-8) _v1.set(this.lastOutwardX, 0, this.lastOutwardZ);
      else _v1.multiplyScalar(1 / Math.sqrt(dSq));
      point.copy(_nearest).addScaledVector(_v1, radius);
      this.reprojectSegment(point, origin);
    }
  }

  private reprojectSegment(point: Vector3, origin: Vector3): void {
    _v2.subVectors(point, origin);
    const lenSq = _v2.lengthSq();
    if (lenSq > 1e-9) {
      point.copy(origin).addScaledVector(_v2, FLAG_SEGMENT_LENGTH / Math.sqrt(lenSq));
    }
  }

  /**
   * Writes 10 vertices (5 smooth spine rows × 2 edges = 4 quads = 8 triangles) into the
   * shared position, normal, and color Float32Arrays. Zero heap allocations!
   */
  writeRibbonGeometry(
    positions: Float32Array,
    normals: Float32Array,
    colors: Float32Array,
    vertexOffset: number,
  ): void {
    const base = vertexOffset * 3;
    if (!this.visible || !this.initialized) {
      // Collapse degenerate ribbon off-screen cleanly
      for (let v = 0; v < FLAG_VERTS_PER_RIBBON; v++) {
        const o = base + v * 3;
        positions[o] = 0;
        positions[o + 1] = -50;
        positions[o + 2] = 0;
        normals[o] = 0;
        normals[o + 1] = 1;
        normals[o + 2] = 0;
      }
      return;
    }

    // Build 5 smooth spine points along P0 -> P1 -> P2 -> P3 (piecewise linear + midpoint smoothing)
    const p0 = this.points[0];
    const p1 = this.points[1];
    const p2 = this.points[2];
    const p3 = this.points[3];
    _spine0.copy(p0);
    _spine1.lerpVectors(p0, p1, 0.72);
    _spine2.lerpVectors(p1, p2, 0.50);
    _spine3.lerpVectors(p2, p3, 0.35);
    _spine4.copy(p3);

    // Choose reference face normal so ribbon faces cleanly outward on waist, tumbles in air, and lies FLAT on grass!
    if (this.state === 'GROUNDED') {
      _refNormal.copy(_up);
    } else if (this.state === 'FALLING') {
      // Blend toward upward flat normal as the flag approaches the grass
      const avgY = (p0.y + p1.y + p2.y + p3.y) * 0.25;
      const flatBlend = Math.max(0, Math.min(1, 1 - (avgY - FLAG_TURF_Y) / 0.22));
      const spinX = Math.cos(this.flutterSpin + this.phase);
      const spinZ = Math.sin(this.flutterSpin + this.phase);
      _refNormal.set(spinX * (1 - flatBlend), 0.35 + flatBlend * 0.9, spinZ * (1 - flatBlend)).normalize();
    } else {
      // ATTACHED / BEING_PULLED: face outward perpendicular to the player's hip so it reads thick & vivid!
      _refNormal.set(this.lastOutwardX, 0.08, this.lastOutwardZ).normalize();
    }

    _colorScratchC.setHex(this.colorHex);
    const r = _colorScratchC.r;
    const g = _colorScratchC.g;
    const b = _colorScratchC.b;

    const halfW = FLAG_WIDTH * 0.5;
    for (let row = 0; row <= FLAG_SUBDIVISIONS; row++) {
      const curr = _spinePts[row];
      const prevPt = row > 0 ? _spinePts[row - 1] : curr;
      const nextPt = row < FLAG_SUBDIVISIONS ? _spinePts[row + 1] : curr;
      _dir.subVectors(nextPt, prevPt);
      if (_dir.lengthSq() < 1e-8) _dir.set(0, -1, 0);
      else _dir.normalize();

      // Side vector across ribbon width
      _side.crossVectors(_dir, _refNormal);
      if (_side.lengthSq() < 1e-6) {
        _side.crossVectors(_dir, _up);
        if (_side.lengthSq() < 1e-6) _side.set(1, 0, 0);
      }
      _side.normalize();

      // Surface normal perpendicular to both tangent and ribbon width
      _norm.crossVectors(_side, _dir).normalize();

      // Slight athletic taper toward tip (100% width at top -> 86% at tip)
      const rowHalfW = halfW * (1 - row * 0.032);
      // Subtle top-to-bottom shading gradient (crisp top clasp dark shadow -> vivid tip)
      const shade = row === 0 ? 0.86 : 1.0;

      const leftVert = base + row * 2 * 3;
      const rightVert = leftVert + 3;

      positions[leftVert] = curr.x - _side.x * rowHalfW;
      positions[leftVert + 1] = Math.max(FLAG_TURF_Y, curr.y - _side.y * rowHalfW);
      positions[leftVert + 2] = curr.z - _side.z * rowHalfW;

      positions[rightVert] = curr.x + _side.x * rowHalfW;
      positions[rightVert + 1] = Math.max(FLAG_TURF_Y, curr.y + _side.y * rowHalfW);
      positions[rightVert + 2] = curr.z + _side.z * rowHalfW;

      normals[leftVert] = _norm.x;
      normals[leftVert + 1] = _norm.y;
      normals[leftVert + 2] = _norm.z;
      normals[rightVert] = _norm.x;
      normals[rightVert + 1] = _norm.y;
      normals[rightVert + 2] = _norm.z;

      colors[leftVert] = r * shade;
      colors[leftVert + 1] = g * shade;
      colors[leftVert + 2] = b * shade;
      colors[rightVert] = r * shade;
      colors[rightVert + 1] = g * shade;
      colors[rightVert + 2] = b * shade;
    }
  }
}

// ---------------------------------------------------------------------------
// Batched 20-Flag System (10 Players × 2 Flags = 160 Triangles, 1 Draw Call!)
// ---------------------------------------------------------------------------
export class FlagRibbonSystem {
  readonly actorCount: number;
  readonly ribbons: readonly FlagRibbon[];
  readonly geometry: BufferGeometry;
  readonly material: MeshStandardMaterial;
  readonly mesh: Mesh;

  private readonly positions: Float32Array;
  private readonly normals: Float32Array;
  private readonly colors: Float32Array;
  private readonly posAttr: BufferAttribute;
  private readonly normAttr: BufferAttribute;
  private readonly colorAttr: BufferAttribute;
  private lastPulledRibbon?: FlagRibbon;

  constructor(actorCount = 10) {
    this.actorCount = actorCount;
    const totalRibbons = actorCount * 2;
    const list: FlagRibbon[] = new Array(totalRibbons);
    for (let i = 0; i < actorCount; i++) {
      const defColor = i < 5 ? OFFENSE_FLAG_PALETTE[0] : DEFENSE_FLAG_PALETTE[0];
      list[i * 2] = new FlagRibbon(i, 'left', defColor);
      list[i * 2 + 1] = new FlagRibbon(i, 'right', defColor);
    }
    this.ribbons = list;

    const totalVerts = totalRibbons * FLAG_VERTS_PER_RIBBON;
    const totalIndices = totalRibbons * FLAG_INDICES_PER_RIBBON;
    this.positions = new Float32Array(totalVerts * 3);
    this.normals = new Float32Array(totalVerts * 3);
    this.colors = new Float32Array(totalVerts * 3);

    const indices = new Uint16Array(totalIndices);
    for (let r = 0; r < totalRibbons; r++) {
      const vBase = r * FLAG_VERTS_PER_RIBBON;
      let iCursor = r * FLAG_INDICES_PER_RIBBON;
      for (let q = 0; q < FLAG_SUBDIVISIONS; q++) {
        const a = vBase + q * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices[iCursor++] = a;
        indices[iCursor++] = c;
        indices[iCursor++] = b;
        indices[iCursor++] = b;
        indices[iCursor++] = c;
        indices[iCursor++] = d;
      }
    }

    this.geometry = new BufferGeometry();
    this.posAttr = new BufferAttribute(this.positions, 3);
    this.normAttr = new BufferAttribute(this.normals, 3);
    this.colorAttr = new BufferAttribute(this.colors, 3);
    this.posAttr.setUsage(DynamicDrawUsage);
    this.normAttr.setUsage(DynamicDrawUsage);
    this.colorAttr.setUsage(DynamicDrawUsage);
    this.geometry.setAttribute('position', this.posAttr);
    this.geometry.setAttribute('normal', this.normAttr);
    this.geometry.setAttribute('color', this.colorAttr);
    this.geometry.setIndex(new BufferAttribute(indices, 1));

    // Crisp matte nylon material (double-sided, zero frustum culling clip on close-ups)
    this.material = new MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.82,
      metalness: 0.02,
      side: DoubleSide,
    });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.name = 'FF_FlagRibbonsBatched';
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = false;
  }

  get totalTriangles(): number {
    return this.ribbons.length * FLAG_TRIS_PER_RIBBON;
  }

  get drawCallCount(): number {
    return 1;
  }

  getRibbon(actorId: number, side: FlagSide): FlagRibbon | undefined {
    if (actorId < 0 || actorId >= this.actorCount) return undefined;
    return this.ribbons[actorId * 2 + (side === 'left' ? 0 : 1)];
  }

  /** Updates team flag colors (e.g. when possession changes or team jerseys change in Locker Room). */
  setTeamColors(homeColorHex: number, awayColorHex: number): void {
    for (let i = 0; i < this.actorCount; i++) {
      const hex = i < 5 ? homeColorHex : awayColorHex;
      this.ribbons[i * 2].colorHex = hex;
      this.ribbons[i * 2 + 1].colorHex = hex;
    }
  }

  /** Resets all 20 flags smoothly back to players' waists on every new down. */
  resetAll(kinematics?: readonly FlagActorKinematics[]): void {
    this.lastPulledRibbon = undefined;
    for (let i = 0; i < this.actorCount; i++) {
      const kin = kinematics?.[i];
      this.ribbons[i * 2].resetToAttached(kin?.socketL);
      this.ribbons[i * 2 + 1].resetToAttached(kin?.socketR);
    }
  }

  /**
   * Pulls the flag closest to the defender's hand / position on the target carrier.
   * The carrier's opposite side remains ATTACHED and waving normally!
   */
  pullNearestFlag(
    carrierId: number,
    defenderHandPos: Vector3,
    defenderId = -1,
    preferredSide?: FlagSide,
  ): FlagSide | null {
    const left = this.getRibbon(carrierId, 'left');
    const right = this.getRibbon(carrierId, 'right');
    if (!left || !right) return null;

    let chosen: FlagRibbon | undefined;
    if (left.state === 'ATTACHED' && right.state === 'ATTACHED') {
      const dL = left.points[0].distanceToSquared(defenderHandPos);
      const dR = right.points[0].distanceToSquared(defenderHandPos);
      if (Math.abs(dL - dR) < 0.002 && preferredSide) {
        chosen = preferredSide === 'left' ? left : right;
      } else {
        chosen = dL <= dR ? left : right;
      }
    } else if (left.state === 'ATTACHED') {
      chosen = left;
    } else if (right.state === 'ATTACHED') {
      chosen = right;
    }
    if (!chosen) return null;

    _dir.subVectors(defenderHandPos, chosen.points[0]);
    if (_dir.lengthSq() < 1e-6) {
      _dir.set(chosen.side === 'left' ? 1 : -1, 0.2, 0.2);
    }
    _dir.normalize();
    chosen.startPull(defenderHandPos, _dir, defenderId);
    this.lastPulledRibbon = chosen;
    return chosen.side;
  }

  /** Advances all 20 ribbons in place and uploads the single batched BufferGeometry. Zero allocations! */
  update(dt: number, kinematics: readonly FlagActorKinematics[], time: number): void {
    const limit = Math.min(this.actorCount, kinematics.length);
    for (let i = 0; i < limit; i++) {
      const kin = kinematics[i];
      const left = this.ribbons[i * 2];
      const right = this.ribbons[i * 2 + 1];

      for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
        const ribbon = sideIdx === 0 ? left : right;
        if (ribbon.state === 'ATTACHED') {
          ribbon.visible = kin.visible;
          if (kin.visible) {
            ribbon.stepAttached(dt, sideIdx === 0 ? kin.socketL : kin.socketR, kin, time);
          }
        } else {
          // Detached flags remain visible even during dead-ball / celebrations until resetAll()
          ribbon.visible = true;
          const defHand =
            ribbon.state === 'BEING_PULLED' && ribbon.defenderId >= 0 && ribbon.defenderId < kinematics.length
              ? kinematics[ribbon.defenderId].rightHand
              : undefined;
          ribbon.stepDetached(dt, defHand);
        }
        ribbon.writeRibbonGeometry(
          this.positions,
          this.normals,
          this.colors,
          (i * 2 + sideIdx) * FLAG_VERTS_PER_RIBBON,
        );
      }
    }
    this.posAttr.needsUpdate = true;
    this.normAttr.needsUpdate = true;
    this.colorAttr.needsUpdate = true;
  }

  /**
   * Deterministic replay evaluation for Highlight Replay (slow-mo & Hit-Stop):
   * - Attached flags stay anchored to each actor's (Field OR swapped HQ!) FlagSocket_L/R.
   * - Pulled/falling/grounded flag is rendered directly from the interpolated 4-node replay snapshot.
   */
  applyReplayFrame(
    kinematics: readonly FlagActorKinematics[],
    leftStates: readonly FlagRibbonState[],
    rightStates: readonly FlagRibbonState[],
    pulledSnapshot: PulledFlagSnapshot | undefined,
    dtScaled: number,
    replayTime: number,
  ): void {
    const limit = Math.min(this.actorCount, kinematics.length);
    const hasPulled = Boolean(pulledSnapshot && pulledSnapshot.active);
    for (let i = 0; i < limit; i++) {
      const kin = kinematics[i];
      for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
        const ribbon = this.ribbons[i * 2 + sideIdx];
        const side: FlagSide = sideIdx === 0 ? 'left' : 'right';
        const st = sideIdx === 0 ? (leftStates[i] ?? 'ATTACHED') : (rightStates[i] ?? 'ATTACHED');

        if (hasPulled && pulledSnapshot!.actorId === i && pulledSnapshot!.side === side && st !== 'ATTACHED') {
          ribbon.visible = true;
          ribbon.colorHex = pulledSnapshot!.colorHex;
          ribbon.applyReplayPoints(pulledSnapshot!.points, 0, pulledSnapshot!.state);
        } else if (st === 'ATTACHED') {
          ribbon.state = 'ATTACHED';
          ribbon.visible = kin.visible;
          if (kin.visible) {
            ribbon.stepAttached(Math.max(0.0005, dtScaled), sideIdx === 0 ? kin.socketL : kin.socketR, kin, replayTime);
          }
        } else {
          // Detached side on an actor without an active pulled-point record stays cleanly hidden (empty waist side!)
          ribbon.state = st;
          ribbon.visible = false;
        }
        ribbon.writeRibbonGeometry(
          this.positions,
          this.normals,
          this.colors,
          (i * 2 + sideIdx) * FLAG_VERTS_PER_RIBBON,
        );
      }
    }
    this.posAttr.needsUpdate = true;
    this.normAttr.needsUpdate = true;
    this.colorAttr.needsUpdate = true;
  }

  /** Fills `out` with the currently active pulled/falling/grounded flag snapshot for HighlightRecorder (zero GC). */
  capturePulledSnapshot(out: PulledFlagSnapshot): void {
    const r = this.lastPulledRibbon;
    if (r && r.state !== 'ATTACHED') {
      out.active = true;
      out.actorId = r.actorId;
      out.side = r.side;
      out.state = r.state;
      out.colorHex = r.colorHex;
      r.writeControlPoints(out.points, 0);
      return;
    }
    out.active = false;
    out.actorId = -1;
    out.state = 'ATTACHED';
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
