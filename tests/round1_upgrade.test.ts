import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MatchSimulation, FIELD, FIXED_DT, type HighlightEvent } from '../src/core/sim/match_simulation.ts';
import { selectReceptionMotion } from '../src/logic/receiving.ts';
import {
  PC_DEFENSE_KEY_TO_SLOT,
  PC_DEFENSE_SLOT_LABEL,
  PC_OFFENSE_KEY_TO_SLOT,
  PC_OFFENSE_SLOT_LABEL,
  resolveOffensePassKeyToSlot,
  resolveOffenseSlotKeyLabel,
} from '../src/controllers/match_input.ts';
import { ActorView, AIRBORNE_CLIPS, JUMP_PEAK_TARGET } from '../src/render/actors.ts';
import { loadNumericAsset } from '../tools/numeric_asset.ts';
import { createDatabase, type MotionIndex } from '../src/motion/database.ts';
import { createPlayer } from '../src/core/simulation.ts';
import type { MotionManifest, PlayerIntent } from '../src/contracts/index.ts';

const manifest: MotionManifest = JSON.parse(
  readFileSync(new URL('../public/assets/motion.json', import.meta.url), 'utf8'),
);
const specs = new Map(manifest.clips.map((c) => [c.name, c]));
const idle: PlayerIntent = { move: { x: 0, z: 0 }, sprint: true };

const stepInput = (m: MatchSimulation, input: PlayerIntent = idle) => {
  const slot = m.slotIndex(m.controlled);
  m.step({
    [slot]: {
      moveX: input.move.x,
      moveY: input.move.z,
      sprint: input.sprint,
      boost: input.boost,
      action: 'none',
    },
  });
};

test('Round 1 Task 1: defaultDefenseSlot = 3 selects SS on defense & switching to LB (0) crosses LOS with zero stall', () => {
  const m = new MatchSimulation(specs, 20261210);
  m.defaultDefenseSlot = 3; // SS
  m.setDefensePlan('D01');
  m.restart('away');
  assert.equal(m.possession, 'away');
  assert.equal(m.controlled, 3, 'defense should default to Strong Safety (SS, slot 3)');

  // Manually switch to Rusher (LB, slot 0)
  m.select(0);
  assert.equal(m.controlled, 0);

  // Snap and rush straight toward opposing QB (away attacks +Z, so QB is at -Z from LB)
  m.snap();
  const lb = m.players[0];
  const qb = m.players[m.quarterback];
  const startDist = Math.abs(lb.position.z - qb.position.z);
  const los = m.los;
  let crossedLos = false;
  let minSpeedAfterAccel = Infinity;

  for (let i = 0; i < Math.round(1.6 / FIXED_DT) && m.phase === 'live'; i++) {
    stepInput(m, { move: { x: 0, z: -1 }, sprint: true, boost: true });
    if (i > 12 && !crossedLos) {
      minSpeedAfterAccel = Math.min(minSpeedAfterAccel, lb.speed);
    }
    if (lb.position.z < los - 0.5) {
      crossedLos = true;
      break;
    }
  }
  assert.ok(crossedLos, `LB must cleanly penetrate past LOS (${los}), ended at ${lb.position.z.toFixed(2)}`);
  assert.ok(
    minSpeedAfterAccel > 3.0,
    `LB must never stall/brake at LOS; min speed after accel was ${minSpeedAfterAccel.toFixed(2)}`,
  );
  assert.ok(Math.abs(lb.position.z - qb.position.z) < startDist - 4.0);
});

