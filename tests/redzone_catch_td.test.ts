import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  CATCH_PROBABILITY_CONFIG,
  computeCatchProbability,
  FIELD,
  MatchRules,
  TD_CELEBRATION_DURATION_SECONDS,
} from '../src/core/sim/match_rules';
import {
  DEFENSE_PLANS,
  isRedZone,
  RED_ZONE_DEFENSE_PLANS,
  redZoneMaxDepthYards,
} from '../src/core/playbook';
import { DefensiveCoordinator, type Observation } from '../src/core/ai/coordinator';
import { AICoach, MatchAnalytics } from '../src/core/ai/coach';
import type { MotionManifest, PlayerIntent } from '../src/contracts';
import { foamPitClipSpec, FOAM_PIT_MOTIONS } from '../src/contracts/foam_pit';

const manifest: MotionManifest = JSON.parse(readFileSync(new URL('../public/assets/motion.json', import.meta.url), 'utf8'));
const specs = new Map(manifest.clips.map((c) => [c.name, c]));
const idle: PlayerIntent = { move: { x: 0, z: 0 }, sprint: false };

test('each foam touchdown animation waits for ball release on Christmas venue and runs 3 divers into foam pit', () => {
  for (const [index, name] of FOAM_PIT_MOTIONS.entries()) {
    const length = [31 / 30, 47 / 30, 70 / 30][index];
    const motions = new Map(specs);
    motions.delete('celebrate');
    motions.set(name, foamPitClipSpec(name, length));
    const m = new MatchRules(motions, 77);
    m.setVenueHasFoamPit(true);
    m.snap();
    for (let i = 0; i < 40; i++) m.step(1 / 60, idle);
    const id = m.owner!, scorer = m.players[id];
    scorer.position.z = m.direction() * (FIELD.goal + .6);
    m.step(1 / 60, idle);
    assert.equal(m.tdFoamDivers?.length, 3, 'Christmas venue TD must dispatch 3 offensive divers');
    assert.equal(m.tdFoamDivers?.[0].clip, name);
    let sawDiveFrames = 0;
    for (let i = 0; i < 360 && m.phase === 'dead'; i++) {
      m.step(1 / 60, idle);
      if (scorer.visual?.kind === name) {
        assert.equal(m.deadBallRelease?.released, true, 'ball releases before the foam jump starts');
        sawDiveFrames++;
      }
    }
    assert.ok(sawDiveFrames > 10, `Scorer must execute foam dive ${name}`);
    assert.equal(m.phase, 'ready');
  }
});

test('Task 1: Tiered short-pass (<=10 yds) and open-receiver (>=2.5 / >=3.5 yds) catch rates meet exact spec', () => {
  // Short pass <= 10 yds with 1.8 yds separation -> 92% ~ 96%
  const shortRate = computeCatchProbability({
    passDistYards: 7.5,
    nearestDefenderDistYards: 1.8,
    catchKind: 'catch',
    nearSideline: false,
  });
  assert.ok(shortRate >= 0.92 && shortRate <= 0.96, `Expected short pass rate in [0.92, 0.96], got ${shortRate}`);

  // Clearly open >= 2.5 yds -> 96% ~ 98%
  const openRate = computeCatchProbability({
    passDistYards: 14,
    nearestDefenderDistYards: 2.8,
    catchKind: 'catch',
    nearSideline: false,
  });
  assert.ok(openRate >= 0.96 && openRate <= 0.98, `Expected open rate in [0.96, 0.98], got ${openRate}`);

  // Wide open >= 3.5 yds -> 99% ~ 100% (100% on clean short pass!)
  const wideOpenShort = computeCatchProbability({
    passDistYards: 8,
    nearestDefenderDistYards: 4.0,
    catchKind: 'catch',
    nearSideline: false,
  });
  assert.equal(wideOpenShort, 1.0, 'Wide-open short pass should be 100% catch rate');

  const wideOpenDeep = computeCatchProbability({
    passDistYards: 20,
    nearestDefenderDistYards: 3.8,
    catchKind: 'jump_catch',
    nearSideline: true,
  });
  assert.ok(wideOpenDeep >= 0.99 && wideOpenDeep <= 1.0, `Expected wide-open rate in [0.99, 1.00], got ${wideOpenDeep}`);

  // Tight coverage (< 1.5 yds) preserves realistic contest/drop risk
  const tightRate = computeCatchProbability({
    passDistYards: 16,
    nearestDefenderDistYards: 0.7,
    catchKind: 'one_hand',
    nearSideline: false,
  });
  assert.ok(tightRate < 0.75, `Tight contested one-hand catch should remain challenging, got ${tightRate}`);
  assert.equal(CATCH_PROBABILITY_CONFIG.homingFinalWindowSeconds, 0.25);
});

