import {
  BoxGeometry, DynamicDrawUsage, InstancedMesh, MeshStandardMaterial, Object3D, PlaneGeometry, Quaternion, ShaderMaterial, Vector3,
} from 'three';
import { FIELD } from '../core/sim/match_simulation';

const SIZE = { width: 0.18, height: 0.55 };
const HALF = SIZE.width / 2;
const HALF_HEIGHT = SIZE.height / 2;
const GROUND = 0.022;
const HOME_Y = GROUND + HALF_HEIGHT;
const GODOT = { mass: 0.7, gravity: 9.8, linearDamping: 0.45, angularDamping: 0.5, impulse: 2.2, torque: 0.45 };
const INERTIA = GODOT.mass * (SIZE.height ** 2 + SIZE.width ** 2) / 12;
const PLAYER_REACH = 0.56;
const BALL_REACH = 0.23;

interface Point { x: number; y: number; z: number }
interface Player {
  position: { x: number; z: number };
  velocity: { x: number; z: number };
}

interface Pylon {
  x: number;
  z: number;
  state: 'upright' | 'tumbling' | 'down' | 'resetting';
  body: Object3D;
  velocity: Vector3;
  spin: Vector3;
  restPose: Quaternion;
  age: number;
}

function contact(from: Point, to: Point, x: number, z: number, reach: number, minY: number, maxY: number): boolean {
  const dx = to.x - from.x, dz = to.z - from.z, dy = to.y - from.y;
  const distanceSq = dx * dx + dz * dz;
  let start = 0, end = 1;
  if (Math.abs(dy) > 0.00001) {
    const entry = (minY - from.y) / dy, exit = (maxY - from.y) / dy;
    start = Math.max(start, Math.min(entry, exit));
    end = Math.min(end, Math.max(entry, exit));
  } else if (from.y < minY || from.y > maxY) return false;
  if (start > end) return false;
  const closest = distanceSq > 0.000001 ? ((x - from.x) * dx + (z - from.z) * dz) / distanceSq : start;
  const t = Math.min(end, Math.max(start, closest));
  return (from.x + dx * t - x) ** 2 + (from.z + dz * t - z) ** 2 <= reach ** 2;
}

export class ShenzhenPylons {
  readonly mesh: InstancedMesh;
  readonly shadows: InstancedMesh;
  private readonly posts: Pylon[] = [];
  private readonly shadowPose = new Object3D();
  private readonly axis = new Vector3();
  private readonly delta = new Quaternion();
  private readonly upright = new Quaternion();
  private readonly previousPlayers: Vector3[] = [];
  private readonly playerEnd = new Vector3();
  private readonly previousBall = new Vector3();
  private ballWasFree = false;
  private playSerial?: number;
  private samplePlayers = false;

