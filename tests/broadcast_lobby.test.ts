import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { cityClock } from '../src/lobby/city_clock';
import { uprightLongitude } from '../src/lobby/globe_orientation';

test('Shenzhen stays UTC+8 while Sydney and Melbourne follow Australian daylight saving', () => {
  const summer = new Date('2026-12-09T08:00:03Z');
  const winter = new Date('2026-07-09T08:00:02Z');
  const shenzhen = cityClock('shenzhen','zh');
  const sydney = cityClock('sydney','zh');
  assert.deepEqual([shenzhen(summer).time,shenzhen(summer).zone,shenzhen(summer).day],['16:00:03','UTC+8',true]);
  assert.deepEqual([sydney(summer).time,sydney(summer).zone,sydney(summer).day],['19:00:03','AEDT · UTC+11',false]);
  assert.deepEqual([sydney(winter).time,sydney(winter).zone],['18:00:02','AEST · UTC+10']);
  assert.equal(cityClock('melbourne','en')(summer).time,sydney(summer).time);
  assert.equal(cityClock('xmas','zh')(summer).time,shenzhen(summer).time);
});

test('north-up correction removes tilt and keeps the original longitude, including repeated pole flips', () => {
  const up = new Vector3(0,1,0);
  const tiltAxis = new Vector3(1,0,1).normalize();
  const target = new Quaternion();
  for (const yaw of [-2.8,-1.1,0,0.7,2.4]) {
    const heading = new Quaternion().setFromAxisAngle(up,yaw);
    for (const tilt of [-2.8,-1.4,0,1.1,2.8,Math.PI]) {
      const q = new Quaternion().setFromAxisAngle(tiltAxis,tilt).multiply(heading);
      uprightLongitude(q,yaw,target);
      assert.ok(up.clone().applyQuaternion(target).distanceTo(up) < 1e-10);
      assert.ok(Math.abs(target.dot(heading)) > 1 - 1e-10);
    }
  }
});
