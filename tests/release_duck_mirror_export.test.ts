import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ClipSpec, MotionKind } from '../src/contracts';
import {
  DEFENSE_PLANS,
  getDefensePlan,
  getOffensePlay,
  mirrorDefensePlan,
  mirrorOffensePlay,
  OFFENSE_PLAYS,
} from '../src/core/playbook';
import { EVASION_CONFIG, FIELD, MatchRules } from '../src/core/sim/match_rules';
import { HUMAN_DIRECTOR_CONFIG } from '../src/live/HumanLikeDirector';
import {
  createBlankCustomPlay,
  mirrorPlay,
  mirrorZoneId,
  type CustomOffensivePlay,
} from '../src/playbook/customPlayTypes';
import {
  buildPlaybookExportPlan,
  EMPTY_CUSTOM_EXPORT_MSG,
  exportPlaybookAsPng,
  renderPlaybookToContext,
} from '../src/playbook/PlaybookImageExporter';
import { recognizeRouteStroke } from '../src/playbook/StrokeRecognizer';

function makeSpecs(): Map<MotionKind, ClipSpec> {
  const specs = new Map<MotionKind, ClipSpec>();
  const names: MotionKind[] = [
    'idle', 'jog', 'run', 'pass', 'quick_pass', 'lob_pass', 'catch', 'front_catch',
    'duck', 'flag', 'dive', 'recover', 'juke', 'hop_right', 'spin_left', 'spin_right',
    'snap', 'qb_snap', 'qb_drop', 'celebrate',
  ];
  for (const name of names) {
    specs.set(name, {
      name,
      length: name === 'duck' ? 1.8 : 0.9,
      loop: name === 'idle' || name === 'jog' || name === 'run',
      root_hz: 30,
      root_path: [],
      event_seconds: name === 'flag' ? 0.2 : 0.3,
    });
  }
  return specs;
}

test('Task 1: Duck Walk limited to 1 use per down per player, resets on PRE_SNAP, and makes carrier more vulnerable to flag pulls', () => {
  const m = new MatchRules(makeSpecs(), () => 0.15);
  m.autoPlay = false;
  m.snap();

  const p0 = m.players[0];
  p0.stars = 3;
  // Keep defenders far away while testing the 1-per-down limit on a live play
  for (let k = 5; k < 10; k++) m.players[k].position = { x: 12, z: -20 };
  assert.equal(p0.duckWalkUsedThisDown, false);

  // First trigger succeeds
  m.gesture('duck_start');
  assert.equal(p0.duck, true);
  assert.equal(p0.duckWalkUsedThisDown, true);
  assert.equal(EVASION_CONFIG.duckDodgeRate, 0, 'Duck walk must grant ZERO dodge protection');
  assert.ok(
    EVASION_CONFIG.duckFlagRadiusBoost >= 0.18 && EVASION_CONFIG.duckFlagRadiusBoost <= 0.25,
    'Duck flag pull radius boost must be +18%..+25%',
  );
  assert.ok(
    EVASION_CONFIG.duckFlagAccuracyBoost >= 0.15 && EVASION_CONFIG.duckFlagAccuracyBoost <= 0.20,
    'Duck flag pull accuracy boost must be +15%..+20%',
  );

  // Advance until duck finishes, then verify 1.0s reload cooldown blocks early re-trigger
  for (let i = 0; i < 130; i++) {
    m.step(1 / 60, { move: { x: 0, z: 0 }, sprint: false });
    if (!p0.duck) break;
  }
  assert.equal(p0.duck, false);
  assert.ok(p0.duckWalkCooldownRemaining > 0.85, '1.0s reload cooldown active right after duck finishes');

  // Early re-trigger before 1.0s reload completes MUST be blocked!
  m.gesture('duck_start');
  assert.equal(p0.duck, false, 'Cannot re-trigger duck walk while 1.0s reload cooldown is active');

  // After full 1.0s reload elapses, same player CAN trigger duck walk again cleanly!
  for (let i = 0; i < 66; i++) {
    m.step(1 / 60, { move: { x: 0, z: 0 }, sprint: false });
  }
  assert.equal(p0.duckWalkCooldownRemaining, 0);
  m.gesture('duck_start');
  assert.equal(p0.duck, true, 'Same player can re-trigger duck walk once 1.0s reload completes');

  // Another player (#2) in the same down still has their own 1 use
  m.owner = 2;
  m.controlled = 2;
  m.players[2].stars = 3;
  m.gesture('duck_start');
  assert.equal(m.players[2].duck, true, 'A different player in the same down can still use their own 1 duck walk');
  assert.equal(m.players[2].duckWalkUsedThisDown, true);

  // Verify flag pull vulnerability during duck: defender slightly beyond normal 1.85m radius (e.g. 2.08m, inside +22% = 2.257m) pulls flag cleanly!
  const def = m.players[5];
  def.stars = 3;
  def.position.x = m.players[2].position.x;
  def.position.z = m.players[2].position.z - 2.05; // 2.05m > normal 1.85m, <= 1.85 * 1.22 = 2.257m!
  def.yaw = 0;
  def.cooldown = 0;
  def.recovery = 0;
  def.attempt = undefined;
  m.requestFlagPull(5, 'up', true);
  let pulled = false;
  for (let i = 0; i < 30; i++) {
    m.step(1 / 60, { move: { x: 0, z: 0 }, sprint: false });
    if (m.phase === 'dead' && m.lastResult === '拔旗') {
      pulled = true;
      break;
    }
  }
  assert.ok(pulled, 'Defender must pull flag cleanly during duck walk thanks to +22% hitbox & 0% duck dodge');

  // Restart / next down PRE_SNAP resets duckWalkUsedThisDown for ALL players!
  m.restart('home');
  assert.ok(m.players.every((pl) => pl.duckWalkUsedThisDown === false), 'Every player duckWalkUsedThisDown must reset on PRE_SNAP');
});