  constructor() {
    this.mesh = new InstancedMesh(new BoxGeometry(SIZE.width, SIZE.height, SIZE.width),
      new MeshStandardMaterial({ color: '#ff741c', roughness: 0.87 }), 10);
    this.mesh.name = 'Shenzhen ten soft pylons';
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.shadows = new InstancedMesh(new PlaneGeometry(1, 1), new ShaderMaterial({
      vertexShader: `varying vec2 shadeUV;
        void main() {
          shadeUV = uv;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `varying vec2 shadeUV;
        void main() {
          float alpha = 0.28 * (1.0 - smoothstep(0.05, 0.5, length(shadeUV - 0.5)));
          gl_FragColor = vec4(0.105, 0.14, 0.05, alpha);
          #include <colorspace_fragment>
        }`,
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
    }), 10);
    this.shadows.renderOrder = 2;
    this.shadows.instanceMatrix.setUsage(DynamicDrawUsage);
    // Instances can travel outside the static home bounds before they settle.
    this.mesh.frustumCulled = this.shadows.frustumCulled = false;
    for (let i = 0; i < 10; i++) this.previousPlayers.push(new Vector3());
    for (const z of [-FIELD.halfLength, -FIELD.goal, 0, FIELD.goal, FIELD.halfLength]) {
      for (const x of [-FIELD.halfWidth, FIELD.halfWidth]) {
        const body = new Object3D();
        body.position.set(x, HOME_Y, z);
        this.posts.push({ x, z, body, state: 'upright', velocity: new Vector3(),
          spin: new Vector3(), restPose: new Quaternion(), age: 0 });
      }
    }
    this.updateMeshes();
  }

  get uprightCount(): number {
    return this.posts.reduce((sum, pylon) => sum + Number(pylon.state === 'upright'), 0);
  }

  reset(): void {
    this.samplePlayers = this.ballWasFree = false;
    for (const post of this.posts) {
      if (post.state !== 'upright') post.state = 'resetting';
    }
  }

  forgetContacts(): void {
    this.samplePlayers = this.ballWasFree = false;
  }

  step(dt: number, players: readonly Player[], ball: Point, ballFree: boolean, live: boolean, serial: number): void {
    if (this.playSerial !== serial) {
      this.playSerial = serial;
      this.reset();
    }
    let visualChange = false;
    for (const pylon of this.posts) {
      if (pylon.state === 'upright') {
        if (this.ballWasFree && (ballFree || !live)
          && contact(this.previousBall, ball, pylon.x, pylon.z, BALL_REACH, -0.1, SIZE.height + 0.16)) {
          const dx = ball.x - this.previousBall.x, dz = ball.z - this.previousBall.z;
          const distance = Math.hypot(dx, dz);
          if (distance > 0.002 && distance < 6) this.hit(pylon, dx, dz, distance / Math.max(dt, 1 / 60), true);
        }
        if (pylon.state === 'upright' && live && this.samplePlayers) {
          for (let i = 0; i < players.length; i++) {
            const player = players[i], previous = this.previousPlayers[i];
            if (Math.max(player.position.x, previous.x) < pylon.x - PLAYER_REACH
              || Math.min(player.position.x, previous.x) > pylon.x + PLAYER_REACH
              || Math.max(player.position.z, previous.z) < pylon.z - PLAYER_REACH
              || Math.min(player.position.z, previous.z) > pylon.z + PLAYER_REACH) continue;
            const dx = player.position.x - previous.x, dz = player.position.z - previous.z;
            const speed = Math.max(Math.hypot(player.velocity.x, player.velocity.z), Math.hypot(dx, dz) / Math.max(dt, 1 / 60));
            if (speed < 0.65 || dx * dx + dz * dz > 16) continue;
            this.playerEnd.set(player.position.x, 0, player.position.z);
            if (contact(previous, this.playerEnd, pylon.x, pylon.z, PLAYER_REACH, -1, 1)) {
              this.hit(pylon, Math.abs(dx) + Math.abs(dz) > 0.0001 ? dx : player.velocity.x,
                Math.abs(dx) + Math.abs(dz) > 0.0001 ? dz : player.velocity.z, speed, false);
              break;
            }
          }
        }
      }
      if (pylon.state === 'tumbling') { this.advance(pylon, dt); visualChange = true; }
      if (pylon.state === 'resetting') {
        const blend = 1 - Math.exp(-dt * 16);
        const position = pylon.body.position;
        position.x += (pylon.x - position.x) * blend;
        position.y += (HOME_Y - position.y) * blend;
        position.z += (pylon.z - position.z) * blend;
        pylon.body.quaternion.slerp(this.upright, blend);
        if (Math.hypot(position.x - pylon.x, position.y - HOME_Y, position.z - pylon.z) < 0.013
          && pylon.body.quaternion.angleTo(this.upright) < 0.025) {
          pylon.state = 'upright';
          position.set(pylon.x, HOME_Y, pylon.z);
          pylon.body.quaternion.identity();
        }
        visualChange = true;
      }
    }
    if (visualChange) this.updateMeshes();
    for (let i = 0; i < players.length; i++) {
      const p = players[i].position;
      this.previousPlayers[i].set(p.x, 0, p.z);
    }
    this.samplePlayers = live;
    this.previousBall.set(ball.x, ball.y, ball.z);
    this.ballWasFree = ballFree;
  }

  private hit(pylon: Pylon, x: number, z: number, speed: number, ball: boolean) {
    const length = Math.hypot(x, z);
    if (length < 0.0001) return;
    const power = Math.min(ball ? 0.86 : 1.28, Math.max(0.45, speed / (ball ? 18 : 6)));
    const impulse = (GODOT.impulse / GODOT.mass) * power;
    const dx = x / length, dz = z / length;
    pylon.velocity.set(dx * impulse, 0.35 * impulse, dz * impulse);
    this.axis.set(dz, 0, -dx);
    pylon.spin.copy(this.axis).multiplyScalar((GODOT.torque / INERTIA) * power);
    pylon.restPose.setFromAxisAngle(this.axis, Math.PI / 2);
    pylon.state = 'tumbling';
    pylon.age = 0;
  }

  private advance(pylon: Pylon, dt: number) {
    const { body, velocity, spin } = pylon;
    const count = Math.max(1, Math.ceil(dt * 120));
    const step = dt / count;
    for (let i = 0; i < count; i++) {
      pylon.age += step;
      velocity.y -= GODOT.gravity * step;
      body.position.addScaledVector(velocity, step);
      velocity.multiplyScalar(Math.exp(-GODOT.linearDamping * step));
      spin.multiplyScalar(Math.exp(-GODOT.angularDamping * step));
      const speed = spin.length();
      if (speed > 0.001) {
        this.axis.copy(spin).divideScalar(speed);
        body.quaternion.premultiply(this.delta.setFromAxisAngle(this.axis, speed * step));
      }
      const q = body.quaternion;
      const support = HALF_HEIGHT * Math.abs(1 - 2 * (q.x ** 2 + q.z ** 2))
        + HALF * (Math.abs(2 * (q.x * q.y + q.w * q.z)) + Math.abs(2 * (q.y * q.z - q.w * q.x)));
      if (body.position.y < GROUND + support) {
        body.position.y = GROUND + support;
        velocity.y = velocity.y < -0.7 && pylon.age < 0.48 ? -velocity.y * 0.24 : 0;
        const drag = Math.exp(-step * 13);
        velocity.x *= drag;
        velocity.z *= drag;
        spin.multiplyScalar(drag);
      }
      if (pylon.age > 0.48) {
        // A soft foam column settles onto its long side after the initial roll.
        const settle = 1 - Math.exp(-step * 13);
        q.slerp(pylon.restPose, settle);
        body.position.y += (GROUND + HALF - body.position.y) * settle;
      }
      if (pylon.age > 1.05) {
        pylon.state = 'down';
        body.position.y = GROUND + HALF;
        q.copy(pylon.restPose);
        break;
      }
    }
  }

  private updateMeshes() {
    const pose = this.shadowPose;
    this.posts.forEach(({body}, i) => {
      body.updateMatrix();
      this.mesh.setMatrixAt(i, body.matrix);
      pose.position.set(body.position.x, GROUND + 0.002, body.position.z);
      const tilt = body.quaternion.angleTo(this.upright);
      pose.rotation.set(-Math.PI / 2, 0, Math.atan2(body.quaternion.x, -body.quaternion.z));
      pose.scale.set(0.56 + 0.41 * Math.sin(tilt), 0.46, 1);
      pose.updateMatrix();
      this.shadows.setMatrixAt(i, pose.matrix);
    });
    this.mesh.instanceMatrix.needsUpdate = this.shadows.instanceMatrix.needsUpdate = true;
  }
}