test('Task 2: Touchdown releases ball (~0.25s) then plays FULL 2.0s celebration without premature nextPlay() cut', () => {
  const m = new MatchRules(specs, 77);
  m.setAutoPlay(true);
  m.snap();
  for (let i = 0; i < 40; i++) m.step(1 / 60, idle);

  // Move carrier across the goal line to score a Touchdown!
  const d = m.direction();
  const carrierIdx = m.owner!;
  const scorer = m.players[carrierIdx];
  scorer.position.z = d * (FIELD.goal + 0.6);
  const startSerial = m.playSerial;
  m.step(1 / 60, idle);

  assert.equal(m.phase, 'dead');
  assert.equal(m.score.home, 6, 'Touchdown awards 6 points immediately');
  assert.equal(m.tdCelebrationActive, true);
  assert.equal(m.tdCelebrationActor, carrierIdx);
  assert.ok(m.deadBallRelease && !m.deadBallRelease.released, 'Ball spike/toss is scheduled before celebration');

  // Step 0.30s -> ball releases onto turf (looseBall decorative) while scorer sprints deep into endzone (2.5..7.0 yds)
  for (let i = 0; i < 18; i++) m.step(1 / 60, idle);
  assert.equal(m.deadBallRelease?.released, true, 'Ball must detach for spike/toss after ~0.25s');
  assert.ok(m.looseBall?.decorative, 'Released football bounces/rolls visibly on turf');
  // Wait for scorer to finish deep endzone run-in and start the full 2.0s celebration
  for (let i = 0; i < 90 && m.tdRunIn && !m.tdRunIn.arrived; i++) m.step(1 / 60, idle);
  assert.equal(m.tdRunIn?.arrived, true, 'Scorer must arrive deep inside endzone before celebrating');
  assert.ok(scorer.visual, 'Scorer enters celebration animation upon reaching deep endzone spot');

  // Step another 1.60s into the 2.0s celebration -> MUST still be celebrating!
  for (let i = 0; i < 96; i++) m.step(1 / 60, idle);
  assert.equal(m.playSerial, startSerial, 'Must NOT cut to nextPlay() before full 2.0s celebration finishes');
  assert.equal(m.phase, 'dead');
  assert.equal(m.tdCelebrationCompleted, false);
  assert.ok(scorer.visual, 'Celebration visual must stay alive throughout the full 2.0s window');

  // Step remaining ~0.55s -> completes full 2.0s celebration and advances cleanly to Extra Point lineup
  let sawComplete = false;
  for (let i = 0; i < 45; i++) {
    m.step(1 / 60, idle);
    if (m.tdCelebrationCompleted) sawComplete = true;
    if (m.playSerial > startSerial) break;
  }
  assert.ok(sawComplete || m.playSerial > startSerial, 'Must complete full 2.0s celebration then transition to next play');
  assert.equal(TD_CELEBRATION_DURATION_SECONDS, 2.0);
});

