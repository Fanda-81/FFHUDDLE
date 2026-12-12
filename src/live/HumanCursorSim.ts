/**
 * Human-Like Mouse Kinematics Simulator (src/live/HumanCursorSim.ts)
 *
 * Dev-only Live Studio module (`live.html`; 100% excluded from production `dist/`).
 * Models natural desktop player pointer movement:
 *   - Smooth acceleration -> fast mid-flight -> target deceleration (S-curve)
 *   - Subtle organic arc bow + micro-hand jitter (damping smoothly on arrival)
 *   - ~20% chance of slight 6~14px overshoot followed by natural pull-back correction
 *   - 0.18s ~ 0.55s human reading pause before every click (zero instant teleports)
 *   - Hidden completely during active keyboard gameplay; enters/exits smoothly via screen edges
 */

export interface CursorPoint {
  x: number;
  y: number;
}

export const HUMAN_CURSOR_CONFIG = {
  overshootProbability: 0.20,
  overshootMinPx: 6,
  overshootMaxPx: 14,
  preClickPauseMinMs: 180,
  preClickPauseMaxMs: 550,
  jitterAmplitudePx: 1.45,
  arcBowRatioMin: 0.04,
  arcBowRatioMax: 0.13,
  moveMinMs: 320,
  moveMaxMs: 980,
  fadeDurationMs: 280,
} as const;

export interface HumanPathSample {
  x: number;
  y: number;
  t: number;
}

/** Smooth human-like Fitts-law S-curve: fast ease-in, quick cruise, gentle deceleration on target. */
function humanEase(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  // Quintic smoothstep skewed slightly toward faster start & longer precision settle
  const s = Math.pow(t, 0.88);
  return s * s * s * (s * (s * 6 - 15) + 10);
}

/**
 * Pure kinematic path generator (unit-testable!):
 * Produces a bowed, micro-jittered human trajectory with optional 6~14px overshoot + correction.
 */
export function generateHumanCursorPath(
  from: CursorPoint,
  to: CursorPoint,
  steps = 36,
  rand: () => number = Math.random,
): { points: HumanPathSample[]; didOvershoot: boolean; overshootPx: number } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);
  const didOvershoot = dist > 48 && rand() < HUMAN_CURSOR_CONFIG.overshootProbability;
  const overshootPx = didOvershoot
    ? HUMAN_CURSOR_CONFIG.overshootMinPx +
      rand() * (HUMAN_CURSOR_CONFIG.overshootMaxPx - HUMAN_CURSOR_CONFIG.overshootMinPx)
    : 0;

  const dirX = dist > 1e-4 ? dx / dist : 1;
  const dirY = dist > 1e-4 ? dy / dist : 0;
  const perpX = -dirY;
  const perpY = dirX;

  const bowSign = rand() < 0.5 ? -1 : 1;
  const bowRatio =
    HUMAN_CURSOR_CONFIG.arcBowRatioMin +
    rand() * (HUMAN_CURSOR_CONFIG.arcBowRatioMax - HUMAN_CURSOR_CONFIG.arcBowRatioMin);
  const bowPx = Math.min(44, dist * bowRatio) * bowSign;
  const jitterSeedA = rand() * Math.PI * 2;
  const jitterSeedB = rand() * Math.PI * 2;

  // Primary approach target (either final `to` or slightly past `to` when overshooting)
  const apexTarget: CursorPoint = didOvershoot
    ? {
        x: to.x + dirX * overshootPx + perpX * (rand() * 5 - 2.5),
        y: to.y + dirY * overshootPx + perpY * (rand() * 5 - 2.5),
      }
    : to;

  const primarySteps = didOvershoot ? Math.max(12, Math.round(steps * 0.78)) : steps;
  const correctSteps = didOvershoot ? Math.max(6, steps - primarySteps) : 0;
  const points: HumanPathSample[] = [];

  for (let i = 0; i <= primarySteps; i++) {
    const rawT = i / primarySteps;
    const u = humanEase(rawT);
    const arc = Math.sin(Math.PI * u) * bowPx;
    const jitterEnv = Math.sin(Math.PI * rawT) * (1 - rawT * 0.65);
    const jx =
      (Math.sin(rawT * 17 + jitterSeedA) * 0.65 + Math.cos(rawT * 29 + jitterSeedB) * 0.35) *
      HUMAN_CURSOR_CONFIG.jitterAmplitudePx *
      jitterEnv;
    const jy =
      (Math.cos(rawT * 19 + jitterSeedB) * 0.65 + Math.sin(rawT * 31 + jitterSeedA) * 0.35) *
      HUMAN_CURSOR_CONFIG.jitterAmplitudePx *
      jitterEnv;
    points.push({
      x: from.x + (apexTarget.x - from.x) * u + perpX * arc + jx,
      y: from.y + (apexTarget.y - from.y) * u + perpY * arc + jy,
      t: (i / steps),
    });
  }

  if (didOvershoot) {
    for (let j = 1; j <= correctSteps; j++) {
      const rawT = j / correctSteps;
      const u = humanEase(rawT);
      points.push({
        x: apexTarget.x + (to.x - apexTarget.x) * u,
        y: apexTarget.y + (to.y - apexTarget.y) * u,
        t: (primarySteps + j) / steps,
      });
    }
  }

  return { points, didOvershoot, overshootPx };
}

