import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  createSteeringOutput,
  OpenSpaceCarrierSteering,
} from '../src/ai/OpenSpaceCarrierSteering';
import {
  FIELD,
  MatchRules,
  RUN_PLAY_CONFIG,
} from '../src/core/sim/match_rules';
import { getOffensePlay } from '../src/core/playbook';
import { DefensiveCoordinator, type Observation } from '../src/core/ai/coordinator';
import type { MotionManifest, PlayerIntent } from '../src/contracts';

const manifest: MotionManifest = JSON.parse(readFileSync(new URL('../public/assets/motion.json', import.meta.url), 'utf8'));
const specs = new Map(manifest.clips.map((c) => [c.name, c]));
const idle: PlayerIntent = { move: { x: 0, z: 0 }, sprint: true };

test('OpenSpaceCarrierSteering: avoids stacked right-side defenders into open left lane & respects sidelines', () => {
  const steering = new OpenSpaceCarrierSteering();
  const out = createSteeringOutput();

  // Carrier at (0, 0) attacking +Z; 3 defenders stacked on center & right (+X), left (-X) is wide open!
  const defenders = [
    { x: 0.4, z: 2.8, vx: 0, vz: -1.5 },
    { x: 2.0, z: 2.6, vx: -0.5, vz: -1.5 },
    { x: 4.5, z: 4.0, vx: -0.5, vz: -1.2 },
    { x: 1.2, z: 5.5, vx: 0, vz: -1.0 },
    { x: 6.0, z: 6.5, vx: 0, vz: -1.0 },
  ];
  for (let i = 0; i < 6; i++) {
    steering.steer(
      {
        carrier: { x: 0, z: 0, vx: 0, vz: 5.5 },
        defenders,
        attackDirection: 1,
        halfWidth: 13.35,
        dt: 1 / 60,
      },
      out,
    );
  }
  assert.ok(out.dirX < -0.25, `Expected steering toward open left lane (dirX < -0.25), got dirX=${out.dirX.toFixed(3)}`);
  assert.ok(out.dirZ > 0, `Carrier must keep forward downfield drive (dirZ > 0), got dirZ=${out.dirZ.toFixed(3)}`);
  assert.equal(out.expandedTo90, true, 'Dense frontal defenders inside 3.5m should expand sector search to +-90 deg');

  // Sideline protection: carrier pinned near right sideline (+12.4m) with defender inside -> steers inward/forward, not OOB!
  steering.reset(1);
  for (let i = 0; i < 12; i++) {
    steering.steer(
      {
        carrier: { x: 12.3, z: 0, vx: 1.5, vz: 5.0 },
        defenders: [
          { x: 9.8, z: 4.5, vx: 1.5, vz: -1.0 },
          { x: -4.0, z: 10.0, vx: 0, vz: 0 },
        ],
        attackDirection: 1,
        halfWidth: 13.35,
        dt: 1 / 60,
      },
      out,
    );
  }
  assert.ok(out.dirX <= 0.15, `Near right sideline, steering must prevent running OOB (dirX <= 0.15), got ${out.dirX.toFixed(3)}`);

  // Open-field breakaway: no defender within 5.5m ahead -> straightens cleanly toward endzone!
  steering.reset(1);
  for (let i = 0; i < 25; i++) {
    steering.steer(
      {
        carrier: { x: 0, z: 5, vx: 2.0, vz: 4.5 },
        defenders: [{ x: -5, z: -2, vx: 0, vz: 4.0 }],
        attackDirection: 1,
        halfWidth: 13.35,
        dt: 1 / 60,
      },
      out,
    );
  }
  assert.equal(out.inOpenField, true);
  assert.ok(out.dirZ > 0.92, `Open-field breakaway should straighten toward endzone (dirZ > 0.92), got ${out.dirZ.toFixed(3)}`);
});