test('Round 1 Task 2: PC ZXCV keymaps, dynamic second-passer -> QB key swap, and Space snap / dive catch', () => {
  assert.equal(PC_OFFENSE_KEY_TO_SLOT.KeyZ, 2);
  assert.equal(PC_OFFENSE_KEY_TO_SLOT.KeyX, 1);
  assert.equal(PC_OFFENSE_KEY_TO_SLOT.KeyC, 3);
  assert.equal(PC_OFFENSE_KEY_TO_SLOT.KeyV, 4);
  assert.equal(PC_OFFENSE_SLOT_LABEL[2], 'Z');
  assert.equal(PC_OFFENSE_SLOT_LABEL[1], 'X');
  assert.equal(PC_OFFENSE_SLOT_LABEL[3], 'C');
  assert.equal(PC_OFFENSE_SLOT_LABEL[4], 'V');

  // Dynamic second-passer -> QB key swap (e.g. QB hands off/pitches to Y [slot 3, key C] -> C now targets QB [slot 0]!)
  assert.equal(resolveOffensePassKeyToSlot('KeyC', 0), 3);
  assert.equal(resolveOffenseSlotKeyLabel(3, 0), 'C');
  assert.equal(resolveOffenseSlotKeyLabel(0, 0), undefined);

  assert.equal(resolveOffensePassKeyToSlot('KeyC', 3), 0, 'when slot 3 holds ball, C must target QB (slot 0)');
  assert.equal(resolveOffenseSlotKeyLabel(0, 3), 'C', 'QB overhead badge must inherit C from slot 3');
  assert.equal(resolveOffenseSlotKeyLabel(3, 3), undefined, 'active second passer hides own target badge');
  assert.equal(resolveOffensePassKeyToSlot('KeyZ', 2), 0, 'when slot 2 holds ball, Z must target QB (slot 0)');
  assert.equal(resolveOffenseSlotKeyLabel(0, 2), 'Z');
  assert.equal(resolveOffensePassKeyToSlot('KeyX', 1), 0);
  assert.equal(resolveOffensePassKeyToSlot('KeyV', 4), 0);

  assert.equal(PC_DEFENSE_KEY_TO_SLOT.Period, 0);
  assert.equal(PC_DEFENSE_KEY_TO_SLOT.KeyZ, 1);
  assert.equal(PC_DEFENSE_KEY_TO_SLOT.KeyX, 3);
  assert.equal(PC_DEFENSE_KEY_TO_SLOT.KeyC, 4);
  assert.equal(PC_DEFENSE_KEY_TO_SLOT.KeyV, 2);
  assert.equal(PC_DEFENSE_SLOT_LABEL[0], '.');

  // Space snaps pre-snap and triggers auto dive-catch in flight when receiver is 1.5~4m from landing spot
  const m = new MatchSimulation(specs, 20261211);
  assert.equal(m.phase, 'ready');
  m.requestSpaceAction();
  assert.equal(m.phase, 'live');
  for (let i = 0; i < 40; i++) stepInput(m, idle);

  assert.equal(m.requestPass(2, 0.2), true);
  for (let i = 0; i < 30 && m.phase !== 'flight'; i++) stepInput(m, idle);
  assert.equal(m.phase, 'flight');
  assert.ok(m.flight);

  // Position targeted receiver 2.6m away from landing point and press Space -> Dive Catch!
  const wr = m.players[2];
  wr.position.x = m.flight.to.x - 2.4;
  wr.position.z = m.flight.to.z + 1.0;
  m.controlled = 2;
  m.requestSpaceAction();
  assert.ok(wr.diveCatch, 'Space in flight within lunge range should trigger dive catch');
});

test('Round 1 Task 2: Opposite-direction keyboard cut triggers juke burst and Shift boost raises defense top speed', () => {
  const m = new MatchSimulation(specs, 20261212);
  m.snap();
  // Move laterally behind LOS (QB cannot cross LOS in IFAF 5v5) so QB reaches sprint speed
  for (let i = 0; i < Math.round(1.0 / FIXED_DT); i++) stepInput(m, { move: { x: 1, z: 0 }, sprint: true });
  const qb = m.players[0];
  assert.ok(qb.speed > 2.2, `QB should be sprinting before cut, speed=${qb.speed.toFixed(2)}`);
  assert.equal(m.requestKeyboardCut('left'), true);
  assert.ok(qb.evadeUntil > m.totalTime, 'keyboard cut should activate brief evade window');

  // Defense Shift boost comparison (run 0.7s toward center of field so neither hits sideline)
  const dNorm = new MatchSimulation(specs, 20261213);
  dNorm.defaultDefenseSlot = 3;
  dNorm.restart('away');
  dNorm.snap();
  const dBoost = new MatchSimulation(specs, 20261213);
  dBoost.defaultDefenseSlot = 3;
  dBoost.restart('away');
  dBoost.snap();
  dNorm.players[3].position.x = -6;
  dBoost.players[3].position.x = -6;
  for (let i = 0; i < 24; i++) {
    stepInput(dNorm, { move: { x: 1, z: 0 }, sprint: true, boost: false });
    stepInput(dBoost, { move: { x: 1, z: 0 }, sprint: true, boost: true });
  }
  assert.ok(
    dBoost.players[3].speed > dNorm.players[3].speed + 0.4,
    `Shift boost (${dBoost.players[3].speed.toFixed(2)}) should exceed normal (${dNorm.players[3].speed.toFixed(2)})`,
  );
});

