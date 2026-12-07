import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AnimationClip, QuaternionKeyframeTrack, VectorKeyframeTrack } from 'three';
import { DEF_SLOT_BY_INDEX, MatchSimulation, FIELD } from '../src/core/match.ts';
import { STEP } from '../src/core/simulation.ts';
import {
  buildRouteWaypoints,
  DEFENSE_PLANS,
  detectRouteCuts,
  OFFENSE_PLAYS,
  pickAiDefense,
} from '../src/core/playbook.ts';
import { chargeFromHoldMs, computeReceiverOpenness, solvePassTrajectory, sweptFlagContact } from '../src/core/passing.ts';
import { createUpperBodyClip, MOTION_LIBRARY } from '../src/motion/library.ts';
import {
  applyRosterLookChange,
  BOTTOM_STYLES,
  createDefaultRosterLooks,
  FEMALE_HAIR_STYLES,
  GLOVE_STYLES,
  HAIR_COLORS,
  MALE_HAIR_STYLES,
  OUTFIT_PRESETS,
  SHOE_STYLES,
  TOP_STYLES,
} from '../src/render/wardrobe.ts';
import type { MotionManifest, PlayerIntent } from '../src/contracts/index.ts';

const manifest: MotionManifest = JSON.parse(readFileSync(new URL('../public/assets/motion.json', import.meta.url), 'utf8'));
const specs = new Map(manifest.clips.map((c) => [c.name, c]));
const idle: PlayerIntent = { move: { x: 0, z: 0 }, sprint: true };

test('FF offense playbook generates bounded routes and RouteCutDetector detects >=30deg cuts and merges <1.5m jitter', () => {
  assert.equal(OFFENSE_PLAYS.length, 9);
  assert.equal(DEFENSE_PLANS.length, 9);
  for (const play of OFFENSE_PLAYS) {
    for (const slot of ['C', 'X', 'Y', 'Z'] as const) {
      const pts = buildRouteWaypoints(play.routes[slot], { x: play.formation[slot].x, z: 10 }, -1, FIELD.halfLength - 0.5);
      assert.ok(pts.length >= 2);
      for (const p of pts) {
        assert.ok(Math.abs(p.x) <= 12.5);
        assert.ok(Math.abs(p.z) <= FIELD.halfLength);
      }
    }
  }
  // Sharp 90-degree out route cut should be detected once
  const outPts = [
    { x: -6, z: 4 },
    { x: -6, z: 0 },
    { x: -6, z: -4 },
    { x: -5.8, z: -4.2 }, // close jitter < 1.5m should merge into strongest cut
    { x: -1, z: -4.2 },
    { x: 4, z: -4.2 },
  ];
  const cuts = detectRouteCuts({ x: -6, z: 8 }, outPts);
  assert.equal(cuts.length, 1);
  assert.ok(Math.abs(cuts[0].angle) >= Math.PI / 4);
});

test('FF PassCharge solves faster flatter bullet vs slower higher lob and openness detects wide-open receivers', () => {
  assert.equal(chargeFromHoldMs(80), 0);
  assert.ok(chargeFromHoldMs(450) > 0.4 && chargeFromHoldMs(450) < 0.7);
  assert.equal(chargeFromHoldMs(900), 1);

  const lob = solvePassTrajectory({ x: 0, z: 15 }, { x: 6, z: 0 }, { x: 0, z: -5 }, 0, { x: 13, z: 29 });
  const bullet = solvePassTrajectory({ x: 0, z: 15 }, { x: 6, z: 0 }, { x: 0, z: -5 }, 1, { x: 13, z: 29 });
  assert.equal(lob.high, true);
  assert.equal(bullet.high, false);
  assert.ok(lob.duration > bullet.duration, 'lob should travel slower than bullet');
  assert.ok(lob.arcHeight > bullet.arcHeight, 'lob should have higher arc than bullet');
  assert.ok(lob.target.z < bullet.target.z, 'lob should lead further ahead of a downfield runner');

  const open = computeReceiverOpenness({ x: 0, z: 15 }, { x: 8, z: 2 }, [{ position: { x: -4, z: 6 }, velocity: { x: 0, z: 0 } }], true);
  const covered = computeReceiverOpenness({ x: 0, z: 15 }, { x: 8, z: 2 }, [{ position: { x: 8.2, z: 2.3 }, velocity: { x: 0, z: 0 } }], false);
  assert.ok(open >= 0.6);
  assert.ok(covered < 0.35);
  assert.equal(sweptFlagContact({ x: 0.4, z: 0 }, { x: -4, z: 0 }, 0.3, 1 / 60, 0.08), true);
});

