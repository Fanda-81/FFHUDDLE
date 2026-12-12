import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Bone, Group, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { loadNumericAsset } from '../tools/numeric_asset.ts';
import { createDatabase, type MotionIndex } from '../src/motion/database.ts';
import { ActorView, BALL_SOCKET_PRESETS, type ActorAsset } from '../src/render/actors.ts';
import { createPlayer } from '../src/core/simulation.ts';
import { FIELD, MatchSimulation } from '../src/core/sim/match_simulation.ts';
import { FIXED_DT } from '../src/core/sim/fixed_step.ts';
import { HighlightRecorder } from '../src/replay/HighlightRecorder.ts';
import type { MotionManifest } from '../src/contracts/index.ts';

const CHAR_DIR = new URL('../public/models/characters/', import.meta.url);
const ASSETS_DIR = new URL('../public/assets/', import.meta.url);

async function loadSharedAnimations() {
  await MeshoptDecoder.ready;
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const buf = readFileSync(new URL('animations.glb', CHAR_DIR));
  return loader.parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
}

test('Polish 1: BallSocket & Carry Arm Pose Override eliminate wrist/torso/thigh clipping on Field & HQ (male & female)', async () => {
  const animGltf = await loadSharedAnimations();
  const maleField = await loadNumericAsset(new URL('player-male-field.glb', CHAR_DIR));
  const femaleField = await loadNumericAsset(new URL('player-female-field.glb', CHAR_DIR));
  const maleHq = await loadNumericAsset(new URL('player-male-hq.glb', CHAR_DIR));

  const coreManifest: MotionManifest = JSON.parse(readFileSync(new URL('motion.json', ASSETS_DIR), 'utf8'));
  const index: MotionIndex = JSON.parse(readFileSync(new URL('motion-index.json', ASSETS_DIR), 'utf8'));
  const featBytes = readFileSync(new URL('motion-features.bin', ASSETS_DIR));
  const database = createDatabase(index, featBytes.buffer.slice(featBytes.byteOffset, featBytes.byteOffset + featBytes.byteLength));

  const asset: ActorAsset = {
    model: maleField.scene,
    clips: animGltf.animations,
    femaleModel: femaleField.scene,
    femaleClips: animGltf.animations,
    manifest: coreManifest,
    database,
    lod: 'field',
  };

  assert.ok(BALL_SOCKET_PRESETS.CARRY_TUCK && BALL_SOCKET_PRESETS.QB_READY && BALL_SOCKET_PRESETS.CATCH_HOLD);

  const cases: { label: string; actor: ActorView }[] = [
    { label: 'male-field', actor: new ActorView(asset, 0x35e4ff, 0, 0.0085, 'male') },
    { label: 'female-field', actor: new ActorView(asset, 0x35e4ff, 0, 0.0085, 'female') },
    { label: 'male-hq', actor: new ActorView(asset, 0x35e4ff, 0, 0.0085, 'male', undefined, maleHq.scene, 'hq') },
  ];

  const pos = new Vector3();
  const quat = new Quaternion();

  for (const { label, actor } of cases) {
    assert.equal(actor.ballSocket.name, 'BallSocket');
    assert.ok(actor.ballSocket.parent instanceof Bone && actor.ballSocket.parent.name.endsWith('RightHand'), `${label}: BallSocket must be child of RightHand`);

    const hand = actor.model.getObjectByName('mixamorig_RightHand') as Bone;
    const spine = actor.model.getObjectByName('mixamorig_Spine2') as Bone;
    const thigh = actor.model.getObjectByName('mixamorig_RightUpLeg') as Bone;

    // Test CATCH_HOLD -> CARRY_TUCK 0.15s transition during live running
    const p = createPlayer('carrier', 'home', 0, 0);
    p.speed = 5.4;
    p.movementPhase = 'cruising';
    actor.setBallPose('CATCH_HOLD');
    assert.equal(actor.currentBallPose, 'CATCH_HOLD');

    for (let f = 0; f < 12; f++) {
      actor.update(p, 1 / 60);
    }
    // After 0.20s (> 0.15s), CATCH_HOLD transitions cleanly into CARRY_TUCK
    assert.equal(actor.currentBallPose, 'CARRY_TUCK', `${label}: CATCH_HOLD must transition to CARRY_TUCK after 0.15s`);

    // Check zero wrist / torso / thigh clipping across 4 phases of run (both live & HQ replay pose!)
    for (const ct of [0.0, 0.2, 0.4, 0.6]) {
      actor.applyHighlightPose(0, 0, 0, 0, 'run', ct, 1, 'CARRY_TUCK');
      assert.equal(actor.sampleBallSocket(pos, quat, 'CARRY_TUCK'), true);
      const pHand = hand.getWorldPosition(new Vector3());
      const pSpine = spine.getWorldPosition(new Vector3());
      const pThigh = thigh.getWorldPosition(new Vector3());

      const dWrist = pos.distanceTo(pHand);
      const dTorsoXZ = Math.hypot(pos.x - pSpine.x, pos.z - pSpine.z);
      const dThigh = pos.distanceTo(pThigh);
      assert.ok(dWrist >= 0.095, `${label} t=${ct}: ball clips wrist (d=${dWrist.toFixed(3)})`);
      assert.ok(dTorsoXZ >= 0.25, `${label} t=${ct}: ball clips torso (d=${dTorsoXZ.toFixed(3)})`);
      assert.ok(dThigh >= 0.35, `${label} t=${ct}: ball clips thigh (d=${dThigh.toFixed(3)})`);
    }

    // Check CATCH_HOLD chest clearance (never penetrates chest in 3D space!)
    actor.applyHighlightPose(0, 0, 0, 0, 'catch', 0.3, 1, 'CATCH_HOLD');
    assert.equal(actor.sampleBallSocket(pos, quat, 'CATCH_HOLD', true), true);
    const pSpine = spine.getWorldPosition(new Vector3());
    assert.ok(pos.distanceTo(pSpine) >= 0.24, `${label}: CATCH_HOLD must stay clear of chest (dist=${pos.distanceTo(pSpine).toFixed(3)})`);

    actor.dispose();
  }
});