export class HumanCursorSim {
  readonly root = document.createElement('div');
  private readonly badge = document.createElement('span');
  private ripple?: Animation;
  point: CursorPoint = { x: 0, y: 0 };
  tips = false; // Default OFF: zero non-human narration bubbles on livestream
  private visible = false;

  constructor(private readonly frame: HTMLElement) {
    this.root.className = 'studio-pointer human-cursor';
    this.root.setAttribute('aria-hidden', 'true');
    // Authentic crisp desktop arrow pointer (subtle & natural, not a cartoonish demo cursor)
    this.root.innerHTML = `<svg class="human-arrow" viewBox="0 0 28 32" width="22" height="26">
      <path d="M3 2 L24 17 L14.5 18.5 L19.2 27.5 L15.4 29.5 L10.7 20.5 L4.5 26 Z"
        fill="#FFFFFF" stroke="#111827" stroke-width="2.1" stroke-linejoin="round"/>
    </svg><i class="human-ripple"></i>`;
    this.badge.className = 'studio-tip';
    this.badge.hidden = true;
    this.root.append(this.badge);
    this.root.style.opacity = '0';
    this.root.hidden = true;
    frame.append(this.root);
  }

  place(pt: CursorPoint): void {
    this.point = pt;
    const rect = this.frame.getBoundingClientRect();
    this.root.style.transform = `translate3d(${(pt.x - rect.left).toFixed(1)}px,${(pt.y - rect.top).toFixed(1)}px,0)`;
    this.root.classList.toggle('tip-left', pt.x > rect.left + rect.width * 0.58);
    this.root.classList.toggle('tip-above', pt.y > rect.bottom - 95);
  }

  label(text: string): void {
    if (this.badge.textContent !== text) this.badge.textContent = text;
    this.badge.hidden = !this.tips || !text;
  }

  show(): void {
    this.visible = true;
    this.root.hidden = false;
    this.root.style.opacity = '1';
  }

  hideImmediately(): void {
    this.visible = false;
    this.root.style.opacity = '0';
    this.root.hidden = true;
    this.badge.hidden = true;
  }

  /** Smoothly enters from a natural screen edge when beginning UI interaction. */
  async enterFromEdge(signal: AbortSignal, rand: () => number = Math.random): Promise<void> {
    if (this.visible || signal.aborted) return;
    const rect = this.frame.getBoundingClientRect();
    const edgePt: CursorPoint = {
      x: rect.left + rect.width * (0.62 + rand() * 0.30),
      y: rect.top + rect.height * (0.78 + rand() * 0.16),
    };
    this.place(edgePt);
    this.root.hidden = false;
    this.visible = true;
    await this.animateMs(HUMAN_CURSOR_CONFIG.fadeDurationMs, signal, (u) => {
      this.root.style.opacity = String(u);
    });
  }

