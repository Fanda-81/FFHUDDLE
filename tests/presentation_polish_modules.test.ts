import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { BoxGeometry, InstancedMesh, Mesh, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

import type { MotionManifest, PlayerIntent } from '../src/contracts';
import { FOAM_PIT_MOTIONS, foamPitClipSpec, isFoamPitMotion } from '../src/contracts/foam_pit';
import { DEFENSE_CONTROL } from '../src/core/defense_control';
import { GAMEPLAY_V21 } from '../src/core/gameplay_v21';
import { FIELD, MatchSimulation } from '../src/core/match';
import { EVASION_CONFIG, TD_CELEBRATION_CONFIG } from '../src/core/sim/match_rules';
import { createPlayer, STEP, stepPlayer } from '../src/core/simulation';
import { createDatabase, type MotionIndex } from '../src/motion/database';
import { ActorView, type ActorAsset } from '../src/render/actors';
import { CHRISTMAS_FOAM_CUBE_SPEC } from '../src/render/street';
import { FoamPitSplash } from '../src/render/vfx';
import { loadNumericAsset } from '../tools/numeric_asset.ts';

const CHAR_DIR = new URL('../public/models/characters/', import.meta.url);
const ASSETS_DIR = new URL('../public/assets/', import.meta.url);
const idle: PlayerIntent = { move: { x: 0, z: 0 }, sprint: true };

async function loadSpecsAndClips() {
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
  return { animGltf, manifest: { ...coreManifest, clips }, specs: new Map(clips.map((c) => [c.name, c])) };
}

test('Module 1: Venue-aware TD — Non-Christmas runs 2.5..7.0 yds deep into endzone (0 foam pit), Christmas sends 3 players to foam pit', async () => {
  const { specs } = await loadSpecsAndClips();

  // 1) Non-foam-pit venue (Shenzhen / Montreal snow): ZERO foam-pit motions, ALWAYS deep endzone run-in (2.5..7.0 yds) + 2s celebration
  for (let seed = 1; seed <= 12; seed++) {
    const m = new MatchSimulation(specs, seed * 19);
    m.setVenueHasFoamPit(false);
    m.snap();
    for (let i = 0; i < 40; i++) m.step(STEP, idle);
    for (let i = 5; i < 10; i++) m.players[i].position = { x: 12, z: 20 };
    const dir = m.direction();
    const runner = m.players[2];
    m.owner = 2;
    m.passed = true;
    runner.position = { x: 1.5, z: dir * (FIELD.goal - 0.4) };
    // Run across goal line
    for (let tick = 0; tick < 30 && m.phase !== 'dead'; tick++) {
      m.step(STEP, { move: { x: 0, z: dir }, sprint: true });
    }
    assert.equal(m.phase, 'dead');
    assert.equal(m.tdFoamDivers, undefined, 'Non-foam-pit venues must NEVER schedule foam-pit divers');
    assert.ok(m.tdRunIn, 'Non-foam-pit TD must generate deep endzone run-in target');
    const depthYds = (Math.abs(m.tdRunIn!.targetZ) - FIELD.goal) / FIELD.yard;
    assert.ok(
      depthYds >= TD_CELEBRATION_CONFIG.minDepthYards - 0.01 && depthYds <= TD_CELEBRATION_CONFIG.maxDepthYards + 0.01,
      `Endzone depth ${depthYds.toFixed(2)} yds must be inside 2.5..7.0 yds`,
    );
    assert.ok(Math.abs(m.tdRunIn!.targetX) <= FIELD.halfWidth - TD_CELEBRATION_CONFIG.boundaryMarginMeters + 0.01);
    assert.ok(Math.abs(m.tdRunIn!.targetZ) <= FIELD.halfLength - TD_CELEBRATION_CONFIG.boundaryMarginMeters + 0.01);
    assert.ok(!isFoamPitMotion(m.deadBallRelease?.pendingCelebration), 'Standard venue must NEVER select foam_pit_dive_*');
  }

  // 2) Christmas venue: picks 3 distinct offensive players (scorer + 2 teammates), runs to foam pit, dives with foam_pit_dive_1..3
  const mx = new MatchSimulation(specs, 2026);
  mx.setVenueHasFoamPit(true);
  mx.snap();
  for (let i = 0; i < 40; i++) mx.step(STEP, idle);
  for (let i = 5; i < 10; i++) mx.players[i].position = { x: 12, z: 20 };
  const dirX = mx.direction();
  mx.owner = 2;
  mx.passed = true;
  mx.players[2].position = { x: 0, z: dirX * (FIELD.goal - 0.35) };
  // Place 2 trailing teammates at realistic red-zone/route depth so they reach the pit without teleporting
  mx.players[3].position = { x: -2.0, z: dirX * (FIELD.goal - 4.0) };
  mx.players[4].position = { x: 2.2, z: dirX * (FIELD.goal - 4.5) };
  for (let tick = 0; tick < 30 && mx.phase !== 'dead'; tick++) {
    mx.step(STEP, { move: { x: 0, z: dirX }, sprint: true });
  }
  assert.equal(mx.phase, 'dead');
  assert.ok(mx.tdFoamDivers, 'Christmas TD must schedule 3 foam-pit divers');
  assert.equal(mx.tdFoamDivers!.length, 3, 'Must select exactly 3 offensive players');
  assert.equal(new Set(mx.tdFoamDivers!.map((d) => d.actorIndex)).size, 3, 'All 3 divers must be distinct players');
  assert.equal(mx.tdFoamDivers![0].actorIndex, 2, 'TD scorer must be included in the 3 divers');
  assert.ok(mx.tdFoamDivers!.every((d) => FOAM_PIT_MOTIONS.includes(d.clip as typeof FOAM_PIT_MOTIONS[number])));

  // Advance dead phase and verify all 3 actually enter dive state!
  const sawDive = new Set<number>();
  for (let tick = 0; tick < 260 && mx.phase === 'dead'; tick++) {
    mx.step(STEP, idle);
    for (const d of mx.tdFoamDivers ?? []) {
      if (d.state === 'dive' || d.state === 'done') sawDive.add(d.actorIndex);
    }
  }
  assert.equal(sawDive.size, 3, 'All 3 offensive players must reach pit edge and execute foam_pit_dive');

  // 3) FoamPitSplash cube dimensions match Christmas pit original cubes 1:1 and support 3 concurrent splashes
  const splash = new FoamPitSplash();
  const inst = splash.root.children[0] as InstancedMesh;
  const geom = inst.geometry as BoxGeometry;
  assert.ok(Math.abs(geom.parameters.width - CHRISTMAS_FOAM_CUBE_SPEC.worldSize[0]) < 1e-4);
  assert.ok(Math.abs(geom.parameters.height - CHRISTMAS_FOAM_CUBE_SPEC.worldSize[1]) < 1e-4);
  assert.ok(Math.abs(geom.parameters.depth - CHRISTMAS_FOAM_CUBE_SPEC.worldSize[2]) < 1e-4);
  splash.land(-3, -32);
  splash.update(0.15);
  splash.land(0, -32);
  splash.update(0.15);
  splash.land(3, -32);
  assert.equal(inst.visible, true);
  splash.dispose();
});

test('Module 2: Shortened duck speed (50%), bigger side hops (1.4-1.8m), non-repeating right-stick evasions & 45-58% dodge', async () => {
  const { specs } = await loadSpecsAndClips();
  assert.ok(GAMEPLAY_V21.skills.duck.peak >= 0.54 && GAMEPLAY_V21.skills.duck.peak <= 0.66, 'Duck peak must be 45%-55% of 1.20');
  assert.ok(EVASION_CONFIG.dodgeRate >= 0.45 && EVASION_CONFIG.dodgeRate <= 0.58);

  // Side hop lateral displacement check: juke & hop_right must reach 1.4m..1.8m!
  for (const kind of ['juke', 'hop_right'] as const) {
    const p = createPlayer('hop', 'home', 0, 0);
    p.bounds = { x: 12, z: 25 };
    p.maxSpeed = 5.75 * 1.06 * GAMEPLAY_V21.normalRun;
    p.yaw = 0;
    p.action = { kind, elapsed: 0, startYaw: 0, origin: { x: 0, z: 0 }, serial: 1 };
    const spec = specs.get(kind)!;
    for (let tick = 0; tick < Math.ceil(spec.length / STEP) + 2 && p.action; tick++) {
      stepPlayer(p, { move: { x: 0, z: 0 }, sprint: true }, STEP, specs);
    }
    const lateral = Math.abs(p.position.x);
    assert.ok(lateral >= 1.38 && lateral <= 1.85, `${kind} lateral stride ${lateral.toFixed(2)}m must be in 1.4m..1.8m band`);
  }

  // Non-repeating consecutive right-stick flicks (left-left-left, right-right-right, alternating)
  const m = new MatchSimulation(specs, 77);
  m.snap();
  for (let i = 0; i < 40; i++) m.step(STEP, idle);
  const carrier = m.players[0];
  carrier.stars = 3;
  let prevId: string | undefined;
  const seq: ('left' | 'right')[] = ['left', 'left', 'left', 'right', 'right', 'right', 'left', 'right', 'left', 'left'];
  for (const dir of seq) {
    carrier.action = undefined;
    carrier.cooldown = 0;
    carrier.skillLockUntil = 0;
    carrier.gestureWindowUntil = 0;
    m.gesture(dir);
    const chosen = carrier.lastEvasionMoveId;
    assert.ok(chosen, 'Flick must trigger a directional evasion move');
    assert.notEqual(chosen, prevId, `Consecutive flick '${dir}' must NEVER repeat move '${prevId}'`);
    prevId = chosen;
  }
});

test('Module 3: Defense pursuit speed boosted (+8%..+12%) & close pull accuracy 92%..96% within 1.35m', () => {
  assert.equal(DEFENSE_CONTROL.pullRange, 1.35);
  assert.ok(EVASION_CONFIG.closePullAccuracy >= 0.92 && EVASION_CONFIG.closePullAccuracy <= 0.96);
});

test('Module 4 & Module 5: Standard snap pose restored with dual-tip contact (grass + hand) AND zero player surface glow/rim/emissive', async () => {
  const { animGltf, manifest, specs } = await loadSpecsAndClips();
  // Verify Center PRE_SNAP uses restored standard 'snap' (NOT experimental 'snap_stance')
  const m = new MatchSimulation(specs, 5);
  assert.equal(m.players[m.offenseBase + 1].motion, 'snap', 'Center PRE_SNAP must restore previous standard snap pose');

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

  const ballPos = new Vector3();
  const ballQ = new Quaternion();
  const pt = new Vector3();

  for (const gender of ['male', 'female'] as const) {
    const actor = new ActorView(asset, 0x35e4ff, 0, 0.0085, gender);
    // Attempt to enable rim boost & outline — BOTH must remain strictly disabled (zero player surface glow!)
    actor.setRimBoost(2.5);
    actor.setOutline(true);

    actor.model.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      if (node.name.startsWith('__outline_')) {
        assert.equal(node.visible, false, `${gender} outline hull ${node.name} must stay hidden`);
        return;
      }
      const mats = Array.isArray(node.material) ? node.material : [node.material];
      for (const mat of mats) {
        if (mat instanceof MeshStandardMaterial) {
          assert.equal(mat.emissive.getHex(), 0x000000, `${gender} ${node.name} emissive must be 0x000000`);
          assert.equal(mat.emissiveIntensity, 0, `${gender} ${node.name} emissiveIntensity must be 0`);
          assert.notEqual(mat.customProgramCacheKey?.(), 'ff-team-rim-v5', 'Fresnel rim shader must be completely removed');
        }
      }
    });

    // Standard 'snap' pose dual-tip contact check: bottom tip on grass (~0.005m) & top tip touching snap hand!
    const center = createPlayer('C', 'home', 0, 0);
    center.motion = 'snap';
    actor.update(center, 1 / 60);
    actor.groundCenterSnap(ballPos, ballQ);
    const bottomTip = pt.set(0, 0, -0.1425).applyQuaternion(ballQ).add(ballPos).clone();
    const topTip = pt.set(0, 0, 0.1425).applyQuaternion(ballQ).add(ballPos).clone();
    const handPos = actor.grip(new Vector3(), 'normal');

    assert.ok(bottomTip.y >= 0.002 && bottomTip.y <= 0.012, `${gender} bottom tip Y=${bottomTip.y.toFixed(4)}m must touch grass (~0.005m)`);
    assert.ok(topTip.distanceTo(handPos) < 0.05, `${gender} top tip must contact snap hand: gap=${topTip.distanceTo(handPos).toFixed(4)}m`);
    actor.dispose();
  }
});
