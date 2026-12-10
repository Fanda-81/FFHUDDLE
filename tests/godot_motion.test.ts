import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { ClipSpec, MotionManifest } from '../src/contracts';
import { GODOT_RECEPTION_MOTIONS } from '../src/contracts/godot_motion';
import { FIELD } from '../src/core/match';
import { FRAME_BYTES, decodeFramePacket, encodeFramePacket } from '../src/core/net/protocol';
import { ACTION_IDS, MatchSimulation } from '../src/core/sim/match_simulation';
import { canReceiveBall, receptionContact, selectReceptionMotion } from '../src/logic/receiving';
import { decodeGodotClips, type ActionCatalogue } from '../src/render/godot_motion';

const asset = (file: string) => readFileSync(new URL('../public/assets/' + file, import.meta.url));
const json = <T>(file: string): T => JSON.parse(asset(file).toString('utf8'));
const prefix = 'godot-motion-v1/';
const manifest = json<MotionManifest>(prefix + 'motion.json');
const base = json<MotionManifest>('motion.json');
const specs = new Map([...base.clips, ...manifest.clips].map((clip) => [clip.name, clip]));
const catalogue = json<ActionCatalogue>(prefix + 'catalogue.json');

test('Godot motion catalogue resolves active sources and its gender-specific tracks bind to the web skeletons', () => {
  const available = new Set([
    ...base.clips, ...json<MotionManifest>('qb/motion.json').clips,
    ...json<MotionManifest>('mocap-20261208/motion.json').clips, ...manifest.clips, ...catalogue.clips,
  ].map((clip) => clip.name));
  assert.equal(new Set(catalogue.items.map((item) => item.source)).size, 90);
  assert.ok(catalogue.items.every((item) => available.has(item.name)));
  assert.deepEqual(manifest.clips.map((clip) => clip.name), [...GODOT_RECEPTION_MOTIONS]);
  for (const gender of ['male', 'female']) {
    const file = asset(gender === 'male' ? 'player-runtime.glb' : 'player-female-runtime.glb');
    const model = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString('utf8')) as { nodes: { name?: string }[] };
    const bones = new Set(model.nodes.map((node) => node.name));
    for (const [pack, specs] of [[gender, manifest.clips], [gender + '-catalogue', catalogue.clips]] as const) {
      const binary = asset(prefix + pack + '.bin');
      const array = binary.buffer.slice(binary.byteOffset, binary.byteOffset + binary.byteLength);
      const clips = decodeGodotClips(array, json(prefix + pack + '.json'), specs);
      for (const clip of clips) {
        assert.ok(clip.validate(), gender + ' ' + clip.name);
        const animated = clip.tracks.filter((track) => track.times.length > 1);
        if (pack === gender) assert.ok(animated.length >= 10, gender + ' ' + clip.name);
        assert.ok(clip.tracks.every((track) => bones.has(track.name.split('.')[0])), clip.name + ': missing animated bone');
      }
    }
  }
});

test('catch visuals select real facing variants without extending the existing catch envelope', () => {
  const ctx = { height: .62, lateral: -.77, edgeDistance: 5, speed: 4.2, turn: 0, stars: 3, variation: .5 } as const;
  assert.equal(selectReceptionMotion('low_catch', ctx, specs), 'catch_dive_left');
  assert.equal(selectReceptionMotion('low_catch', { ...ctx, lateral: .77 }, specs), 'catch_dive_right');
  assert.equal(selectReceptionMotion('jump_catch', { ...ctx, height: 2.34 }, specs), 'catch_jump_alt');
  assert.equal(selectReceptionMotion('jump_catch', { ...ctx, height: 2.34, lateral: 0, variation: .8 }, specs), 'catch_jump_open');
  assert.equal(selectReceptionMotion('jump_catch', { ...ctx, height: 2.34, variation: .2 }, specs), 'catch_one_left');
  assert.equal(selectReceptionMotion('jump_catch', { ...ctx, height: 2.34, variation: .2, stars: 1 }, specs), 'jump_catch');
  assert.equal(selectReceptionMotion('jump_catch', { ...ctx, height: 2.34, edgeDistance: .5 }, specs), 'catch_sideline_left');
  assert.equal(selectReceptionMotion('low_catch', ctx, new Map()), 'low_catch');
  assert.equal(canReceiveBall({ player: { x: 0, z: 0 }, ball: { x: -1.2, y: .62, z: 0 },
    kind: 'low_catch', available: true, halfWidth: FIELD.halfWidth, halfLength: FIELD.halfLength }), false);
});

class CatchFixture extends MatchSimulation {
  advancePass(dt: number): void {
    // Drive only the pass so the controlled test's lateral offsets stay fixed.
    (this as unknown as { advanceFlight(dt: number): void }).advanceFlight(dt);
  }
}

test('live low pass anticipates and completes a true diving catch at the Godot contact frame', () => {
  const match = new CatchFixture(specs, 123);
  match.snap();
  for (const p of match.players) {
    p.position = { x: 10, z: 10 };
    p.action = undefined;
    p.attempt = undefined;
    p.recovery = 0;
  }
  const receiver = match.players[2];
  receiver.position = { x: 0, z: 0 };
  receiver.yaw = 0;
  receiver.speed = 4.3;
  match.phase = 'flight';
  match.owner = null;
  match.flight = { from: { x: 0, y: 1.48, z: 5 }, to: { x: -.75, y: .62, z: 0 }, elapsed: 0,
    duration: 1, arcHeight: 1, drag: .22, gravityScale: 1, high: false, charge: .5, target: 2, catchKind: 'low_catch', anticipated: false, tested: new Set() };
  match.advancePass(.45);
  assert.equal(receiver.visual?.kind, 'catch_dive_left');
  const serial = receiver.visual?.serial;
  match.advancePass(.55);
  assert.equal(match.owner, 2);
  assert.equal(receiver.visual?.serial, serial);
  assert.equal(receiver.visual?.elapsed, receptionContact(specs.get('catch_dive_left') as ClipSpec).seconds);
  const frame = encodeFramePacket(match.snapshot());
  assert.equal(frame.byteLength, FRAME_BYTES);
  const players = decodeFramePacket(frame).players;
  assert.equal(ACTION_IDS[players[2].action], 'catch_dive_left');
  assert.equal(players[2].hasBall, true);
});
