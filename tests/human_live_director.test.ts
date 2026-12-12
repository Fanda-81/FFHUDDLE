import test from 'node:test';
import assert from 'node:assert/strict';
import { generateHumanCursorPath, HUMAN_CURSOR_CONFIG } from '../src/live/HumanCursorSim';
import {
  HUMAN_DIRECTOR_CONFIG,
  sampleNextUiBreakMs,
  samplePreSnapDelayMs,
} from '../src/live/HumanLikeDirector';

function seededRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

test('HumanCursorSim: generates bowed paths with ~20% overshoot (6~14px) and exact endpoint settle', () => {
  const rng = seededRng(20261211);
  let overshoots = 0;
  const total = 400;

  for (let i = 0; i < total; i++) {
    const res = generateHumanCursorPath({ x: 100, y: 120 }, { x: 520, y: 380 }, 36, rng);
    assert.ok(res.points.length >= 20, 'Path should have smooth intermediate frames');
    const last = res.points[res.points.length - 1];
    assert.ok(Math.hypot(last.x - 520, last.y - 380) < 0.01, 'Path must settle accurately on target');
    if (res.didOvershoot) {
      overshoots++;
      assert.ok(
        res.overshootPx >= HUMAN_CURSOR_CONFIG.overshootMinPx &&
          res.overshootPx <= HUMAN_CURSOR_CONFIG.overshootMaxPx,
        `Overshoot ${res.overshootPx.toFixed(1)}px must fall within 6~14px`,
      );
    }
  }

  const rate = overshoots / total;
  assert.ok(rate >= 0.14 && rate <= 0.27, `Expected ~20% overshoot rate, got ${(rate * 100).toFixed(1)}%`);
  assert.equal(HUMAN_CURSOR_CONFIG.preClickPauseMinMs, 180);
  assert.equal(HUMAN_CURSOR_CONFIG.preClickPauseMaxMs, 550);
});

test('HumanLikeDirector: aperiodic UI break intervals (2.5~8.0 min) and pre-snap hesitation (0.8~4.2s) stay strictly bounded & non-periodic', () => {
  const rng = seededRng(998877);
  const preSnaps: number[] = [];
  const uiBreaks: number[] = [];

  for (let i = 0; i < 300; i++) {
    const ps = samplePreSnapDelayMs(rng);
    assert.ok(
      ps >= HUMAN_DIRECTOR_CONFIG.preSnapMinMs && ps <= HUMAN_DIRECTOR_CONFIG.preSnapMaxMs,
      `Pre-snap ${ps.toFixed(0)}ms outside 0.8s~4.2s`,
    );
    preSnaps.push(ps);

    const ub = sampleNextUiBreakMs(rng);
    assert.ok(
      ub >= HUMAN_DIRECTOR_CONFIG.uiBreakMinMs && ub <= HUMAN_DIRECTOR_CONFIG.uiBreakMaxMs,
      `UI break ${ub.toFixed(0)}ms outside 2.5~8.0 min`,
    );
    uiBreaks.push(ub);
  }

  // Verify genuine variance (not fixed constant intervals!)
  const meanPs = preSnaps.reduce((a, b) => a + b, 0) / preSnaps.length;
  const stdPs = Math.sqrt(preSnaps.reduce((s, x) => s + (x - meanPs) ** 2, 0) / preSnaps.length);
  assert.ok(stdPs > 650, `Pre-snap delay must vary naturally, std=${stdPs.toFixed(1)}ms`);

  const meanUb = uiBreaks.reduce((a, b) => a + b, 0) / uiBreaks.length;
  const stdUb = Math.sqrt(uiBreaks.reduce((s, x) => s + (x - meanUb) ** 2, 0) / uiBreaks.length);
  assert.ok(stdUb > 70_000, `UI break spacing must be strongly aperiodic, std=${(stdUb / 1000).toFixed(1)}s`);

  // Verify low-frequency locker probability (10%~15%) & hand-draw probability (~25%)
  assert.ok(
    HUMAN_DIRECTOR_CONFIG.lockerAfterEventProb >= 0.10 && HUMAN_DIRECTOR_CONFIG.lockerAfterEventProb <= 0.15,
  );
  assert.equal(HUMAN_DIRECTOR_CONFIG.handDrawWhenPlaybookOpenProb, 0.25);
});
