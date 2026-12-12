import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import type { MotionKind, MotionManifest, PlayerIntent } from '../src/contracts';
import { FIELD, MatchSimulation } from '../src/core/match';
import {
  CATCH_CRADLE_TRANSITION_SECONDS,
  DUCK_RETRIGGER_COOLDOWN_SECONDS,
} from '../src/core/sim/match_rules';
import { PASS_RANGE_LIMITS, sampleGodotPass, solvePassTrajectory, YARDS_TO_WORLD } from '../src/core/passing';
import { angleDelta, STEP } from '../src/core/simulation';
import {
  BANNED_MOTION_CLIPS,
  isBannedMotionClip,
  JUMP_CATCH_CLIPS,
  JUMP_CATCH_HEIGHT_RANGE,
  JUMP_CATCH_LOB_PROBABILITY,
  JUMP_CATCH_PRE_TAKEOFF_SECONDS,
  rollCatchHeight,
  selectReceptionMotion,
} from '../src/logic/receiving';

const here = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(here, '..');
const coreManifest: MotionManifest = JSON.parse(readFileSync(resolve(rootDir, 'public/assets/motion.json'), 'utf8'));
const godotManifest: MotionManifest = JSON.parse(readFileSync(resolve(rootDir, 'public/assets/godot-motion-v1/motion.json'), 'utf8'));
const mocapManifest: MotionManifest = JSON.parse(readFileSync(resolve(rootDir, 'public/assets/mocap-20261208/motion.json'), 'utf8'));
const allSpecs = new Map([...coreManifest.clips, ...godotManifest.clips, ...mocapManifest.clips].map((c) => [c.name, c]));
const idle: PlayerIntent = { move: { x: 0, z: 0 }, sprint: true };

test('Task 1: Bullet > 15 yards forcibly converts to Lob, and any pass > 40 yards underthrows to exactly 40 yards', () => {
  assert.equal(PASS_RANGE_LIMITS.bulletMaxYards, 15);
  assert.equal(PASS_RANGE_LIMITS.lobMaxYards, 40);
  const bigBounds = { x: 20, z: 60 };

  // 12-yard bullet stays flat bullet
  const shortBullet = solvePassTrajectory({ x: 0, z: 0 }, { x: 0, z: -12 * YARDS_TO_WORLD }, { x: 0, z: 0 }, 1.0, bigBounds);
  assert.equal(shortBullet.high, false);
  assert.equal(shortBullet.forcedLob, false);
  assert.equal(shortBullet.underthrown, false);
  assert.ok(shortBullet.throwDistYards <= 15);

  // 18-yard bullet (> 15 yds) MUST convert to standard Lob
  const overBullet = solvePassTrajectory({ x: 0, z: 0 }, { x: 0, z: -18 * YARDS_TO_WORLD }, { x: 0, z: 0 }, 1.0, bigBounds);
  assert.equal(overBullet.high, true, 'Bullet > 15 yards must forcibly convert to Lob');
  assert.equal(overBullet.forcedLob, true);
  assert.equal(overBullet.charge, 0);
  assert.equal(overBullet.underthrown, false);

  // 50-yard pass (both bullet & lob) MUST clip landing spot to exact 40 yards along throw vector (underthrow)
  for (const ch of [0, 1]) {
    const deep = solvePassTrajectory({ x: 0, z: 0 }, { x: 3 * YARDS_TO_WORLD, z: -50 * YARDS_TO_WORLD }, { x: 0, z: 0 }, ch, bigBounds);
    assert.equal(deep.high, true);
    assert.equal(deep.underthrown, true);
    const landedYards = Math.hypot(deep.target.x, deep.target.z) / YARDS_TO_WORLD;
    assert.ok(Math.abs(landedYards - 40) < 0.05, `Expected landing clipped to 40 yds, got ${landedYards.toFixed(2)} yds`);
  }

  // Live MatchSimulation integration: >15yd bullet converts to Lob; >40yd pass underthrows & bounces incomplete
  const m = new MatchSimulation(allSpecs, 2026);
  m.snap();
  for (let i = 0; i < 40; i++) m.step(STEP, idle);
  m.players[0].position = { x: 0, z: m.los + 2 };
  m.players[2].position = { x: 0, z: m.players[0].position.z - 20 * FIELD.yard };
  m.players[2].velocity = { x: 0, z: 0 };
  assert.equal(m.requestPass(2, false, 1.0), true);
  for (let i = 0; i < 30 && !m.flight; i++) m.step(STEP, idle);
  assert.ok(m.flight, 'Pass should be in flight');
  assert.equal(m.flight.high, true, 'Live >15yd bullet pass must launch as Lob');

  // >40 yard throw underthrows and drops short at 40 yds
  const mDeep = new MatchSimulation(allSpecs, 777);
  mDeep.snap();
  for (let i = 0; i < 40; i++) mDeep.step(STEP, idle);
  mDeep.players[0].position = { x: 0, z: 24 }; // near own endzone
  mDeep.los = 24;
  mDeep.players[2].position = { x: 0, z: 24 - 48 * FIELD.yard }; // 48 yards away!
  mDeep.players[2].velocity = { x: 0, z: 0 };
  for (let i = 5; i < 10; i++) mDeep.players[i].position = { x: 12, z: -20 };
  assert.equal(mDeep.requestPass(2, false, 0.0), true);
  for (let i = 0; i < 30 && !mDeep.flight; i++) mDeep.step(STEP, idle);
  assert.ok(mDeep.flight);
  const liveDistYds = Math.hypot(mDeep.flight.to.x - mDeep.flight.from.x, mDeep.flight.to.z - mDeep.flight.from.z) / FIELD.yard;
  assert.ok(liveDistYds <= 40.05, `Live max flight must be <= 40 yds, got ${liveDistYds.toFixed(2)}`);
  assert.equal(mDeep.flight.underthrown, true);
});

