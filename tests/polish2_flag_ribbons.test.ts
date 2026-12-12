import assert from 'node:assert/strict';
import test from 'node:test';
import { DoubleSide, Mesh, Object3D, Vector3 } from 'three';
import {
  chooseContrastFlagColor,
  FLAG_PULL_DURATION,
  FLAG_SEGMENT_LENGTH,
  FLAG_TRIS_PER_RIBBON,
  FLAG_TURF_Y,
  FlagRibbonSystem,
  type FlagActorKinematics,
} from '../src/physics/FlagRibbonSim';
import { HighlightRecorder } from '../src/replay/HighlightRecorder';
import { MatchRules } from '../src/core/sim/match_rules';

function makeKinematics(actorCount = 10): FlagActorKinematics[] {
  return Array.from({ length: actorCount }, (_, i) => {
    const x = (i % 5 - 2) * 3.0;
    const z = i < 5 ? 4 : -4;
    return {
      visible: true,
      socketL: new Vector3(x + 0.18, 1.08, z),
      socketR: new Vector3(x - 0.18, 1.08, z),
      hips: new Vector3(x, 1.04, z),
      leftUpLeg: new Vector3(x + 0.09, 0.96, z),
      leftLeg: new Vector3(x + 0.09, 0.54, z),
      rightUpLeg: new Vector3(x - 0.09, 0.96, z),
      rightLeg: new Vector3(x - 0.09, 0.54, z),
      velocity: new Vector3(0, 0, 0),
      facingYaw: 0,
      rightHand: new Vector3(x - 0.28, 1.05, z + 0.25),
    };
  });
}

test('Polish 2: 20 permanent flags stay strictly within <=32 tris/flag & 1 batched Draw Call', () => {
  const sys = new FlagRibbonSystem(10);
  assert.equal(sys.ribbons.length, 20, '10 players must carry 20 permanent flags');
  assert.ok(FLAG_TRIS_PER_RIBBON <= 32, `Each flag must be <= 32 tris, got ${FLAG_TRIS_PER_RIBBON}`);
  assert.equal(sys.totalTriangles, 20 * FLAG_TRIS_PER_RIBBON);
  assert.equal(sys.drawCallCount, 1, 'All 20 flags batch into a single Draw Call');
  assert.equal(sys.mesh.frustumCulled, false, 'frustumCulled must be false to prevent close-up culling');
  assert.equal(sys.material.side, DoubleSide, 'Ribbon material must be double-sided');
  assert.ok(sys.material.roughness >= 0.78 && sys.material.roughness <= 0.85, 'Matte nylon roughness in [0.78, 0.85]');
  sys.dispose();
});

test('Polish 2: Attached 4-node Verlet chain whips on sprint/cut, keeps fixed length, and avoids thigh penetration', () => {
  const sys = new FlagRibbonSystem(10);
  const kins = makeKinematics(10);

  // Initialize standing still
  sys.update(1 / 60, kins, 0);
  const r = sys.getRibbon(0, 'left')!;
  assert.equal(r.state, 'ATTACHED');

  // Sprint forward at +6 m/s for 0.4s -> tail should trail backward (-Z)
  for (let i = 0; i < 24; i++) {
    kins[0].velocity.set(0, 0, 6.0);
    kins[0].socketL.z += 6.0 / 60;
    kins[0].socketR.z += 6.0 / 60;
    kins[0].hips.z += 6.0 / 60;
    kins[0].leftUpLeg.z += 6.0 / 60;
    kins[0].leftLeg.z += 6.0 / 60;
    kins[0].rightUpLeg.z += 6.0 / 60;
    kins[0].rightLeg.z += 6.0 / 60;
    sys.update(1 / 60, kins, i / 60);
  }
  assert.ok(r.points[3].z < r.points[0].z - 0.08, 'Flag tip should stream backward while sprinting');

  // Verify fixed segment lengths (zero rubber-band stretch!)
  for (let s = 0; s < 3; s++) {
    const segLen = r.points[s].distanceTo(r.points[s + 1]);
    assert.ok(
      Math.abs(segLen - FLAG_SEGMENT_LENGTH) < 0.006,
      `Segment ${s} stretched abnormally: ${segLen.toFixed(4)} vs ${FLAG_SEGMENT_LENGTH}`,
    );
  }

  // Hard cut sideways (-5 m/s X) -> verify tip never penetrates hips cylinder
  for (let i = 0; i < 18; i++) {
    kins[0].velocity.set(-5.0, 0, 0);
    kins[0].socketL.x -= 5.0 / 60;
    kins[0].hips.x -= 5.0 / 60;
    kins[0].leftUpLeg.x -= 5.0 / 60;
    kins[0].leftLeg.x -= 5.0 / 60;
    kins[0].rightUpLeg.x -= 5.0 / 60;
    kins[0].rightLeg.x -= 5.0 / 60;
    sys.update(1 / 60, kins, 0.4 + i / 60);
    for (let n = 1; n < 4; n++) {
      const dx = r.points[n].x - kins[0].hips.x;
      const dz = r.points[n].z - kins[0].hips.z;
      const horiz = Math.hypot(dx, dz);
      assert.ok(horiz >= 0.145 || r.points[n].y < kins[0].hips.y - 0.22, 'Attached flag must stay outside pelvis cylinder');
    }
  }
  sys.dispose();
});

