import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PerspectiveCamera } from 'three';
import type { ClipSpec, MotionKind } from '../src/contracts';
import {
  DUCK_RELOAD_COOLDOWN_SECONDS,
  EVASION_CONFIG,
  FIELD,
  MatchRules,
  resolveTopDownDiveDirection,
} from '../src/core/sim/match_rules';
import { MatchSimulation } from '../src/core/match';
import { GAMEPLAY_V21 } from '../src/core/gameplay_v21';
import { STEP } from '../src/core/simulation';
import { classifyRightStickTier, StickRecognizer } from '../src/controllers/stick_gestures';
import { MOTION_LIBRARY } from '../src/motion/library';
import {
  COLLISION_CONFIG,
  createCollisionResult,
  solvePlayerCollisions,
  type CollisionActor,
} from '../src/simulation/PlayerCollisionSolver';
import { HighlightRecorder } from '../src/replay/HighlightRecorder';
import { HighlightActorSwapper } from '../src/replay/HighlightActorSwapper';
import { ImpactReplayDirector } from '../src/replay/ImpactReplayDirector';

function loadAllSpecs(): ReadonlyMap<MotionKind, ClipSpec> {
  const clips = ['motion.json', 'qb/motion.json', 'mocap-20261208/motion.json'].flatMap(
    (f) => JSON.parse(readFileSync('public/assets/' + f, 'utf8')).clips as ClipSpec[],
  );
  return new Map(clips.map((c) => [c.name as MotionKind, c]));
}

const specs = loadAllSpecs();
const idle = { move: { x: 0, z: 0 }, sprint: false };

test('Module 1: Soft-capsule PlayerCollisionSolver prevents ghosting, damps normal speed 65%~85%, and triggers blocked-lane fast flag pull (<=0.12s, 95%~98%)', () => {
  assert.equal(COLLISION_CONFIG.capsuleRadius, 0.42);
  assert.equal(COLLISION_CONFIG.minCenterDist, 0.84);
  assert.equal(COLLISION_CONFIG.iterations, 2);
  assert.ok(COLLISION_CONFIG.carrierNormalDamp >= 0.65 && COLLISION_CONFIG.carrierNormalDamp <= 0.85);
  assert.ok(COLLISION_CONFIG.blockedPullWindowSec <= 0.12);
  assert.ok(COLLISION_CONFIG.blockedPullAccuracy >= 0.95 && COLLISION_CONFIG.blockedPullAccuracy <= 0.98);

  // Carrier charging directly into a stationary defender at 5.6 m/s
  const carrier: CollisionActor = {
    team: 'home',
    position: { x: 0, z: 0 },
    velocity: { x: 0, z: -5.6 },
    yaw: Math.PI,
    speed: 5.6,
  };
  const defender: CollisionActor = {
    team: 'away',
    position: { x: 0, z: -0.50 },
    velocity: { x: 0, z: 0 },
    yaw: 0,
    speed: 0,
  };
  const res = createCollisionResult();
  solvePlayerCollisions(
    [carrier, defender],
    {
      ownerIndex: 0,
      possessionTeam: 'home',
      attackDirection: -1,
      normalCarrierSpeed: 5.6,
      halfWidth: FIELD.halfWidth,
      halfLength: FIELD.halfLength,
      dt: STEP,
      totalTime: 1.0,
    },
    res,
  );
  const sep = Math.hypot(defender.position.x - carrier.position.x, defender.position.z - carrier.position.z);
  assert.ok(sep >= 0.835, `Expected solid capsule separation >= 0.84m, got ${sep.toFixed(3)}m`);
  assert.ok(Math.abs(carrier.velocity.z) < 5.6 * 0.40, `Expected 65%~85% normal damping, got vz=${carrier.velocity.z.toFixed(2)}`);
  assert.equal(res.isBlockedByDefenders, true, 'Head-on collision dropping speed < 50% must set isBlockedByDefenders');
  assert.equal(carrier.isBlockedByDefenders, true);

  // End-to-end blocked-lane fast flag pull in MatchRules
  const m = new MatchRules(specs, () => 0.10);
  m.autoPlay = false;
  m.defenseAssist = false;
  m.snap();
  for (let i = 0; i < 40; i++) m.step(STEP, idle);
  const c = m.players[0];
  const d = m.players[5];
  c.position = { x: 0, z: 5 };
  c.velocity = { x: 0, z: -5.2 };
  c.speed = 5.2;
  c.yaw = Math.PI;
  c.isBlockedByDefenders = true;
  d.position = { x: 0, z: 4.1 };
  d.yaw = 0;
  d.cooldown = 0;
  d.recovery = 0;
  d.attempt = undefined;
  m.requestFlagPull(5, 'up', true);
  assert.ok(d.attempt, 'Defender attempt must start');
  assert.ok(d.attempt!.contact <= 0.12, `Blocked-lane pull contact window must be <= 0.12s, got ${d.attempt!.contact}`);
  for (let i = 0; i < 12 && m.phase !== 'dead'; i++) m.step(STEP, idle);
  assert.equal(m.phase, 'dead', 'Blocked-lane fast flag pull must resolve swiftly');
  assert.equal(m.lastResult, '拔旗');
});