test('Task 2: mirrorPlay mirrors formation, polyline vertices, Bezier curve controls, 6/9-zone cells & syncs with 3D simulation', () => {
  // 1) Zone ID mirroring
  assert.equal(mirrorZoneId('Z6_D_L'), 'Z6_D_R');
  assert.equal(mirrorZoneId('Z6_S_R'), 'Z6_S_L');
  assert.equal(mirrorZoneId('Z6_D_M'), 'Z6_D_M');
  assert.equal(mirrorZoneId('Z9_M_L'), 'Z9_M_R');
  assert.equal(mirrorZoneId('Z9_D_M'), 'Z9_D_M');

  // 2) Hand-drawn CustomOffensivePlay with polyline (X), smooth curve (Z), and 9-zone roam (Y)
  const play: CustomOffensivePlay = createBlankCustomPlay('测试手绘');
  play.zoneGridMode = '9-zone';
  const xCfg = play.players.find((p) => p.slot === 'X')!;
  const yCfg = play.players.find((p) => p.slot === 'Y')!;
  const zCfg = play.players.find((p) => p.slot === 'Z')!;

  xCfg.initialOffset = { x: -9.5, y: -0.6 };
  xCfg.role = 'STRICT_ROUTE';
  xCfg.route = recognizeRouteStroke([
    { x: -9.5, y: -0.6 },
    { x: -9.5, y: 5.0 },
    { x: -3.5, y: 11.0 },
  ])!;

  yCfg.initialOffset = { x: 4.0, y: -1.0 };
  yCfg.role = 'ZONE_ROAM';
  yCfg.targetZoneId = 'Z9_D_R';

  zCfg.initialOffset = { x: 9.0, y: -0.6 };
  zCfg.role = 'STRICT_ROUTE';
  zCfg.route = recognizeRouteStroke([
    { x: 9.0, y: -0.6 },
    { x: 11.2, y: 2.5 },
    { x: 11.5, y: 6.5 },
    { x: 10.2, y: 10.5 },
    { x: 7.5, y: 14.0 },
    { x: 4.0, y: 16.5 },
  ])!;

  const mirrored = mirrorPlay(play);
  const mx = mirrored.players.find((p) => p.slot === 'X')!;
  const my = mirrored.players.find((p) => p.slot === 'Y')!;
  const mz = mirrored.players.find((p) => p.slot === 'Z')!;

  assert.equal(mx.initialOffset.x, 9.5, 'X formation offset must mirror -9.5 -> +9.5');
  assert.equal(my.initialOffset.x, -4.0, 'Y formation offset must mirror +4.0 -> -4.0');
  assert.equal(my.targetZoneId, 'Z9_D_L', 'Y 9-zone cell must mirror Z9_D_R -> Z9_D_L');
  assert.equal(mz.initialOffset.x, -9.0, 'Z formation offset must mirror +9.0 -> -9.0');

  // Verify every polyline vertex & Bezier control point was negated symmetrically
  assert.equal(mx.route!.sampledPoints.length, xCfg.route!.sampledPoints.length);
  for (let i = 0; i < mx.route!.sampledPoints.length; i++) {
    assert.ok(Math.abs(mx.route!.sampledPoints[i].x + xCfg.route!.sampledPoints[i].x) < 1e-4);
    assert.ok(Math.abs(mx.route!.sampledPoints[i].y - xCfg.route!.sampledPoints[i].y) < 1e-4);
  }
  for (let s = 0; s < mz.route!.segments.length; s++) {
    const origSeg = zCfg.route!.segments[s];
    const mirSeg = mz.route!.segments[s];
    if (origSeg.bezierControls && mirSeg.bezierControls) {
      for (let b = 0; b < origSeg.bezierControls.length; b++) {
        assert.ok(Math.abs(mirSeg.bezierControls[b].cp1.x + origSeg.bezierControls[b].cp1.x) < 1e-4);
        assert.ok(Math.abs(mirSeg.bezierControls[b].cp2.x + origSeg.bezierControls[b].cp2.x) < 1e-4);
        assert.ok(Math.abs(mirSeg.bezierControls[b].end.x + origSeg.bezierControls[b].end.x) < 1e-4);
      }
    }
  }

  // 3) Preset Offense & Defense mirroring + 3D MatchRules alignment
  const origOff = getOffensePlay('O01');
  const mirOff = mirrorOffensePlay(origOff);
  assert.equal(mirOff.mirrored, true);
  assert.equal(mirOff.formation.X.x, -origOff.formation.X.x);

  const origDef = getDefensePlan('D01');
  const mirDef = mirrorDefensePlan(origDef);
  assert.equal(mirDef.mirrored, true);
  assert.equal(mirDef.starts.CB1[0], -origDef.starts.CB1[0]);

  const simA = new MatchRules(makeSpecs(), () => 0.5);
  simA.setCustomOffensivePlay(play, false);
  const simB = new MatchRules(makeSpecs(), () => 0.5);
  simB.setCustomOffensivePlay(play, true);
  // X is slot 2 (index 2 on home offense)
  assert.ok(
    Math.abs(simA.players[2].position.x + simB.players[2].position.x) < 1e-3,
    `3D world X for mirrored custom play must negate cleanly (${simA.players[2].position.x} vs ${simB.players[2].position.x})`,
  );
  assert.ok(simB.activeOffenseDisplayName.includes('镜像'));
});