test('Task 2: Lob passes trigger 50% JUMP_CATCH (2.1-2.4m height) with 0.30s-0.40s pre-takeoff sync', () => {
  assert.equal(JUMP_CATCH_LOB_PROBABILITY, 0.5);
  let seed = 1337;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  let jumpHits = 0;
  const N = 2000;
  for (let i = 0; i < N; i++) {
    const h = rollCatchHeight(true, rand);
    if (h >= JUMP_CATCH_HEIGHT_RANGE.min && h <= JUMP_CATCH_HEIGHT_RANGE.max) jumpHits++;
    else assert.equal(h, 1.22, 'Non-jump lob catch must be chest height');
  }
  const rate = jumpHits / N;
  assert.ok(rate >= 0.46 && rate <= 0.54, `Expected ~50% jump catch rate, got ${(rate * 100).toFixed(1)}%`);

  // Verify pre-takeoff timing in live flight: jump clip starts 0.30s..0.40s BEFORE ball arrival
  let verifiedJumpFlight = false;
  for (let s = 1; s <= 25 && !verifiedJumpFlight; s++) {
    const m = new MatchSimulation(allSpecs, s * 37);
    m.snap();
    for (let i = 0; i < 40; i++) m.step(STEP, idle);
    for (let i = 5; i < 10; i++) m.players[i].position = { x: 12, z: -20 };
    m.players[0].position = { x: 0, z: m.los + 2 };
    m.players[2].position = { x: 0, z: m.los - 12 };
    m.players[2].velocity = { x: 0, z: 0 };
    m.requestPass(2, false, 0.0);
    for (let i = 0; i < 30 && !m.flight; i++) m.step(STEP, idle);
    if (!m.flight?.isJumpCatch) continue;
    assert.ok(
      m.flight.to.y >= JUMP_CATCH_HEIGHT_RANGE.min && m.flight.to.y <= JUMP_CATCH_HEIGHT_RANGE.max,
      `Jump catch height ${m.flight.to.y} must be inside 2.1..2.4m`,
    );
    let takeoffRemaining = -1;
    let takeoffClip: string | undefined;
    for (let step = 0; step < 180 && m.flight; step++) {
      const rem = m.flight.duration - m.flight.elapsed;
      m.step(STEP, idle);
      const v = m.players[2].visual?.kind;
      if (v && JUMP_CATCH_CLIPS.includes(v) && takeoffRemaining < 0) {
        takeoffRemaining = rem;
        takeoffClip = v;
      }
    }
    assert.ok(takeoffClip && JUMP_CATCH_CLIPS.includes(takeoffClip as MotionKind), 'Must play verified jump catch clip');
    assert.ok(
      takeoffRemaining >= JUMP_CATCH_PRE_TAKEOFF_SECONDS.min - 0.03 &&
        takeoffRemaining <= JUMP_CATCH_PRE_TAKEOFF_SECONDS.max + 0.03,
      `Takeoff lead ${takeoffRemaining.toFixed(3)}s should be within 0.30s..0.40s`,
    );
    verifiedJumpFlight = true;
  }
  assert.equal(verifiedJumpFlight, true, 'At least one seeded lob must trigger and verify JUMP_CATCH');
});

