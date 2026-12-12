import test from 'node:test';
import assert from 'node:assert/strict';
import { MatchSimulation, FIELD } from '../src/core/sim/match_simulation';
import type { ClipSpec, MotionKind } from '../src/contracts';
import {
  buildPresetPolylineRoute,
  createDefaultCustomPlays,
  findZoneCell,
  IFAF_FIRST_RECEIVER_RUN_ERR,
  NO_RUN_ZONE_LOCK_ERR,
  normalizeCustomPlay,
  validatePlayerRoleAssignment,
  zoneCellToWorldRect,
  type CustomOffensivePlay,
  type RoutePoint2D,
} from '../src/playbook/customPlayTypes';
import { recognizeRouteStroke } from '../src/playbook/StrokeRecognizer';

function makeSpecs(): Map<MotionKind, ClipSpec> {
  const m = new Map<MotionKind, ClipSpec>();
  const names: MotionKind[] = [
    'idle', 'jog', 'run', 'backpedal', 'cut_left', 'cut_right', 'juke', 'hop_right',
    'spin_left', 'spin_right', 'duck', 'pass', 'quick_pass', 'lob_pass', 'lob_pass_2',
    'pass_left', 'pass_right', 'catch', 'front_catch', 'one_hand', 'jump_catch',
    'low_catch', 'flag', 'dive', 'recover', 'snap', 'wr_stance', 'cb_stance',
    'celebrate', 'qb_snap', 'qb_drop',
  ];
  for (const kind of names) {
    m.set(kind, {
      kind,
      length: 0.9,
      event_seconds: 0.45,
      root_hz: 30,
      root_path: [],
    } as unknown as ClipSpec);
  }
  return m;
}

function stepMatch(sim: MatchSimulation, seconds: number, move = { x: 0, z: 0 }): void {
  const ticks = Math.round(seconds * 60);
  for (let i = 0; i < ticks; i++) {
    sim.step(1 / 60, { move, sprint: true });
  }
}

test('StrokeRecognizer: sharp Slant & Out hand-drawn strokes are classified as crisp polyline', () => {
  // Simulate noisy hand-drawn Slant: straight up 6 yds then sharp 45° cut inside 7 yds
  const slantRaw: RoutePoint2D[] = [];
  for (let i = 0; i <= 18; i++) {
    const t = i / 18;
    const jitter = Math.sin(i * 2.1) * 0.08;
    slantRaw.push({ x: -9.5 + jitter, y: -0.7 + t * 6.5 });
  }
  for (let i = 1; i <= 18; i++) {
    const t = i / 18;
    const jitter = Math.cos(i * 1.9) * 0.08;
    slantRaw.push({ x: -9.5 + t * 7.2 + jitter, y: 5.8 + t * 6.2 });
  }

  const slant = recognizeRouteStroke(slantRaw);
  assert.ok(slant, 'Slant stroke should be recognized');
  assert.equal(slant.summaryKind, 'polyline', `Expected polyline for Slant, got ${slant.summaryKind}`);
  assert.equal(slant.segments.length, 1);
  assert.equal(slant.segments[0].kind, 'polyline');
  assert.ok(slant.segments[0].points.length >= 3, 'Slant polyline should preserve the sharp cut vertex');

  // Simulate crisp 90° Out route
  const outRaw: RoutePoint2D[] = [];
  for (let i = 0; i <= 15; i++) outRaw.push({ x: 4.0, y: -0.5 + (i / 15) * 8.0 });
  for (let i = 1; i <= 15; i++) outRaw.push({ x: 4.0 + (i / 15) * 6.5, y: 7.5 });
  const outRoute = recognizeRouteStroke(outRaw);
  assert.ok(outRoute);
  assert.equal(outRoute.summaryKind, 'polyline');
});