test('Task 3: Red Zone threshold (<=10 yds), 3 dedicated RZ plays, Cover-4 ban, auto-switch & depth clamp', () => {
  assert.equal(isRedZone(10), true);
  assert.equal(isRedZone(5), true);
  assert.equal(isRedZone(10.5), false);
  assert.equal(isRedZone(0), false);

  assert.equal(RED_ZONE_DEFENSE_PLANS.length, 3, 'Must define exactly 3 dedicated Red Zone defense plays');
  const cover4 = DEFENSE_PLANS.find((p) => p.id === 'D06')!;
  assert.equal(cover4.forbidInRedZone, true, 'Cover 4 must be marked forbidInRedZone');

  // AI Coach in Red Zone (<= 10 yds) NEVER picks Cover 4 / deepShell and ALWAYS picks from the 3 Red Zone plays
  const coach = new AICoach();
  const history = new MatchAnalytics();
  for (let k = 0; k < 20; k++) {
    const picked = coach.defense(
      { down: 1, distance: 10, goalDistance: 9.5, lead: 0, seconds: 90, noRun: false, history },
      () => ((k * 37) % 100) / 100,
    );
    assert.equal(picked.isRedZonePlay, true, `AI Coach must pick Red Zone play at 9.5 yds, got ${picked.id}`);
    assert.notEqual(picked.forbidInRedZone, true);
  }

  // Auto-Play mode on defense in Red Zone forces automatic switch to Red Zone defense plays (never Cover 4!)
  const m = new MatchRules(specs, 42);
  m.setDefensePlan('D06'); // User starts on Cover 4
  m.possession = 'away';
  m.los = FIELD.goal - 8 * FIELD.yard; // 8 yards from goal line (in Red Zone!)
  m.autoPlay = true;
  m.lineup();
  assert.equal(m.inRedZone, true);
  assert.equal(m.activeDefensePlan.isRedZonePlay, true, `Auto-Play must force Red Zone play, got ${m.activeDefensePlan.id}`);

  // Manual defense player entering Red Zone with Cover 4 selected gets auto-pre-switched to a Red Zone play
  m.autoPlay = false;
  m.setDefensePlan('D06');
  m.los = FIELD.goal - 7 * FIELD.yard;
  m.lineup();
  assert.equal(m.activeDefensePlan.isRedZonePlay, true, 'Manual player sitting on Cover 4 auto-switches into Red Zone defense');

  // Depth hard clamp inside DefensiveCoordinator: defenders NEVER backpedal past endzoneBack - 1.5 yards
  const coord = new DefensiveCoordinator();
  const endzoneDepth = (35 - 25) / 1; // 10 yards
  const maxDepth = redZoneMaxDepthYards(8, endzoneDepth); // 8 + (10 - 1.5) = 16.5 yds ahead of LOS (1.5 yds inside back line)
  const makeP = (id: string, slot: number, x: number, z: number) => ({
    id,
    slot,
    position: { x, z },
    velocity: { x: 0, z: 5.5 },
    maxSpeed: 5.4,
    recovery: 0,
  });
  const obs: Observation = {
    now: 1.0,
    los: 17, // 8 yds from goal=25
    direction: 1,
    yard: 1,
    halfWidth: 12.5,
    halfLength: 35,
    goal: 25,
    phase: 'live',
    plan: DEFENSE_PLANS.find((p) => p.id === 'D06')!, // Even if Cover 4 were forced manually, hard depth clamp protects!
    receivers: [
      makeP('C', 1, 0, 22),
      makeP('X', 2, -8, 32),
      makeP('Y', 3, 3, 27),
      makeP('Z', 4, 8, 33),
    ],
    defenders: [
      makeP('LB', 0, 0, 20),
      makeP('CB1', 1, -8, 22),
      makeP('CB2', 2, 8, 22),
      makeP('SS', 3, 4, 24),
      makeP('FS', 4, -4, 24),
    ],
    qb: makeP('QB', 0, 0, 14),
    passed: false,
    exchanged: false,
    ball: { x: 0, z: 14 },
  };
  coord.snap(obs);
  coord.update(obs, true);
  for (const [id, dec] of coord.decisions) {
    const depthFromLos = dec.target.z - obs.los;
    assert.ok(
      depthFromLos <= maxDepth + 0.05,
      `Defender ${id} depth ${depthFromLos.toFixed(2)} yds exceeded Red Zone clamp ${maxDepth.toFixed(2)} yds`,
    );
  }
});
