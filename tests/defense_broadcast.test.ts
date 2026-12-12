import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Box3, PerspectiveCamera, Vector3 } from 'three';
import { DefenseBroadcast, defensePlayerBounds, fitDefenseBounds } from '../src/app/defense_broadcast';
import { broadcastCamera } from '../src/app/match_camera';
import type { MatchSimulation } from '../src/core/sim/match_simulation';

test('defensive broadcast fits the QB and deepest safety at every zoom, including the cropped mobile projection', () => {
  const players = [{ position: { x: -2.4, z: -27 } }, ...Array.from({ length: 8 }, (_, i) => ({
    position: { x: i % 2 === 0 ? -13 + i : 13 - i, z: -9 + i * 2 },
  })), { position: { x: 10.8, z: 28 } }];
  const box = defensePlayerBounds(players, new Box3());
  assert.ok(box.min.z < players[0].position.z && box.max.z > players[9].position.z);
  for (const [width, height] of [[1280, 800], [844, 390], [740, 490]]) {
    for (const zoom of [0, .5, 1]) {
      for (const side of [-1, 1]) {
        const framing = broadcastCamera(zoom, { height: 21, distance: 24, lookAhead: 10, fov: 44 });
        const camera = new PerspectiveCamera(framing.fov, width / height, .1, 520);
        camera.setViewOffset(width, height, 0, height * .1 * framing.eased, width, height);
        const aim = box.getCenter(new Vector3()).add(new Vector3(2, 0, -3));
        camera.position.set(aim.x, aim.y + framing.height - framing.lookHeight,
          aim.z + side * (framing.distance + framing.lookAhead));
        fitDefenseBounds(camera, box, aim);
        camera.lookAt(aim);
        camera.updateMatrixWorld();
        for (const { position: p } of players) {
          for (const y of [0, 2.2]) {
            const screen = new Vector3(p.x, y, p.z).project(camera);
            assert.ok(Math.abs(screen.x) <= .8 && Math.abs(screen.y) <= .8 && Math.abs(screen.z) <= 1,
              `player ${p.x},${p.z} outside safe frame at zoom ${zoom}: ${screen.toArray()}`);
          }
        }
      }
    }
  }
});

test('the interception camera eases in over 0.32 real seconds and restores all-player coverage next down', () => {
  const players = Array.from({ length: 10 }, (_, i) => ({ position: { x: i - 4, z: i * 5 - 24 } }));
  const state = {
    phase: 'ready', localDefense: true, passed: false, ball: { z: -1 }, los: 0, owner: null, players,
    direction: () => 1, flight: undefined as object | undefined,
    interceptionOpportunity: undefined as { defender: number; point: { x: number; y: number; z: number } } | undefined,
  };
  const match = state as unknown as MatchSimulation;
  const framing = broadcastCamera(.8, { height: 21, distance: 24, lookAhead: 10, fov: 44 });
  const camera = new PerspectiveCamera(framing.fov, 1.7, .1, 520), aim = new Vector3();
  const rig = new DefenseBroadcast();
  rig.update(match, camera, aim, 0, framing, .016);
  const wideDistance = camera.position.distanceTo(aim);
  state.phase = 'flight';
  state.flight = {};
  state.interceptionOpportunity = { defender: 7, point: { x: 4, y: 1.8, z: 12 } };
  rig.update(match, camera, aim, 0, framing, .016);
  assert.ok(camera.position.distanceTo(aim) > wideDistance * .8, 'the first frame must stay close to the wide shot');
  for (let i = 0; i < 19; i++) rig.update(match, camera, aim, 0, framing, .016);
  assert.ok(camera.position.distanceTo(aim) < wideDistance * .55);
  assert.ok(aim.distanceTo(new Vector3(3.55, .95, 11.55)) < .01);
  state.interceptionOpportunity = state.flight = undefined;
  state.phase = 'ready';
  rig.update(match, camera, aim, 0, framing, .016);
  camera.lookAt(aim);
  camera.updateMatrixWorld();
  for (const { position: p } of players) {
    const screen = new Vector3(p.x, 2.2, p.z).project(camera);
    assert.ok(Math.abs(screen.x) <= .8 && Math.abs(screen.y) <= .8);
  }
  state.phase = 'live';
  state.ball.z = 1;
  for (let i = 0; i < 23; i++) {
    camera.position.set(2, 4, 8);
    aim.set(2, 1, 0);
    rig.update(match, camera, aim, 0, framing, .016);
  }
  state.ball.z = -1;
  rig.update(match, camera, aim, 0, framing, .016);
  assert.equal(camera.position.distanceTo(aim), Math.hypot(3, 8), 'a retreating runner must not reenter overview');
});
