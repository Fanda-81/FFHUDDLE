import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Points,
  PointsMaterial,
  Vector3,
} from 'three';
import type { PlayerState } from '../core/simulation';
import { FIELD } from '../core/match';

interface PylonState {
  pivot: Group;
  tiltGroup: Group;
  x: number;
  z: number;
  knocked: boolean;
  angle: number;
  vel: number;
}

/**
 * 8 knockable Christmas Red & Green endzone pylons (4 on North end zone, 4 on South end zone).
 * Lightweight pivot physics: knocked smoothly in the colliding player's push direction with a turf bounce.
 */
export class EndzonePylons {
  readonly root = new Group();
  private pylons: PylonState[] = [];

  constructor() {
    const bodyGeo = new BoxGeometry(0.16, 0.62, 0.16);
    const stripeGeo = new BoxGeometry(0.175, 0.12, 0.175);
    const capGeo = new BoxGeometry(0.18, 0.08, 0.18);
    const baseGeo = new BoxGeometry(0.22, 0.06, 0.22);

    const redMat = new MeshStandardMaterial({ color: 0xeb333b, roughness: 0.55 });
    const greenMat = new MeshStandardMaterial({ color: 0x1ca858, roughness: 0.55 });
    const snowMat = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 });
    const goldMat = new MeshStandardMaterial({ color: 0xffe45e, roughness: 0.5 });
    const inkMat = new MeshStandardMaterial({ color: 0x1b1230, roughness: 0.85 });

    const px = FIELD.halfWidth - 0.12;
    const coords: [number, number, boolean][] = [
      // North end zone (4 corners: alternating green / red Christmas theme)
      [-px, -FIELD.goal, false],
      [px, -FIELD.goal, true],
      [-px, -FIELD.halfLength + 0.14, true],
      [px, -FIELD.halfLength + 0.14, false],
      // South end zone (4 corners: alternating red / green)
      [-px, FIELD.goal, true],
      [px, FIELD.goal, false],
      [-px, FIELD.halfLength - 0.14, false],
      [px, FIELD.halfLength - 0.14, true],
    ];

    for (const [x, z, isRed] of coords) {
      const pivot = new Group();
      pivot.position.set(x, 0.05, z);

      const tiltGroup = new Group();
      const body = new Mesh(bodyGeo, isRed ? redMat : greenMat);
      body.position.y = 0.34;
      body.castShadow = true;
      tiltGroup.add(body);

      // Festive candy-cane white & gold bands + snow cap
      const band1 = new Mesh(stripeGeo, snowMat);
      band1.position.y = 0.24;
      tiltGroup.add(band1);
      const band2 = new Mesh(stripeGeo, goldMat);
      band2.position.y = 0.45;
      tiltGroup.add(band2);
      const cap = new Mesh(capGeo, snowMat);
      cap.position.y = 0.66;
      tiltGroup.add(cap);
      const base = new Mesh(baseGeo, inkMat);
      base.position.y = 0.03;
      tiltGroup.add(base);

      pivot.add(tiltGroup);
      this.root.add(pivot);
      this.pylons.push({ pivot, tiltGroup, x, z, knocked: false, angle: 0, vel: 0 });
    }
  }

  reset(): void {
    for (const p of this.pylons) {
      p.knocked = false;
      p.angle = 0;
      p.vel = 0;
      p.pivot.rotation.y = 0;
      p.tiltGroup.rotation.x = 0;
    }
  }

  update(players: readonly PlayerState[], dt: number): void {
    const hitRadiusSq = 0.72 * 0.72;
    for (const pylon of this.pylons) {
      if (!pylon.knocked) {
        for (let i = 0; i < players.length; i++) {
          const pl = players[i];
          const dx = pylon.x - pl.position.x;
          const dz = pylon.z - pl.position.z;
          const dSq = dx * dx + dz * dz;
          if (dSq < hitRadiusSq) {
            pylon.knocked = true;
            // Push away along combined velocity + radial offset so it tips naturally
            const pushX = dx + pl.velocity.x * 0.22;
            const pushZ = dz + pl.velocity.z * 0.22;
            pylon.pivot.rotation.y = Math.atan2(pushX, pushZ);
            pylon.vel = 7.2 + Math.min(5.0, pl.speed * 0.85);
            break;
          }
        }
      } else if (pylon.angle < 1.49 || Math.abs(pylon.vel) > 0.08) {
        pylon.vel += 18.0 * dt;
        pylon.angle += pylon.vel * dt;
        if (pylon.angle >= 1.5) {
          pylon.angle = 1.5;
          pylon.vel = Math.abs(pylon.vel) > 1.4 ? -pylon.vel * 0.28 : 0;
        }
        pylon.tiltGroup.rotation.x = pylon.angle;
      }
    }
  }
}

/**
 * Festive glowing gold-to-ice-cyan ribbon trail + twinkling holiday sparkles behind the flying football.
 * Pre-allocated GPU buffers: zero per-frame allocations!
 */