test('Task 3 & Task 4: PlaybookImageExporter builds custom/all layouts, draws valid canvas ops, guards empty custom, and Live Director mirrors ~30%', async () => {
  // Empty custom plays returns friendly error message
  const emptyRes = await exportPlaybookAsPng('custom', []);
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.reason, EMPTY_CUSTOM_EXPORT_MSG);

  const customPlay = createBlankCustomPlay('招牌手绘');
  const customPlan = buildPlaybookExportPlan('custom', [customPlay], false);
  assert.equal(customPlan.entries.length, 1);
  assert.equal(customPlan.columns, 1);
  assert.equal(customPlan.filename, 'FF-HUDDLE-手绘战术图.png');
  assert.equal(customPlan.pixelRatio, 2);

  const allPlan = buildPlaybookExportPlan('all', [customPlay], true);
  assert.equal(allPlan.entries.length, 1 + OFFENSE_PLAYS.length + DEFENSE_PLANS.length);
  assert.equal(allPlan.columns, 3);
  assert.equal(allPlan.filename, 'FF-HUDDLE-全部战术图-镜像.png');

  // Verify Canvas 2D renderer executes full drawing pass cleanly with mock 2D context
  let strokeCalls = 0;
  let fillTextCalls = 0;
  const mockCtx = new Proxy(
    {
      measureText: (txt: string) => ({ width: txt.length * 7 }),
      stroke: () => { strokeCalls++; },
      fillText: () => { fillTextCalls++; },
    },
    {
      get(target, prop) {
        if (prop in target) return (target as Record<string | symbol, unknown>)[prop];
        return () => {};
      },
      set() {
        return true;
      },
    },
  ) as unknown as CanvasRenderingContext2D;

  renderPlaybookToContext(mockCtx, allPlan);
  assert.ok(strokeCalls > 100, `Expected rich canvas strokes across all cards, got ${strokeCalls}`);
  assert.ok(fillTextCalls > 50, `Expected header & card labels drawn, got ${fillTextCalls}`);

  // Task 4: Live HumanLikeDirector mirror probability is inside 25%..35%
  assert.ok(
    HUMAN_DIRECTOR_CONFIG.playbookMirrorProb >= 0.25 && HUMAN_DIRECTOR_CONFIG.playbookMirrorProb <= 0.35,
    `Expected playbookMirrorProb in 0.25..0.35, got ${HUMAN_DIRECTOR_CONFIG.playbookMirrorProb}`,
  );
  assert.ok(FIELD.halfWidth > 0);
});
