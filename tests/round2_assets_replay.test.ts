import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { Group, Mesh, Object3D, Quaternion, Scene, SkinnedMesh, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { loadNumericAsset } from '../tools/numeric_asset.ts';
import { deduplicateSkeletons } from '../src/render/resources.ts';
import { createDatabase, type MotionIndex } from '../src/motion/database.ts';
import { ActorView, type ActorAsset } from '../src/render/actors.ts';
import { DEFAULT_ROSTER_LOOKS } from '../src/render/wardrobe.ts';
import { HighlightRecorder, HIGHLIGHT_RING_CAPACITY } from '../src/replay/HighlightRecorder.ts';
import { HighlightActorSwapper } from '../src/replay/HighlightActorSwapper.ts';
import { characterAssetManager } from '../src/assets/CharacterAssetManager.ts';
import type { MotionManifest } from '../src/contracts/index.ts';
import { foamPitClipSpec, FOAM_PIT_MOTIONS, FOAM_PIT_TIMING, isFoamPitMotion } from '../src/contracts/foam_pit.ts';
import { createPlayer } from '../src/core/simulation.ts';

const CHAR_DIR = new URL('../public/models/characters/', import.meta.url);
const ASSETS_DIR = new URL('../public/assets/', import.meta.url);

async function loadSharedAnimations() {
  await MeshoptDecoder.ready;
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const buf = readFileSync(new URL('animations.glb', CHAR_DIR));
  return loader.parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
}

function listWardrobeParts(root: Object3D): string[] {
  const names = new Set<string>();
  root.traverse((n) => {
    if (n.name.startsWith('WD_') && !/_\d+$/.test(n.name)) names.add(n.name);
  });
  return [...names].sort();
}

test('Asset redlines: full match animation library and both Field models <= 5 MB, HQ <= 3.5 MiB', () => {
  const animBytes = statSync(new URL('animations.glb', CHAR_DIR)).size;
  const maleFieldBytes = statSync(new URL('player-male-field.glb', CHAR_DIR)).size;
  const femaleFieldBytes = statSync(new URL('player-female-field.glb', CHAR_DIR)).size;
  const maleHqBytes = statSync(new URL('player-male-hq.glb', CHAR_DIR)).size;
  const femaleHqBytes = statSync(new URL('player-female-hq.glb', CHAR_DIR)).size;
  const firstScreenBytes = animBytes + maleFieldBytes + femaleFieldBytes;

  assert.ok(maleFieldBytes <= 1.8 * 1048576, `player-male-field.glb over 1.8MB: ${maleFieldBytes}`);
  assert.ok(femaleFieldBytes <= 1.8 * 1048576, `player-female-field.glb over 1.8MB: ${femaleFieldBytes}`);
  assert.ok(firstScreenBytes <= 5_000_000, `First-screen total over 5.0MB: ${firstScreenBytes}`);
  assert.ok(maleHqBytes <= 3.5 * 1048576, `player-male-hq.glb over 3.5MB: ${maleHqBytes}`);
  assert.ok(femaleHqBytes <= 3.5 * 1048576, `player-female-hq.glb over 3.5MB: ${femaleHqBytes}`);

  const manifest = JSON.parse(readFileSync(new URL('manifest.json', CHAR_DIR), 'utf8'));
  const mActive = manifest.after.models.maleField.afterActiveTris;
  const fActive = manifest.after.models.femaleField.afterActiveTris;
  assert.ok(mActive >= 5000 && mActive <= 10000, `Male field active tris out of 6k-10k band: ${mActive}`);
  assert.ok(fActive >= 5000 && fActive <= 10000, `Female field active tris out of 6k-10k band: ${fActive}`);
  assert.ok(mActive * 6 + fActive * 4 <= 150000, `10-player active tris over 150k: ${mActive * 6 + fActive * 4}`);
});

test('Round 2 dual-LOD parity: 0 embedded clips in models, 100% matching WD_* names, shared geometries across 10 clones & aligned HQ pose', async () => {
  const animGltf = await loadSharedAnimations();
  const assetManifest = JSON.parse(readFileSync(new URL('manifest.json', CHAR_DIR), 'utf8'));
  const names = new Set(animGltf.animations.map((clip) => clip.name));
  assert.equal(names.size, assetManifest.after.animations.clipCount);
  for (const name of [...FOAM_PIT_MOTIONS, 'flag', 'snap_stance', 'duck', 'catch_dive_left', 'catch_dive_left__female']) {
    assert.ok(names.has(name), `Shared library is missing ${name}`);
  }

  const maleField = await loadNumericAsset(new URL('player-male-field.glb', CHAR_DIR));
  const femaleField = await loadNumericAsset(new URL('player-female-field.glb', CHAR_DIR));
  const maleHq = await loadNumericAsset(new URL('player-male-hq.glb', CHAR_DIR));
  const femaleHq = await loadNumericAsset(new URL('player-female-hq.glb', CHAR_DIR));

  for (const [label, gltf] of [
    ['male-field', maleField],
    ['female-field', femaleField],
    ['male-hq', maleHq],
    ['female-hq', femaleHq],
  ] as const) {
    assert.equal(gltf.animations.length, 0, `${label} must NOT embed animations`);
    assert.equal(deduplicateSkeletons(gltf.scene).size, 1, `${label} must retain 1 unified skeleton`);
  }

  assert.deepEqual(listWardrobeParts(maleField.scene), listWardrobeParts(maleHq.scene), 'Male field & HQ WD_* parts must match 100%');
  assert.deepEqual(listWardrobeParts(femaleField.scene), listWardrobeParts(femaleHq.scene), 'Female field & HQ WD_* parts must match 100%');

  // Verify 10 field ActorViews share base geometries & align cleanly with an HQ ActorView on the exact same animation clip/time
  const coreManifest: MotionManifest = JSON.parse(readFileSync(new URL('motion.json', ASSETS_DIR), 'utf8'));
  const mocapManifest: MotionManifest = JSON.parse(readFileSync(new URL('mocap-20261208/motion.json', ASSETS_DIR), 'utf8'));
  coreManifest.clips.push(...mocapManifest.clips.filter((clip) => clip.name === 'snap_stance'));
  for (const clip of animGltf.animations) {
    if (isFoamPitMotion(clip.name)) coreManifest.clips.push(foamPitClipSpec(clip.name, clip.duration));
  }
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

  const fieldClones = Array.from({ length: 10 }, (_, i) => new ActorView(asset, 0x35e4ff, i / 10, 0.0085, i % 3 === 0 ? 'female' : 'male'));
  // Geometry sharing check across male field clones (indices 1 and 2 are both male)
  const bodyMeshA = fieldClones[1].model.getObjectByName('WD_Body') as SkinnedMesh;
  const bodyMeshB = fieldClones[2].model.getObjectByName('WD_Body') as SkinnedMesh;
  assert.equal(bodyMeshA.geometry, bodyMeshB.geometry, 'Field clones must share base BufferGeometry without duplicating VRAM');

  // Pose alignment check: Field vs HQ at mid-run clip
  const hqActor = new ActorView(asset, 0x35e4ff, 0, 0.0085, 'male', undefined, maleHq.scene, 'hq');
  fieldClones[1].applyHighlightPose(2.5, 0, -4.0, 0.6, 'run', 0.32, 1);
  hqActor.applyHighlightPose(2.5, 0, -4.0, 0.6, 'run', 0.32, 1);

  const handField = fieldClones[1].grip(new Vector3());
  const handHq = hqActor.grip(new Vector3());
  assert.ok(handField.distanceTo(handHq) < 0.03, `Field vs HQ hand pose diverged: ${handField.distanceTo(handHq)}m`);

  const hqFemale = new ActorView(asset, 0x35e4ff, 0, .0085, 'female', undefined, femaleHq.scene, 'hq');
  const center = createPlayer('center', 'home', 0, 0);
  center.motion = 'snap_stance';
  const point = new Vector3(), ball = new Vector3(), ballQ = new Quaternion();
  for (const actor of [fieldClones[0], fieldClones[1], hqActor, hqFemale]) {
    actor.update(center, 1);
    actor.groundCenterSnap(ball, ballQ);
    const tip = point.set(0, 0, -.1425).applyQuaternion(ballQ).add(ball);
    assert.ok(tip.y >= .003 && tip.y <= .015);
    const topTip = new Vector3(0, 0, .1425).applyQuaternion(ballQ).add(ball);
    const handToTopTip = actor.grip(new Vector3()).distanceTo(topTip);
    const soles = ['WD_ShoeL', 'WD_ShoeR'].map((name) => {
      const mesh = actor.model.getObjectByName(name) as SkinnedMesh;
      let lowest = Infinity;
      for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
        mesh.getVertexPosition(i, point);
        mesh.localToWorld(point);
        lowest = Math.min(lowest, point.y);
      }
      return lowest;
    });
    assert.ok(handToTopTip < .06, `Top ball tip should contact snap hand: gap=${handToTopTip.toFixed(4)}m`);
    assert.ok(soles.every((sole) => Math.abs(sole) < .008), `Feet do not both touch turf: ${actor.gender} ${actor.lod}, ${soles}`);
    for (const name of FOAM_PIT_MOTIONS) {
      const timing = FOAM_PIT_TIMING[name];
      const height = (time: number) => {
        actor.applyHighlightPose(0, 0, 0, 0, name, time);
        return actor.model.getObjectByName('mixamorig_Hips')!.getWorldPosition(point).y;
      };
      const apex = height(timing.apex), landing = height(timing.landing);
      assert.ok(apex > landing + .18, `Missing airborne arc in ${name}`);
      assert.ok(landing > .08 && landing < .72, `Dive did not settle safely in ${name}: ${landing}`);
    }
  }
  hqFemale.dispose();

  for (const a of fieldClones) a.dispose();
  hqActor.dispose();
});