export class PassTrail {
  readonly root = new Group();
  private readonly maxPoints = 24;
  private history: Vector3[];
  private count = 0;
  private sampleAccum = 0;
  private fade = 0;
  private ribbonMesh: Mesh;
  private ribbonPos: Float32Array;
  private ribbonMat: MeshBasicMaterial;
  private sparklePoints: Points;
  private sparklePos: Float32Array;
  private sparkleMat: PointsMaterial;

  constructor() {
    this.history = Array.from({ length: this.maxPoints }, () => new Vector3());

    // Pre-allocated triangle-strip ribbon (2 vertices per history sample)
    const vertCount = this.maxPoints * 2;
    this.ribbonPos = new Float32Array(vertCount * 3);
    const colors = new Float32Array(vertCount * 3);
    const indices: number[] = [];
    const headCol = new Color(0xfff078); // warm festive gold
    const midCol = new Color(0x4be8ff); // frosty ice cyan
    const tailCol = new Color(0xff5268); // holiday crimson tail tint
    const tmp = new Color();

    for (let i = 0; i < this.maxPoints; i++) {
      const t = i / (this.maxPoints - 1);
      if (t < 0.5) tmp.copy(headCol).lerp(midCol, t * 2);
      else tmp.copy(midCol).lerp(tailCol, (t - 0.5) * 2);
      colors.set([tmp.r, tmp.g, tmp.b], i * 6);
      colors.set([tmp.r, tmp.g, tmp.b], i * 6 + 3);
      if (i < this.maxPoints - 1) {
        const a = i * 2;
        indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }

    const ribbonGeo = new BufferGeometry();
    const posAttr = new BufferAttribute(this.ribbonPos, 3);
    posAttr.setUsage(DynamicDrawUsage);
    ribbonGeo.setAttribute('position', posAttr);
    ribbonGeo.setAttribute('color', new BufferAttribute(colors, 3));
    ribbonGeo.setIndex(indices);

    this.ribbonMat = new MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
      side: DoubleSide,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    this.ribbonMesh = new Mesh(ribbonGeo, this.ribbonMat);
    this.ribbonMesh.frustumCulled = false;
    this.ribbonMesh.visible = false;
    this.root.add(this.ribbonMesh);

    // Sparkling snow-star points trailing along the pass arc
    this.sparklePos = new Float32Array(this.maxPoints * 3);
    const sparkleCols = new Float32Array(this.maxPoints * 3);
    for (let i = 0; i < this.maxPoints; i++) {
      const c = i % 3 === 0 ? headCol : i % 3 === 1 ? new Color(0xffffff) : midCol;
      sparkleCols.set([c.r, c.g, c.b], i * 3);
    }
    const sparkleGeo = new BufferGeometry();
    const spAttr = new BufferAttribute(this.sparklePos, 3);
    spAttr.setUsage(DynamicDrawUsage);
    sparkleGeo.setAttribute('position', spAttr);
    sparkleGeo.setAttribute('color', new BufferAttribute(sparkleCols, 3));
    this.sparkleMat = new PointsMaterial({
      size: 0.24,
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    this.sparklePoints = new Points(sparkleGeo, this.sparkleMat);
    this.sparklePoints.frustumCulled = false;
    this.sparklePoints.visible = false;
    this.root.add(this.sparklePoints);
  }

  clear(): void {
    this.count = 0;
    this.fade = 0;
    this.sampleAccum = 0;
    this.ribbonMesh.visible = false;
    this.sparklePoints.visible = false;
  }

  update(active: boolean, ballPos: Vector3, dt: number, time: number): void {
    if (active) {
      this.fade = 1;
      this.sampleAccum += dt;
      if (this.count === 0) {
        for (let i = 0; i < this.maxPoints; i++) this.history[i].copy(ballPos);
        this.count = this.maxPoints;
        this.sampleAccum = 0;
      } else if (this.sampleAccum >= 0.014) {
        this.sampleAccum = 0;
        for (let i = this.maxPoints - 1; i > 0; i--) this.history[i].copy(this.history[i - 1]);
        this.history[0].copy(ballPos);
      } else {
        this.history[0].copy(ballPos);
      }
    } else if (this.fade > 0) {
      this.fade = Math.max(0, this.fade - dt * 2.8);
      if (this.fade <= 0) {
        this.clear();
        return;
      }
    } else {
      return;
    }

    // Rebuild ribbon quad strip in-place
    for (let i = 0; i < this.maxPoints; i++) {
      const p = this.history[i];
      const t = i / (this.maxPoints - 1);
      const halfW = (1 - t) * 0.21 * this.fade;
      const sway = Math.sin(time * 24 + i * 0.65) * 0.03 * t;
      // Horizontal ribbon span (looks crisp & luminous from elevated broadcast camera)
      this.ribbonPos[i * 6] = p.x - halfW;
      this.ribbonPos[i * 6 + 1] = p.y + sway;
      this.ribbonPos[i * 6 + 2] = p.z;
      this.ribbonPos[i * 6 + 3] = p.x + halfW;
      this.ribbonPos[i * 6 + 4] = p.y - sway;
      this.ribbonPos[i * 6 + 5] = p.z;

      // Offset twinkling snow sparkles gently around the spiral arc
      const angle = time * 8 + i * 1.9;
      const rad = t * 0.34;
      this.sparklePos[i * 3] = p.x + Math.cos(angle) * rad;
      this.sparklePos[i * 3 + 1] = p.y + Math.sin(angle * 1.3) * rad * 0.6;
      this.sparklePos[i * 3 + 2] = p.z + Math.sin(angle) * rad;
    }

    (this.ribbonMesh.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
    (this.sparklePoints.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
    this.ribbonMat.opacity = 0.85 * this.fade;
    this.sparkleMat.opacity = 0.92 * this.fade;
    this.ribbonMesh.visible = true;
    this.sparklePoints.visible = true;
  }
}

/**
 * Festive Christmas Touchdown Fireworks & Confetti Celebration Pool (240 particles, zero per-frame allocation).
 * Erupts in crimson, emerald, gold, snow-white & icy cyan from the scoring end zone pylons + scorer!
 */
export class TouchdownCelebration {
  readonly root = new Group();
  private readonly count = 240;
  private pos: Float32Array;
  private vel: Float32Array;
  private life = 0;
  private readonly maxLife = 3.0;
  private points: Points;
  private mat: PointsMaterial;

  constructor() {
    this.pos = new Float32Array(this.count * 3);
    this.vel = new Float32Array(this.count * 3);
    const cols = new Float32Array(this.count * 3);
    const palette = [
      new Color(0xff384c), // Christmas crimson
      new Color(0x28e07c), // festive emerald
      new Color(0xffe659), // bright gold star
      new Color(0xffffff), // snow sparkle
      new Color(0x4be8ff), // winter ice cyan
    ];
    for (let i = 0; i < this.count; i++) {
      const c = palette[i % palette.length];
      cols.set([c.r, c.g, c.b], i * 3);
    }
    const geo = new BufferGeometry();
    const posAttr = new BufferAttribute(this.pos, 3);
    posAttr.setUsage(DynamicDrawUsage);
    geo.setAttribute('position', posAttr);
    geo.setAttribute('color', new BufferAttribute(cols, 3));

    this.mat = new PointsMaterial({
      size: 0.34,
      vertexColors: true,
      transparent: true,
      opacity: 1,
      depthWrite: false,
    });
    this.points = new Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.visible = false;
    this.root.add(this.points);
  }

  burst(x: number, z: number): void {
    this.life = this.maxLife;
    const endSign = z < 0 ? -1 : 1;
    const px = FIELD.halfWidth - 0.4;
    const gz = endSign * FIELD.goal;
    let seed = ((Math.abs(Math.floor((x + z) * 1000)) + 9187) ^ 0x5f3759df) >>> 0;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

    for (let i = 0; i < this.count; i++) {
      // Split burst across scorer + left/right end zone pylon fountains!
      const origin = i % 3;
      const ox = origin === 0 ? x : origin === 1 ? -px : px;
      const oz = origin === 0 ? z : gz;
      const oy = origin === 0 ? 1.5 : 0.75;
      this.pos[i * 3] = ox + (rnd() - 0.5) * 0.6;
      this.pos[i * 3 + 1] = oy + rnd() * 0.4;
      this.pos[i * 3 + 2] = oz + (rnd() - 0.5) * 0.6;

      const angle = rnd() * Math.PI * 2;
      const spread = origin === 0 ? 2.2 + rnd() * 5.2 : 1.4 + rnd() * 3.8;
      this.vel[i * 3] = Math.cos(angle) * spread + (origin === 1 ? 2.4 : origin === 2 ? -2.4 : 0);
      this.vel[i * 3 + 1] = (origin === 0 ? 6.5 : 8.5) + rnd() * 6.5;
      this.vel[i * 3 + 2] = Math.sin(angle) * spread;
    }
    (this.points.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
    this.mat.opacity = 1;
    this.points.visible = true;
  }

  clear(): void {
    this.life = 0;
    this.points.visible = false;
  }

  update(dt: number, time: number): void {
    if (this.life <= 0) return;
    this.life = Math.max(0, this.life - dt);
    if (this.life <= 0) {
      this.points.visible = false;
      return;
    }
    const drag = Math.exp(-dt * 1.15);
    for (let i = 0; i < this.count; i++) {
      const o = i * 3;
      this.vel[o] *= drag;
      this.vel[o + 1] -= 9.2 * dt;
      this.vel[o + 2] *= drag;
      this.pos[o] += (this.vel[o] + Math.sin(time * 7 + i) * 0.85) * dt;
      this.pos[o + 1] = Math.max(0.08, this.pos[o + 1] + this.vel[o + 1] * dt);
      this.pos[o + 2] += (this.vel[o + 2] + Math.cos(time * 6 + i * 1.3) * 0.85) * dt;
    }
    (this.points.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
    this.mat.opacity = Math.min(1, this.life / 0.85);
  }
}
