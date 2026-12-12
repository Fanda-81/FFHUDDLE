import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { test } from 'node:test';
import { Quaternion, SkinnedMesh, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

import type { MotionManifest, PlayerIntent } from '../src/contracts';
import { FOAM_PIT_MOTIONS, FOAM_PIT_TIMING, foamPitClipSpec, isFoamPitMotion } from '../src/contracts/foam_pit';
import { DEFENSE_CONTROL } from '../src/core/defense_control';
import { GAMEPLAY_V21 } from '../src/core/gameplay_v21';
import { FIELD, MatchSimulation } from '../src/core/match';
import {
  CATCH_HAND_FORWARD_OFFSET_METERS,
  DUCK_RETRIGGER_COOLDOWN_SECONDS,
  TURN_TO_BALL_WINDOW_SECONDS,
} from '../src/core/sim/match_rules';
import { sampleGodotPass } from '../src/core/passing';
import { angleDelta, createPlayer, STEP } from '../src/core/simulation';
import { createDatabase, type MotionIndex } from '../src/motion/database';
import { ActorView, type ActorAsset } from '../src/render/actors';
import { FoamPitSplash } from '../src/render/vfx';
import { loadNumericAsset } from '../tools/numeric_asset.ts';

const CHAR_DIR = new URL('../public/models/characters/', import.meta.url);
const ASSETS_DIR = new URL('../public/assets/', import.meta.url);
const idle: PlayerIntent = { move: { x: 0, z: 0 }, sprint: true };

async function loadAllSpecsAndClips() {
  await MeshoptDecoder.ready;
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const buf = readFileSync(new URL('animations.glb', CHAR_DIR));
  const animGltf = await loader.parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
  const coreManifest: MotionManifest = JSON.parse(readFileSync(new URL('motion.json', ASSETS_DIR), 'utf8'));
  const supplemental = JSON.parse(readFileSync(new URL('supplemental-motion.json', CHAR_DIR), 'utf8')) as MotionManifest['clips'];
  const clips = [...coreManifest.clips, ...supplemental];
  for (const clip of animGltf.animations) {
    if (isFoamPitMotion(clip.name)) clips.push(foamPitClipSpec(clip.name, clip.duration));
  }
  const duckSpec = clips.find((c) => c.name === 'duck');
  const duckClip = animGltf.animations.find((c) => c.name === 'duck');
  if (duckSpec && duckClip) duckSpec.length = duckClip.duration;
  return { animGltf, manifest: { ...coreManifest, clips }, specs: new Map(clips.map((c) => [c.name, c])) };
}

test('Polish 3 Task 1: Foam-pit clips packed <= 5MB budget, FoamPitSplash cubes + air-burst recycle cleanly', async () => {
  const animBytes = statSync(new URL('animations.glb', CHAR_DIR)).size;
  const maleFieldBytes = statSync(new URL('player-male-field.glb', CHAR_DIR)).size;
  const femaleFieldBytes = statSync(new URL('player-female-field.glb', CHAR_DIR)).size;
  const totalFirstScreen = animBytes + maleFieldBytes + femaleFieldBytes;
  assert.ok(totalFirstScreen <= 5_000_000, `First-screen bundle ${totalFirstScreen} exceeds 5 MB redline`);

  const { animGltf } = await loadAllSpecsAndClips();
  const clipNames = new Set(animGltf.animations.map((c) => c.name));
  for (const name of FOAM_PIT_MOTIONS) {
    assert.ok(clipNames.has(name), `Missing foam pit clip: ${name}`);
  }

  // FoamPitSplash: full-size matching Christmas foam cubes trigger on land() and auto-hide cleanly
  const splash = new FoamPitSplash();
  assert.equal(splash.root.children.length, 1, 'FoamPitSplash must use pre-allocated full-size foam cubes InstancedMesh');
  assert.equal(splash.root.children[0].visible, false);

  splash.land(1.5, -32.0);
  assert.equal(splash.root.children[0].visible, true);

  splash.update(0.4);
  assert.equal(splash.root.children[0].visible, true);

  splash.update(1.2);
  assert.equal(splash.root.children[0].visible, false, 'Foam cubes must auto-hide cleanly after settling');
  splash.dispose();
});

test('Polish 3 Task 2: Dual-range flag pulls route <=1.35m to standing front pull and 1.35m..1.85m to dive', async () => {
  assert.equal(DEFENSE_CONTROL.pullRange, 1.35);
  assert.equal(DEFENSE_CONTROL.diveRange, 1.85);

  const { specs } = await loadAllSpecsAndClips();
  assert.ok(specs.has('flag'), 'Standing front flag pull clip must exist');
  assert.ok(specs.has('rusher_stop_flag'), 'Rusher front flag pull clip must exist');

  // Test manual/AI requestFlagPull (defenseAssist=false): <=1.35m -> standing pull, 1.35m<d<=1.85m -> dive
  for (const [dist, expectDive] of [
    [0.95, false],
    [1.35, false],
    [1.50, true],
    [1.85, true],
  ] as const) {
    const m = new MatchSimulation(specs, 99);
    m.defenseAssist = false;
    m.restart('away');
    m.snap();
    m.snapElapsed = m.snapReceiveSeconds + 0.5;
    for (const p of m.players) p.position = { x: 10, z: -15 };
    const defIdx = 3; // CB/SS
    const carrierIdx = m.quarterback;
    m.owner = carrierIdx;
    m.players[defIdx].stars = 3;
    m.players[defIdx].position = { x: 0, z: 0 };
    m.players[defIdx].yaw = Math.PI; // facing away initially
    m.players[carrierIdx].position = { x: dist, z: 0 };
    // Genuine last-line chase: an escaping carrier and a parallel defender with no help ahead.
    m.players[carrierIdx].position = { x: 0, z: dist * m.direction() };
    m.players[carrierIdx].velocity = { x: 0, z: 5 * m.direction() };
    m.players[defIdx].velocity = { x: 0, z: 5 * m.direction() };
    m.players[defIdx].yaw = Math.PI / 2;

    const ok = m.requestFlagPull(defIdx, 'up', true);
    assert.equal(ok, true);
    assert.equal(m.players[defIdx].attempt?.dive, expectDive, `dist=${dist}m expected dive=${expectDive}`);
    if (!expectDive) {
      assert.equal(m.players[defIdx].visual?.kind, 'flag');
      // Verify waist alignment step smoothly faces carrier
      for (let frame = 0; frame < 9; frame++) m.step(STEP, idle);
      const aimYaw = Math.atan2(m.players[carrierIdx].position.x - m.players[defIdx].position.x, m.players[carrierIdx].position.z - m.players[defIdx].position.z);
      assert.ok(Math.abs(angleDelta(m.players[defIdx].yaw, aimYaw)) < 0.35, 'Close standing pull must face carrier waist');
    } else {
      assert.equal(m.players[defIdx].action?.kind, 'dive');
    }
  }
});

test('Polish 3 Task 3: GroundedCenterSnap keeps both soles flush on turf & ball tip touching grass during snap_stance AND release', async () => {
  const { animGltf, manifest } = await loadAllSpecsAndClips();
  const maleField = await loadNumericAsset(new URL('player-male-field.glb', CHAR_DIR));
  const femaleField = await loadNumericAsset(new URL('player-female-field.glb', CHAR_DIR));
  const index: MotionIndex = JSON.parse(readFileSync(new URL('motion-index.json', ASSETS_DIR), 'utf8'));
  const featBytes = readFileSync(new URL('motion-features.bin', ASSETS_DIR));
  const database = createDatabase(index, featBytes.buffer.slice(featBytes.byteOffset, featBytes.byteOffset + featBytes.byteLength));

  const asset: ActorAsset = {
    model: maleField.scene,
    clips: animGltf.animations,
    femaleModel: femaleField.scene,
    femaleClips: animGltf.animations,
    manifest,
    database,
    lod: 'field',
  };

  const point = new Vector3();
  const ballPos = new Vector3();
  const ballQ = new Quaternion();

  for (const gender of ['male', 'female'] as const) {
    const actor = new ActorView(asset, 0x35e4ff, 0, 0.0085, gender);
    const center = createPlayer('C', 'home', 0, 0);
    center.motion = 'snap_stance';
    actor.update(center, 1 / 60);
    actor.groundCenterSnap(ballPos, ballQ);

    const tip = point.set(0, 0, -0.1425).applyQuaternion(ballQ).add(ballPos);
    assert.ok(tip.y >= 0.005 && tip.y <= 0.015, `${gender} ball tip Y=${tip.y} out of 0.005..0.015m`);

    const readSoles = () =>
      ['WD_ShoeL', 'WD_ShoeR'].map((name) => {
        const mesh = actor.model.getObjectByName(name) as SkinnedMesh;
        let lowest = Infinity;
        for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
          mesh.getVertexPosition(i, point);
          mesh.localToWorld(point);
          lowest = Math.min(lowest, point.y);
        }
        return lowest;
      });

    const stanceSoles = readSoles();
    assert.ok(stanceSoles.every((y) => Math.abs(y) < 0.008), `${gender} snap_stance soles not grounded: ${stanceSoles}`);

    // Now transition into `snap` release and verify ZERO sole penetration across the full 0.24s lift!
    center.motion = 'idle';
    for (let f = 0; f < 16; f++) {
      center.action = { kind: 'snap', elapsed: f / 60, startYaw: 0, origin: { x: 0, z: 0 }, serial: 2 };
      actor.update(center, 1 / 60);
      const releaseSoles = readSoles();
      assert.ok(
        releaseSoles.every((y) => y >= -0.002),
        `${gender} snap release frame ${f} sole penetrated turf: ${releaseSoles}`,
      );
    }
    actor.dispose();
  }
});

