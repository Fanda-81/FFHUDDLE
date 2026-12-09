import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { MotionManifest, PlayerIntent } from '../src/contracts';
import { getDefensePlan } from '../src/core/playbook';
import { FIELD, MatchSimulation } from '../src/core/sim/match_simulation';
import { angleDelta, STEP } from '../src/core/simulation';

const specs = new Map(['motion.json', 'qb/motion.json', 'mocap-20261208/motion.json'].flatMap(file =>
  (JSON.parse(readFileSync(new URL('../public/assets/' + file, import.meta.url), 'utf8')) as MotionManifest).clips)
  .map(clip => [clip.name, clip]));
const neutral: PlayerIntent = { move: {x: 0, z: 0}, sprint: true };
const advance = (match: MatchSimulation, seconds: number, input = neutral) => {
  for (let i = 0; i < Math.round(seconds / STEP); i++) match.step(STEP, input);
};

test('QB authored drop stays behind LOS, uses a 0.55s window, and cancels on a 0.16 stick input', () => {
  const m = new MatchSimulation(specs, 123);
  const qb = m.players[m.quarterback];
  for (const opponent of m.players.slice(5)) opponent.recovery = 100;
  const startZ = qb.position.z;
  m.snap();
  advance(m, m.snapReceiveSeconds + 0.34);
  assert.equal(qb.visual?.kind, 'qb_drop');
  assert.ok((qb.position.z - startZ) * m.direction() < -0.1);
  assert.ok(qb.speed > 0.35, 'authored movement exposes real velocity');
  const x = qb.position.x;
  m.step(STEP, {move: {x: 0.16, z: 0}, sprint: true});
  assert.equal(qb.visual, undefined);
  assert.ok(qb.position.x > x);
  advance(m, 0.45);
  assert.equal(qb.visual, undefined, 'automatic drop cannot re-enter after stick release');

  m.restart();
  for (const opponent of m.players.slice(5)) opponent.recovery = 100;
  m.snap();
  advance(m, m.snapReceiveSeconds + 0.5);
  assert.equal(qb.visual?.kind, 'qb_drop');
  advance(m, 0.1);
  assert.equal(qb.visual, undefined);
});

test('a held direction cancels even before QB receipt without allowing early throws', () => {
  const m = new MatchSimulation(specs, 123);
  const qb = m.players[m.quarterback];
  const startX = qb.position.x;
  m.snap();
  advance(m, 0.18, {move: {x: 1, z: 0}, sprint: true});
  assert.ok(qb.position.x > startX + 0.12);
  assert.equal(m.requestPass(2), false);
  advance(m, 0.42);
  assert.equal(qb.visual, undefined);
});

test('a snap-eligible rusher accelerates straight through LOS and the illegal slot remains onside, both directions', () => {
  for (const possession of ['home', 'away'] as const) {
    const m = new MatchSimulation(specs, 123);
    m.restart(possession);
    m.activeDefensePlan = getDefensePlan('D01');
    m.controlled = m.quarterback;
    const direction = m.direction();
    const qb = m.players[m.quarterback];
    const rusher = m.players[m.defenseBase], other = m.players[m.defenseBase + 1];
    qb.position = {x: 0, z: m.los - direction * 1.15};
    rusher.position = {x: 0, z: m.los + direction * 7.5 * FIELD.yard};
    other.position.z = m.los + direction * 2;
    qb.recovery = 10;
    for (const p of m.players) p.cooldown = 10;
    const initial = rusher.position.z;
    m.step(STEP, neutral);
    assert.equal(rusher.position.z, initial);
    m.snap();
    m.step(STEP, neutral);
    assert.ok((rusher.position.z - initial) * direction < 0);
    assert.equal(m.defensiveCoordinator.rules.legalRush(other.id, false, false), false);
    const speeds: number[] = [];
    for (let i = 0; i < 160 && (rusher.position.z - m.los) * direction > -0.24; i++) {
      m.step(STEP, neutral);
      if (Math.abs(rusher.position.z - m.los) < 0.68) speeds.push(rusher.speed);
      assert.ok((other.position.z - m.los) * direction >= 0.24);
    }
    assert.ok((rusher.position.z - m.los) * direction <= -0.24);
    assert.ok(speeds.length > 3);
    assert.ok(Math.min(...speeds) > 4, JSON.stringify(speeds));
  }
});

test('a beaten deep defender drops backpedal immediately and faces the actual run within 0.12s', () => {
  const m = new MatchSimulation(specs, 123);
  m.activeDefensePlan = getDefensePlan('cover2');
  m.snap();
  const d = m.direction(), defender = m.players[m.defenseBase + 4], receiver = m.players[m.offenseBase + 2];
  defender.position = {x: -4, z: m.los + d * 12};
  defender.velocity = {x: 0, z: d * 3.6};
  defender.speed = 3.6;
  defender.yaw = d > 0 ? Math.PI : 0;
  defender.defenseBackpedal = true;
  receiver.position = {x: -4, z: defender.position.z + d * 0.1};
  m.step(STEP, neutral);
  assert.equal(defender.defenseBackpedal, false);
  assert.equal(defender.recoveryChase, true);
  assert.equal(defender.motion, 'run');
  advance(m, 7 * STEP);
  const actualYaw = Math.atan2(defender.velocity.x, defender.velocity.z);
  assert.ok(Math.abs(angleDelta(defender.yaw, actualYaw)) < 0.08);
});