  /** Smoothly drifts toward the nearest frame edge and fades out after UI clicks finish. */
  async driftOutAndHide(signal: AbortSignal, rand: () => number = Math.random): Promise<void> {
    if (!this.visible || signal.aborted) {
      this.hideImmediately();
      return;
    }
    const rect = this.frame.getBoundingClientRect();
    const exitPt: CursorPoint = {
      x: rect.right - 14 - rand() * 36,
      y: rect.top + rect.height * (0.55 + rand() * 0.32),
    };
    const path = generateHumanCursorPath(this.point, exitPt, 24, rand).points;
    await this.animateMs(420 + rand() * 220, signal, (u) => {
      const idx = Math.min(path.length - 1, Math.floor(u * (path.length - 1)));
      this.place(path[idx]);
      if (u > 0.45) {
        this.root.style.opacity = String(Math.max(0, 1 - (u - 0.45) / 0.55));
      }
    });
    this.hideImmediately();
  }

  /** Moves along a human-like bowed + jittered + occasional-overshoot trajectory to `dest`. */
  async moveTo(
    destFn: () => CursorPoint | undefined,
    signal: AbortSignal,
    rand: () => number = Math.random,
    speedMul = 1.0,
  ): Promise<CursorPoint | undefined> {
    if (signal.aborted) return undefined;
    if (!this.visible) await this.enterFromEdge(signal, rand);
    const dest = destFn();
    if (!dest || signal.aborted) return undefined;

    const dist = Math.hypot(dest.x - this.point.x, dest.y - this.point.y);
    const baseMs =
      HUMAN_CURSOR_CONFIG.moveMinMs +
      Math.min(HUMAN_CURSOR_CONFIG.moveMaxMs - HUMAN_CURSOR_CONFIG.moveMinMs, dist * 0.95);
    const durationMs = Math.max(220, Math.round((baseMs * (0.85 + rand() * 0.35)) / speedMul));
    const { points } = generateHumanCursorPath(this.point, dest, Math.max(18, Math.round(durationMs / 16)), rand);

    await this.animateMs(durationMs, signal, (u) => {
      const idx = Math.max(0, Math.min(points.length - 1, Math.floor(u * (points.length - 1))));
      this.place(points[idx]);
    });
    const finalDest = destFn() ?? dest;
    if (!signal.aborted) this.place(finalDest);
    return finalDest;
  }

  /** Moves organically onto an element (with tiny natural offset inside bounds), pauses to read, then clicks. */
  async clickElement(
    el: HTMLElement | null,
    signal: AbortSignal,
    rand: () => number = Math.random,
    tipText = '',
  ): Promise<boolean> {
    if (!el || !el.isConnected || !el.getClientRects().length || signal.aborted) return false;
    if (tipText) this.label(tipText);
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    await this.sleep(45, signal);
    if (signal.aborted || !el.isConnected) return false;

    const jitterX = (rand() * 2 - 1) * 0.16;
    const jitterY = (rand() * 2 - 1) * 0.16;
    const getPt = (): CursorPoint | undefined => {
      if (!el.isConnected || !el.getClientRects().length) return undefined;
      const r = el.getBoundingClientRect();
      return {
        x: r.left + r.width * (0.5 + jitterX),
        y: r.top + r.height * (0.5 + jitterY),
      };
    };

    const landed = await this.moveTo(getPt, signal, rand);
    if (!landed || signal.aborted || !el.isConnected) return false;

    // Realistic human reading/decision pause before click (0.18s ~ 0.55s)
    const preClickMs =
      HUMAN_CURSOR_CONFIG.preClickPauseMinMs +
      rand() * (HUMAN_CURSOR_CONFIG.preClickPauseMaxMs - HUMAN_CURSOR_CONFIG.preClickPauseMinMs);
    await this.sleep(preClickMs, signal);
    if (signal.aborted || !el.isConnected) return false;

    this.pulseClick();
    el.click();
    return true;
  }