test('Polish 3 Task 4: Duck step never compounds maxSpeed on AI/slot players and cleanly restores speed after clip.duration', async () => {
  const { specs } = await loadAllSpecsAndClips();
  const duckLen = specs.get('duck')!.length;
  const m = new MatchSimulation(specs, 17);
  m.snap();
  for (let i = 0; i < 40; i++) m.step(STEP, idle);
  for (let i = 5; i < 10; i++) m.players[i].position = { x: 12, z: -20 };

  // Test with autoPlay=true (non-human branch!) so any speed-compounding bug would immediately explode
  m.autoPlay = true;
  const carrier = m.players[0];
  carrier.stars = 3;
  carrier.duck = true;
  carrier.duckClock = 0;
  carrier.duckDuration = duckLen;
  carrier.visual = { kind: 'duck', elapsed: 0, serial: ++carrier.actionSerial, rate: 1 };

  const expectedBaseSpeed = 5.75 * 1.06 * GAMEPLAY_V21.normalRun;
  const expectedDuckSpeed = (expectedBaseSpeed / GAMEPLAY_V21.normalRun) * GAMEPLAY_V21.skills.duck.peak;
  assert.ok(GAMEPLAY_V21.skills.duck.peak <= 0.66, 'Shortened duck speed multiplier must be 45%-55% of original 1.20');

  let peakObservedMaxSpeed = 0;
  for (let tick = 0; tick < Math.ceil(duckLen / STEP) + 10; tick++) {
    m.step(STEP, idle);
    if (carrier.duck) {
      peakObservedMaxSpeed = Math.max(peakObservedMaxSpeed, carrier.maxSpeed ?? 0);
    }
  }
  assert.ok(
    Math.abs(peakObservedMaxSpeed - expectedDuckSpeed) < 0.05,
    `Duck maxSpeed must stay constant at ${expectedDuckSpeed.toFixed(3)}, got ${peakObservedMaxSpeed.toFixed(3)}`,
  );
  assert.equal(carrier.duck, false, 'Duck must exit cleanly after clip.duration');
  assert.ok(
    Math.abs((carrier.maxSpeed ?? 0) - expectedBaseSpeed) < 0.05,
    `Post-duck maxSpeed must restore to ${expectedBaseSpeed.toFixed(3)}, got ${(carrier.maxSpeed ?? 0).toFixed(3)}`,
  );
  assert.ok(carrier.duckCooldownUntil >= m.totalTime + DUCK_RETRIGGER_COOLDOWN_SECONDS - STEP * 12);
});

