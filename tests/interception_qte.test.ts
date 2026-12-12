import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { MotionManifest } from '../src/contracts';
import { DEFENSE_CONTROL, interceptionGrade, interceptionOutcome, interceptionScale } from '../src/core/defense_control';
import { MatchSimulation } from '../src/core/sim/match_simulation';

const assets = ['motion.json', 'qb/motion.json', 'godot-motion-v1/motion.json'].flatMap((path) => {
  const m: MotionManifest = JSON.parse(readFileSync(new URL('../public/assets/' + path, import.meta.url), 'utf8'));
  return m.clips;
});
const specs = new Map(assets.map((clip) => [clip.name, clip]));
const idle = { move: { x: 0, z: 0 }, sprint: false };
const delta = 1 / 60;
const flightStep = (match: MatchSimulation) => (match as unknown as { advanceFlight(dt: number): void }).advanceFlight(delta);

function matchWithPass(seed = 31, side: 1 | -1 = 1) {
  const m = new MatchSimulation(specs, seed);
  m.defenseAssist = true;
  m.restart('away');
  if (m.direction() !== side) m.half = 2;
  assert.equal(m.direction(), side);
  m.snap();
  m.snapElapsed = m.snapReceiveSeconds + .35;
  m.los = 5 * side;
  m.controlled = 3;
  for (const p of m.players) p.position = { x: 10, z: 11 * side };
  m.players[2].position = { x: .6, z: 13.6 * side };
  m.players[7].position = { x: 0, z: 14 * side };
  m.ball = { x: 0, y: 1.48, z: 0 };
  m.owner = null;
  m.phase = 'flight';
  m.flight = { from: { ...m.ball }, to: { x: 0, y: 1.22, z: 14 * side }, elapsed: 0, duration: 1.6,
    arcHeight: 3, drag: .22, gravityScale: 1.7, high: true, charge: 0, target: 7,
    catchKind: 'catch', anticipated: false, tested: new Set() };
  return m;
}

test('manual control is stable before LOS and switches only once on a forward pass in both field directions', () => {
  for (const side of [1, -1] as const) {
    const m = matchWithPass(31, side);
    m.select(4);
    while ((m.ball.z - m.los) * side <= 0) {
      assert.equal(m.controlled, 4);
      assert.equal(m.interceptionPrompt, undefined);
      flightStep(m);
    }
    assert.equal(m.controlled, 2);
    m.select(1);
    for (let i = 0; i < 12; i++) flightStep(m);
    assert.equal(m.controlled, 1);
  }
  const m = matchWithPass();
  m.flight!.throwAway = true;
  for (let i = 0; i < 50; i++) flightStep(m);
  assert.equal(m.controlled, 3);
  assert.equal(m.interceptionPrompt, undefined);
  const short = matchWithPass();
  short.flight!.to.z = short.los - .1;
  while (short.flight) flightStep(short);
  assert.equal(short.controlled, 3);
  assert.equal(short.interceptionPrompt, undefined);
});

test('all five defenders can win the interception scan and receive control before the green prompt', () => {
  for (let eligible = 0; eligible < 5; eligible++) {
    const m = matchWithPass();
    const active = (eligible + 1) % 5;
    m.select(active);
    for (let i = 0; i < 5; i++) m.players[i].position = { x: 11, z: 22 };
    m.players[eligible].position = { x: .4, z: 13.4 };
    while (m.ball.z <= m.los) {
      assert.equal(m.controlled, active);
      flightStep(m);
    }
    const forecast = m.interceptionOpportunity;
    assert.ok(forecast);
    assert.equal(m.controlled, eligible);
    assert.equal(forecast.defender, eligible);
    assert.equal(m.interceptionPrompt, undefined);
    assert.ok(forecast.at - m.flight!.elapsed > DEFENSE_CONTROL.promptMax);
    const prompt = reachPrompt(m);
    assert.equal(prompt?.id, forecast.id);
    assert.equal(prompt?.defender, eligible);
  }
  const m = matchWithPass();
  for (let i = 0; i < 5; i++) m.players[i].position = { x: 11, z: 25 + i * 2 };
  while (m.ball.z <= m.los) flightStep(m);
  assert.equal(m.controlled, 0);
  assert.equal(m.interceptionOpportunity, undefined);
  assert.equal(reachPrompt(m), undefined);
});

