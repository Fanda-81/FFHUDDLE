import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AmbientLight, Group, HemisphereLight, PerspectiveCamera, Vector3 } from 'three';
import {
  evaluateReplayTimeScale,
  IMPACT_CAMERA_PRESETS,
  ImpactReplayDirector,
  normalizeImpactType,
  REPLAY_TIMING,
  type ImpactReplayInfo,
  type ImpactReplayOverlayBridge,
} from '../src/replay/ImpactReplayDirector.ts';
import { HighlightRecorder } from '../src/replay/HighlightRecorder.ts';
import type { HighlightActorSwapper } from '../src/replay/HighlightActorSwapper.ts';
import type { ActorView } from '../src/render/actors.ts';

function makeMockHarness(opts?: { slowHq?: boolean }) {
  const camera = new PerspectiveCamera(44, 16 / 9, 0.1, 200);
  camera.position.set(0, 21, 24);
  camera.lookAt(0, 0.5, 0);

  const hemi = new HemisphereLight(0xffffff, 0x334455, 1.4);
  const ambient = new AmbientLight(0xffffff, 0.5);
  const recorder = new HighlightRecorder(30, 3.5, 10);

  const rimBoosts: number[] = Array(10).fill(1);
  const actors = Array.from({ length: 10 }, (_, i) => {
    const root = new Group();
    root.position.set((i - 5) * 1.4, 0, i < 5 ? -4 : -2);
    root.rotation.y = 0.2;
    return {
      root,
      gender: i % 2 === 0 ? 'male' : 'female',
      clip: 'run',
      clipTime: 0.2,
      clipTimeScale: 1,
      setRimBoost(m: number) {
        rimBoosts[i] = m;
      },
      applyHighlightPose(x: number, y: number, z: number, yaw: number, clip: string, ct: number) {
        root.position.set(x, y, z);
        root.rotation.y = yaw;
        this.clip = clip;
        this.clipTime = ct;
      },
    } as unknown as ActorView;
  });

  const ball = new Group();
  ball.visible = true;
  ball.position.set(0, 1.2, -3);

  // Seed 2.0s of 30Hz recorded frames
  for (let i = 0; i < 60; i++) {
    const t = i / 30;
    actors[5].root.position.set(1.0 + t * 0.5, 0, -2.5 - t);
    actors[0].root.position.set(1.2 + t * 0.3, 0, -3.5 - t * 0.5);
    ball.position.set(1.2 + t * 0.3, 1.2, -3.5 - t * 0.5);
    recorder.writeFrame(t, actors, ball);
  }

  let swappedIds: number[] = [];
  let restoreCalls = 0;
  let syncCalls = 0;
  const swapper = {
    get active() {
      return swappedIds.length > 0;
    },
    get activeActorIds() {
      return swappedIds;
    },
    async prepareHighPolyReplayActors(ids: readonly number[]) {
      if (opts?.slowHq) {
        return new Promise(() => {}); // simulates slow network: never resolves during replay
      }
      swappedIds = ids.slice(0, 2);
      return swappedIds.map((actorId) => ({
        actorId,
        fieldActor: actors[actorId],
        hqActor: actors[actorId],
      }));
    },
    syncWithLiveFieldActors() {
      syncCalls++;
    },
    restoreFieldActors() {
      restoreCalls++;
      swappedIds = [];
    },
  } as unknown as HighlightActorSwapper;

  const events: string[] = [];
  let climaxCount = 0;
  const overlay: ImpactReplayOverlayBridge = {
    showSlash(dir) {
      events.push('slash:' + dir);
    },
    enter(info: ImpactReplayInfo) {
      events.push('enter:' + info.type);
    },
    triggerClimaxHit(info: ImpactReplayInfo) {
      climaxCount++;
      events.push('climax:' + info.type);
    },
    exit() {
      events.push('exit');
    },
    hideImmediate() {
      events.push('hide');
    },
  };

  let whooshCount = 0;
  let impactCount = 0;
  let playSerial = 1;
  let viewOffsetRestored = 0;

  const director = new ImpactReplayDirector({
    camera,
    recorder,
    swapper,
    overlay,
    audio: {
      playReplayWhoosh: () => whooshCount++,
      playReplayImpact: () => impactCount++,
    },
    lights: { hemi, ambient },
    getActors: () => actors,
    getBall: () => ball,
    getActorIdentity: (id) => ({ name: `球员${id}`, number: 7 + id }),
    getPlaySerial: () => playSerial,
    isPcMode: () => true,
    restoreCameraViewOffset: () => viewOffsetRestored++,
  });
  director.setMode('all');

  return {
    director,
    camera,
    hemi,
    ambient,
    rimBoosts,
    events,
    getClimaxCount: () => climaxCount,
    getWhooshCount: () => whooshCount,
    getImpactCount: () => impactCount,
    getRestoreCalls: () => restoreCalls,
    getSyncCalls: () => syncCalls,
    getSwappedIds: () => swappedIds,
    getViewOffsetRestored: () => viewOffsetRestored,
    setPlaySerial: (s: number) => {
      playSerial = s;
    },
  };
}

