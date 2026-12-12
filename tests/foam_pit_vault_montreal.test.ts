import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PerspectiveCamera } from 'three';

import { FOAM_PIT_MOTIONS, foamPitClipSpec, isFoamPitMotion } from '../src/contracts/foam_pit';
import type { ClipSpec, MotionKind } from '../src/contracts';
import { FIELD, MatchRules, TD_CELEBRATION_CONFIG } from '../src/core/sim/match_rules';
import { MONTREAL_SKY_CONFIG } from '../src/render/montreal_snow';
import { CHRISTMAS_FOAM_CUBE_SPEC } from '../src/render/street';
import { FoamPitSplash } from '../src/render/vfx';
import { IMPACT_CAMERA_PRESETS, ReplayCameraRig } from '../src/replay/ImpactReplayDirector';

function makeSpecs(): Map<MotionKind, ClipSpec> {
  const specs = new Map<MotionKind, ClipSpec>();
  const base: MotionKind[] = ['idle', 'jog', 'run', 'pass', 'catch', 'front_catch', 'celebrate', 'snap', 'qb_snap', 'qb_drop', 'dive', 'recover', 'flag'];
  for (const name of base) {
    specs.set(name, { name, length: 1.0, loop: name === 'idle' || name === 'jog' || name === 'run', root_hz: 30, root_path: [] });
  }
  for (const clip of FOAM_PIT_MOTIONS) {
    specs.set(clip, foamPitClipSpec(clip, clip === 'foam_pit_dive_1' ? 1.25 : clip === 'foam_pit_dive_2' ? 1.65 : 2.10));
  }
  return specs;
}

test('Task 1: Montreal GroundedSkybox uses distant horizon height (9~12), radius (240~280) & tree-free endzone rotationY', () => {
  assert.ok(
    MONTREAL_SKY_CONFIG.height >= 9 && MONTREAL_SKY_CONFIG.height <= 12,
    `Expected height in 9..12, got ${MONTREAL_SKY_CONFIG.height}`,
  );
  assert.ok(
    MONTREAL_SKY_CONFIG.radius >= 240 && MONTREAL_SKY_CONFIG.radius <= 280,
    `Expected radius in 240..280, got ${MONTREAL_SKY_CONFIG.radius}`,
  );
  assert.equal(MONTREAL_SKY_CONFIG.rotationY, 62, 'rotationY must align open snow clearings behind North/South endzones');
});

test('Task 2.1: Christmas approaching-TD trail-run picks 2 closest teammates (<= 8 yds) with zero teleporting', () => {
  const m = new MatchRules(makeSpecs(), () => 0.42);
  m.setVenueHasFoamPit(true);
  m.autoPlay = true;
  m.snap();

  // Place home carrier (#2) 6 yards from north goal line (-21.25) with defenders behind
  const d = m.direction(); // -1 (home attacks north)
  m.owner = 2;
  m.passed = true;
  const carrier = m.players[2];
  carrier.position.x = 0.5;
  carrier.position.z = d * (FIELD.goal - 6 * FIELD.yard); // 6 yds from goal (<= 8 yds!)

  // Arrange teammates at known distances: #3 (2m away), #4 (3m away), #1 (12m away), #0 (18m away)
  m.players[3].position.x = -1.2;
  m.players[3].position.z = carrier.position.z - d * 1.4;
  m.players[4].position.x = 2.4;
  m.players[4].position.z = carrier.position.z - d * 2.1;
  m.players[1].position.x = 0;
  m.players[1].position.z = carrier.position.z - d * 12;
  m.players[0].position.x = -4;
  m.players[0].position.z = carrier.position.z - d * 18;

  const before3 = { ...m.players[3].position };
  const before4 = { ...m.players[4].position };

  for (let i = 0; i < 10; i++) {
    m.step(1 / 60, { move: { x: 0, z: 0 }, sprint: false });
  }

  assert.equal(m.tdTrailTeammates.length, 2, 'Must pick 2 closest trailing teammates');
  assert.deepEqual([...m.tdTrailTeammates].sort((a, b) => a - b), [3, 4], 'Must pick the 2 closest teammates (#3 and #4)');

  // Zero teleportation: displacement over 10 ticks (~0.167s) must be physically bounded (< 2.5m)
  const move3 = Math.hypot(m.players[3].position.x - before3.x, m.players[3].position.z - before3.z);
  const move4 = Math.hypot(m.players[4].position.x - before4.x, m.players[4].position.z - before4.z);
  assert.ok(move3 < 2.5 && move4 < 2.5, `Trail teammates must run naturally without teleporting (got ${move3}, ${move4})`);
});