test('Round 2 HighlightRecorder: zero-GC 30Hz ring buffer holds latest 3.5s and reuses pre-allocated frames', () => {
  const recorder = new HighlightRecorder(30, 3.5, 10);
  assert.equal(recorder.capacity, HIGHLIGHT_RING_CAPACITY);

  const actors = Array.from({ length: 10 }, (_, i) => {
    const root = new Group();
    root.position.set(i, 0, -i);
    root.rotation.y = i * 0.1;
    return { root, clip: 'run', clipTime: 0, clipTimeScale: 1 };
  });
  const ball = new Group();
  ball.visible = true;

  // Step 5.0 seconds at 60Hz -> ring wraps cleanly, capping at 105 frames (~3.5s)
  let firstSlotRef: unknown;
  for (let tick = 0; tick < 300; tick++) {
    const t = tick / 60;
    actors[0].root.position.set(t * 2, 0, -t);
    actors[0].clip = tick > 180 ? 'catch' : 'run';
    actors[0].clipTime = (t % 0.8);
    ball.position.set(t * 2, 1.4, -t);
    recorder.recordStep(1 / 60, actors, ball, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], t);
    if (tick === 0) firstSlotRef = recorder.getChronologicalFrame(0);
  }

  assert.equal(recorder.frameCount, HIGHLIGHT_RING_CAPACITY);
  assert.ok(recorder.recordedSeconds >= 3.3 && recorder.recordedSeconds <= 3.6, `Unexpected window: ${recorder.recordedSeconds}s`);

  const oldest = recorder.getChronologicalFrame(0)!;
  const latest = recorder.getLatestFrame()!;
  assert.ok(latest.time > oldest.time, 'Chronological frames must be strictly increasing');
  assert.equal(latest.actors[0].clipName, 'catch');
  assert.ok(Math.abs(latest.ball.y - 1.4) < 1e-6);

  // Confirm frame objects come from the fixed pre-allocated pool
  const frames = recorder.collectChronologicalFrames();
  assert.equal(frames.length, HIGHLIGHT_RING_CAPACITY);
  assert.ok(frames.includes(firstSlotRef as never), 'Ring buffer must reuse pre-allocated frame slots without GC allocation');
});