test('Round 3 whitelist, mode filter (all/major/off) and anti-fatigue 2-down cooldown', () => {
  assert.equal(normalizeImpactType('yac_gain'), null);
  assert.equal(normalizeImpactType('pass_breakup'), null);
  assert.equal(normalizeImpactType('throw_away'), null);
  assert.equal(normalizeImpactType('diving_flag_pull'), 'DIVING_FLAG_PULL');
  assert.equal(normalizeImpactType('one_hand_catch'), 'ONE_HANDED_CATCH');
  assert.equal(normalizeImpactType('dive_catch'), 'DIVING_CATCH');
  assert.equal(normalizeImpactType('interception'), 'INTERCEPTION');
  assert.equal(normalizeImpactType('sack'), 'SACK');
  assert.equal(normalizeImpactType('touchdown'), 'TOUCHDOWN');

  const h = makeMockHarness();
  // Mode OFF rejects everything including Touchdown
  h.director.setMode('off');
  assert.equal(
    h.director.onHighlightEvent({
      type: 'touchdown',
      actorId: 'h0',
      actorIndex: 2,
      position: { x: 0, y: 1, z: -20 },
      title: 'TD',
      subtitle: '达阵',
      tone: 'gold',
    }),
    false,
  );

  // Mode MAJOR allows Touchdown & Interception ONLY
  h.director.setMode('major');
  assert.equal(
    h.director.onHighlightEvent({
      type: 'sack',
      actorId: 'a0',
      actorIndex: 5,
      position: { x: 0, y: 1, z: 0 },
      title: 'SACK',
      subtitle: '擒杀',
      tone: 'coral',
    }),
    false,
  );
  assert.equal(
    h.director.onHighlightEvent({
      type: 'interception',
      actorId: 'a1',
      actorIndex: 6,
      position: { x: 0, y: 1, z: 0 },
      title: 'INT',
      subtitle: '抄截',
      tone: 'coral',
    }),
    true,
  );
  h.director.skip();

  // Mode ALL enforces 2-down cooldown for non-major highlights, while TD/INT bypass cooldown
  h.director.setMode('all');
  h.setPlaySerial(3);
  assert.equal(
    h.director.onHighlightEvent({
      type: 'diving_flag_pull',
      actorId: 'a0',
      actorIndex: 5,
      secondaryActorIndex: 0,
      position: { x: 1, y: 0.9, z: -3 },
      title: 'DIVING FLAG',
      subtitle: '飞扑拔旗',
      tone: 'gold',
    }),
    true,
  );
  // Advance past 0.35s breath to actually start replay (records lastReplayPlaySerial = 3)
  for (let i = 0; i < 30; i++) h.director.update(1 / 60, 'dead');
  h.director.skip();

  // Play serial 4 (only +1 down) -> non-major SACK blocked by anti-fatigue cooldown
  h.setPlaySerial(4);
  assert.equal(
    h.director.onHighlightEvent({
      type: 'sack',
      actorId: 'a0',
      actorIndex: 5,
      position: { x: 0, y: 1, z: 0 },
      title: 'SACK',
      subtitle: '擒杀',
      tone: 'coral',
    }),
    false,
  );
  // Play serial 4 -> major TOUCHDOWN bypasses cooldown!
  assert.equal(
    h.director.onHighlightEvent({
      type: 'touchdown',
      actorId: 'h2',
      actorIndex: 2,
      position: { x: 0, y: 1, z: -20 },
      title: 'TD',
      subtitle: '达阵',
      tone: 'gold',
    }),
    true,
  );
  h.director.skip();

  // Play serial 5 (+2 downs since 3) -> non-major SACK allowed again
  h.setPlaySerial(5);
  assert.equal(
    h.director.onHighlightEvent({
      type: 'sack',
      actorId: 'a0',
      actorIndex: 5,
      position: { x: 0, y: 1, z: 0 },
      title: 'SACK',
      subtitle: '擒杀',
      tone: 'coral',
    }),
    true,
  );
  h.director.dispose();
});

