/** Right-stick vocabulary, independent of the DOM. Stroke history is bounded. */
export type StickGesture =
  | 'tap'
  | 'left'
  | 'right'
  | 'up'
  | 'down'
  | 'left_left'
  | 'right_right'
  | 'left_right'
  | 'right_left'
  | 'up_up'
  | 'down_down'
  | 'circle_cw'
  | 'circle_ccw'
  | 'duck_start'
  | 'duck_end';

export interface GestureMeta {
  /** Normalized drag distance ratio in [0..1] against 42px stick radius. */
  ratio?: number;
  /** 3-tier distance classification: 1=Hip Swivel (22%~48%), 2=Side Hop (48%~78%), 3=Double Cut (>=78%). */
  tier?: 1 | 2 | 3;
  /** Screen-space unit vector (+X right, +Y down) for true 360° / 8-way top-down dive direction. */
  dirX?: number;
  dirY?: number;
  source?: 'stick' | 'keyboard';
}

export interface LiveStickDrag {
  active: boolean;
  dx: number;
  dy: number;
  ratio: number;
  tier: 0 | 1 | 2 | 3;
  angle: number;
}

export const RIGHT_STICK_MAX_RADIUS = 42;

/**
 * Classifies right-stick drag ratio [0..1] into 3 evasion distance tiers:
 * - < 0.22: 0 (tap / below threshold)
 * - 0.22 ~ 0.48: 1 (Hip Swivel — fast, near-zero slowdown)
 * - 0.48 ~ 0.78: 2 (Side Hop — crisp 1.4m ~ 1.8m lateral leap)
 * - >= 0.78: 3 (Double Cut — full fake & break into open space)
 */
export function classifyRightStickTier(dragRatio: number): 0 | 1 | 2 | 3 {
  if (dragRatio >= 0.78) return 3;
  if (dragRatio >= 0.48) return 2;
  if (dragRatio >= 0.22) return 1;
  return 0;
}

type Direction = 'left' | 'right' | 'up' | 'down';

export class StickRecognizer {
  private points: { x: number; y: number }[] = [];
  private startTime = 0;
  private down = false;
  private held = false;
  private pending?: { direction: Direction; time: number };
  private output: { gesture: StickGesture; meta?: GestureMeta }[] = [];

  start(x: number, y: number, time: number): void {
    this.down = true;
    this.held = false;
    this.startTime = time;
    this.points = [{ x, y }];
  }

  move(x: number, y: number, time: number): void {
    if (!this.down) return;
    const last = this.points.at(-1)!;
    if (Math.hypot(x - last.x, y - last.y) > 2) {
      this.points.push({ x, y });
      if (this.points.length > 96) this.points.splice(1, 1);
    }
    this.tick(time);
  }

  tick(time: number): void {
    if (this.pending && time - this.pending.time > 250) {
      this.pending = undefined;
    }
    if (this.down && !this.held && time - this.startTime > 350) {
      const a = this.points[0],
        b = this.points.at(-1)!;
      if (b.y - a.y > 25 && Math.abs(b.x - a.x) < (b.y - a.y) * 0.8) {
        this.pending = undefined;
        this.held = true;
        this.output.push({ gesture: 'duck_start', meta: { source: 'stick' } });
      }
    }
  }

  end(x: number, y: number, time: number): void {
    if (!this.down) return;
    this.move(x, y, time);
    this.down = false;
    if (this.held) {
      this.output.push({ gesture: 'duck_end', meta: { source: 'stick' } });
      return;
    }
    const a = this.points[0],
      b = this.points.at(-1)!,
      distance = Math.hypot(b.x - a.x, b.y - a.y);
    let turn = 0,
      length = 0,
      previous: number | undefined;
    for (let i = 1; i < this.points.length; i++) {
      const p = this.points[i - 1],
        q = this.points[i],
        dx = q.x - p.x,
        dy = q.y - p.y,
        angle = Math.atan2(dy, dx);
      length += Math.hypot(dx, dy);
      if (previous !== undefined) turn += Math.atan2(Math.sin(angle - previous), Math.cos(angle - previous));
      previous = angle;
    }
    if (length > 110 && Math.abs(turn) > 4.5 && distance < length * 0.4) {
      this.pending = undefined;
      this.output.push({ gesture: turn > 0 ? 'circle_cw' : 'circle_ccw', meta: { source: 'stick' } });
      return;
    }
    // Detect a reversal inside a single continuous stroke as well as across two swipes.
    if (this.points.length > 2) {
      let peak = this.points[0];
      for (const p of this.points) if (Math.abs(p.x - a.x) > Math.abs(peak.x - a.x)) peak = p;
      if (Math.abs(peak.x - a.x) > 27 && Math.abs(b.x - peak.x) > 27 && (peak.x - a.x) * (b.x - peak.x) < 0) {
        this.pending = undefined;
        const g: StickGesture = peak.x > a.x ? 'right_left' : 'left_right';
        this.output.push({
          gesture: g,
          meta: { ratio: 1, tier: 3, dirX: g === 'left_right' ? 1 : -1, dirY: 0, source: 'stick' },
        });
        return;
      }
    }
    const ratio = Math.min(1, distance / RIGHT_STICK_MAX_RADIUS);
    const tier = classifyRightStickTier(ratio);
    if (tier === 0) {
      if (time - this.startTime < 300) this.output.push({ gesture: 'tap', meta: { ratio, source: 'stick' } });
      return;
    }
    const dx = b.x - a.x,
      dy = b.y - a.y,
      direction: Direction = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : dy < 0 ? 'up' : 'down';
    const meta: GestureMeta = {
      ratio,
      tier,
      dirX: distance > 1e-4 ? dx / distance : 0,
      dirY: distance > 1e-4 ? dy / distance : 0,
      source: 'stick',
    };
    if (this.pending && time - this.pending.time <= 250) {
      const combo = this.pending.direction + '_' + direction;
      if (['left_left', 'right_right', 'left_right', 'right_left', 'up_up', 'down_down'].includes(combo)) {
        this.output.push({ gesture: combo as StickGesture, meta: { ...meta, tier: 3 } });
        this.pending = undefined;
        return;
      }
    }
    this.output.push({ gesture: direction, meta });
    this.pending = { direction, time };
  }

  getLiveDrag(): LiveStickDrag {
    if (!this.down || this.points.length === 0) {
      return { active: false, dx: 0, dy: 0, ratio: 0, tier: 0, angle: 0 };
    }
    const a = this.points[0];
    const b = this.points.at(-1)!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.hypot(dx, dy);
    const ratio = Math.min(1, dist / RIGHT_STICK_MAX_RADIUS);
    const tier = classifyRightStickTier(ratio);
    return { active: true, dx, dy, ratio, tier, angle: Math.atan2(dy, dx) };
  }

  read(time: number): StickGesture | undefined {
    this.tick(time);
    return this.output.shift()?.gesture;
  }

  readWithMeta(time: number): { gesture: StickGesture; meta?: GestureMeta } | undefined {
    this.tick(time);
    return this.output.shift();
  }

  reset(): void {
    this.points = [];
    this.down = false;
    this.held = false;
    this.pending = undefined;
    this.output = [];
  }
}