test('Run plays (Inside Draw O11 & Jet Sweep O10): decoy clear-outs, defense recognition delay & +20% launch burst', () => {
  const sweep = getOffensePlay('O10');
  const draw = getOffensePlay('O11');
  assert.equal(sweep.runStyle, 'outside_sweep');
  assert.equal(draw.runStyle, 'inside_draw');
  assert.equal(draw.routes.X, 'decoy_out_deep');
  assert.equal(sweep.routes.X, 'decoy_weak_flood');

  // Defense recognition delay: when runRecognized === false, non-rush coverage defenders do NOT instantly swarm RB
  const coord = new DefensiveCoordinator();
  const makeP = (id: string, slot: number, x: number, z: number) => ({
    id,
    slot,
    position: { x, z },
    velocity: { x: 0, z: 4 },
    maxSpeed: 5.4,
    recovery: 0,
  });
  const obs: Observation = {
    now: 0.25,
    los: 0,
    direction: 1,
    yard: 1,
    halfWidth: 12.5,
    halfLength: 35,
    goal: 25,
    phase: 'live',
    plan: new MatchRules(specs, 1).activeDefensePlan,
    receivers: [makeP('C', 1, 0, 2), makeP('X', 2, -9, 4), makeP('Y', 3, 1, -2), makeP('Z', 4, 9, 4)],
    defenders: [makeP('LB', 0, 0, 7.5), makeP('CB1', 1, -9, 5), makeP('CB2', 2, 9, 5), makeP('SS', 3, 5, 11), makeP('FS', 4, -5, 11)],
    qb: makeP('QB', 0, 0, -3),
    holder: makeP('Y', 3, 1, -2),
    passed: false,
    exchanged: true,
    runRecognized: false,
    ball: { x: 1, z: -2 },
  };
  coord.snap(obs);
  coord.update(obs, true);
  assert.notEqual(
    coord.decisions.get('CB1')?.state,
    'PURSUE_BALL_CARRIER',
    'Coverage CB1 must respect run-play recognition delay before abandoning decoy receiver',
  );

  // Run 5 consecutive auto-play Inside Draw & Outside Sweep snaps and verify burst activates + solid average yardage!
  const gains: number[] = [];
  for (let rep = 0; rep < 5; rep++) {
    const m = new MatchRules(specs, 100 + rep * 17);
    m.setOffensePlay(rep % 2 === 0 ? 'O10' : 'O11');
    m.autoPlay = true;
    m.snap();
    let sawBurst = false;
    for (let t = 0; t < 600 && m.phase !== 'dead'; t++) {
      m.step(1 / 60, idle);
      if (m.rbBurstRemaining > 0.3) sawBurst = true;
    }
    assert.equal(sawBurst, true, `Run rep ${rep} must trigger ${RUN_PLAY_CONFIG.burstDurationSeconds}s launch burst`);
    gains.push(m.lastPlayYards);
  }
  const avgYards = gains.reduce((a, b) => a + b, 0) / gains.length;
  console.log(`RUN_5_REPS yards=[${gains.map((g) => g.toFixed(1)).join(', ')}] avg=${avgYards.toFixed(2)} yds`);
  assert.ok(avgYards >= 4.0, `Expected solid average run yardage (>= 4.0 yds across 5 reps), got ${avgYards.toFixed(2)} (${gains.map((g) => g.toFixed(1)).join(', ')})`);
});

test('IFAF_FREEZE_NO_SCREEN: pass completion & run LOS-crossing freeze all 4 non-carrier teammates with zero downfield screening', () => {
  // 1. Pass completion case
  const m = new MatchRules(specs, 222);
  m.setOffensePlay('O01');
  m.setAutoPlay(true);
  m.snap();
  for (let i = 0; i < 45; i++) m.step(1 / 60, idle);
  m.requestPass(2, true, 0.8);
  let caughtAt = -1;
  for (let i = 0; i < 240 && m.phase !== 'dead'; i++) {
    m.step(1 / 60, idle);
    if (m.ifafNoScreenActive && caughtAt < 0) {
      caughtAt = i;
      break;
    }
  }
  assert.ok(caughtAt >= 0, 'Pass completion must immediately activate IFAF_FREEZE_NO_SCREEN');

  // Record teammate Z positions after 0.30s brake window, then step 0.80s and confirm ZERO downfield advance!
  for (let i = 0; i < 20; i++) m.step(1 / 60, idle);
  const d = m.direction();
  const carrierId = m.owner ?? m.flight?.target ?? null;
  const frozenZ = new Map<number, number>();
  for (let k = m.offenseBase; k < m.offenseBase + 5; k++) {
    if (k === carrierId) continue;
    const pl = m.players[k];
    assert.ok(
      pl.ifafFreezeState === 'FROZEN' || pl.ifafFreezeState === 'YIELDING',
      `Teammate ${k} must settle into FROZEN/YIELDING after 0.25s brake, got ${pl.ifafFreezeState}`,
    );
    frozenZ.set(k, pl.position.z);
  }
  for (let i = 0; i < 45 && m.phase === 'live'; i++) m.step(1 / 60, idle);
  for (const [k, z0] of frozenZ) {
    const pl = m.players[k];
    const forwardDrift = (pl.position.z - z0) * d;
    assert.ok(
      forwardDrift <= 0.15,
      `IFAF violation: frozen teammate ${k} advanced ${forwardDrift.toFixed(2)}m downfield after catch!`,
    );
  }

  // 2. Run play case: teammates clear out before handoff, then freeze once RB crosses LOS!
  const mr = new MatchRules(specs, 333);
  mr.setOffensePlay('O11');
  mr.autoPlay = true;
  mr.snap();
  let frozeOnRun = false;
  for (let i = 0; i < 300 && mr.phase !== 'dead'; i++) {
    mr.step(1 / 60, idle);
    if (mr.ifafNoScreenActive) {
      frozeOnRun = true;
      break;
    }
  }
  assert.equal(frozeOnRun, true, 'Run play must activate IFAF_FREEZE_NO_SCREEN when RB crosses LOS / 0.9s post-handoff');
});

test('Human manual input always overrides OpenSpaceCarrierSteering with 100% priority', () => {
  const m = new MatchRules(specs, 55);
  m.setOffensePlay('O11');
  m.setAutoPlay(false);
  m.snap();
  for (let i = 0; i < 120 && !m.handoffDone; i++) m.step(1 / 60, idle);
  assert.equal(m.handoffDone, true);
  assert.equal(m.controlled, m.owner);

  // Push left stick strongly toward -X while manual -> carrier velocity MUST move toward -X!
  for (let i = 0; i < 20; i++) m.step(1 / 60, { move: { x: -1, z: 0 }, sprint: true });
  const carrier = m.players[m.owner!];
  assert.ok(carrier.velocity.x < -2.0, `Manual -X input must command carrier left immediately, got vx=${carrier.velocity.x.toFixed(2)}`);
});