test('neutral fixed-step input advances a receiver and advances an interceptor toward the other end zone', () => {
  for (const interception of [false, true]) {
    const m = matchWithPass();
    if (!interception) m.restart('home');
    const originalDirection = m.direction();
    const carrier = 2;
    m.passed = true;
    const rules = m as unknown as { catchBall(id: number, interception: boolean): void };
    for (const p of m.players) p.position = { x: 11, z: -20 * m.direction('home') };
    const runner = m.players[carrier];
    runner.position = { x: 0, z: 0 };
    runner.velocity = { x: 0, z: 0 };
    rules.catchBall(carrier, interception);
    const direction = m.direction();
    assert.equal(direction, interception ? -originalDirection : originalDirection);
    const neutral = { moveX: 0, moveY: 0, sprint: false, action: 'none' } as const;
    const step = (moveX = 0) => m.step({ [m.slotIndex(carrier)]: { ...neutral, moveX } });
    step();
    assert.ok(runner.position.z * direction > 0, 'advance starts on the first fixed tick');
    for (let tick = 0; tick < 8; tick++) step(1);
    assert.ok(runner.velocity.x > 1, 'manual direction overrides the default advance');
    const releaseZ = runner.position.z;
    for (let tick = 0; tick < 10; tick++) step();
    assert.ok((runner.position.z - releaseZ) * direction > .4, 'neutral input resumes advance');
    if (!interception) assert.equal(m.ifafNoScreenActive, true);
  }
});

function matchOnDefense() {
  const m = new MatchSimulation(specs, 31);
  m.defenseAssist = true;
  m.restart('away');
  m.snap();
  m.snapElapsed = m.snapReceiveSeconds + .35;
  m.controlled = 3;
  for (const p of m.players) p.position = { x: 8, z: -8 };
  m.players[3].position = { x: 0, z: m.los + 1 };
  const runner = m.players[m.quarterback];
  runner.position = { x: 1.54, z: m.los + 1 };
  runner.velocity = { x: 0, z: 0 };
  m.owner = m.quarterback;
  // Keep opponent input stationary without altering the assisted player's normal controller.
  m.bindController(m.slotIndex(m.quarterback), 'remote_human');
  return m;
}

test('automatic flag pull routes close contact to the authored reach and fast closing to a dive', () => {
  for (const [gap, speed, expected] of [[1.25, 0, 'flag'], [1.5, 3, 'dive'], [1.5, .3, undefined], [1.76, 3, undefined]] as const) {
    const m = matchOnDefense();
    const defender = m.players[m.controlled], carrier = m.players[m.owner!];
    defender.stars = 3;
    carrier.position.x = gap;
    defender.velocity.x = speed;
    (m as unknown as { autoPullFlag(slot: number): void }).autoPullFlag(m.controlled);
    assert.equal(defender.action?.kind ?? defender.visual?.kind, expected);
    if (expected === 'dive') assert.equal(defender.attempt?.contact, specs.get('dive')?.event_seconds);
    if (expected === 'flag') assert.equal(defender.attempt?.contact, .2);
  }
});

test('defender assistance approaches and pulls a permanent flag without input, while intentional retreat opts out', () => {
  const m = matchOnDefense();
  assert.equal(m.requestSpaceAction(), false);
  m.gesture('up');
  assert.equal(m.players[3].attempt, undefined);
  const carrierSlot = m.slotIndex(m.quarterback), defenseSlot = m.slotIndex(3);
  const noAction = { moveX: 0, moveY: 0, sprint: false, action: 'none' } as const;
  m.bindController(defenseSlot, 'local_human');
  for (let i = 0; i < 50 && m.phase === 'live'; i++) m.step({ [carrierSlot]: noAction, [defenseSlot]: noAction });
  assert.equal(m.controlled, 3);
  assert.equal(m.phase, 'dead');
  assert.equal(m.droppedFlags[0]?.defenderIndex, 3);
  assert.ok(['left','right'].includes(m.droppedFlags[0]?.side));
  const retreat = matchOnDefense();
  retreat.players[retreat.quarterback].position.x = 1.15;
  retreat.bindController(defenseSlot, 'local_human');
  for (let i = 0; i < 12; i++) retreat.step({ [carrierSlot]: noAction, [defenseSlot]: { ...noAction, moveX: -1 } });
  assert.equal(retreat.controlled, 3);
  assert.equal(retreat.players[3].attempt, undefined);
  assert.ok(retreat.players[3].position.x < -.1);
});

function reachPrompt(m: MatchSimulation) {
  for (let i = 0; i < 90 && m.flight && !m.interceptionPrompt; i++) flightStep(m);
  return m.interceptionPrompt;
}