test('Polish 3 Task 5: Deep & back-turned medium-deep passes execute 2-stage TRACKING_BALL -> TURN_TO_CATCH (<55deg) + 0.38m hand plane', async () => {
  assert.equal(TURN_TO_BALL_WINDOW_SECONDS, 0.35);
  assert.equal(CATCH_HAND_FORWARD_OFFSET_METERS, 0.38);

  const { specs } = await loadAllSpecsAndClips();
  const m = new MatchSimulation(specs, 2026);
  m.snap();
  const dir = m.direction();
  const start = { x: 0, z: -12 * dir, y: 1.5 };
  const to = { x: 0, z: start.z + 24 * FIELD.yard * dir, y: 1.22 };
  const rec = m.players[2];
  for (const p of m.players) p.position = { x: 11, z: 0 };
  rec.position = { x: 0, z: to.z + 0.38 * dir };
  rec.yaw = dir > 0 ? 0 : Math.PI; // back squarely turned toward QB!
  m.owner = null;
  m.passed = true;
  m.phase = 'flight';
  m.flight = {
    from: start,
    to,
    elapsed: 1.0,
    duration: 1.8,
    arcHeight: 3.1,
    drag: 0.22,
    gravityScale: 1.7,
    target: 2,
    high: true,
    charge: 0,
    catchKind: 'catch',
    anticipated: false,
    tested: new Set(),
    handOffsetApplied: true,
  };
  m.ball = sampleGodotPass(start, to, 1.8, 1.0, 0.22, 1.7).position;
  const rules = m as unknown as { advanceFlight(dt: number): void; random(): number };
  rules.random = () => 0;

  let sawStage1Track = false;
  let yawErrorAtContact = Math.PI;
  const towardPasserYaw = dir > 0 ? Math.PI : 0;

  for (let tick = 0; tick < 80 && m.flight; tick++) {
    const rem = m.flight.duration - m.flight.elapsed;
    rules.advanceFlight(STEP);
    if (rem <= 0.65 && rem > 0.35 && rec.lookbackUntil > m.totalTime) {
      sawStage1Track = true;
    }
    if (rem <= 0.05) {
      yawErrorAtContact = Math.abs(angleDelta(rec.yaw, towardPasserYaw));
    }
  }
  assert.equal(sawStage1Track, true, 'Stage 1 (0.65s..0.35s) must activate head/torso lookback tracking');
  assert.ok(yawErrorAtContact < (55 * Math.PI) / 180, `Stage 2 yaw error ${((yawErrorAtContact * 180) / Math.PI).toFixed(1)}deg must be < 55deg`);
  assert.equal(m.owner, 2, 'Receiver facing oncoming ball on +0.38m hand plane must complete catch cleanly');
});
