import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { boundSlotLabel, boundTarget, DEFAULT_KEYS, remapKey, WASD_KEYS } from '../src/controllers/pc_controls';
import { broadcastCamera, cycleCameraZoom } from '../src/app/match_camera';
import type { MotionManifest } from '../src/contracts';
import { OFFENSE_PLAYS } from '../src/core/playbook';
import { solvePassTrajectory, YARDS_TO_WORLD } from '../src/core/passing';
import { MatchSimulation } from '../src/core/sim/match_simulation';
import { createPlayer, stepPlayer } from '../src/core/simulation';

const manifests = ['motion.json','qb/motion.json','godot-motion-v1/motion.json'].map((file) =>
  JSON.parse(readFileSync(new URL('../public/assets/' + file, import.meta.url), 'utf8')) as MotionManifest);
const specs = new Map(manifests.flatMap((m) => m.clips.map((c) => [c.name, c] as const)));
const neutral = { moveX: 0, moveY: 0, sprint: false, action: 'none' } as const;

test('the four route slots remain eligible and dispatch a pass in every play with keyboard presets, remap, and direct touch IDs', () => {
  const mapped = remapKey({ ...DEFAULT_KEYS }, 'fourth', 'KeyZ');
  assert.equal(boundSlotLabel(4, mapped, false), 'Z');
  assert.equal(boundTarget('KeyZ', mapped, false, 4), 0);
  const swapped = remapKey({ ...DEFAULT_KEYS }, 'fourth', 'KeyQ');
  assert.equal(swapped.first, 'KeyR');
  assert.equal(swapped.fourth, 'KeyQ');
  assert.equal(boundTarget('KeyF', DEFAULT_KEYS, true), 0);
  const slots = [2, 1, 3, 4];
  for (const play of OFFENSE_PLAYS) {
    for (const keys of [DEFAULT_KEYS, WASD_KEYS, mapped, undefined]) {
      for (const [ordinal, listedSlot] of slots.entries()) {
        const m = new MatchSimulation(specs, 96);
        m.setOffensePlay(play.id);
        m.snap();
        m.snapElapsed = m.snapReceiveSeconds + .05;
        const qb = m.players[m.quarterback];
        qb.position.z = m.los - 2 * m.direction();
        const passer = m.quarterback - m.offenseBase;
        const expected = listedSlot === passer ? 0 : listedSlot;
        const targetSlot = keys ? boundTarget([keys.first, keys.second, keys.third, keys.fourth][ordinal], keys, false, passer)! : expected;
        assert.equal(targetSlot, expected);
        assert.equal(m.eligible(targetSlot), true, `${play.id} slot ${expected}`);
        m.queuePass(targetSlot, 0);
        m.step({ [passer]: neutral });
        assert.equal(m.pendingPass?.target ?? m.exchangeFlight?.target ?? m.flight?.target, expected, `${play.id} slot ${expected}`);
      }
    }
  }
});

test('long lob durations follow the 15–40 yard curve and camera presets preserve the tactical maximum', () => {
  const trajectory = (yards: number) => solvePassTrajectory({x:0,z:0},{x:yards*YARDS_TO_WORLD,z:0},{x:0,z:0},0,{x:50,z:60});
  for (const [yards, time] of [[15,1.05],[25,1.45],[35,1.85],[40,2.1]]) assert.ok(Math.abs(trajectory(yards).duration - time) < .035);
  assert.ok(trajectory(40).arcHeight > trajectory(25).arcHeight);
  const high = { height:21, distance:24, lookAhead:10, fov:44 };
  const close = broadcastCamera(0, high);
  assert.ok(close.height >= 2.8 && close.height <= 3.6);
  const pitch = Math.atan2(close.height - close.lookHeight, close.distance + close.lookAhead) * 180 / Math.PI;
  assert.ok(pitch >= 12 && pitch <= 18);
  assert.equal(broadcastCamera(1, high).height, high.height);
  assert.equal(broadcastCamera(1, high).fov, high.fov);
  assert.deepEqual([cycleCameraZoom(0),cycleCameraZoom(.5),cycleCameraZoom(1)],[.5,1,0]);
});

test('movement profiles change sprint and turning', () => {
  const sample = (gender: 'male' | 'female') => {
    const p = createPlayer(gender, 'home', 0, 0);
    p.athleticGender = gender;
    p.bounds = {x:100,z:100};
    for(let i=0;i<80;i++) stepPlayer(p, { move:{x:0,z:1},sprint:true },1/60,specs);
    return p.speed;
  };
  assert.ok(sample('male') / sample('female') > 1.07);
  const turn = (gender: 'male' | 'female') => {
    const p = createPlayer(gender, 'home', 0, 0);
    p.athleticGender = gender;
    p.yaw = 0;
    stepPlayer(p, { move:{x:1,z:0},sprint:true },1/60,specs);
    return p.yaw;
  };
  assert.ok(turn('female') > turn('male'));
});