test('Task 2.2-2.4: Christmas TD 3-lane front-center launch, wave stagger, wall-clearing parabola, and in-pit final-frame clamp', () => {
  const m = new MatchRules(makeSpecs(), () => 0.5);
  m.setVenueHasFoamPit(true);
  m.autoPlay = false;
  m.snap();

  const d = m.direction(); // -1
  m.owner = 2;
  m.passed = true;
  // Position carrier right inside goal line and 2 closest teammates right behind in the endzone
  m.players[2].position.x = 0.0;
  m.players[2].position.z = d * (FIELD.goal + 0.5);
  m.players[3].position.x = -2.2;
  m.players[3].position.z = d * (FIELD.goal - 1.0);
  m.players[4].position.x = 2.4;
  m.players[4].position.z = d * (FIELD.goal - 1.2);
  m.players[0].position.x = 0;
  m.players[0].position.z = 0;
  m.players[1].position.x = 0;
  m.players[1].position.z = 2;

  // Step 1 tick to trigger TD -> endPlay()
  m.step(1 / 60, { move: { x: 0, z: 0 }, sprint: false });
  assert.equal(m.phase, 'dead');
  assert.ok(m.tdFoamDivers && m.tdFoamDivers.length === 3, 'Must assign 3 foam pit divers');

  const divers = m.tdFoamDivers!;
  // Verify 3 front-center separated lanes: center 0.0 for scorer, -1.6 left, +1.6 right
  assert.deepEqual(
    divers.map((dv) => dv.targetX),
    [0.0, -1.6, 1.6],
    'Scorer must take center lane 0.0 and teammates -1.6 / +1.6 without crossing',
  );
  // Verify launchZ sits 1.0m ~ 1.2m in front of cushion wall front edge
  const expectedDistBeforeWall = TD_CELEBRATION_CONFIG.wallFrontZ - Math.abs(divers[0].targetZ);
  assert.ok(
    expectedDistBeforeWall >= 1.0 && expectedDistBeforeWall <= 1.2,
    `Launch point must be 1.0..1.2m before front wall, got ${expectedDistBeforeWall.toFixed(3)}m`,
  );
  // Verify wave stagger [0.00, 0.22, 0.42]
  assert.deepEqual(
    divers.map((dv) => dv.stagger),
    [0.0, 0.22, 0.42],
    'Divers must launch with 0.00s / 0.22s / 0.42s wave stagger',
  );

  // Advance through run -> stagger -> parabolic vault -> pit landing & clamp
  const initialSerial = m.playSerial;
  let sawAllClampedInPit = false;
  let peakClearedWallForAll = false;
  let clampedMaintainedFoamClip = true;

  for (let step = 0; step < 360 && m.playSerial === initialSerial; step++) {
    m.step(1 / 60, { move: { x: 0, z: 0 }, sprint: false });
    if (!m.tdFoamDivers) break;
    for (const dv of m.tdFoamDivers) {
      const pl = m.players[dv.actorIndex];
      if (pl.foamClamped) {
        if (!pl.visual || !isFoamPitMotion(pl.visual.kind) || pl.visual.rate !== 0) {
          clampedMaintainedFoamClip = false;
        }
      }
    }
    if (m.tdFoamDivers.every((dv) => dv.state === 'done')) {
      sawAllClampedInPit = true;
      peakClearedWallForAll = m.tdFoamDivers.every(
        (dv) => dv.peakVaultY >= TD_CELEBRATION_CONFIG.wallTopY + 0.75,
      );
    }
  }

  assert.ok(sawAllClampedInPit, 'All 3 divers must complete their vault and land cleanly inside the foam pit');
  assert.ok(
    peakClearedWallForAll,
    `All 3 divers must clear wallTopY (${TD_CELEBRATION_CONFIG.wallTopY}m) + 0.75m (>= 1.42m)`,
  );
  assert.ok(clampedMaintainedFoamClip, 'Once landed in pit, divers must stay strictly clamped on final dive frame (never revert to idle)');
});

test('Task 2.4: FoamPitSplash ejects 6~10 full-size matching cubes & ReplayCameraRig frames 45-deg side-front pit angle', () => {
  const splash = new FoamPitSplash();
  const perSlot = (splash as unknown as { perSlot: number }).perSlot;
  assert.ok(perSlot >= 6 && perSlot <= 10, `Expected 6..10 ejected foam cubes per diver, got ${perSlot}`);
  assert.equal(CHRISTMAS_FOAM_CUBE_SPEC.wallTopY, 0.67);
  assert.equal(CHRISTMAS_FOAM_CUBE_SPEC.foamSurfaceY, 0.44);

  const rig = new ReplayCameraRig();
  const cam = new PerspectiveCamera(44, 16 / 9, 0.1, 200);
  rig.update(cam, 0, -31.5, Math.PI, IMPACT_CAMERA_PRESETS.TOUCHDOWN, 1.3, 0, -1);
  // Camera must sit on the endzone side looking across the front cushion wall (-30.165) from ~45 deg side-front, slightly low
  assert.ok(cam.position.x > 3.5, `Expected 45-deg side-front X > 3.5m, got ${cam.position.x.toFixed(2)}`);
  assert.ok(cam.position.z > -30.165, `Camera must stand on endzone front side facing into north pit, got z=${cam.position.z.toFixed(2)}`);
  assert.ok(cam.position.y >= 1.5 && cam.position.y <= 2.4, `Expected slightly low heroic Y in 1.5..2.4m, got ${cam.position.y.toFixed(2)}`);
});