test('green opportunity is close and within 0.55–0.70 seconds, then accepts only the first click', () => {
  const m = matchWithPass();
  const prompt = reachPrompt(m);
  assert.ok(prompt);
  assert.ok(prompt.window >= .55 && prompt.window <= .70);
  assert.ok(prompt.point.y >= 1.4 && prompt.point.y <= 1.9);
  assert.equal(m.respondToInterception(prompt.id + 1), false);
  assert.equal(m.respondToInterception(prompt.id), true);
  assert.equal(m.respondToInterception(prompt.id), false);
  assert.equal(m.interceptionFeedback?.tooEarly, true);
  assert.equal(m.flight !== undefined, true);

  for (const state of ['far', 'autopilot', 'studio', 'autoPlay'] as const) {
    const blocked = matchWithPass();
    if (state === 'far') blocked.players[2].position.x = 6;
    if (state === 'autopilot') blocked.defenseAutoPilot = true;
    if (state === 'studio') blocked.interceptionInteraction = false;
    if (state === 'autoPlay') blocked.autoPlay = true;
    assert.equal(reachPrompt(blocked), undefined, state);
    if (state === 'autopilot') assert.equal(blocked.controller(blocked.slotIndex(3)), 'ai_bot');
  }
});

test('PERFECT at touch uses the existing interception highlight and a missed timer resumes normal flight', () => {
  const m = matchWithPass();
  let title = '';
  m.onHighlightEvent = (event) => { title = event.title; };
  const prompt = reachPrompt(m)!;
  while (prompt.at - m.flight!.elapsed > .055) flightStep(m);
  assert.equal(m.requestSpaceAction(), true);
  assert.equal(m.interceptionPrompt, undefined);
  for (let i = 0; i < 10 && m.flight; i++) flightStep(m);
  assert.equal(m.interceptionFeedback?.grade, 'perfect');
  assert.equal(m.interceptionFeedback?.outcome, 'interception');
  assert.equal(m.owner, 2);
  assert.equal(m.players[2].visual?.kind, 'jump_catch');
  assert.equal(title, 'PERFECT INTERCEPTION!');
  const expired = matchWithPass();
  assert.ok(reachPrompt(expired));
  for (let i = 0; i < 70 && expired.flight; i++) flightStep(expired);
  assert.equal(expired.interceptionFeedback?.outcome, 'miss');
  assert.equal(expired.interceptionPrompt, undefined);
});

test('timing probabilities are seeded and bullet time caps the beginner rate without multiplication', () => {
  assert.equal(interceptionGrade(.55), 'miss');
  assert.equal(interceptionGrade(.15), 'good');
  assert.equal(interceptionGrade(.05), 'perfect');
  assert.equal(interceptionOutcome('perfect', 1, .879), 'interception');
  assert.equal(interceptionOutcome('perfect', 1, .88), 'miss');
  assert.equal(interceptionOutcome('perfect', 3, .949), 'interception');
  assert.equal(interceptionOutcome('good', 3, .39), 'interception');
  assert.equal(interceptionOutcome('good', 3, .4), 'breakup');
  assert.equal(interceptionOutcome('good', 3, .90), 'miss');
  for (const base of [1, .65]) {
    assert.equal(interceptionScale(base, base, true, .12), DEFENSE_CONTROL.bulletTime);
    assert.equal(interceptionScale(base, DEFENSE_CONTROL.bulletTime, false, .12), base);
  }
  assert.equal(interceptionScale(.2, .2, true, .12), .2);
  assert.doesNotThrow(() => matchWithPass().step(delta, idle));
});

test('a GOOD result uses the one-hand breakup animation and the existing falling-ball physics', () => {
  let brokeUp = false;
  for (let seed = 30; seed < 90 && !brokeUp; seed++) {
    const m = matchWithPass(seed);
    const prompt = reachPrompt(m)!;
    while (prompt.at - m.flight!.elapsed > .15) flightStep(m);
    assert.equal(m.respondToInterception(prompt.id), true);
    for (let i = 0; i < 11 && m.flight; i++) flightStep(m);
    if (m.interceptionFeedback?.outcome !== 'breakup') continue;
    assert.equal(m.interceptionFeedback.grade, 'good');
    assert.equal(m.players[2].visual?.kind, 'one_hand');
    assert.equal(m.looseBall?.reason, '破坏传球');
    assert.equal(m.owner, null);
    for (let i = 0; i < 120 && m.phase !== 'dead'; i++) m.step(delta, idle);
    assert.equal(m.phase, 'dead');
    brokeUp = true;
  }
  assert.equal(brokeUp, true);
});