test('Task 3: Duck step is strictly fixed to original clip.duration (no infinite hold) with 0.35s cooldown', () => {
  const duckSpec = allSpecs.get('duck')!;
  assert.ok(Math.abs(duckSpec.length - 2.06666666666667) < 0.001, 'Original duck clip duration is 2.0667s');

  const m = new MatchSimulation(allSpecs, 42);
  m.snap();
  for (let i = 0; i < 40; i++) m.step(STEP, idle);
  for (let i = 5; i < 10; i++) m.players[i].position = { x: 12, z: -20 };
  const p = m.players[0];
  p.position = { x: -4, z: m.los + 2 };
  p.stars = 3;

  m.gesture('duck_start');
  assert.equal(p.duck, true);
  assert.ok(Math.abs(p.duckDuration - duckSpec.length) < 0.001);

  // Simulate player holding/spamming duck input continuously during the clip — must NEVER extend duration!
  let activeTicks = 0;
  for (let tick = 0; tick < 200; tick++) {
    if (tick % 5 === 0) m.gesture('duck_start');
    const dirX = tick < 70 ? 1 : -1;
    m.step(STEP, { move: { x: dirX, z: 0 }, sprint: true });
    if (p.duck) activeTicks++;
    else break;
  }
  const actualDuration = activeTicks * STEP;
  assert.ok(
    Math.abs(actualDuration - duckSpec.length) <= STEP * 2.5,
    `Duck active duration ${actualDuration.toFixed(3)}s must strictly match clip.duration ${duckSpec.length.toFixed(3)}s`,
  );
  assert.equal(p.duck, false, 'Duck must immediately exit after clip.duration');

  // Re-trigger during 1.0s reload cooldown MUST be blocked
  assert.ok(p.duckWalkCooldownRemaining > 0.9, '1.0s duck reload cooldown must start on duck completion');
  m.gesture('duck_start');
  assert.equal(p.duck, false, 'Must not re-trigger during 1.0s post-completion reload cooldown');

  // After 1.0s reload cooldown elapses, the SAME player CAN trigger duck walk again in the same down!
  for (let i = 0; i < Math.ceil((DUCK_RETRIGGER_COOLDOWN_SECONDS + 0.08) / STEP); i++) {
    p.cooldown = 0;
    p.skillLockUntil = 0;
    m.step(STEP, idle);
  }
  assert.equal(p.duckWalkCooldownRemaining, 0, 'Reload cooldown must reach 0 after 1.0s');
  m.gesture('duck_start');
  assert.equal(p.duck, true, 'Same player can trigger duck walk again once 1.0s reload finishes');

  // Entering the next down (PRE_SNAP) resets reload cooldown cleanly!
  m.restart('home');
  m.snap();
  m.players[0].stars = 3;
  m.gesture('duck_start');
  assert.equal(m.players[0].duck, true, 'Fresh rising-edge trigger succeeds after next-down PRE_SNAP reset');
});

test('Task 4: Receiver running away from QB forcibly turns to face oncoming ball before catch (zero back-penetration)', () => {
  const m = new MatchSimulation(allSpecs, 101);
  m.snap();
  for (let i = 0; i < 40; i++) m.step(STEP, idle);
  for (let i = 5; i < 10; i++) m.players[i].position = { x: 12, z: -20 };
  // QB at z=10, receiver running STRAIGHT AWAY downfield (yaw = Math.PI -> facing -Z!)
  m.players[0].position = { x: 0, z: 10 };
  m.los = 10;
  const rec = m.players[2];
  rec.position = { x: 0, z: 0 };
  rec.velocity = { x: 0, z: -4.5 };
  rec.yaw = Math.PI; // Back squarely to QB at z=10!

  assert.equal(m.requestPass(2, false, 0.2), true);
  for (let i = 0; i < 30 && !m.flight; i++) m.step(STEP, idle);
  assert.ok(m.flight);

  let preCatchAngleToBall = Math.PI;
  for (let step = 0; step < 180 && m.flight; step++) {
    const rem = m.flight.duration - m.flight.elapsed;
    m.step(STEP, idle);
    if (rem <= 0.08 && m.flight) {
      const expectedYaw = Math.atan2(m.flight.from.x - rec.position.x, m.flight.from.z - rec.position.z);
      preCatchAngleToBall = Math.abs(angleDelta(rec.yaw, expectedYaw));
    }
  }
  assert.ok(
    preCatchAngleToBall < 0.45,
    `Receiver must turn to face oncoming ball before contact (remaining yaw error = ${preCatchAngleToBall.toFixed(2)} rad)`,
  );
  assert.ok(
    CATCH_CRADLE_TRANSITION_SECONDS >= 0.15 && CATCH_CRADLE_TRANSITION_SECONDS <= 0.20,
    'Post-catch cradle window must be 0.15s..0.20s',
  );
});

