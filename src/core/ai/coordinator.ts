import {CustomDefenseExecutor} from '../../defense/CustomDefenseExecutor';
import {RED_ZONE} from '../../defense/RedZoneDefenseAI';
import { PursuitController } from './pursuit';
import { InterceptionPredictor, type BallObservation } from './interception_predictor';
import type { Vec2 } from '../../contracts';
import { isRedZone, redZoneMaxDepthYards, RED_ZONE_GOAL_LINE_YARDS, type DefensePlan, type DefenseSlot, type OffenseSlot } from '../playbook';
export type Difficulty = 'Rookie' | 'Pro' | 'All-Pro' | 'Elite';
export const AI_CONFIG = { decisionSeconds: .12, predictionSeconds: .35, cushionYards: 4.5, dropYards: 1.25, deepBaseYards: 12, handoffSeconds: .45, lockSeconds: .5, weights: { deep: .30, open: .25, touchdown: .20, qb: .15, uncovered: .10 } } as const;
export const DIFFICULTIES: Record<Difficulty, {
    reaction: number;
    prediction: number;
    handoff: boolean;
    error: number;
}> = { Rookie: { reaction: .3, prediction: .2, handoff: false, error: .18 }, Pro: { reaction: .18, prediction: .3, handoff: true, error: .08 }, 'All-Pro': { reaction: .12, prediction: .35, handoff: true, error: .04 }, Elite: { reaction: .08, prediction: .4, handoff: true, error: .015 } };
export type DefensiveState = 'PRE_SNAP' | 'READ_RELEASE' | 'MAN_TRACK' | 'ZONE_DROP' | 'ZONE_MATCH' | 'DEEP_PROTECTION' | 'RUSH_QB' | 'BREAK_ON_BALL' | 'CONTAIN_RUN' | 'PURSUE_BALL_CARRIER' | 'FLAG_PULL' | 'INTERCEPTION' | 'INTERCEPTION_RETURN' | 'RECOVERY' | 'DEAD_BALL';
export interface ObservablePlayer {
    yaw?: number;
    id: string;
    position: Vec2;
    velocity: Vec2;
    maxSpeed?: number;
    slot: number;
    recovery: number;
}
export interface Decision {
    role: DefenseSlot;
    assignment: string;
    state: DefensiveState;
    primary?: string;
    target: Vec2;
    predicted?: Vec2;
    threat: number;
    handoff: 'none' | 'locked' | 'confirmed';
    deep: boolean;
    legalRush: boolean;
}
export interface Observation {
    now: number;
    los: number;
    direction: number;
    /** Sign mapping field-local +X (playbook right) to world +X; defaults to `direction` for unit-test parity. */
    lateralSign?: number;
    yard: number;
    halfWidth: number;
    halfLength: number;
    goal: number;
    phase: string;
    plan: DefensePlan;
    receivers: readonly ObservablePlayer[];
    defenders: readonly ObservablePlayer[];
    qb: ObservablePlayer;
    holder?: ObservablePlayer;
    passed: boolean;
    exchanged: boolean;
    /** False during initial 0.38s run-play recognition delay so non-rush coverage tracks decoy clear-out routes! */
    runRecognized?: boolean;
    ball: Vec2;
    flight?: BallObservation;
}
const slots: DefenseSlot[] = ['LB', 'CB1', 'CB2', 'SS', 'FS'];
const offense: OffenseSlot[] = ['QB', 'C', 'X', 'Y', 'Z'];
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.z - b.z);
/** Field-local units: yards, with +d always toward the opponent goal and +x aligned with playbook right. */
export class FieldCoordinates {
    constructor(
        readonly los: number,
        readonly direction: number,
        readonly yard: number,
        readonly lateralScale = yard,
        readonly lateralSign = direction,
    ) { }
    local(p: Vec2) { return { x: p.x * this.lateralSign / this.lateralScale, d: (p.z - this.los) * this.direction / this.yard }; }
    world(x: number, d: number): Vec2 { return { x: x * this.lateralSign * this.lateralScale, z: this.los + d * this.direction * this.yard }; }
}
/** Snap-time eligibility is independent of the declared blitzer signal. */
export class RuleValidator {
    private rush = new Map<string, boolean>();
    snap(defenders: readonly ObservablePlayer[], los: number, direction: number, yard: number) { this.rush.clear(); for (const p of defenders)
        this.rush.set(p.id, (p.position.z - los) * direction + 1e-6 >= 7 * yard); }
    legalRush(id: string, released: boolean, exchanged: boolean) { return released || exchanged || this.rush.get(id) === true; }
    noRun(los: number, direction: number, goal: number, yard: number) { const remaining = (direction * goal - los) * direction / yard; return remaining > 0 && remaining <= 5; }
    qbExpired(seconds: number, initialHolder: boolean) { return initialHolder && seconds >= 7; }
}
export class ReceiverThreatEvaluator {
    score(r: ObservablePlayer, o: Observation, coverage: ReadonlyMap<string, number>) {
        const depth = (r.position.z - o.los) * o.direction / o.yard;
        const nearest = Math.min(...o.defenders.map(p => distance(p.position, r.position))) / o.yard;
        const goalDistance = (o.direction * o.goal - r.position.z) * o.direction / o.yard;
        return .30 * clamp(depth / 25, 0, 1) + .25 * clamp(nearest / 5, 0, 1) + .20 * (1 - clamp(goalDistance / 25, 0, 1)) + .15 * clamp((r.velocity.z * o.direction) / 6, 0, 1) + .10 * ((coverage.get(r.id) ?? 0) === 0 ? 1 : 0);
    }
}
/** Ownership changes only when the proposed replacement has capacity; locks prevent boundary oscillation. */
export class ZoneHandoffManager {
    readonly ownership = new Map<string, string>();
    private until = new Map<string, number>();
    reset() { this.ownership.clear(); this.until.clear(); }
    assign(defender: string, candidate: string | undefined, now: number, coverage: Map<string, number>, deep: boolean) {
        const old = this.ownership.get(defender);
        if (old && old !== candidate && now < (this.until.get(defender) ?? 0))
            return { receiver: old, status: 'locked' as const };
        if (!candidate)
            return { receiver: old, status: old ? 'locked' as const : 'none' as const };
        if (!deep && (coverage.get(candidate) ?? 0) > 0 && old !== candidate)
            return { receiver: old, status: old ? 'locked' as const : 'none' as const };
        if (old !== candidate) {
            this.ownership.set(defender, candidate);
            this.until.set(defender, now + AI_CONFIG.handoffSeconds);
        }
        return { receiver: candidate, status: old && old !== candidate ? 'confirmed' as const : 'none' as const };
    }
}
export class DefensiveCoordinator {
    readonly rules = new RuleValidator();
    readonly handoffs = new ZoneHandoffManager();
    readonly decisions = new Map<string, Decision>();
    readonly threats = new Map<string, number>();
    difficulty: Difficulty = 'Pro';
    private randomState = 19327;
    setSeed(seed: number) { this.randomState = seed || 19327; }
    get decisionInterval() { return Math.max(AI_CONFIG.decisionSeconds, DIFFICULTIES[this.difficulty].reaction); }
    private random() { this.randomState ^= this.randomState << 13; this.randomState ^= this.randomState >>> 17; this.randomState ^= this.randomState << 5; return (this.randomState >>> 0) / 4294967296; }
    private next = 0;
    private snapDepth = new Map<string, number>();
    private localSwitchUntil=0;
    private switchTargets=new Map<string,string>();
    private zoneJitter = new Map<string, { x: number; d: number; phase: number }>();
    private play = '';
    private evaluator = new ReceiverThreatEvaluator();
    private execution = new CustomDefenseExecutor();
    private predictor = new InterceptionPredictor();
    private pursuit = new PursuitController();
    snap(o: Observation) {
        this.rules.snap(o.defenders, o.los, o.direction, o.yard);
        this.execution.snap(o);
        this.handoffs.reset();
        this.decisions.clear();
        this.zoneJitter.clear();
        this.snapDepth.clear();
        for (const p of o.defenders) this.snapDepth.set(p.id, (p.position.z - o.los) * o.direction / o.yard);
        let jitterSeed = ((this.randomState ^ 0x9e3779b9) >>> 0) || 1;
        const nextJitter = () => {
            jitterSeed ^= jitterSeed << 13;
            jitterSeed ^= jitterSeed >>> 17;
            jitterSeed ^= jitterSeed << 5;
            return (jitterSeed >>> 0) / 4294967296;
        };
        for (const p of o.defenders) {
            this.zoneJitter.set(p.id, {
                x: (nextJitter() - 0.5) * 2.2,
                d: (nextJitter() - 0.5) * 1.4,
                phase: nextJitter() * Math.PI * 2,
            });
        }
        this.next = 0;
        this.play = o.plan.id;
    }
    update(o: Observation, force = false) {
        const goalDistYards = ((o.direction * o.goal - o.los) * o.direction) / o.yard;
        const endzoneDepthYards = (o.halfLength - o.goal) / o.yard;
        const inRedZone = isRedZone(goalDistYards);
        const isGoalLineTight = inRedZone && goalDistYards <= RED_ZONE_GOAL_LINE_YARDS;
        const maxRedZoneDepth = inRedZone ? redZoneMaxDepthYards(goalDistYards, endzoneDepthYards) : 44;
        const baseInterval = Math.max(AI_CONFIG.decisionSeconds, DIFFICULTIES[this.difficulty].reaction);
        if (!force && o.now < this.next)
            return;
        // Sharper break reaction on short Red Zone routes (30% tighter decision interval)
        this.next = o.now + (inRedZone ? Math.max(0.08, baseInterval * RED_ZONE.reaction) : baseInterval);
        if (this.play !== o.plan.id) {
            this.handoffs.reset();
            this.play = o.plan.id;
        }
        this.decisions.clear();
        const coverage = new Map<string, number>();
        for (const id of this.handoffs.ownership.values())
            coverage.set(id, (coverage.get(id) ?? 0) + 1);
        for (const r of o.receivers)
            this.threats.set(r.id, this.evaluator.score(r, o, coverage));
        const chosen = new Map<string, number>();
        const difficulty = DIFFICULTIES[this.difficulty];
        const cfg = { ...difficulty, prediction: this.random() < difficulty.error ? 0 : difficulty.prediction };
        const lateralSign = o.lateralSign ?? o.direction;
        const field = new FieldCoordinates(o.los, o.direction, o.yard, o.plan.custom ? o.yard : o.halfWidth / 12.5, lateralSign);
        // Precompute defender proximity ranking to active ball carrier for staggered pursuit vs predictive cutoff
        const pursuitRank = new Map<string, number>();
        const crossed = !!o.holder && (o.holder.position.z - o.los) * o.direction > 0;
        const chasing = o.passed || crossed;
        let lastSafety: ObservablePlayer | undefined;
        if (o.holder && (o.exchanged || chasing)) {
            for (const p of o.defenders) {
                if (p.slot < 3 || p.recovery > 0 || (p.position.z - o.holder.position.z) * o.direction <= 0) continue;
                if (!lastSafety || (p.position.z - lastSafety.position.z) * o.direction > 0) lastSafety = p;
            }
            const byDist = [...o.defenders].sort((a, b) => distance(a.position, o.holder!.position) - distance(b.position, o.holder!.position));
            byDist.forEach((d, idx) => pursuitRank.set(d.id, idx));
        }
        // Deep responsibilities are allocated first; position/role never overrides the selected assignment.
        const ordered = o.defenders.map((p, i) => ({ p, slot: slots[i] })).sort((a, b) => Number(!!o.plan.assignments[b.slot]?.deep) - Number(!!o.plan.assignments[a.slot]?.deep));
        for (const { p, slot } of ordered) {
            const a = o.plan.assignments[slot], deep = !!a?.deep, zone = a?.zone;
            const rush = o.plan.blitzers.includes(slot);
            let target = { ...p.position }, primary: ObservablePlayer | undefined;
            let state: DefensiveState = 'READ_RELEASE';
            let handoff: Decision['handoff'] = 'none';
            const legalRush = this.rules.legalRush(p.id, o.passed, o.exchanged);
            const guardDepth = !rush && a?.mode === 'zone' && (deep || slot !== 'LB');
            const runCommit = chasing || (!o.plan.custom && !o.plan.isRedZonePlay && !guardDepth && o.exchanged && (o.runRecognized !== false || rush));
            if (o.phase === 'dead' || o.phase === 'over')
                state = 'DEAD_BALL';
            else if (o.phase === 'ready')
                state = 'PRE_SNAP';
            else if (o.holder && runCommit) {
                const rank = pursuitRank.get(p.id) ?? 4;
                const distToCarrier = distance(p.position, o.holder.position);
                const maxSpd = p.maxSpeed ?? 5.4;
                const closeAttacker = rank === 0 || (rank === 1 && distToCarrier <= 6.8 * o.yard) || (rush && distToCarrier <= 8.2 * o.yard);
                if (lastSafety === p && !closeAttacker && distToCarrier > 2.5) {
                    // Keep the final safety between the runner and the goal, never in a flanking lane.
                    state = 'CONTAIN_RUN';
                    const lead = clamp(distToCarrier / maxSpd, .2, .65);
                    target.x = o.holder.position.x + o.holder.velocity.x * lead;
                    target.z = o.direction * Math.min(o.goal - .25, o.holder.position.z * o.direction + 1.4 + Math.max(0, o.holder.velocity.z * o.direction) * lead);
                } else if (closeAttacker) {
                    // Nearest defenders immediately close to pull the flag
                    state = 'PURSUE_BALL_CARRIER';
                    target = this.pursuit.target(p.position, o.holder, maxSpd);
                } else {
                    // Farther defenders read carrier's running trajectory and take predictive cutoff / containment angles
                    state = 'CONTAIN_RUN';
                    const cLocal = field.local(o.holder.position);
                    const pLocal = field.local(p.position);
                    const vxLocal = (o.holder.velocity.x * lateralSign) / field.lateralScale;
                    const vdLocal = (o.holder.velocity.z * o.direction) / o.yard;
                    const leadSec = clamp(distToCarrier / Math.max(2.5, maxSpd), 0.75, 1.75);
                    const predX = clamp(cLocal.x + vxLocal * leadSec, -11.5, 11.5);
                    const advD = Math.max(vdLocal, 2.2) * leadSec;
                    // Fan out laterally based on which side of the carrier this defender holds so teammates never clump
                    const sideSign = pLocal.x >= cLocal.x ? 1 : -1;
                    const containOffsetX = rank >= 3 ? sideSign * 2.2 : sideSign * 1.4;
                    const cutoffD = cLocal.d + advD + (rank >= 3 ? 2.8 : 1.2);
                    target = field.world(clamp(predX + containOffsetX, -11.5, 11.5), cutoffD);
                }
            }
            else if (!o.passed && !o.flight && (o.plan.custom || o.plan.isRedZonePlay)) {
                const decision=this.execution.coverage(o,field,p,slot,goalDistYards,legalRush&&!o.exchanged,this.decisions);
                target=decision.target;
                primary=decision.primary;
                state=decision.state;
                if(o.exchanged&&o.holder&&rush){
                    target={...o.holder.position};
                    state='PURSUE_BALL_CARRIER';
                }
            }
            else if (rush && legalRush && !o.passed && !o.exchanged) {
                state = 'RUSH_QB';
                target = { x: o.qb.position.x + o.qb.velocity.x * cfg.prediction, z: o.qb.position.z + o.qb.velocity.z * cfg.prediction };
            }
            else {
                if (a?.mode === 'man'||a?.match)
                    primary = o.receivers.find(r => r.id===this.switchTargets.get(p.id))??o.receivers.find(r => offense[r.slot] === a.target);
                else {
                    let best = -Infinity;
                    const minX = zone ? Math.min(zone.a[0], zone.b[0]) : -12.5;
                    const maxX = zone ? Math.max(zone.a[0], zone.b[0]) : 12.5;
                    const minD = zone ? Math.min(zone.a[1], zone.b[1]) : 2;
                    const maxD = zone ? Math.max(zone.a[1], zone.b[1]) : 38;
                    const zoneCenterX = (minX + maxX) * 0.5;
                    for (const r of o.receivers) {
                        const local = field.local(r.position);
                        const outsideX = Math.max(minX - local.x, 0, local.x - maxX);
                        const outsideD = deep ? Math.max(minD - 3.5 - local.d, 0) : Math.max(minD - 4.0 - local.d, 0, local.d - (maxD + 2.5));
                        // Strictly honor zone horizontal & depth boundaries so zone defenders cover their own side (e.g. X/Z) without crossing!
                        if (outsideX > 0.75 || outsideD > 0)
                            continue;
                        const latPenalty = Math.abs(local.x - zoneCenterX) * 0.035;
                        const score = (this.threats.get(r.id) ?? 0) - outsideX * .35 - latPenalty - (chosen.get(r.id) ?? 0) * (deep ? 1.15 : .95);
                        if (score > best) {
                            best = score;
                            primary = r;
                        }
                    }
                    const result = this.handoffs.assign(p.id, primary?.id, o.now, chosen, deep);
                    handoff = result.status;
                    // Release stale handoff if the receiver clearly exited this defender's horizontal zone
                    const cand = o.receivers.find(r => r.id === result.receiver);
                    if (cand && zone) {
                        const cl = field.local(cand.position);
                        if (cl.x < minX - 1.2 || cl.x > maxX + 1.2) primary = undefined;
                        else primary = cand;
                    } else {
                        primary = cand;
                    }
                }
                if (primary) {
                    chosen.set(primary.id, (chosen.get(primary.id) ?? 0) + 1);
                    const pred = { x: primary.position.x + primary.velocity.x * cfg.prediction, z: primary.position.z + primary.velocity.z * cfg.prediction };
                    target = pred;
                    if (deep) {
                        state = 'DEEP_PROTECTION';
                        const deepBase = inRedZone
                            ? Math.min(maxRedZoneDepth, Math.max(goalDistYards + 1.8, isGoalLineTight ? 4.8 : 6.2))
                            : AI_CONFIG.deepBaseYards;
                        const deepCushion = inRedZone ? (isGoalLineTight ? 1.5 : 2.1) : AI_CONFIG.cushionYards;
                        let depth = Math.max(deepBase, field.local(pred).d + deepCushion);
                        if (inRedZone) depth = Math.min(depth, maxRedZoneDepth);
                        target = field.world(field.local(pred).x, depth);
                    }
                    else {
                        state = a?.mode === 'man' ? 'MAN_TRACK' : 'ZONE_MATCH';
                        const rawCushion = a?.cushion ?? 1.8;
                        const effectiveCushion = inRedZone
                            ? Math.min(rawCushion, isGoalLineTight ? 1.35 : 1.85)
                            : rawCushion;
                        target.z += o.direction * effectiveCushion * o.yard;
                        if(a?.leverage)target.x+=(a.leverage==='inside'?-1:1)*Math.sign(primary.position.x||1)*.5*o.yard;
                    }
                }
                else {
                    state = deep ? 'DEEP_PROTECTION' : 'ZONE_DROP';
                    if (zone) {
                        // Organic, non-crossing zone dispersion with deterministic field-local patrol weave
                        const jit = this.zoneJitter.get(p.id) ?? { x: 0, d: 0, phase: 0 };
                        const weaveX = Math.sin(o.now * 1.35 + jit.phase) * (inRedZone ? 0.45 : 0.7);
                        const weaveD = deep ? 0 : Math.cos(o.now * 1.05 + jit.phase) * (inRedZone ? 0.35 : 0.55);
                        const cx = (zone.a[0] + zone.b[0]) * 0.5 + jit.x * (inRedZone ? 0.55 : 1.0) + weaveX;
                        const deepFloor = inRedZone
                            ? Math.min(maxRedZoneDepth - 0.5, Math.max(goalDistYards + 2.0, Math.min(zone.a[1], zone.b[1])))
                            : Math.max(AI_CONFIG.deepBaseYards, Math.min(zone.a[1], zone.b[1]) + 2.2);
                        const rawCd = deep
                            ? deepFloor + Math.max(0, jit.d * (inRedZone ? 0.4 : 1.0))
                            : (zone.a[1] + zone.b[1]) * 0.5 + jit.d * (inRedZone ? 0.45 : 1.0) + weaveD;
                        const cd = inRedZone ? Math.min(rawCd, maxRedZoneDepth) : rawCd;
                        target = field.world(cx, cd);
                    }
                }
                if (zone) {
                    const local = field.local(target);
                    const padX = primary ? 0 : 0.35;
                    const minX = Math.min(zone.a[0], zone.b[0]) + padX;
                    const maxX = Math.max(zone.a[0], zone.b[0]) - padX;
                    const minD = inRedZone ? Math.min(Math.min(zone.a[1], zone.b[1]), maxRedZoneDepth - 1.5) : Math.min(zone.a[1], zone.b[1]);
                    const maxD = inRedZone ? Math.min(Math.max(zone.a[1], zone.b[1]), maxRedZoneDepth) : Math.max(zone.a[1], zone.b[1]);
                    const clampedD = deep
                        ? (inRedZone ? clamp(local.d, Math.min(minD, maxRedZoneDepth - 1.5), maxRedZoneDepth) : Math.max(AI_CONFIG.deepBaseYards, local.d))
                        : clamp(local.d, minD, maxD);
                    target = field.world(clamp(local.x, minX, maxX), clampedD);
                }
                // Red Zone hard depth ceiling: NEVER allow any defender to backpedal outside endzoneBack - 0.8 m.
                if (inRedZone) {
                    const local = field.local(target);
                    if (local.d > maxRedZoneDepth) {
                        target = field.world(local.x, maxRedZoneDepth);
                    }
                }
                if (guardDepth && !inRedZone && !o.flight && !o.passed) {
                    // Preserve the plan's width. Short zones hand off vertical routes to their deep help.
                    const here = field.local(p.position);
                    const minX = zone ? Math.min(zone.a[0], zone.b[0]) : -12.5;
                    const maxX = zone ? Math.max(zone.a[0], zone.b[0]) : 12.5;
                    let depth = Math.max(here.d, (this.snapDepth.get(p.id) ?? here.d) + AI_CONFIG.dropYards);
                    for (const rec of o.receivers) {
                        const point = field.local(rec.position);
                        if (point.x < minX - .75 || point.x > maxX + .75) continue;
                        if (!deep && zone && point.d > Math.max(zone.a[1], zone.b[1])) continue;
                        const cushion = clamp(AI_CONFIG.cushionYards + rec.velocity.z * o.direction * .16, 3.5, 5.5);
                        depth = Math.max(depth, point.d + cushion);
                    }
                    if (deep) depth = Math.max(depth, field.local(target).d);
                    if (inRedZone) depth = Math.min(depth, maxRedZoneDepth);
                    target.z = o.los + depth * o.yard * o.direction;
                    state = deep ? 'DEEP_PROTECTION' : 'ZONE_DROP';
                }
                // Read public flight only. Deep help breaks downhill on a confirmed short throw.
                if (o.flight) {
                    const estimate = this.predictor.predict(o.flight);
                    const t = estimate.seconds, landing = estimate.point;
                    const reachable = o.defenders.filter(d => this.predictor.reachable(d.position, landing, t, d.maxSpeed ?? 5.4, cfg.reaction * (inRedZone ? RED_ZONE.reaction : 1)));
                    reachable.sort((a, b) => distance(a.position, landing) - distance(b.position, landing));
                    const short = field.local(landing).d <= 10 && field.local(landing).d > 0;
                    if (reachable[0]?.id === p.id || (deep && short)) {
                        target = landing;
                        state = 'BREAK_ON_BALL';
                    }
                }
            }
            if (!legalRush && !o.passed && !o.exchanged)
                target.z = o.direction > 0 ? Math.max(target.z, o.los + .3) : Math.min(target.z, o.los - .3);
            target.x = clamp(target.x, -o.halfWidth + .5, o.halfWidth - .5);
            const edge = o.halfLength - (inRedZone ? RED_ZONE.margin : .5);
            target.z = clamp(target.z, -edge, edge);
            this.decisions.set(p.id, { role: slot, assignment: rush ? 'rush' : a?.mode ?? 'zone', state, primary: primary?.id, target, predicted: primary ? { x: primary.position.x + primary.velocity.x * cfg.prediction, z: primary.position.z + primary.velocity.z * cfg.prediction } : undefined, threat: primary ? this.threats.get(primary.id) ?? 0 : 0, handoff, deep, legalRush });
        }
        if(o.plan.id==='D07'&&o.now>=this.localSwitchUntil&&!o.passed&&!o.exchanged){
          for(const pair of [['CB1','CB2'],['FS','SS']] as const){
            const entries=Array.from(this.decisions.entries()).filter(([,row])=>pair.includes(row.role as never));if(entries.length!==2)continue;
            const [[leftId,left],[rightId,right]]=entries;const a=o.receivers.find(r=>r.id===left.primary),b=o.receivers.find(r=>r.id===right.primary);const dl=o.defenders.find(p=>p.id===leftId),dr=o.defenders.find(p=>p.id===rightId);
            if(!a||!b||!dl||!dr||distance(a.position,b.position)>3*o.yard||distance(dl.position,dr.position)>5*o.yard)continue;
            const before=distance(dl.position,a.position)+distance(dr.position,b.position),after=distance(dl.position,b.position)+distance(dr.position,a.position);
            if(after+.8>=before)continue;this.switchTargets.set(leftId,b.id);this.switchTargets.set(rightId,a.id);left.primary=b.id;right.primary=a.id;left.target={...b.position};right.target={...a.position};left.handoff=right.handoff='confirmed';this.localSwitchUntil=o.now+.6;
          }
        }
        // Emergency reassignment uses only observed depth and current coverage ownership.
        if (!inRedZone && o.plan.deepShell && o.phase === 'live' && !chasing) {
            const owners = new Map<string, number>();
            for (const row of this.decisions.values())
                if (row.primary)
                    owners.set(row.primary, (owners.get(row.primary) ?? 0) + 1);
            for (const receiver of o.receivers) {
                const local = field.local(receiver.position);
                if (local.d < 10 || (owners.get(receiver.id) ?? 0) > 0)
                    continue;
                let replacement: Decision | undefined;
                let replacementId: string | undefined;
                let lowest = Infinity;
                for (const [id, row] of this.decisions) {
                    if (o.plan.assignments[row.role]?.mode==='man'||row.state === 'RUSH_QB' || row.deep || row.state === 'PURSUE_BALL_CARRIER' || row.state === 'CONTAIN_RUN')
                        continue;
                    const old = o.receivers.find(r => r.id === row.primary);
                    const safe = !old || (owners.get(old.id) ?? 0) > 1 || field.local(old.position).d < 6;
                    if (safe && row.threat < lowest) {
                        lowest = row.threat;
                        replacement = row;
                        replacementId = id;
                    }
                }
                if (!replacement || !replacementId)
                    continue;
                if (replacement.primary)
                    owners.set(replacement.primary, Math.max(0, (owners.get(replacement.primary) ?? 1) - 1));
                replacement.primary = receiver.id;
                replacement.state = 'DEEP_PROTECTION';
                replacement.assignment = 'emergency_deep';
                replacement.deep = true;
                replacement.handoff = 'confirmed';
                replacement.threat = this.threats.get(receiver.id) ?? 0;
                replacement.target = { x: clamp(receiver.position.x + receiver.velocity.x * cfg.prediction, -o.halfWidth + .5, o.halfWidth - .5), z: clamp(receiver.position.z + receiver.velocity.z * cfg.prediction + o.direction * AI_CONFIG.cushionYards * o.yard, -o.halfLength + .5, o.halfLength - .5) };
                replacement.predicted = { x: receiver.position.x + receiver.velocity.x * cfg.prediction, z: receiver.position.z + receiver.velocity.z * cfg.prediction };
                owners.set(receiver.id, 1);
                this.handoffs.ownership.set(replacementId, receiver.id);
            }
        }
    }
}