test('FF RB auto-handoff transfers ball within 1.25m on run plays and cancels if QB commits a pass', () => {
  const m = new MatchSimulation(specs);
  m.setOffensePlay('inside_run');
  assert.equal(m.rbTask, 'approach');
  assert.equal(m.rbIndex, 3); // Y slot
  m.snap();
  for (let i = 0; i < 120 && !m.handoffDone; i++) m.step(STEP, idle);
  assert.equal(m.handoffDone, true);
  assert.equal(m.owner, 3);
  assert.equal(m.controlled, 3);

  // Submitting a pass before handoff cancels RB task cleanly
  const m2 = new MatchSimulation(specs);
  m2.setOffensePlay('outside_run');
  m2.snap();
  m2.snapElapsed=10/30+.22; // receipt boundary, before next tick can perform RB exchange
  assert.equal(m2.requestPass(2, false, 0.2), true);
  assert.equal(m2.rbTask, 'cancelled');
  assert.equal(m2.handoffDone, false);
});

test('FF 0.3.4 deep defense AI picks deep shells ~75%, deep safeties cushion, and beaten defenders trigger recoveryChase', () => {
  assert.ok(DEFENSE_PLANS.filter((d) => d.deepShell).length === 3);
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  let deepCount = 0;
  for (let i = 0; i < 400; i++) if (pickAiDefense(rnd).deepShell) deepCount++;
  assert.ok(deepCount > 260 && deepCount < 340, `expected ~75% deep defense, got ${deepCount}/400`);

  const m = new MatchSimulation(specs);
  m.setDefensePlan('cover2');
  m.restart('away');
  assert.equal(m.activeDefensePlan.id, 'cover2');
  m.snap();
  // Place an away receiver 1.5m past SS (player index 3) in attack direction (+Z for away in 1H)
  const ss = m.players[3];
  const rec = m.players[7];
  rec.position.x = ss.position.x;
  rec.position.z = ss.position.z + 1.5;
  m.step(STEP, idle);
  assert.equal(ss.recoveryChase, true);
  assert.equal(ss.defenseBackpedal, false);
});

