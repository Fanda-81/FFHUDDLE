import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  Points,
  PointsMaterial,
  ShaderMaterial,
  Vector3,
} from 'three';
import type { PlayerState } from '../core/simulation';
import { FIELD } from '../core/match';
import { CHRISTMAS_FOAM_CUBE_SPEC } from './street';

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
 * Eight-sided volumetric gold-to-ice-cyan tube trail + twinkling holiday sparkles behind the flying football.
 * Pre-allocated GPU buffers: zero per-frame allocations!
 */
export class PassTrail {
  readonly root = new Group();
  private readonly maxPoints = 24;
  private history: Vector3[];
  private tangent=new Vector3();
  private normal=new Vector3();
  private binormal=new Vector3();
  private up=new Vector3(0,1,0);
  private side=new Vector3(1,0,0);
  private readonly sides=8;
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
    const vertCount = this.maxPoints * this.sides;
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
      for(let j=0;j<this.sides;j++){
        colors.set([tmp.r,tmp.g,tmp.b],(i*this.sides+j)*3);
        if(i<this.maxPoints-1){
          const a=i*this.sides+j,b=i*this.sides+(j+1)%this.sides;
          indices.push(a,b,a+this.sides,b,b+this.sides,a+this.sides);
        }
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

    // Update preallocated tube rings perpendicular to flight tangent
    for (let i = 0; i < this.maxPoints; i++) {
      const p = this.history[i];
      const t = i / (this.maxPoints - 1);
      const radius=(1-t)*.12*this.fade;
      this.tangent.subVectors(this.history[Math.max(0,i-1)],this.history[Math.min(this.maxPoints-1,i+1)]);
      if(this.tangent.lengthSq()<1e-10)this.tangent.set(0,0,1);
      this.tangent.normalize();
      this.normal.crossVectors(this.tangent,Math.abs(this.tangent.y)>.95?this.side:this.up).normalize();
      this.binormal.crossVectors(this.tangent,this.normal).normalize();
      for(let j=0;j<this.sides;j++){
        const angle=j/this.sides*Math.PI*2;
        const c=Math.cos(angle)*radius,d=Math.sin(angle)*radius,k=(i*this.sides+j)*3;
        this.ribbonPos[k]=p.x+this.normal.x*c+this.binormal.x*d;
        this.ribbonPos[k+1]=p.y+this.normal.y*c+this.binormal.y*d;
        this.ribbonPos[k+2]=p.z+this.normal.z*c+this.binormal.z*d;
      }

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

export type EndzoneSide = 'north' | 'south';

/**
 * Restrained, premium ambient dynamic lighting over both 10-yard endzones +
 * reserved `triggerTouchdownBurst(side, accentHex)` celebration sweep/shockwave API!
 */
export class EndzoneLightFX {
  readonly root = new Group();
  private northMat: ShaderMaterial;
  private southMat: ShaderMaterial;
  private northBurst = 0;
  private southBurst = 0;

  constructor() {
    const endDepth = FIELD.halfLength - FIELD.goal; // 10 yards (~8.5m)
    const geo = new PlaneGeometry(FIELD.halfWidth * 2 - 0.2, endDepth - 0.12);

    const makeMat = (baseColor: number, burstColor: number) =>
      new ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uBurst: { value: 0 },
          uBaseColor: { value: new Color(baseColor) },
          uBurstColor: { value: new Color(burstColor) },
        },
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform float uBurst;
          uniform vec3 uBaseColor;
          uniform vec3 uBurstColor;
          varying vec2 vUv;
          void main() {
            // 1. Restrained ambient diagonal sheen + crisp edge glow when idle
            float sweep = smoothstep(0.68, 0.99, sin((vUv.x * 3.8 + vUv.y * 1.9) - uTime * 0.95));
            float edgeX = smoothstep(0.42, 0.5, abs(vUv.x - 0.5));
            float edgeY = smoothstep(0.38, 0.5, abs(vUv.y - 0.5));
            float rim = max(edgeX, edgeY);
            float breath = 0.75 + 0.25 * sin(uTime * 1.6);
            float ambientAlpha = (rim * 0.17 + sweep * 0.09) * breath;

            // 2. Reserved Touchdown Burst shockwave + rapid celebratory gold/team sweep
            float d = length((vUv - vec2(0.5)) * vec2(1.4, 1.0));
            float ringPos = (1.0 - uBurst) * 1.15;
            float wave = smoothstep(0.14, 0.0, abs(d - ringPos)) * uBurst;
            float flashSweep = smoothstep(0.35, 0.95, sin((vUv.x * 8.0 - vUv.y * 3.0) - uTime * 7.5)) * uBurst;
            float burstAlpha = (wave * 0.65 + flashSweep * 0.32 + rim * uBurst * 0.38);

            vec3 col = mix(uBaseColor, uBurstColor, clamp(uBurst * 0.85 + wave, 0.0, 1.0));
            float alpha = clamp(ambientAlpha + burstAlpha, 0.0, 0.82);
            if (alpha < 0.005) discard;
            gl_FragColor = vec4(col, alpha);
          }
        `,
      });

    this.northMat = makeMat(0x52c4ff, 0xffe45e);
    this.southMat = makeMat(0xff925c, 0xffe45e);

    const northMesh = new Mesh(geo, this.northMat);
    northMesh.rotation.x = -Math.PI / 2;
    northMesh.position.set(0, 0.056, -(FIELD.goal + endDepth * 0.5));
    const southMesh = new Mesh(geo, this.southMat);
    southMesh.rotation.x = -Math.PI / 2;
    southMesh.position.set(0, 0.056, FIELD.goal + endDepth * 0.5);

    this.root.add(northMesh, southMesh);
  }

  /** Reserved API for Touchdown celebration light-burst animation! */
  triggerTouchdownBurst(side: EndzoneSide, burstHex?: string): void {
    if (side === 'north') {
      this.northBurst = 1;
      if (burstHex) (this.northMat.uniforms.uBurstColor.value as Color).set(burstHex);
    } else {
      this.southBurst = 1;
      if (burstHex) (this.southMat.uniforms.uBurstColor.value as Color).set(burstHex);
    }
  }

  clear(): void {
    this.northBurst = 0;
    this.southBurst = 0;
    this.northMat.uniforms.uBurst.value = 0;
    this.southMat.uniforms.uBurst.value = 0;
  }

  update(dt: number, time: number): void {
    this.northBurst = Math.max(0, this.northBurst - dt * 0.42);
    this.southBurst = Math.max(0, this.southBurst - dt * 0.42);
    this.northMat.uniforms.uTime.value = time;
    this.southMat.uniforms.uTime.value = time;
    this.northMat.uniforms.uBurst.value = this.northBurst;
    this.southMat.uniforms.uBurst.value = this.southBurst;
  }
}

interface FoamCubeBody {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  vrx: number;
  vry: number;
  scale: number;
}

/**
 * Full-size Christmas Foam Pit splash cubes matching the pit's original cubes 1:1 in geometry & palette.
 * Pre-allocated zero-GC 3-slot InstancedMesh pool (3 divers × 8 full-size cubes = 24, matching 6~10 per diver)
 * that arcs up with natural tumbling spin and falls back into the foam pit under gravity.
 */
export class FoamPitSplash {
  readonly root = new Group();
  private readonly slots = 3;
  readonly perSlot = 8; // 6 ~ 10 full-size cubes ejected per diver landing
  private readonly count = 24;
  private mesh: InstancedMesh;
  private bodies: FoamCubeBody[] = [];
  private slotLife = [0, 0, 0];
  private nextSlot = 0;
  private dummy = new Object3D();
  private readonly maxLife = 1.45;
  private seed = 1;

  readonly cubeWorldSize = CHRISTMAS_FOAM_CUBE_SPEC.worldSize;

  constructor() {
    const [wx, wy, wz] = CHRISTMAS_FOAM_CUBE_SPEC.worldSize;
    const geo = new BoxGeometry(wx, wy, wz);
    const mat = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.86, metalness: 0.02 });
    this.mesh = new InstancedMesh(geo, mat, this.count);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;

    const palette = CHRISTMAS_FOAM_CUBE_SPEC.paletteHex;
    const tmpCol = new Color();
    const hsl = { h: 0, s: 0, l: 0 };
    for (let i = 0; i < this.count; i++) {
      const hex = palette[i % palette.length];
      tmpCol.setHex(hex);
      if (hex !== 0xf4f6f8) {
        tmpCol.getHSL(hsl);
        tmpCol.setHSL(hsl.h, Math.max(0, hsl.s * (1 - CHRISTMAS_FOAM_CUBE_SPEC.desaturateAmount)), hsl.l);
      }
      this.mesh.setColorAt(i, tmpCol);
      this.bodies.push({ x: 0, y: -99, z: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, rz: 0, vrx: 0, vry: 0, scale: 0 });
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.root.add(this.mesh);
  }

  triggerFoamPitDive(side: EndzoneSide, x = 0): void {
    const pitZ = side === 'north' ? -CHRISTMAS_FOAM_CUBE_SPEC.pitCenterZ : CHRISTMAS_FOAM_CUBE_SPEC.pitCenterZ;
    this.land(Math.max(-CHRISTMAS_FOAM_CUBE_SPEC.pitHalfWidth, Math.min(CHRISTMAS_FOAM_CUBE_SPEC.pitHalfWidth, x)), pitZ);
  }

  private random(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  land(x: number, z: number): void {
    const slot = this.nextSlot;
    this.nextSlot = (this.nextSlot + 1) % this.slots;
    this.slotLife[slot] = this.maxLife;
    this.seed = ((Math.floor(x * 100) ^ Math.floor(z * 100) ^ (slot * 0x517cc1b7)) ^ 0x9e3779b9) >>> 0;

    const start = slot * this.perSlot;
    const scaleSpan = CHRISTMAS_FOAM_CUBE_SPEC.scaleMax - CHRISTMAS_FOAM_CUBE_SPEC.scaleMin;
    for (let k = 0; k < this.perSlot; k++) {
      const b = this.bodies[start + k];
      const angle = this.random() * Math.PI * 2;
      const spd = 1.1 + this.random() * 2.8;
      b.x = x + (this.random() - 0.5) * 1.15;
      b.y = 0.34 + this.random() * 0.24;
      b.z = z + (this.random() - 0.5) * 0.95;
      b.vx = Math.cos(angle) * spd;
      b.vy = 2.6 + this.random() * 2.9;
      b.vz = Math.sin(angle) * spd * 0.72;
      b.rx = (this.random() - 0.5) * 0.85;
      b.ry = this.random() * Math.PI;
      b.rz = (this.random() - 0.5) * 0.85;
      b.vrx = (this.random() - 0.5) * 7.5;
      b.vry = (this.random() - 0.5) * 7.5;
      b.scale = CHRISTMAS_FOAM_CUBE_SPEC.scaleMin + this.random() * scaleSpan;
    }
    this.mesh.visible = true;
  }

  clear(): void {
    for (let s = 0; s < this.slots; s++) this.slotLife[s] = 0;
    this.nextSlot = 0;
    this.mesh.visible = false;
  }

  update(dt: number): void {
    let anyActive = false;
    for (let s = 0; s < this.slots; s++) {
      if (this.slotLife[s] > 0) {
        this.slotLife[s] = Math.max(0, this.slotLife[s] - dt);
        if (this.slotLife[s] > 0) anyActive = true;
      }
    }
    if (!anyActive) {
      this.mesh.visible = false;
      return;
    }

    const drag = Math.exp(-dt * 1.15);
    const pitFloorY = 0.28;
    for (let s = 0; s < this.slots; s++) {
      const life = this.slotLife[s];
      const start = s * this.perSlot;
      const fadeScale = life <= 0 ? 0 : Math.min(1, life / 0.35);
      for (let k = 0; k < this.perSlot; k++) {
        const idx = start + k;
        const b = this.bodies[idx];
        if (life > 0) {
          b.vx *= drag;
          b.vz *= drag;
          b.vy -= 12.2 * dt;
          b.x += b.vx * dt;
          b.y += b.vy * dt;
          b.z += b.vz * dt;
          if (b.y < pitFloorY) {
            b.y = pitFloorY;
            b.vy = Math.abs(b.vy) > 1.1 ? -b.vy * 0.32 : 0;
            b.vx *= 0.62;
            b.vz *= 0.62;
            b.vrx *= 0.65;
            b.vry *= 0.65;
          }
          b.rx += b.vrx * dt;
          b.ry += b.vry * dt;
          this.dummy.position.set(b.x, b.y, b.z);
          this.dummy.rotation.set(b.rx, b.ry, b.rz);
          this.dummy.scale.setScalar(b.scale * fadeScale);
        } else {
          this.dummy.position.set(0, -99, 0);
          this.dummy.scale.setScalar(0);
        }
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(idx, this.dummy.matrix);
      }
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as MeshStandardMaterial).dispose();
  }
}

/**
 * Lightweight pre-allocated grass/turf dust particle puffs for loose-ball bounces & hard cuts.
 * Zero per-frame allocations!
 */
export class TurfDustFX {
  readonly root: Points;
  private readonly max = 48;
  private positions: Float32Array;
  private velocities: Float32Array;
  private life: Float32Array;
  private cursor = 0;
  private mat: PointsMaterial;

  constructor() {
    this.positions = new Float32Array(this.max * 3);
    this.velocities = new Float32Array(this.max * 3);
    this.life = new Float32Array(this.max);
    for (let i = 0; i < this.max; i++) this.positions[i * 3 + 1] = -99;
    const geo = new BufferGeometry();
    const attr = new BufferAttribute(this.positions, 3);
    attr.setUsage(DynamicDrawUsage);
    geo.setAttribute('position', attr);
    this.mat = new PointsMaterial({
      color: 0xdbe6b8,
      size: 0.24,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    this.root = new Points(geo, this.mat);
    this.root.frustumCulled = false;
  }

  burst(x: number, z: number, strength = 0.8): void {
    const count = Math.max(6, Math.round(12 * strength));
    for (let k = 0; k < count; k++) {
      const i = this.cursor++ % this.max;
      const ang = Math.random() * Math.PI * 2;
      const spd = (0.7 + Math.random() * 1.9) * strength;
      this.positions[i * 3] = x + Math.cos(ang) * 0.14;
      this.positions[i * 3 + 1] = 0.12;
      this.positions[i * 3 + 2] = z + Math.sin(ang) * 0.14;
      this.velocities[i * 3] = Math.cos(ang) * spd;
      this.velocities[i * 3 + 1] = (1.2 + Math.random() * 1.8) * strength;
      this.velocities[i * 3 + 2] = Math.sin(ang) * spd;
      this.life[i] = 0.42 + Math.random() * 0.28;
    }
    (this.root.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
  }

  clear(): void {
    this.life.fill(0);
    for (let i = 0; i < this.max; i++) this.positions[i * 3 + 1] = -99;
    (this.root.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
  }

  update(dt: number): void {
    let dirty = false;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) continue;
      dirty = true;
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.positions[i * 3 + 1] = -99;
        continue;
      }
      this.velocities[i * 3 + 1] -= 5.8 * dt;
      this.positions[i * 3] += this.velocities[i * 3] * dt;
      this.positions[i * 3 + 1] = Math.max(0.06, this.positions[i * 3 + 1] + this.velocities[i * 3 + 1] * dt);
      this.positions[i * 3 + 2] += this.velocities[i * 3 + 2] * dt;
    }
    if (dirty) (this.root.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.root.geometry.dispose();
    this.mat.dispose();
  }
}