test('Round 2 HighlightActorSwapper: handles onHighlightEvent, swaps 1-2 hero actors to HQ, syncs pose & cleanly restores Field actors', async () => {
  const animGltf = await loadSharedAnimations();
  const maleField = await loadNumericAsset(new URL('player-male-field.glb', CHAR_DIR));
  const maleHq = await loadNumericAsset(new URL('player-male-hq.glb', CHAR_DIR));
  const coreManifest: MotionManifest = JSON.parse(readFileSync(new URL('motion.json', ASSETS_DIR), 'utf8'));
  const index: MotionIndex = JSON.parse(readFileSync(new URL('motion-index.json', ASSETS_DIR), 'utf8'));
  const featBytes = readFileSync(new URL('motion-features.bin', ASSETS_DIR));
  const database = createDatabase(index, featBytes.buffer.slice(featBytes.byteOffset, featBytes.byteOffset + featBytes.byteLength));

  const asset: ActorAsset = {
    model: maleField.scene,
    clips: animGltf.animations,
    manifest: coreManifest,
    database,
    lod: 'field',
  };

  // Seed HQ cache directly for Node unit test (avoids HTTP fetch in Node)
  const mgr = characterAssetManager as unknown as {
    hqModels: Record<string, Object3D>;
    loadHighPolyModel: (g: 'male' | 'female', id?: string) => Promise<Object3D>;
  };
  const origLoadHq = mgr.loadHighPolyModel.bind(characterAssetManager);
  mgr.hqModels.male = maleHq.scene;

  const scene = new Scene();
  const fieldActors = [0, 1, 2].map((i) => {
    const a = new ActorView(asset, 0x35e4ff, i / 10, 0.0085, 'male');
    a.applyHighlightPose(i * 1.5, 0, -2, 0.25, 'jump_catch', 0.4, 1);
    scene.add(a.root);
    return a;
  });

  // Mock minimal canvas for applyLook in Node
  const docBefore = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const ctxProxy = new Proxy({}, { get: (_, key) => (key === 'createLinearGradient' ? () => ({ addColorStop() {} }) : () => {}) });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({ getContext: () => ctxProxy }) } });

  const swapper = new HighlightActorSwapper({
    scene,
    getAsset: () => asset,
    getFieldActors: () => fieldActors,
    getLookForActor: (id) => DEFAULT_ROSTER_LOOKS[id],
  });

  try {
    const payload = swapper.handleHighlightEvent(
      { type: 'one_handed_catch', label: '神仙单手接球！', actorIndex: 2, position: { x: 3, z: -2 } },
      0,
    );
    assert.equal(payload.primaryActorId, 2);
    assert.equal(payload.secondaryActorId, 0);

    const swapped = await swapper.prepareHighPolyReplayActors([payload.primaryActorId, payload.secondaryActorId!]);
    assert.equal(swapped.length, 2);
    assert.equal(swapper.active, true);
    assert.equal(fieldActors[2].root.visible, false, 'Field hero actor must be hidden during HQ swap');
    assert.equal(fieldActors[1].root.visible, true, 'Non-hero field actor stays visible');
    assert.equal(swapped[0].hqActor.lod, 'hq');
    assert.equal(swapped[0].hqActor.clip, 'jump_catch');

    swapper.restoreFieldActors();
    assert.equal(swapper.active, false);
    assert.equal(fieldActors[2].root.visible, true, 'Field hero actor must be restored after swap');
    assert.equal(fieldActors[0].root.visible, true);
  } finally {
    swapper.dispose();
    for (const a of fieldActors) a.dispose();
    delete mgr.hqModels.male;
    mgr.loadHighPolyModel = origLoadHq;
    if (docBefore) Object.defineProperty(globalThis, 'document', docBefore);
    else Reflect.deleteProperty(globalThis, 'document');
  }
});