test('44047200 motion library maps all 29 verified GLB clips and upper-body mask excludes hips/legs', () => {
  assert.equal(manifest.clips.length, 29);
  for (const clip of manifest.clips) {
    assert.ok(MOTION_LIBRARY[clip.name], `missing library spec for ${clip.name}`);
  }
  const dummy = new AnimationClip('catch', 1.0, [
    new VectorKeyframeTrack('mixamorigHips.position', [0, 1], [0, 0, 0, 0, 1, 0]),
    new QuaternionKeyframeTrack('mixamorigLeftUpLeg.quaternion', [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
    new QuaternionKeyframeTrack('mixamorigSpine1.quaternion', [0, 1], [0, 0, 0, 1, 0, 0.2, 0, 0.98]),
    new QuaternionKeyframeTrack('mixamorigRightHand.quaternion', [0, 1], [0, 0, 0, 1, 0.2, 0, 0, 0.98]),
  ]);
  const upper = createUpperBodyClip(dummy);
  assert.ok(upper);
  assert.equal(upper.tracks.length, 2);
  assert.ok(upper.tracks.every((t) => /Spine1|RightHand/.test(t.name)));
});

test('dead-ball players stand still, QB release is fast (~0.54s), defense slots and wardrobe presets are valid', () => {
  assert.deepEqual([...DEF_SLOT_BY_INDEX], ['LB', 'CB1', 'CB2', 'SS', 'FS']);

  const m = new MatchSimulation(specs);
  m.snap();
  for(let i=0;i<34;i++)m.step(STEP,idle);
  assert.equal(m.requestPass(2, false, 0.8), true);
  assert.ok(m.pendingPass);
  assert.ok(m.pendingPass.release <= 0.50, `expected fast bullet QB release <=0.50s, got ${m.pendingPass.release}`);

  // Fresh live play -> out-of-bounds dead ball -> all non-action players stand cleanly still
  const mDead = new MatchSimulation(specs);
  mDead.snap();
  for (let i = 0; i < 20; i++) mDead.step(STEP, { move: { x: 1, z: 0 }, sprint: true });
  mDead.players[0].position.x = FIELD.halfWidth + 0.5;
  mDead.step(STEP, { move: { x: 1, z: 0 }, sprint: true });
  assert.equal(mDead.phase, 'dead');
  for (let i = 0; i < 15; i++) mDead.step(STEP, { move: { x: 0, z: -1 }, sprint: true });
  for (const p of mDead.players) {
    if (!p.action) {
      assert.equal(p.speed, 0, `dead-ball player ${p.id} should stand still`);
      assert.equal(p.velocity.x, 0);
      assert.equal(p.velocity.z, 0);
      assert.equal(p.motion, 'idle');
    }
  }

  const looks = createDefaultRosterLooks();
  assert.equal(looks.length, 10);
  assert.equal(OUTFIT_PRESETS[0].kind, 'original_flames');
  assert.equal(OUTFIT_PRESETS[1].kind, 'original_lug');
  assert.ok(HAIR_COLORS.length >= 12);
  assert.ok(FEMALE_HAIR_STYLES.some((h) => h.mesh === 'WD_HairPonytail') && FEMALE_HAIR_STYLES.some((h) => h.santaHat && !h.mesh));
  assert.ok(FEMALE_HAIR_STYLES.every((h) => h.mesh || h.santaHat), 'female must not have a bald option');
  assert.ok(MALE_HAIR_STYLES.filter((h) => h.mesh).length >= 6 && MALE_HAIR_STYLES.some((h) => h.santaHat && !h.mesh));
  assert.deepEqual(TOP_STYLES.map((t) => t.id), ['short_sleeve', 'vest']);
  assert.ok(BOTTOM_STYLES.some((b) => b.id === 'pants') && BOTTOM_STYLES.some((b) => b.id === 'shorts_long') && BOTTOM_STYLES.some((b) => b.id === 'shorts_ankle'));
  assert.ok(SHOE_STYLES.length >= 6 && GLOVE_STYLES.length >= 6);

  // Auto Match AI snaps and runs plays automatically
  const mAuto = new MatchSimulation(specs);
  mAuto.setAutoPlay(true);
  for (let i = 0; i < 80 && mAuto.phase === 'ready'; i++) mAuto.step(STEP, idle);
  assert.equal(mAuto.phase, 'live', 'Auto Match should auto-snap from ready');

  // Changing team outfit on slot 2 syncs outfit across ALL 10 home players while preserving individual numbers/hair/gear!
  const beforeNum0 = looks[0].number;
  const beforeTop0 = looks[0].topStyle;
  const { teamOutfitChanged } = applyRosterLookChange(looks, 2, { ...looks[2], outfit: 2, number: 99, topStyle: 'vest' });
  assert.equal(teamOutfitChanged, true);
  assert.ok(looks.every((p) => p.outfit === 2), 'team jersey color must sync across all 10 home players');
  assert.equal(looks[2].number, 99);
  assert.equal(looks[0].number, beforeNum0, 'other players jersey numbers stay independent');
  assert.equal(looks[0].topStyle, beforeTop0, 'other players top style stays independent');
});