test('StrokeRecognizer: smooth Wheel / Arc Fade strokes are classified as smooth cubic-Bezier curve', () => {
  // Smooth semicircular/elliptical Wheel arc from right backfield curving up the sideline
  const wheelRaw: RoutePoint2D[] = [];
  for (let i = 0; i <= 36; i++) {
    const t = i / 36;
    const angle = -Math.PI * 0.45 + t * Math.PI * 0.72;
    const x = 3.5 + Math.cos(angle) * 7.2;
    const y = 6.5 + Math.sin(angle) * 10.5;
    wheelRaw.push({ x, y });
  }

  const wheel = recognizeRouteStroke(wheelRaw);
  assert.ok(wheel, 'Wheel arc should be recognized');
  assert.equal(wheel.summaryKind, 'curve', `Expected curve for smooth Wheel arc, got ${wheel.summaryKind}`);
  assert.equal(wheel.segments[0].kind, 'curve');
  assert.ok(
    (wheel.segments[0].bezierControls?.length ?? 0) >= 2,
    'Curve segment should emit cubic Bezier control handles',
  );
  assert.ok(wheel.sampledPoints.length >= 12, 'Curve should emit smooth dense sampled points');
});

test('IFAF validation: first snap receiver cannot be RUN_CARRIER & 5-yard No-Run Zone blocks all runs', () => {
  const play: Pick<CustomOffensivePlay, 'snapTargetSlot'> = { snapTargetSlot: 'Y' };

  // 1. Snap target ('Y') cannot be RUN_CARRIER
  const snapTargetCheck = validatePlayerRoleAssignment(play, 'Y', 'RUN_CARRIER', false);
  assert.equal(snapTargetCheck.ok, false);
  if (!snapTargetCheck.ok) {
    assert.equal(snapTargetCheck.reason, IFAF_FIRST_RECEIVER_RUN_ERR);
  }

  // 2. Non-snap target ('X') CAN be RUN_CARRIER outside No-Run Zone
  const legalRunCheck = validatePlayerRoleAssignment(play, 'X', 'RUN_CARRIER', false);
  assert.equal(legalRunCheck.ok, true);

  // 3. Inside 5-yard No-Run Zone, NO player can be RUN_CARRIER
  const noRunCheck = validatePlayerRoleAssignment(play, 'X', 'RUN_CARRIER', true);
  assert.equal(noRunCheck.ok, false);
  if (!noRunCheck.ok) {
    assert.equal(noRunCheck.reason, NO_RUN_ZONE_LOCK_ERR);
  }

  // 4. Runtime enforcement: placing LOS inside 5-yard No-Run Zone locks custom run play and falls back to pass
  const sim = new MatchSimulation(makeSpecs(), 20261211);
  sim.autoPlay = false;
  const runPlay = createDefaultCustomPlays().find((p) => p.isRunPlay)!;
  assert.equal(runPlay.isRunPlay, true);
  // Put home offense at 3 yards from defending goal line (strictly inside 5-yard No-Run Zone!)
  sim.los = -FIELD.goal + 3 * FIELD.yard;
  assert.equal(sim.isNoRunZone, true, '3 yards from goal line must be a 5-yard No-Run Zone');
  sim.setCustomOffensivePlay(runPlay);
  assert.equal(sim.activeCustomPlay, undefined, 'Custom run play must be rejected inside 5-yard No-Run Zone');
  assert.equal(sim.activeOffensePlay.kind, 'pass', 'Must automatically fall back to a legal pass play');
});