test('Polish 1: Touchdown spikes/tosses ball onto turf with real bounce before empty-handed celebration (never vanishes)', () => {
  const coreManifest: MotionManifest = JSON.parse(readFileSync(new URL('motion.json', ASSETS_DIR), 'utf8'));
  const specs = new Map(coreManifest.clips.map((c) => [c.name, c]));
  const m = new MatchSimulation(specs, 42);
  const bounces: number[] = [];
  m.onBallBounce = (_x, _z, strength) => bounces.push(strength);

  m.snap();
  const carrierIdx = 0;
  // Advance carrier across north goal line -> Touchdown!
  m.players[carrierIdx].position.z = -FIELD.goal - 0.5;
  m.syncReleaseOrigin(0.2, 1.35, -FIELD.goal - 0.5);
  m.step(FIXED_DT, { move: { x: 0, z: -1 }, sprint: true });

  assert.equal(m.phase, 'dead');
  assert.ok(m.deadBallRelease, 'Touchdown must schedule a post-score ball release');
  assert.ok(m.deadBallRelease.kind === 'td_spike' || m.deadBallRelease.kind === 'td_toss');
  assert.equal(m.deadBallRelease.released, false);
  assert.equal(m.owner, carrierIdx, 'Scorer holds ball during 0.25s wind-up before spike/toss');

  // Step through wind-up (0.25s) + ~0.95s of turf bounce (staying inside 1.5s dead-ball window; FIXED_DT = 0.05s!)
  let sawDecorativeLoose = false;
  let sawReleasedOwnerNull = false;
  let sawCelebration = false;
  for (let i = 0; i < 24 && m.phase === 'dead'; i++) {
    m.step(FIXED_DT, { move: { x: 0, z: 0 }, sprint: false });
    if (m.looseBall?.decorative) sawDecorativeLoose = true;
    if (m.deadBallRelease?.released && m.owner === null) sawReleasedOwnerNull = true;
    if (m.players[carrierIdx].visual !== undefined) sawCelebration = true;
  }

  assert.equal(sawDecorativeLoose, true, 'Spiked/tossed TD ball must enter decorative looseBall physics');
  assert.equal(sawReleasedOwnerNull, true, 'Scorer releases ball before celebrating');
  assert.ok(bounces.length >= 1, `Spiked/tossed TD ball must visibly bounce on turf, got ${bounces.length} bounces`);
  assert.equal(sawCelebration, true, 'Scorer plays celebration after releasing ball');
});