test('25–35 yard passes can finish in front of the hands and reject a ball already behind the receiver', () => {
  for (const yards of [25, 35]) {
    for (const behind of [false, true]) {
      const m = new MatchSimulation(allSpecs, 101);
      m.snap();
      const direction = m.direction();
      const start = { x: 0, z: -15 * direction, y: 1.5 };
      const to = { x: 0, z: start.z + yards * FIELD.yard * direction, y: 1.22 };
      const receiver = m.players[2];
      for (const player of m.players) player.position = { x: 11, z: 0 };
      receiver.position = { x: 0, z: to.z + (behind ? -1 : .38) * direction };
      receiver.yaw = direction > 0 ? 0 : Math.PI;
      m.owner = null;
      m.passed = true;
      m.phase = 'flight';
      m.flight = { from: start, to, elapsed: 1.12, duration: 1.8, arcHeight: 3, drag: .22, gravityScale: 1.7,
        target: 2, high: true, charge: 0, catchKind: 'catch', anticipated: false, tested: new Set(), handOffsetApplied: true };
      m.ball = sampleGodotPass(start, to, 1.8, 1.12, .22, 1.7).position;
      const rules = m as unknown as { advanceFlight(dt: number): void; random(): number };
      rules.random = () => 0;
      for (let i = 0; i < 70 && m.flight; i++) rules.advanceFlight(STEP);
      assert.ok(Math.abs(angleDelta(receiver.yaw, direction > 0 ? Math.PI : 0)) < 55 * Math.PI / 180);
      assert.equal(m.owner, behind ? null : 2, `${yards}yd catch behind=${behind}`);
    }
  }
});

test('Task 5: Banned clips (catch_turn / reveal_1 Tai Chi) have 0% probability everywhere', () => {
  for (const banned of ['catch_turn', 'catch_spin', 'spin_catch', 'reveal_1', 'godot_reveal_m1', 'taichi', 'tai_chi', 'taiji']) {
    assert.equal(isBannedMotionClip(banned), true, `${banned} must be blacklisted`);
  }
  assert.ok(BANNED_MOTION_CLIPS.has('catch_turn'));
  assert.ok(BANNED_MOTION_CLIPS.has('reveal_1'));

  // 1000 reception motion draws across all categories NEVER emit any banned clip
  const categories: MotionKind[] = ['catch', 'jump_catch', 'low_catch', 'one_hand'];
  for (const cat of categories) {
    for (let i = 0; i < 250; i++) {
      const clip = selectReceptionMotion(
        cat,
        {
          height: cat === 'jump_catch' ? 2.26 : cat === 'low_catch' ? 0.62 : 1.22,
          lateral: ((i % 7) - 3) * 0.25,
          edgeDistance: (i % 5) * 0.5 + 0.3,
          speed: (i % 6) * 1.1,
          turn: ((i % 5) - 2) * 0.35,
          stars: 3,
          variation: i / 250,
        },
        allSpecs,
      );
      assert.equal(isBannedMotionClip(clip), false, `selectReceptionMotion returned banned clip ${clip}`);
    }
  }

  // Verify actors.ts availableRevealClips never lists reveal_1 for any gender
  const actorsSrc = readFileSync(resolve(rootDir, 'src/render/actors.ts'), 'utf8');
  const revealBlock = actorsSrc.slice(actorsSrc.indexOf('availableRevealClips()'), actorsSrc.indexOf('get clip()'));
  assert.equal(revealBlock.includes("'reveal_1'"), false, 'availableRevealClips must never include reveal_1 (Tai Chi)');
});