test('Module 2: Top-down 360° & 8-way high-speed dive has zero wind-up pause, 1.35x~1.50x burst, <35° magnetic aim, and Christmas foam-pit TD replay is disabled', () => {
  // 1) Pure 8-way diagonal top-down direction (screen up-right -> world +X, -Z when screenDir=1)
  const diag = resolveTopDownDiveDirection({ x: 1, y: -1 }, 1);
  assert.ok(diag.x > 0.68 && diag.z < -0.68, `Expected diagonal (+X, -Z), got (${diag.x.toFixed(2)}, ${diag.z.toFixed(2)})`);

  // 2) Magnetic aim within < 35° of nearby carrier
  const mag = resolveTopDownDiveDirection({ x: 0, y: -1 }, 1, { x: 0.7, z: -2.2, vx: 0, vz: 0 });
  assert.ok(mag.x > 0.12 && mag.z < -0.9, `Expected gentle magnetic blend toward carrier, got (${mag.x.toFixed(2)}, ${mag.z.toFixed(2)})`);

  // 3) Live high-speed dive impulse on frame 0 (no wind-up pause!) + 1.40x~1.60x animation rate
  assert.ok(GAMEPLAY_V21.skills.dive.animation >= 1.40 && GAMEPLAY_V21.skills.dive.animation <= 1.60);
  const m = new MatchSimulation(specs, 77);
  m.restart('away');
  m.defenseAssist = false;
  m.snap();
  for (let i = 0; i < 40; i++) m.step(STEP, idle);
  const def = m.players[0];
  const carrier = m.players[m.owner!];
  def.stars = 3;
  def.cooldown = 0;
  def.recovery = 0;
  def.attempt = undefined;
  def.position = { x: 0, z: 0 };
  carrier.position = { x: 1.5, z: -1.5 }; // ~2.12m diagonal away
  m.controlled = 0;
  // Trigger explicit diagonal right-stick 360° dive vector
  m.gesture('right', { dirX: 0.707, dirY: -0.707, ratio: 0.9, tier: 3, source: 'stick' });
  assert.equal(def.action?.kind, 'dive', 'Diagonal swipe beyond reach range must launch dive immediately');
  assert.ok(def.speed >= 7.2, `Frame-0 dive launch must inject 1.35x~1.50x high-speed impulse, got ${def.speed.toFixed(2)} m/s`);

  // 4) Christmas foam-pit TD replay MUST be disabled, while diving flag pull & non-foam TD remain enabled!
  const camera = new PerspectiveCamera(45, 16 / 9, 0.1, 200);
  const recorder = new HighlightRecorder();
  const swapper = new HighlightActorSwapper({
    getFieldActors: () => [],
    getRosterLook: () => ({ gender: 'male', outfit: 0, hair: 0, hairColor: 0, skin: 0, number: 1, shoe: 0, glove: 0, headgear: 0 }),
    getScene: () => ({ add() {}, remove() {} } as never),
    getAsset: () => undefined,
  });
  const makeDirector = (hasFoamPit: boolean) => {
    const dir = new ImpactReplayDirector({
      camera,
      recorder,
      swapper,
      overlay: { showSlash() {}, enter() {}, triggerClimaxHit() {}, exit() {}, hideImmediate() {} },
      lights: {},
      getActors: () => [],
      getBall: () => undefined,
      getActorIdentity: () => ({ name: 'PLAYER', number: 1 }),
      getPlaySerial: () => 5,
      isPcMode: () => false,
      hasFoamPit: () => hasFoamPit,
      restoreCameraViewOffset: () => {},
    });
    dir.setMode('all');
    return dir;
  };
  const xmasDir = makeDirector(true);
  assert.equal(
    xmasDir.onHighlightEvent({
      type: 'touchdown',
      actorId: '0',
      actorIndex: 0,
      position: { x: 0, y: 1, z: -22 },
      title: 'TD',
      subtitle: 'TD',
      tone: 'gold',
    }),
    false,
    'Christmas foam-pit stadium must NOT trigger slow-mo TD replay',
  );
  assert.equal(
    xmasDir.onHighlightEvent({
      type: 'diving_flag_pull',
      actorId: '5',
      actorIndex: 5,
      position: { x: 0, y: 1, z: -5 },
      title: 'PULL',
      subtitle: 'PULL',
      tone: 'gold',
    }),
    true,
    'Christmas stadium still triggers diving flag-pull highlight replays',
  );
  const szDir = makeDirector(false);
  assert.equal(
    szDir.onHighlightEvent({
      type: 'touchdown',
      actorId: '0',
      actorIndex: 0,
      position: { x: 0, y: 1, z: -22 },
      title: 'TD',
      subtitle: 'TD',
      tone: 'gold',
    }),
    true,
    'Non-foam-pit stadium (Shenzhen/Montreal) still triggers TD highlight replay',
  );
});