test('Round 3 4-stage variable slow-mo curve & Hit-Stop timing match 2.4s-2.9s spec', () => {
  assert.ok(REPLAY_TIMING.playDuration >= 2.4 && REPLAY_TIMING.playDuration <= 2.9);
  assert.equal(evaluateReplayTimeScale(0.1), 0.85);
  assert.ok(evaluateReplayTimeScale(1.34) <= 0.19 && evaluateReplayTimeScale(1.34) >= 0.17);
  assert.equal(evaluateReplayTimeScale(1.40), 0.02);
  assert.ok(Math.abs(evaluateReplayTimeScale(2.5) - 0.55) < 0.01);

  // Verify pre-climax integral [0..1.35s] maps cleanly to ~0.70s recorded pre-climax action
  let integrated = 0;
  const steps = 1350;
  for (let i = 0; i < steps; i++) {
    integrated += evaluateReplayTimeScale((i + 0.5) / 1000) * 0.001;
  }
  assert.ok(Math.abs(integrated - 0.70) < 0.08, `Pre-climax integral expected ~0.70s, got ${integrated.toFixed(3)}s`);

  // Verify all 6 presets keep low-angle hero height (0.8m-1.3m) and telephoto FOV (34°-38°)
  for (const [k, p] of Object.entries(IMPACT_CAMERA_PRESETS)) {
    assert.ok(p.height >= 0.8 && p.height <= 1.3, `${k} height out of range: ${p.height}`);
    assert.ok(p.fov >= 34 && p.fov <= 38, `${k} fov out of range: ${p.fov}`);
    assert.ok(Math.abs(p.orbitDeg) >= 16 && Math.abs(p.orbitDeg) <= 24, `${k} orbit out of range`);
    assert.ok(Math.abs(p.dutchTiltDeg) >= 3.5 && Math.abs(p.dutchTiltDeg) <= 5.0, `${k} dutchTilt out of range`);
  }
});

