import assert from 'node:assert/strict';
import test from 'node:test';
import { Matrix4, Vector3 } from 'three';
import { FIELD } from '../src/core/sim/match_simulation';
import { ShenzhenPylons } from '../src/render/shenzhen_pylons';

const idleBall = { x: 0, y: 0, z: 0 };
const frame = 1 / 60;

test('Shenzhen places goal-line, midfield and corner pairs at the actual field perimeter (10 total)', () => {
  const pylons = new ShenzhenPylons();
  const observed = [];
  for (let index = 0; index < pylons.mesh.count; index++) {
    const matrix = new Matrix4();
    pylons.mesh.getMatrixAt(index, matrix);
    const {x, z} = new Vector3().setFromMatrixPosition(matrix);
    observed.push([x.toFixed(3), z.toFixed(3)]);
  }
  const depth = [-FIELD.halfLength, -FIELD.goal, 0, FIELD.goal, FIELD.halfLength];
  assert.deepEqual(observed, depth.flatMap(z => [-FIELD.halfWidth, FIELD.halfWidth].map(x => [x.toFixed(3), z.toFixed(3)])));
});

test('Shenzhen player impacts can topple all ten pylons; dead ball keeps them down and a new down raises them', () => {
  const pylons = new ShenzhenPylons();
  const players = [-FIELD.halfLength, -FIELD.goal, 0, FIELD.goal, FIELD.halfLength].flatMap(z =>
    [-1, 1].map(side => ({ position: { x: side * (FIELD.halfWidth - 0.9), z }, velocity: { x: side * 6, z: 0 } })));
  pylons.step(frame, players, idleBall, false, true, 1);
  for (const player of players) player.position.x += player.velocity.x * 0.08;
  pylons.step(0.08, players, idleBall, false, true, 1);
  assert.equal(pylons.uprightCount, 0);
  for (let i = 0; i < 90; i++) pylons.step(frame, [], idleBall, false, false, 1);
  assert.equal(pylons.uprightCount, 0);
  const matrix = new Matrix4();
  pylons.mesh.getMatrixAt(0, matrix);
  const down = new Vector3().setFromMatrixPosition(matrix);
  assert.ok(down.y < 0.15 && down.x < -FIELD.halfWidth);
  pylons.step(frame, [], idleBall, false, false, 2);
  assert.equal(pylons.uprightCount, 0);
  for (let i = 0; i < 40; i++) pylons.step(frame, [], idleBall, false, false, 2);
  assert.equal(pylons.uprightCount, 10);
});

test('Shenzhen fast ball sweeps across a pylon only at valid impact height', () => {
  const pylons = new ShenzhenPylons(), x = FIELD.halfWidth;
  pylons.step(frame, [], {x: x - 0.6, y: 1.8, z: 0}, true, true, 3);
  pylons.step(frame, [], {x: x + 0.6, y: 1.5, z: 0}, true, true, 3);
  assert.equal(pylons.uprightCount, 10);
  pylons.forgetContacts();
  pylons.step(frame, [], {x: x - 0.6, y: 0.55, z: 0}, true, true, 3);
  pylons.step(frame, [], {x: x + 0.6, y: 0.22, z: 0}, true, true, 3);
  assert.equal(pylons.uprightCount, 9);
});
