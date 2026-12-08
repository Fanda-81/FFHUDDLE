import { PursuitController } from './pursuit';
import { InterceptionPredictor, type BallObservation } from './interception_predictor';
import type { Vec2 } from '../../contracts';
import type { DefensePlan, DefenseSlot, OffenseSlot } from '../playbook';
export type Difficulty = 'Rookie' | 'Pro' | 'All-Pro' | 'Elite';
export const AI_CONFIG = { decisionSeconds: .12, predictionSeconds: .35, cushionYards: 2.8, deepBaseYards: 12, handoffSeconds: .45, lockSeconds: .5, weights: { deep: .30, open: .25, touchdown: .20, qb: .15, uncovered: .10 } } as const;
export const DIFFICULTIES: Record<Difficulty, {
    reaction: number;
    prediction: number;
    handoff: boolean;
    error: number;
}> = { Rookie: { reaction: .3, prediction: .2, handoff: false, error: .18 }, Pro: { reaction: .18, prediction: .3, handoff: true, error: .08 }, 'All-Pro': { reaction: .12, prediction: .35, handoff: true, error: .04 }, Elite: { reaction: .08, prediction: .4, handoff: true, error: .015 } };
export type DefensiveState = 'PRE_SNAP' | 'READ_RELEASE' | 'MAN_TRACK' | 'ZONE_DROP' | 'ZONE_MATCH' | 'DEEP_PROTECTION' | 'RUSH_QB' | 'BREAK_ON_BALL' | 'CONTAIN_RUN' | 'PURSUE_BALL_CARRIER' | 'FLAG_PULL' | 'INTERCEPTION' | 'INTERCEPTION_RETURN' | 'RECOVERY' | 'DEAD_BALL';
export interface ObservablePlayer {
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
    ball: Vec2;
    flight?: BallObservation;
}
const slots: DefenseSlot[] = ['LB', 'CB1', 'CB2', 'SS', 'FS'];
const offense: OffenseSlot[] = ['QB', 'C', 'X', 'Y', 'Z'];
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.z - b.z);
/** Field-local units: yards, with +d always toward the opponent goal. */
export class FieldCoordinates {
    constructor(readonly los: number, readonly direction: number, readonly yard: number, readonly lateralScale = yard) { }
    local(p: Vec2) { return { x: p.x * this.direction / this.lateralScale, d: (p.z - this.los) * this.direction / this.yard }; }
    world(x: number, d: number): Vec2 { return { x: x * this.direction * this.lateralScale, z: this.los + d * this.direction * this.yard }; }
}
/** Snap-time eligibility is independent of the declared blitzer signal. */
export class RuleValidator {
    private rush = new Map<string, boolean>();
    snap(defenders: readonly ObservablePlayer[], los: number, direction: number, yard: number) { this.rush.clear(); for (const p of defenders)
        this.rush.set(p.id, (p.position.z - los) * direction - .25 >= 7 * yard); }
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
    private localSwitchUntil=0;
    private switchTargets=new Map<string,string>();
    private play = '';
    private evaluator = new ReceiverThreatEvaluator();
    private predictor = new InterceptionPredictor();
    private pursuit = new PursuitController();
    snap(o: Observation) { this.rules.snap(o.defenders, o.los, o.direction, o.yard); this.handoffs.reset(); this.decisions.clear(); this.next = 0; this.play = o.plan.id; }
    update(o: Observation, force = false) {
        if (!force && o.now < this.next)
            return;
        this.next = o.now + Math.max(AI_CONFIG.decisionSeconds, DIFFICULTIES[this.difficulty].reaction);
        if (this.play !== o.plan.id) {
            this.handoffs.reset();
            this.play = o.plan.id;
        }
        const coverage = new Map<string, number>();
        for (const id of this.handoffs.ownership.values())
            coverage.set(id, (coverage.get(id) ?? 0) + 1);
        for (const r of o.receivers)
            this.threats.set(r.id, this.evaluator.score(r, o, coverage));
        const chosen = new Map<string, number>();
        const difficulty = DIFFICULTIES[this.difficulty];
        const cfg = { ...difficulty, prediction: this.random() < difficulty.error ? 0 : difficulty.prediction };
        const field = new FieldCoordinates(o.los, o.direction, o.yard, o.halfWidth / 12.5);
        // Deep responsibilities are allocated first; position/role never overrides the selected assignment.
        const ordered = o.defenders.map((p, i) => ({ p, slot: slots[i] })).sort((a, b) => Number(!!o.plan.assignments[b.slot]?.deep) - Number(!!o.plan.assignments[a.slot]?.deep));
        for (const { p, slot } of ordered) {
            const a = o.plan.assignments[slot], deep = !!a?.deep, zone = a?.zone;
            const rush = o.plan.blitzers.includes(slot);
            let target = { ...p.position }, primary: ObservablePlayer | undefined;
            let state: DefensiveState = 'READ_RELEASE';
            let handoff: Decision['handoff'] = 'none';
            const legalRush = this.rules.legalRush(p.id, o.passed, o.exchanged);
            if (o.phase === 'dead' || o.phase === 'over')
                state = 'DEAD_BALL';
            else if (o.phase === 'ready')
                state = 'PRE_SNAP';
            else if (o.holder && (o.exchanged || o.passed)) {
                state = 'PURSUE_BALL_CARRIER';
                target = this.pursuit.target(p.position, o.holder, p.maxSpeed ?? 5.4);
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
                    for (const r of o.receivers) {
                        const local = field.local(r.position);
                        const minX = zone ? Math.min(zone.a[0], zone.b[0]) : -12.5, maxX = zone ? Math.max(zone.a[0], zone.b[0]) : 12.5;
                        const outside = Math.max(minX - local.x, 0, local.x - maxX);
                        if (outside > 2)
                            continue;
                        const score = (this.threats.get(r.id) ?? 0) - outside * .1 - (chosen.get(r.id) ?? 0) * (deep ? 1.1 : .7);
                        if (score > best) {
                            best = score;
                            primary = r;
                        }
                    }
                    const result = this.handoffs.assign(p.id, primary?.id, o.now, chosen, deep);
                    handoff = result.status;
                    primary = o.receivers.find(r => r.id === result.receiver);
                }
                if (primary) {
                    chosen.set(primary.id, (chosen.get(primary.id) ?? 0) + 1);
                    const pred = { x: primary.position.x + primary.velocity.x * cfg.prediction, z: primary.position.z + primary.velocity.z * cfg.prediction };
                    target = pred;
                    if (deep) {
                        state = 'DEEP_PROTECTION';
                        let depth = Math.max(AI_CONFIG.deepBaseYards, field.local(pred).d + AI_CONFIG.cushionYards);
                        target = field.world(field.local(pred).x, depth);
                    }
                    else {
                        state = a?.mode === 'man' ? 'MAN_TRACK' : 'ZONE_MATCH';
                        target.z += o.direction * (a?.cushion??1.8) * o.yard;
                        if(a?.leverage)target.x+=(a.leverage==='inside'?-1:1)*Math.sign(primary.position.x||1)*.5*o.yard;
                    }
                }
                else {
                    state = deep ? 'DEEP_PROTECTION' : 'ZONE_DROP';
                    if (zone)
                        target = field.world((zone.a[0] + zone.b[0]) / 2, (zone.a[1] + zone.b[1]) / 2);
                }
                if (zone) {
                    const local = field.local(target);
                    target = field.world(clamp(local.x, Math.min(zone.a[0], zone.b[0]), Math.max(zone.a[0], zone.b[0])), deep ? local.d : clamp(local.d, Math.min(zone.a[1], zone.b[1]), Math.max(zone.a[1], zone.b[1])));
                }
                // A pass is public information. Only a reachable nearest defender breaks; deep help remains over the top.
                if (o.flight && !deep) {
                    const estimate = this.predictor.predict(o.flight);
                    const t = estimate.seconds, landing = estimate.point;
                    const reachable = o.defenders.filter(d => this.predictor.reachable(d.position, landing, t, d.maxSpeed ?? 5.4, cfg.reaction));
                    reachable.sort((a, b) => distance(a.position, landing) - distance(b.position, landing));
                    if (reachable[0]?.id === p.id) {
                        target = landing;
                        state = 'BREAK_ON_BALL';
                    }
                }
            }
            if (!legalRush && !o.passed && !o.exchanged)
                target.z = o.direction > 0 ? Math.max(target.z, o.los + .3) : Math.min(target.z, o.los - .3);
            target.x = clamp(target.x, -o.halfWidth + .5, o.halfWidth - .5);
            target.z = clamp(target.z, -o.halfLength + .5, o.halfLength - .5);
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
        if (o.plan.deepShell && (o.phase === 'live' || o.phase === 'flight')) {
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
                    if (o.plan.assignments[row.role]?.mode==='man'||row.state === 'RUSH_QB' || row.deep || row.state === 'PURSUE_BALL_CARRIER')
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