test('Polish 2: 3-stage flag pull selects nearest side, leaves opposite attached, flutters gently, and settles flat on turf', () => {
  const sys = new FlagRibbonSystem(10);
  const kins = makeKinematics(10);
  sys.update(1 / 60, kins, 0);

  // Defender hand is closer to carrier 0's right flag (x = -6.18) than left flag (x = -5.82)
  const handPos = kins[0].socketR.clone().add(new Vector3(-0.35, 0.05, -0.25));
  kins[5].rightHand!.copy(handPos);
  const pulledSide = sys.pullNearestFlag(0, handPos, 5);
  assert.equal(pulledSide, 'right', 'Must automatically select nearest flag side to defender hand');

  const leftFlag = sys.getRibbon(0, 'left')!;
  const rightFlag = sys.getRibbon(0, 'right')!;
  assert.equal(leftFlag.state, 'ATTACHED', 'Unpulled opposite side must stay attached and waving');
  assert.equal(rightFlag.state, 'BEING_PULLED', 'Pulled side enters Stage A (BEING_PULLED)');

  // Step through Stage A (0.12s velcro yank)
  const pullSteps = Math.ceil(FLAG_PULL_DURATION * 60) + 1;
  for (let i = 0; i < pullSteps; i++) {
    kins[5].rightHand!.add(new Vector3(-0.02, 0.005, -0.01));
    sys.update(1 / 60, kins, i / 60);
  }
  assert.equal(rightFlag.state, 'FALLING', 'After ~0.12s yank, flag releases into Stage B (FALLING flutter)');

  // Verify lightweight flutter takes at least 0.35s in air (not dropping like a stone!)
  for (let i = 0; i < 18; i++) {
    sys.update(1 / 60, kins, 0.15 + i / 60);
  }
  assert.equal(rightFlag.state, 'FALLING', 'Lightweight nylon flag should still be fluttering in air at 0.3s');

  // Advance up to 2.5s until settled cleanly on the grass (Stage C: GROUNDED)
  for (let i = 0; i < 160; i++) {
    sys.update(1 / 60, kins, 0.5 + i / 60);
    if (rightFlag.state === 'GROUNDED') break;
  }
  assert.equal(rightFlag.state, 'GROUNDED', 'Flag must settle into Stage C (GROUNDED) on turf');
  for (let n = 0; n < 4; n++) {
    assert.ok(
      rightFlag.points[n].y >= FLAG_TURF_Y && rightFlag.points[n].y <= FLAG_TURF_Y + 0.02,
      `Grounded node ${n} must lie flat on grass without underground clipping, got y=${rightFlag.points[n].y}`,
    );
  }
  assert.equal(leftFlag.state, 'ATTACHED', 'Unpulled flag remains attached throughout dead ball');

  // Next down reset restores all 20 flags to waists
  sys.resetAll(kins);
  assert.equal(rightFlag.state, 'ATTACHED');
  assert.equal(leftFlag.state, 'ATTACHED');
  sys.dispose();
});

test('Polish 2: High-contrast flag color picker avoids clashing with jersey/pants and opposing team', () => {
  const yellowJerseyOff = chooseContrastFlagColor('offense', '#facc15', '#facc15');
  assert.notEqual(yellowJerseyOff, 0xfacc15, 'Yellow uniform must automatically pick non-yellow contrast offense flag');
  const def = chooseContrastFlagColor('defense', '#1e293b', '#0f172a', yellowJerseyOff);
  assert.notEqual(def, yellowJerseyOff, 'Defense flag color must contrast with offense flag color');
});

test('Polish 2: HighlightRecorder captures per-actor flag states & 4-node pulled curve, and MatchRules records carrier/defender indices', () => {
  const sys = new FlagRibbonSystem(10);
  const kins = makeKinematics(10);
  sys.update(1 / 60, kins, 0);
  sys.pullNearestFlag(0, kins[0].socketR.clone().add(new Vector3(-0.3, 0, 0)), 5);
  sys.update(1 / 60, kins, 0.02);

  const recorder = new HighlightRecorder(30, 3.5, 10);
  const mockActors = Array.from({ length: 10 }, () => ({
    root: new Object3D(),
    clip: 'run',
    clipTime: 0.2,
    clipTimeScale: 1,
    currentBallPose: 'CARRY_TUCK' as const,
  }));
  const mockBall = new Mesh();
  recorder.writeFrame(0.02, mockActors, mockBall, undefined, undefined, sys);
  const frame = recorder.getLatestFrame()!;
  assert.equal(frame.actors[0].leftFlagState, 'ATTACHED');
  assert.equal(frame.actors[0].rightFlagState, 'BEING_PULLED');
  assert.equal(frame.pulledFlag.active, true);
  assert.equal(frame.pulledFlag.actorId, 0);
  assert.equal(frame.pulledFlag.side, 'right');
  assert.equal(frame.pulledFlag.points.length, 12);

  // Verify MatchRules instantiates cleanly and exposes extended droppedFlags array
  const sim = new MatchRules(new Set(['idle', 'run', 'dive', 'jog', 'backpedal']));
  assert.ok(Array.isArray(sim.droppedFlags));
  sys.dispose();
});