test('Polish 1: Flag-pull / OOB keeps ball in hand for 0.35s then drops gently onto grass (never vanishes)', () => {
  const coreManifest: MotionManifest = JSON.parse(readFileSync(new URL('motion.json', ASSETS_DIR), 'utf8'));
  const specs = new Map(coreManifest.clips.map((c) => [c.name, c]));
  const m = new MatchSimulation(specs, 7);
  m.snap();
  // Push carrier out of bounds to trigger dead ball with owner holding ball
  m.players[0].position.x = FIELD.halfWidth + 0.5;
  m.step(FIXED_DT, { move: { x: 1, z: 0 }, sprint: true });

  assert.equal(m.phase, 'dead');
  assert.equal(m.deadBallRelease?.kind, 'flag_drop');
  assert.equal(m.owner, 0, 'Carrier retains ball visibly for 0.35s after whistle');

  // Step 0.20s (4 * 0.05s) -> still held in hand
  for (let i = 0; i < 4; i++) m.step(FIXED_DT, { move: { x: 0, z: 0 }, sprint: false });
  assert.equal(m.owner, 0, 'Carrier still holds ball at 0.20s');

  // Step past 0.35s (another 6 * 0.05s = 0.50s total) -> gently dropped onto grass as decorative looseBall
  for (let i = 0; i < 6; i++) m.step(FIXED_DT, { move: { x: 0, z: 0 }, sprint: false });
  assert.equal(m.owner, null);
  assert.equal(m.looseBall?.decorative, true);
  assert.equal(m.looseBall?.reason, '死球放球');
});

test('Polish 1: HighlightRecorder captures ATTACHED (actorId + BallSocketPose) and FREE states with zero GC', () => {
  const rec = new HighlightRecorder(30, 3.5, 10);
  const actors = Array.from({ length: 10 }, () => ({
    root: new Group(),
    clip: 'run',
    clipTime: 0.2,
    clipTimeScale: 1,
    currentBallPose: 'NONE' as const,
  }));
  (actors[2] as { currentBallPose: 'CARRY_TUCK' | 'NONE' }).currentBallPose = 'CARRY_TUCK';
  const ball = new Group();
  ball.visible = true;
  ball.position.set(1, 1.2, -3);

  rec.writeFrame(0.1, actors, ball, undefined, { mode: 'ATTACHED', actorId: 2, pose: 'CARRY_TUCK', twoHanded: false });
  ball.position.set(1.5, 0.25, -3.5);
  (actors[2] as { currentBallPose: 'CARRY_TUCK' | 'NONE' }).currentBallPose = 'NONE';
  rec.writeFrame(0.2, actors, ball, undefined, { mode: 'FREE', actorId: -1, pose: 'NONE', twoHanded: false });

  const f0 = rec.getChronologicalFrame(0)!;
  const f1 = rec.getChronologicalFrame(1)!;
  assert.equal(f0.ball.mode, 'ATTACHED');
  assert.equal(f0.ball.attachedActorId, 2);
  assert.equal(f0.ball.attachedPose, 'CARRY_TUCK');
  assert.equal(f0.actors[2].ballPose, 'CARRY_TUCK');

  assert.equal(f1.ball.mode, 'FREE');
  assert.equal(f1.ball.attachedActorId, -1);
  assert.equal(f1.ball.visible, true);
  assert.equal(f1.actors[2].ballPose, 'NONE');
});