test('IFAF snap target & first-receiver LOS lock: snapping to Y locks control on Y and blocks direct LOS crossing', () => {
  const sim = new MatchSimulation(makeSpecs(), 20261211);
  sim.autoPlay = false;
  sim.los = 12 * FIELD.yard; // open field, outside No-Run Zone

  const customSnapToY = normalizeCustomPlay({
    id: 'test_snap_y',
    name: '直接开球给Y',
    createdAt: Date.now(),
    isRunPlay: false,
    snapTargetSlot: 'Y',
    zoneGridMode: '9-zone',
    players: [
      {
        slot: 'QB',
        initialOffset: { x: -4.5, y: -2.0 },
        role: 'STRICT_ROUTE',
        route: buildPresetPolylineRoute([
          { x: -4.5, y: -2.0 },
          { x: -4.5, y: 8.0 },
        ]),
      },
      { slot: 'C', initialOffset: { x: 0, y: -0.35 }, role: 'ZONE_ROAM', targetZoneId: 'Z9_S_M' },
      { slot: 'X', initialOffset: { x: -9.5, y: -0.8 }, role: 'ZONE_ROAM', targetZoneId: 'Z9_D_L' },
      { slot: 'Y', initialOffset: { x: 0.2, y: -3.2 }, role: 'STAY_BEHIND_LOS' },
      { slot: 'Z', initialOffset: { x: 9.5, y: -0.8 }, role: 'ZONE_ROAM', targetZoneId: 'Z9_D_R' },
    ],
  });

  sim.setCustomOffensivePlay(customSnapToY);
  const yIndex = sim.offenseBase + 3;
  assert.equal(sim.firstSnapReceiverId, yIndex, 'firstSnapReceiverId must match snapTargetSlot Y');
  assert.equal(sim.owner, yIndex, 'Ball owner at snap must be Y');
  assert.equal(sim.controlled, yIndex, 'Human control must lock onto custom snap recipient Y');

  assert.equal(sim.snap(), true);
  // Wait for snap receipt + try sprinting Y straight forward across LOS (direction = -1 -> move.z = -1)
  const dir = sim.direction();
  stepMatch(sim, 1.35, { x: 0, z: dir });
  const yPos = sim.players[yIndex].position;
  assert.ok(
    (yPos.z - sim.los) * dir <= 0.05,
    `First snap receiver Y must NOT cross LOS before exchange! relZ=${((yPos.z - sim.los) * dir).toFixed(2)}`,
  );
  assert.equal(sim.hasHandedOffOrLateraledBehindLOS, false);
});

test('Double Pass & Handoff: secondary behind-LOS carrier can legally run across LOS OR throw a forward pass', () => {
  // Part A: Handoff to RUN_CARRIER behind LOS -> legally crosses LOS outside No-Run Zone
  const simRun = new MatchSimulation(makeSpecs(), 20261212);
  simRun.autoPlay = false;
  simRun.los = 12 * FIELD.yard;
  const doublePassPlay = createDefaultCustomPlays().find((p) => p.id === 'custom_double_pass')!;
  simRun.setCustomOffensivePlay(doublePassPlay);
  assert.equal(simRun.snap(), true);

  // Step until behind-LOS handoff connects (typically ~0.75s), then burst immediately!
  for (let i = 0; i < 90 && !simRun.hasHandedOffOrLateraledBehindLOS && simRun.phase === 'live'; i++) {
    simRun.step(1 / 60, { move: { x: 0, z: 0 }, sprint: true });
  }
  assert.equal(simRun.hasHandedOffOrLateraledBehindLOS, true, 'Behind-LOS handoff should set flag');
  assert.equal(simRun.hasThrownForwardPass, false, 'Forward pass has not yet been thrown');
  const yIdx = simRun.offenseBase + 3;
  assert.equal(simRun.owner, yIdx, 'Y should hold the ball after handoff');

  // Verify Double Pass eligibility BEFORE crossing LOS: Y can still throw a legal forward pass to X (or back to QB!)
  const xIdx = simRun.offenseBase + 2;
  const qbIdx = simRun.offenseBase + 0;
  assert.equal(simRun.eligible(xIdx), true, 'Secondary holder behind LOS must be eligible to throw forward to X');
  assert.equal(simRun.eligible(qbIdx), true, 'Secondary holder behind LOS can also pass back to original QB');

  // Sprint Y immediately through the open gap across the LOS -> MUST legally cross LOS!
  const dir = simRun.direction();
  for (let dIdx = simRun.defenseBase; dIdx < simRun.defenseBase + 5; dIdx++) {
    simRun.players[dIdx].position.z += dir * 2.5;
  }
  const initialLos = simRun.los;
  let maxCrossed = -Infinity;
  for (let i = 0; i < 120 && simRun.phase === 'live'; i++) {
    simRun.step(1 / 60, { move: { x: 0.9, z: dir * 0.85 }, sprint: true });
    maxCrossed = Math.max(maxCrossed, (simRun.players[yIdx].position.z - initialLos) * dir);
  }
  assert.ok(maxCrossed > 0.5, `Handed-off RUN_CARRIER must legally cross LOS! maxCrossed=${maxCrossed.toFixed(2)}m`);
  assert.equal(simRun.qbState.crossedLos, true, 'qbState.crossedLos should record legal LOS crossing');

  // Part B: Secondary behind-LOS holder throws a forward pass -> immediately triggers IFAF freeze on ALL 4 other offensive teammates!
  const simPass = new MatchSimulation(makeSpecs(), 20261212);
  simPass.autoPlay = false;
  simPass.los = 12 * FIELD.yard;
  simPass.setCustomOffensivePlay(doublePassPlay);
  simPass.snap();
  stepMatch(simPass, 1.2, { x: 0, z: 0 });
  assert.equal(simPass.hasHandedOffOrLateraledBehindLOS, true);
  assert.equal(simPass.owner, simPass.offenseBase + 3);
  assert.equal(simPass.ifafNoScreenActive, false, 'Teammates must stay active before forward pass or LOS crossing');

  const threw = simPass.requestPass(simPass.offenseBase + 2, false, 0.2);
  assert.equal(threw, true, 'Double-pass forward throw from behind LOS must succeed');
  // Advance past throw release (~0.25s) + 0.30s brake window
  stepMatch(simPass, 0.6, { x: 0, z: 0 });
  assert.equal(simPass.hasThrownForwardPass, true, 'hasThrownForwardPass must flip true on forward release');
  assert.equal(simPass.ifafNoScreenActive, true, 'IFAF freeze must trigger immediately upon forward pass release');

  const targetIdx = simPass.offenseBase + 2;
  assert.equal(simPass.players[targetIdx].ifafFreezeState, 'NONE', 'Targeted receiver must NOT freeze');
  for (let s = 0; s < 5; s++) {
    const idx = simPass.offenseBase + s;
    if (idx === targetIdx) continue;
    const pl = simPass.players[idx];
    assert.ok(
      pl.ifafFreezeState === 'FROZEN' || pl.ifafFreezeState === 'BRAKING' || pl.ifafFreezeState === 'YIELDING',
      `Non-target teammate slot ${s} must enter IFAF freeze immediately, got ${pl.ifafFreezeState}`,
    );
    assert.ok(pl.speed < 0.25, `Non-target teammate slot ${s} should brake to standstill within 0.30s (speed=${pl.speed.toFixed(2)})`);
  }
});