test('Round 1 Task 3: Incomplete pass performs loose-ball bounce/roll physics before whistling dead, and preSnapBufferSeconds delays AI snap by +1.0s', () => {
  const m = new MatchSimulation(specs, 20261214);
  m.preSnapBufferSeconds = 1.0;
  const bounces: number[] = [];
  const highlights: HighlightEvent[] = [];
  m.onBallBounce = (_x, _z, strength) => bounces.push(strength);
  m.onHighlightEvent = (ev) => highlights.push(ev);

  // Verify preSnapBufferSeconds delays AI snap on defense (> 2.9s vs old 2.0s)
  m.restart('away');
  for (let i = 0; i < Math.round(2.4 / FIXED_DT); i++) stepInput(m, idle);
  assert.equal(m.phase, 'ready', 'AI QB must wait at least 2.0s + 1.0s settle buffer before snapping');
  for (let i = 0; i < Math.round(0.9 / FIXED_DT); i++) stepInput(m, idle);
  assert.equal(m.phase, 'live', 'AI QB should snap once settle buffer finishes');

  // Verify incomplete pass launches loose-ball bounce/roll animation (~1.0s+) before dead whistle
  m.restart('home');
  m.snap();
  for (let i = 0; i < Math.round(0.75 / FIXED_DT); i++) stepInput(m, idle);
  assert.equal(m.requestPass(4, 1.0), true);
  for (let i = 0; i < 30 && m.phase !== 'flight'; i++) stepInput(m, idle);
  assert.equal(m.phase, 'flight');
  assert.ok(m.flight);

  // Move all receivers & defenders far away from landing point so pass falls incomplete
  for (const p of m.players) {
    p.position.x = -FIELD.halfWidth + 1;
    p.position.z = m.los;
  }

  let sawLooseBall = false;
  let looseDuration = 0;
  for (let i = 0; i < Math.round(3.5 / FIXED_DT) && m.phase !== 'dead'; i++) {
    stepInput(m, idle);
    if (m.looseBall) {
      sawLooseBall = true;
      looseDuration += FIXED_DT;
    }
  }
  assert.ok(sawLooseBall, 'incomplete pass must enter looseBall bounce/roll phase instead of instant dead whistle');
  assert.ok(looseDuration >= 0.9, `looseBall roll should last ~0.95–1.25s, got ${looseDuration.toFixed(2)}s`);
  assert.ok(bounces.length >= 2, `ball should bounce 2+ times on turf, got ${bounces.length}`);
  assert.equal(m.phase, 'dead', 'play should whistle dead after looseBall finishes bouncing/rolling');
  assert.equal(m.lastResult, '传球未完成');
  assert.ok(Array.isArray(highlights));
});

test('PC KeyX Throw Away sails past LOS and outside nearest sideline without interception, ending cleanly at LOS', () => {
  const m = new MatchSimulation(specs, 20261220);
  const events: HighlightEvent[] = [];
  m.onHighlightEvent = (ev) => events.push(ev);
  m.snap();
  for (let i = 0; i < Math.round(0.7 / FIXED_DT); i++) stepInput(m, idle);
  const startLos = m.los;
  const dir = m.direction();
  assert.equal(m.requestThrowAway(), true);
  for (let i = 0; i < 20 && m.phase !== 'flight'; i++) stepInput(m, idle);
  assert.equal(m.phase, 'flight');
  assert.ok(m.flight?.throwAway);
  assert.ok(Math.abs(m.flight!.to.x) > FIELD.halfWidth + 1.5, 'throw away target must clear sideline out of bounds');
  assert.ok((m.flight!.to.z - startLos) * dir > 2.5, 'throw away target must cross beyond LOS');
  assert.ok(events.some((e) => e.type === 'throw_away'), 'should emit throw_away highlight event');

  for (let i = 0; i < Math.round(2.5 / FIXED_DT) && m.phase !== 'dead'; i++) stepInput(m, idle);
  assert.equal(m.phase, 'dead');
  assert.equal(m.lastResult, '弃球出界');
  assert.equal(m.los, startLos, 'throw away past LOS returns spot to original LOS with no safety');
});