test('Round 3 full lifecycle (IDLE->PREPARING->PLAYING->EXITING->IDLE), hero HQ swap, Hit-Stop & 100% restoration', async () => {
  const h = makeMockHarness();
  const savedCamPos = h.camera.position.clone();
  const savedFov = h.camera.fov;

  assert.equal(
    h.director.onHighlightEvent({
      type: 'diving_flag_pull',
      actorId: 'a0',
      actorIndex: 5,
      secondaryActorIndex: 0,
      position: { x: 1.5, y: 0.9, z: -3.5 },
      title: 'DIVING FLAG!',
      subtitle: '飞扑绝杀拔旗！',
      tone: 'gold',
    }),
    true,
  );

  // 1. 0.35s post-whistle breath stays IDLE
  for (let i = 0; i < 18; i++) h.director.update(1 / 60, 'dead');
  assert.equal(h.director.state, 'IDLE');

  // 2. Enters PREPARING (diagonal slash + whoosh + 2-hero HQ swap)
  for (let i = 0; i < 5; i++) h.director.update(1 / 60, 'dead');
  assert.equal(h.director.state, 'PREPARING');
  assert.equal(h.getWhooshCount(), 1);
  await Promise.resolve(); // allow async HQ swap microtask to settle
  assert.deepEqual(h.getSwappedIds(), [5, 0], 'Only 2 hero actors should be swapped to HQ');

  // 3. Advances into PLAYING -> low-angle camera, dimmed lights, boosted rim
  for (let i = 0; i < 12; i++) h.director.update(1 / 60, 'dead');
  assert.equal(h.director.state, 'PLAYING');
  assert.ok(h.camera.position.y >= 0.7 && h.camera.position.y <= 1.35, `Expected low-angle camera, got y=${h.camera.position.y}`);
  assert.ok(h.camera.fov >= 32 && h.camera.fov <= 39, `Expected telephoto FOV, got ${h.camera.fov}`);
  assert.ok(h.hemi.intensity < 1.4, 'Hemi light should dim slightly during replay');
  assert.equal(h.rimBoosts[5], 2.25);
  assert.equal(h.rimBoosts[0], 2.25);
  assert.equal(h.rimBoosts[3], 1, 'Non-hero background actor rim boost must remain 1.0');

  // 4. Advance past 1.35s -> Hit-Stop fires climax & impact audio exactly ONCE
  for (let i = 0; i < 90; i++) h.director.update(1 / 60, 'dead');
  assert.equal(h.getClimaxCount(), 1);
  assert.equal(h.getImpactCount(), 1);
  assert.ok(h.getSyncCalls() > 20, 'HQ actors must sync every replay frame');

  // 5. Run through EXITING -> IDLE -> 100% restoration
  for (let i = 0; i < 120; i++) h.director.update(1 / 60, 'dead');
  assert.equal(h.director.state, 'IDLE');
  assert.equal(h.hemi.intensity, 1.4, 'Hemi light must restore exactly');
  assert.equal(h.ambient.intensity, 0.5, 'Ambient light must restore exactly');
  assert.equal(h.rimBoosts[5], 1.0, 'Hero rim boost must restore to 1.0');
  assert.ok(h.camera.position.distanceTo(savedCamPos) < 1e-5, 'Broadcast camera position must restore exactly');
  assert.equal(h.camera.fov, savedFov);
  assert.ok(h.getRestoreCalls() >= 1, 'restoreFieldActors() must be called on finish');
  assert.ok(h.getViewOffsetRestored() >= 1);
  h.director.dispose();
});

test('Round 3 weak-network zero-stall fallback & mid-replay instant skip cleanly restore all state', () => {
  const h = makeMockHarness({ slowHq: true });
  const savedCamPos = new Vector3().copy(h.camera.position);

  assert.equal(h.director.triggerTestReplay('TOUCHDOWN'), true);
  assert.equal(h.director.state, 'PREPARING');

  // Even though HQ Promise NEVER resolves (weak network), replay enters PLAYING within 0.14s with ZERO stall!
  for (let i = 0; i < 12; i++) h.director.update(1 / 60, 'dead');
  assert.equal(h.director.state, 'PLAYING');
  assert.equal(h.director.currentInfo?.usedHq, false);
  assert.ok(h.camera.position.y < 1.5);

  // Instant mid-replay skip restores everything immediately
  h.director.skip();
  assert.equal(h.director.state, 'IDLE');
  assert.ok(h.camera.position.distanceTo(savedCamPos) < 1e-5);
  assert.equal(h.hemi.intensity, 1.4);
  assert.equal(h.ambient.intensity, 0.5);
  assert.ok(h.getRestoreCalls() >= 1);
  h.director.dispose();
});