test('ZONE_ROAM (9-Zone): receiver enters assigned zone box and seeks open space away from defenders', () => {
  const sim = new MatchSimulation(makeSpecs(), 20261213);
  sim.autoPlay = false;
  sim.los = 12 * FIELD.yard;
  const nineZonePlay = createDefaultCustomPlays().find((p) => p.id === 'custom_9zone_roam')!;
  sim.setCustomOffensivePlay(nineZonePlay);
  assert.equal(sim.snap(), true);

  const yIdx = sim.offenseBase + 3; // Y is bound to Z9_D_M (Deep Middle)
  const cell = findZoneCell('9-zone', 'Z9_D_M')!;
  const rect = zoneCellToWorldRect(cell, sim.los, sim.direction(), FIELD.halfWidth, FIELD.halfLength);

  // Let Y sprint into the deep middle zone while QB holds in pocket
  stepMatch(sim, 2.5, { x: 0, z: 0 });
  const pos = sim.players[yIdx].position;
  assert.ok(
    pos.x >= rect.minX - 1.5 && pos.x <= rect.maxX + 1.5,
    `ZONE_ROAM Y should enter Z9_D_M lateral bounds [${rect.minX.toFixed(1)}, ${rect.maxX.toFixed(1)}], got x=${pos.x.toFixed(1)}`,
  );
  assert.ok(
    pos.z >= rect.minZ - 2.0 && pos.z <= rect.maxZ + 2.0,
    `ZONE_ROAM Y should enter Z9_D_M depth bounds [${rect.minZ.toFixed(1)}, ${rect.maxZ.toFixed(1)}], got z=${pos.z.toFixed(1)}`,
  );
});
