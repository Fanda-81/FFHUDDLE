import { Box3, PerspectiveCamera, Vector3 } from 'three';
import type { MatchSimulation } from '../core/sim/match_simulation';

export function defensePlayerBounds(players: readonly { position: { x: number; z: number } }[], bounds: Box3): Box3 {
  bounds.makeEmpty();
  for (const { position: { x, z } } of players) {
    bounds.min.x = Math.min(bounds.min.x, x - .55);
    bounds.max.x = Math.max(bounds.max.x, x + .55);
    bounds.min.z = Math.min(bounds.min.z, z - .55);
    bounds.max.z = Math.max(bounds.max.z, z + .55);
  }
  bounds.min.y = -.1;
  bounds.max.y = 2.3;
  return bounds;
}

/** Extend the camera-to-aim distance while preserving the current bearing and pitch. */
export function fitDefenseBounds(camera: PerspectiveCamera, bounds: Box3, aim: Vector3): void {
  const { x, y, z } = camera.position;
  const horizontal = Math.hypot(x - aim.x, z - aim.z);
  const distance = Math.hypot(horizontal, y - aim.y);
  if (horizontal < .01 || bounds.isEmpty()) return;
  const sinYaw = (x - aim.x) / horizontal, cosYaw = (z - aim.z) / horizontal;
  const sinPitch = (y - aim.y) / distance, cosPitch = horizontal / distance;
  const tan = Math.tan(camera.fov * Math.PI / 360) / camera.zoom;
  const verticalShift = camera.view?.enabled ? Math.abs(2 * camera.view.offsetY / camera.view.fullHeight) : 0;
  const width = tan * camera.aspect * .8;
  const height = tan * Math.max(.4, .8 - verticalShift);
  let safe = distance;
  for (let corner = 0; corner < 8; corner++) {
    const dx = (corner & 1 ? bounds.max.x : bounds.min.x) - aim.x;
    const dy = (corner & 2 ? bounds.max.y : bounds.min.y) - aim.y;
    const dz = (corner & 4 ? bounds.max.z : bounds.min.z) - aim.z;
    const sideways = dx * cosYaw - dz * sinYaw;
    const radial = dx * sinYaw + dz * cosYaw;
    const vertical = dy * cosPitch - radial * sinPitch;
    const towardCamera = radial * cosPitch + dy * sinPitch;
    safe = Math.max(safe, towardCamera + Math.abs(sideways) / width,
      towardCamera + Math.abs(vertical) / height, towardCamera + camera.near + .1);
  }
  if (safe > distance) camera.position.sub(aim).multiplyScalar(safe / distance).add(aim);
}

type DefenseCameraMode = 'overview' | 'opportunity' | 'follow';

export class DefenseBroadcast {
  private mode: DefenseCameraMode = 'follow';
  private progress = 1;
  private active = false;
  private runCrossedLine = false;
  private readonly bounds = new Box3();
  private readonly aim = new Vector3();
  private readonly goal = new Vector3();
  private readonly start = new Vector3();
  private readonly startAim = new Vector3();
  private readonly previous = new Vector3();
  private readonly previousAim = new Vector3();

  reset(): void {
    this.mode = 'follow';
    this.active = false;
    this.progress = 1;
    this.runCrossedLine = false;
  }

  update(match: MatchSimulation, camera: PerspectiveCamera, look: Vector3, azimuth: number,
    framing: { height: number; distance: number; lookAhead: number; lookHeight: number }, seconds: number): void {
    const opportunity = match.interceptionOpportunity;
    const ballCarrierZ = match.owner === null ? match.ball.z : match.players[match.owner].position.z;
    const liveRun = match.localDefense && match.phase === 'live' && !match.passed;
    if (!match.localDefense || match.phase === 'ready') this.runCrossedLine = false;
    if (liveRun && (ballCarrierZ - match.los) * match.direction() > 0) this.runCrossedLine = true;
    const mode: DefenseCameraMode = !match.localDefense ? 'follow'
      : opportunity ? 'opportunity'
      : match.phase === 'ready' || !!match.flight || (liveRun && !this.runCrossedLine) ? 'overview' : 'follow';
    const wasActive = this.active;
    if (mode !== this.mode) {
      if (this.active) {
        this.start.copy(this.previous);
        this.startAim.copy(this.previousAim);
        this.progress = 0;
      }
      this.mode = mode;
    }
    this.active = true;
    this.aim.copy(look);
    this.goal.copy(camera.position);
    if (mode !== 'follow') {
      const pitch = Math.atan2(framing.height - framing.lookHeight, framing.distance + framing.lookAhead);
      const wideDistance = Math.hypot(framing.height - framing.lookHeight, framing.distance + framing.lookAhead);
      let distance = wideDistance;
      if (opportunity) {
        const p = match.players[opportunity.defender].position, point = opportunity.point;
        this.aim.set(p.x * .45 + point.x * .55, .95, p.z * .45 + point.z * .55);
        distance = Math.max(7.5, wideDistance * .41);
      } else {
        defensePlayerBounds(match.players, this.bounds).getCenter(this.aim);
      }
      const floorDistance = distance * Math.cos(pitch);
      this.goal.set(this.aim.x + Math.sin(azimuth) * floorDistance,
        this.aim.y + distance * Math.sin(pitch), this.aim.z + Math.cos(azimuth) * floorDistance);
    }
    if (this.progress < 1) {
      const duration = mode === 'opportunity' ? .32 : .35;
      this.progress = Math.min(1, this.progress + seconds / duration);
      const eased = 1 - (1 - this.progress) ** 3;
      camera.position.lerpVectors(this.start, this.goal, eased);
      look.lerpVectors(this.startAim, this.aim, eased);
    } else {
      const tracking = mode === 'follow' || !wasActive ? 1 : 1 - Math.exp(-seconds * 11);
      camera.position.lerpVectors(this.previous, this.goal, tracking);
      look.lerpVectors(this.previousAim, this.aim, tracking);
    }
    if (mode === 'overview') fitDefenseBounds(camera, this.bounds, look);
    this.previous.copy(camera.position);
    this.previousAim.copy(look);
  }
}