  pulseClick(): void {
    this.ripple?.cancel();
    const el = this.root.querySelector<HTMLElement>('.human-ripple');
    if (el) {
      this.ripple = el.animate(
        [
          { transform: 'scale(0.25)', opacity: 0.55 },
          { transform: 'scale(1.85)', opacity: 0 },
        ],
        { duration: 240, easing: 'ease-out' },
      );
    }
    this.root.querySelector('.human-arrow')?.animate([{ scale: '0.84' }, { scale: '1' }], { duration: 130 });
  }

  /** Simulates organic human mouse drag on the SVG hand-drawn playbook canvas. */
  async dragStroke(
    stageEl: HTMLElement,
    normPoints: readonly [number, number][],
    signal: AbortSignal,
    rand: () => number = Math.random,
  ): Promise<void> {
    const svg = stageEl.querySelector('svg');
    if (!svg || normPoints.length < 2 || signal.aborted) return;
    const toClient = (nx: number, ny: number): CursorPoint => {
      const r = svg.getBoundingClientRect();
      return { x: r.left + nx * r.width, y: r.top + ny * r.height };
    };
    const startPt = toClient(normPoints[0][0], normPoints[0][1]);
    await this.moveTo(() => startPt, signal, rand);
    if (signal.aborted) return;

    await this.sleep(160 + rand() * 180, signal);
    if (signal.aborted) return;

    const pid = 9;
    const fire = (type: string, pt: CursorPoint, buttons: number) => {
      stageEl.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId: pid,
          pointerType: 'mouse',
          isPrimary: true,
          clientX: pt.x,
          clientY: pt.y,
          buttons,
          button: 0,
        }),
      );
    };

    this.show();
    fire('pointerdown', startPt, 1);

    const segs = normPoints.length - 1;
    const totalMs = Math.round(680 + rand() * 480);
    await this.animateMs(totalMs, signal, (u) => {
      const scaled = u * segs;
      const idx = Math.min(segs - 1, Math.floor(scaled));
      const f = scaled - idx;
      const nx = normPoints[idx][0] + (normPoints[idx + 1][0] - normPoints[idx][0]) * f;
      const ny = normPoints[idx][1] + (normPoints[idx + 1][1] - normPoints[idx][1]) * f;
      const base = toClient(nx, ny);
      const wobble = Math.sin(u * Math.PI) * 1.6;
      const pt = {
        x: base.x + (rand() * 2 - 1) * wobble,
        y: base.y + (rand() * 2 - 1) * wobble,
      };
      this.place(pt);
      fire('pointermove', pt, 1);
    });

    const endPt = toClient(normPoints[segs][0], normPoints[segs][1]);
    this.place(endPt);
    fire('pointerup', endPt, 0);
  }

  private sleep(ms: number, signal: AbortSignal): Promise<void> {
    return this.animateMs(ms, signal, () => {});
  }

  private animateMs(ms: number, signal: AbortSignal, step: (u: number) => void): Promise<void> {
    return new Promise<void>((resolve) => {
      if (signal.aborted) {
        resolve();
        return;
      }
      const start = performance.now();
      let raf = 0;
      const done = () => {
        cancelAnimationFrame(raf);
        signal.removeEventListener('abort', done);
        resolve();
      };
      signal.addEventListener('abort', done, { once: true });
      const tick = (now: number) => {
        if (signal.aborted) {
          done();
          return;
        }
        const u = Math.max(0, Math.min(1, (now - start) / Math.max(1, ms)));
        step(u);
        if (u >= 1) done();
        else raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    });
  }

  dispose(): void {
    this.ripple?.cancel();
    this.root.remove();
  }
}
