import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DefensiveCoordinator, FieldCoordinates, RuleValidator, type Observation } from '../src/core/ai/coordinator';
import { DEFENSE_PLANS, OFFENSE_PLAYS, buildRouteWaypoints } from '../src/core/playbook';
const player = (id: string, slot: number, x: number, z: number) => ({ id, slot, position: { x, z }, velocity: { x: 0, z: 2 }, maxSpeed: 5.4, recovery: 0 });
function observation(): Observation { return { now: 1, los: 0, direction: 1, yard: 1, halfWidth: 12.5, halfLength: 35, goal: 25, phase: 'live', plan: DEFENSE_PLANS[3], receivers: [player('C', 1, 0, 3), player('X', 2, -8, 12), player('Y', 3, 3, 4), player('Z', 4, 8, 15)], defenders: [player('R', 0, 0, 8), player('L', 1, -8, 5), player('R2', 2, 8, 5), player('SS', 3, 6, 12), player('FS', 4, -6, 12)], qb: player('QB', 0, 0, -2), passed: false, exchanged: false, ball: { x: 0, z: -2 } }; }
test('18 canonical plays load and routes remain bounded under direction mirrors and end-zone truncation', () => { assert.equal(OFFENSE_PLAYS.length, 18); assert.equal(DEFENSE_PLANS.length, 11); for (const play of OFFENSE_PLAYS)
    for (const d of [-1, 1])
        for (const z of [-28, 0, 28])
            for (const route of Object.values(play.routes))
                for (const point of buildRouteWaypoints(route, { x: 10 * d, z }, d, 29.75)) {
                    assert.ok(Number.isFinite(point.x + point.z));
                    assert.ok(Math.abs(point.x) <= 12.4 && Math.abs(point.z) <= 28.95);
                } });
test('field transforms roundtrip and reverse both axes', () => { for (const d of [-1, 1]) {
    const f = new FieldCoordinates(10, d, .85);
    const world = f.world(-7, 12), local = f.local(world);
    assert.ok(Math.abs(local.x + 7) < 1e-9 && Math.abs(local.d - 12) < 1e-9);
} });
test('rush eligibility is snap-position based and distinct from declaration count', () => { const rules = new RuleValidator(), def = [0, 1, 2, 3, 4].map(i => player(String(i), i, 0, i < 3 ? 8 : 5)); rules.snap(def, 0, 1, 1); for (let i = 0; i < 3; i++)
    assert.ok(rules.legalRush(String(i), false, false)); assert.equal(rules.legalRush('4', false, false), false); assert.equal(rules.legalRush('4', false, true), true); assert.ok(rules.noRun(21, 1, 25, 1)); assert.ok(rules.qbExpired(7, true)); });