test('Module 3: Tight 0.06s~0.11s crossfades, 3-tier distance evasion mapping + non-repeat lock, and 1.0s duck reload cooldown', () => {
  // 1) All core locomotion/evasion/catch crossfades strictly in [0.06s, 0.11s]
  for (const clip of ['idle', 'jog', 'run', 'backpedal', 'cut_left', 'cut_right', 'juke', 'hop_right', 'spin_left', 'spin_right', 'catch'] as const) {
    const fi = MOTION_LIBRARY[clip]?.fadeIn ?? 0;
    assert.ok(fi >= 0.06 && fi <= 0.11, `Expected ${clip}.fadeIn in [0.06, 0.11], got ${fi}`);
  }

  // 2) 3-Tier right-stick classification & live drag telemetry
  assert.equal(classifyRightStickTier(0.10), 0);
  assert.equal(classifyRightStickTier(0.32), 1);
  assert.equal(classifyRightStickTier(0.62), 2);
  assert.equal(classifyRightStickTier(0.90), 3);

  const rec = new StickRecognizer();
  rec.start(100, 100, 0);
  rec.move(115, 100, 30); // ~35.7% drag -> Tier 1
  assert.equal(rec.getLiveDrag().tier, 1);
  rec.end(115, 100, 60);
  const ev1 = rec.readWithMeta(70);
  assert.equal(ev1?.gesture, 'right');
  assert.equal(ev1?.meta?.tier, 1);

  // 3) Tier 1 -> Hip Swivel (spin), Tier 2 -> Side Hop (juke/hop_right), Tier 3 -> Double Cut (juke_rl*) + non-repeat lock
  const m = new MatchSimulation(specs, 99);
  m.autoPlay = false;
  m.snap();
  for (let i = 0; i < 40; i++) m.step(STEP, idle);
  for (let k = 5; k < 10; k++) {
    m.players[k].position = { x: 12, z: -20 };
    m.players[k].recovery = 100;
  }
  const p = m.players[0];
  p.stars = 3;

  m.gesture('left', { tier: 1, ratio: 0.35, source: 'stick' });
  assert.equal(p.action?.kind, 'spin_left', 'Short flick (Tier 1) must trigger Hip Swivel');
  // Repeat Tier 1 immediately after finishing -> non-repeat lock swaps to a distinct non-repeating move!
  for (let i = 0; i < 60; i++) m.step(STEP, idle);
  p.cooldown = 0;
  p.skillLockUntil = 0;
  m.gesture('left', { tier: 1, ratio: 0.35, source: 'stick' });
  assert.notEqual(p.action?.kind, 'spin_left', 'Non-repeat lock must forbid identical evasion twice in a row');

  for (let i = 0; i < 60; i++) m.step(STEP, idle);
  p.cooldown = 0;
  p.skillLockUntil = 0;
  m.gesture('right', { tier: 2, ratio: 0.65, source: 'stick' });
  assert.equal(p.action?.kind, 'hop_right', 'Mid drag (Tier 2) must trigger Side Hop');

  for (let i = 0; i < 60; i++) m.step(STEP, idle);
  p.cooldown = 0;
  p.skillLockUntil = 0;
  m.gesture('right', { tier: 3, ratio: 0.92, source: 'stick' });
  assert.equal(p.action?.kind, 'juke_rl_mirror', 'Full drag (Tier 3) must trigger Double Cut');

  // 4) Duck walk 1.0s reload cooldown (multiple uses in same down separated by >= 1.0s; blocked < 1.0s; vulnerability preserved)
  assert.equal(DUCK_RELOAD_COOLDOWN_SECONDS, 1.0);
  assert.equal(EVASION_CONFIG.duckDodgeRate, 0);
  const mDuck = new MatchSimulation(specs, 101);
  mDuck.autoPlay = false;
  mDuck.snap();
  for (let k = 5; k < 10; k++) {
    mDuck.players[k].position = { x: 12, z: -20 };
    mDuck.players[k].recovery = 100;
  }
  const pd = mDuck.players[0];
  pd.stars = 3;
  mDuck.gesture('duck_start');
  assert.equal(pd.duck, true);
  for (let i = 0; i < 160 && pd.duck; i++) mDuck.step(STEP, idle);
  assert.equal(pd.duck, false);
  assert.ok(pd.duckWalkCooldownRemaining > 0.9, `1.0s reload cooldown starts immediately after duck completes, got ${pd.duckWalkCooldownRemaining}`);
  // Try at 0.5s -> MUST stay blocked
  for (let i = 0; i < 30; i++) mDuck.step(STEP, idle);
  assert.ok(pd.duckWalkCooldownRemaining > 0.35);
  mDuck.gesture('duck_start');
  assert.equal(pd.duck, false, 'Duck walk must stay blocked before 1.0s reload completes');
  // Wait remaining 0.6s -> reload hits 0 -> 2nd duck walk in SAME down succeeds!
  for (let i = 0; i < 38; i++) mDuck.step(STEP, idle);
  assert.equal(pd.duckWalkCooldownRemaining, 0);
  mDuck.gesture('duck_start');
  assert.equal(pd.duck, true, '2nd duck walk in the same down must succeed once 1.0s reload completes');
});