test('Similar reception and gameplay action pools distribute uniformly with equal probability, and grounding/jump lists are consistent', () => {
  const gMotion: MotionManifest = JSON.parse(
    readFileSync(new URL('../public/assets/godot-motion-v1/motion.json', import.meta.url), 'utf8'),
  );
  const mocap: MotionManifest = JSON.parse(
    readFileSync(new URL('../public/assets/mocap-20261208/motion.json', import.meta.url), 'utf8'),
  );
  const allSpecs = new Map([...manifest.clips, ...gMotion.clips, ...mocap.clips].map((c) => [c.name, c]));

  // Jump catch: 3 equal thirds
  const jumpCounts = new Map<string, number>();
  for (let i = 0; i < 300; i++) {
    const k = selectReceptionMotion(
      'jump_catch',
      { height: 2.34, lateral: 0.1, edgeDistance: 5, speed: 3, turn: 0, stars: 3, variation: i / 300 },
      allSpecs,
    );
    jumpCounts.set(k, (jumpCounts.get(k) ?? 0) + 1);
  }
  assert.equal(jumpCounts.get('jump_catch'), 100);
  assert.equal(jumpCounts.get('catch_jump_alt'), 100);
  assert.equal(jumpCounts.get('catch_jump_open'), 100);

  // Regular catch: 50/50 split between catch & front_catch_mirror (`catch_turn` permanently banned!)
  const regCounts = new Map<string, number>();
  for (let i = 0; i < 300; i++) {
    const k = selectReceptionMotion(
      'catch',
      { height: 1.22, lateral: 0.1, edgeDistance: 5, speed: 2, turn: 0, stars: 3, variation: i / 300 },
      allSpecs,
    );
    regCounts.set(k, (regCounts.get(k) ?? 0) + 1);
  }
  assert.equal(regCounts.get('catch'), 150);
  assert.equal(regCounts.get('front_catch_mirror'), 150);
  assert.equal(regCounts.get('catch_turn'), undefined);

  // Grounded vs airborne classification sanity
  for (const grounded of ['idle', 'run', 'backpedal', 'flag', 'low_catch', 'rusher_stop_flag', 'snap', 'snap_stance']) {
    assert.equal(AIRBORNE_CLIPS.has(grounded), false, `${grounded} must be strictly grounded`);
  }
  for (const jumpClip of ['jump_catch', 'catch_jump_alt', 'catch_jump_open', 'rusher_block']) {
    assert.equal(AIRBORNE_CLIPS.has(jumpClip), true, `${jumpClip} must be airborne`);
    assert.ok((JUMP_PEAK_TARGET[jumpClip] ?? 0) >= 0.4, `${jumpClip} must guarantee a visible jump arc`);
  }
});

test('Anti-T-pose regression: crossfading from run into dive / jump_catch reaches full weight 1.0 (never stuck at 0)', async () => {
  const glb = await loadNumericAsset(new URL('../public/assets/player-runtime.glb', import.meta.url));
  const index: MotionIndex = JSON.parse(readFileSync(new URL('../public/assets/motion-index.json', import.meta.url), 'utf8'));
  const featBuf = readFileSync(new URL('../public/assets/motion-features.bin', import.meta.url));
  const db = createDatabase(index, featBuf.buffer.slice(featBuf.byteOffset, featBuf.byteOffset + featBuf.byteLength));
  const actor = new ActorView({ model: glb.scene, clips: glb.animations, manifest, database: db }, 0x35e4ff, 0, 0.0085, 'male');

  const p = createPlayer('0', 'home', 0, 0);
  p.speed = 5.0;
  p.motion = 'run';
  // Warm up in running state
  for (let i = 0; i < 6; i++) actor.update(p, 1 / 60);

  // Trigger dive action (previously triggered getAirborneStats on frame 0 of crossFadeTo and froze weight at 0 -> T-pose!)
  p.action = { kind: 'dive', elapsed: 0, startYaw: 0, origin: { x: 0, z: 0 }, serial: 1 };
  for (let i = 0; i < 12; i++) {
    p.action.elapsed = i * (1 / 60);
    actor.update(p, 1 / 60);
  }
  const activeWeight = (actor as unknown as { currentAction?: { getEffectiveWeight(): number } }).currentAction?.getEffectiveWeight() ?? 0;
  assert.ok(activeWeight >= 0.99, `dive action must reach weight 1.0 after crossfade, got ${activeWeight.toFixed(3)}`);
  assert.equal(actor.clip, 'dive');

  // Also test transition into jump_catch
  p.action = undefined;
  p.visual = { kind: 'jump_catch', elapsed: 0, serial: 2 };
  for (let i = 0; i < 12; i++) {
    p.visual.elapsed = i * (1 / 60);
    actor.update(p, 1 / 60);
  }
  const jumpWeight = (actor as unknown as { currentAction?: { getEffectiveWeight(): number } }).currentAction?.getEffectiveWeight() ?? 0;
  assert.ok(jumpWeight >= 0.99, `jump_catch action must reach weight 1.0 after crossfade, got ${jumpWeight.toFixed(3)}`);
  assert.equal(actor.clip, 'jump_catch');
  actor.dispose();
});