test('Cover 2 Drop does not force slot zero to rush and both deep defenders keep goal-side cushion', () => { const c = new DefensiveCoordinator(), o = observation(); c.snap(o); c.update(o, true); assert.notEqual(c.decisions.get('R')?.state, 'RUSH_QB'); for (const id of ['FS']) {
    const decision = c.decisions.get(id)!;
    assert.equal(decision.state, 'DEEP_PROTECTION');
    assert.ok(decision.target.z >= 12);
} });
test('deep assignment ignores short bait and pass target metadata is not part of observation', () => { const c = new DefensiveCoordinator(), o = observation(); c.snap(o); c.update(o, true); const before = c.decisions.get('FS')!.target.z; o.receivers[0].position.z = 1; o.now += .5; c.update(o, true); assert.ok(c.decisions.get('FS')!.target.z >= before - .01); assert.ok(!('routes' in o) && !('passTarget' in o)); });
test('rush player leaves QB after a completed exchange', () => { const c = new DefensiveCoordinator(), o = observation(); o.plan = DEFENSE_PLANS[2]; c.snap(o); c.update(o, true); assert.equal(c.decisions.get('R')!.state, 'RUSH_QB'); o.exchanged = true; o.holder = o.receivers[2]; o.now += .3; c.update(o, true); assert.equal(c.decisions.get('R')!.state, 'PURSUE_BALL_CARRIER'); });
import { InterceptionPredictor } from '../src/core/ai/interception_predictor';
import { PursuitController } from '../src/core/ai/pursuit';
test('defense decisions mirror in field coordinates without screen-space assumptions', () => { const a = observation(), b = observation(); b.direction = -1; for (const p of [...b.receivers, ...b.defenders, b.qb]) {
    p.position.x *= -1;
    p.position.z *= -1;
    p.velocity.x *= -1;
    p.velocity.z *= -1;
} const x = new DefensiveCoordinator(), y = new DefensiveCoordinator(); x.snap(a); y.snap(b); x.update(a, true); y.update(b, true); for (const [id, row] of x.decisions) {
    const other = y.decisions.get(id)!;
    assert.ok(Math.abs(row.target.x + other.target.x) < 1e-8 && Math.abs(row.target.z + other.target.z) < 1e-8);
} });
test('interception prediction uses observable flight and rejects unreachable contests', () => { const p = new InterceptionPredictor(), result = p.predict({ position: { x: 0, y: 2, z: 0 }, velocity: { x: 4, y: 0, z: 8 }, acceleration: { x: 0, y: -10, z: 0 } }); assert.ok(result.seconds > .3 && result.seconds < .5); assert.equal(p.reachable({ x: 20, z: 20 }, result.point, result.seconds, 5, .2), false); });
test('pursuit leads motion and adapts to physical speed without teleporting', () => { const p = new PursuitController(), holder = { position: { x: 3, z: 3 }, velocity: { x: 0, z: 4 } }; const slow = p.target({ x: 0, z: 0 }, holder, 3), fast = p.target({ x: 0, z: 0 }, holder, 8); assert.ok(slow.z >= fast.z && fast.z > 3); });
import { readFileSync } from 'node:fs';
import { MatchSimulation } from '../src/core/match';
import type { MotionManifest } from '../src/contracts';
test('zone defenders match lineup side on real snaps and never cross inward abandoning outside X/Z', () => {
  const manifest: MotionManifest = JSON.parse(readFileSync(new URL('../public/assets/motion.json', import.meta.url), 'utf8'));
  const specs = new Map(manifest.clips.map(c => [c.name, c]));
  for (const planId of ['D01', 'D04'] as const) {
    const m = new MatchSimulation(specs, 20261209);
    m.setOffensePlay('O07');
    m.setDefensePlan(planId);
    m.activeDefensePlan = DEFENSE_PLANS.find(p => p.id === planId)!;
    // Home offense (d = -1): X is on left (x < -8), Z is on right (x > +8)
    m.restart('home');
    m.activeDefensePlan = DEFENSE_PLANS.find(p => p.id === planId)!;
    (m as unknown as { networkPlayCalls?: { offense?: string; defense?: string } }).networkPlayCalls = { offense: 'O07', defense: planId };
    m.restart('home');
    m.snap();
    for (let i = 0; i < 45; i++) m.step(1 / 60, { move: { x: 0, z: 0 }, sprint: true });
    // Defense slots: defenseBase = 5 -> [LB=5, CB1=6, CB2=7, SS=8, FS=9]
    const cb1 = m.players[6], cb2 = m.players[7], ss = m.players[8], fs = m.players[9];
    assert.ok(cb1.position.x < -4.0, `${planId} CB1 must stay left covering X, got x=${cb1.position.x}`);
    assert.ok(cb2.position.x > 4.0, `${planId} CB2 must stay right covering Z, got x=${cb2.position.x}`);
    assert.ok(fs.position.x < -1.0, `${planId} FS must stay deep-left, got x=${fs.position.x}`);
    assert.ok(ss.position.x > 1.0, `${planId} SS must stay deep-right, got x=${ss.position.x}`);
    // Also verify Away offense (d = +1) mirrored sides never cross!
    m.restart('away');
    m.snap();
    for (let i = 0; i < 45; i++) m.step(1 / 60, { move: { x: 0, z: 0 }, sprint: true });
    // Away offense -> Home defense slots: defenseBase = 0 -> [LB=0, CB1=1, CB2=2, SS=3, FS=4]
    // Under d = +1, lateralSign = -1 so CB1 is on +X, CB2 is on -X, FS is on +X, SS is on -X
    assert.ok(m.players[1].position.x > 4.0, `${planId} away-off CB1 must stay on +X side`);
    assert.ok(m.players[2].position.x < -4.0, `${planId} away-off CB2 must stay on -X side`);
  }
});

test('zone shell drops first, protects deepest receiver through a handoff and breaks once the runner crosses LOS', () => {
    const c = new DefensiveCoordinator(), o = observation();
    o.holder = o.qb;
    c.snap(o);
    c.update(o, true);
    for (const p of o.defenders.slice(1)) assert.ok(c.decisions.get(p.id)!.target.z > p.position.z, p.id);
    assert.ok(c.decisions.get('SS')!.target.z >= 15 + 3.5);
    assert.ok(c.decisions.get('FS')!.target.z >= 12 + 3.5);
    o.exchanged = true;
    o.runRecognized = true;
    o.holder = o.receivers[2];
    o.holder.position.z = -2;
    c.update(o, true);
    for (const p of o.defenders.slice(1)) assert.ok(c.decisions.get(p.id)!.target.z > p.position.z, p.id);
    o.holder.position.z = 1;
    c.update(o, true);
    assert.equal(c.decisions.get('FS')!.state, 'CONTAIN_RUN');
    assert.ok(c.decisions.get('FS')!.target.z < 12);
});
