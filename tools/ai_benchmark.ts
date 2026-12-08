import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { MatchSimulation, FIELD } from '../src/core/match';
import { OFFENSE_PLAYS, DEFENSE_PLANS } from '../src/core/playbook';
import type { ClipSpec, MotionKind } from '../src/contracts';
const clips = ['motion.json', 'qb/motion.json', 'mocap-20261208/motion.json'].flatMap(file => JSON.parse(readFileSync('public/assets/' + file, 'utf8')).clips as ClipSpec[]);
const specs = new Map<MotionKind, ClipSpec>(clips.map(c => [c.name, c]));
const count = Number(process.env.AI_SAMPLES ?? 100), tag = process.env.AI_TAG ?? 'baseline';
const rows = [];
let completed = 0;
for (const offense of OFFENSE_PLAYS)
    for (const defense of DEFENSE_PLANS) {
        let gain = 0, explosive = 0, td = 0, completions = 0, interceptions = 0, sacks = 0, timeouts = 0, yac = 0, flagAttempts = 0, flagSuccess = 0, illegalRushFrames = 0, uncoveredFrames = 0, decisionFrames = 0, duplicateFrames = 0;
        for (let sample = 0; sample < count; sample++) {
            const m = new MatchSimulation(specs, 900001 + sample);
            m.aiV2 = process.env.AI_LEGACY !== '1';
            m.activeOffensePlay = offense;
            m.activeDefensePlan = defense;
            // Pin both plans while using the production lineup path, then let both sides use the production AI.
            const choose = m as any;
            choose.userOffensePlayId = offense.id;
            m.half = process.env.AI_MIRROR === '1' ? 2 : 1;
            if (m.half === 2)
                m.los = -17;
            if (process.env.AI_LOS)
                m.los = Number(process.env.AI_LOS);
            choose.lineup();
            m.activeDefensePlan = defense;
            for (let j = 0; j < 5; j++) {
                const slot = (['LB', 'CB1', 'CB2', 'SS', 'FS'] as const)[j], p = m.players[5 + j], start = defense.starts[slot];
                p.position.x = start[0] * (m.direction() < 0 ? 1 : -1);
                p.position.z = m.los + m.direction() * start[1] * FIELD.yard;
            }
            m.autoPlay = true;
            const los = m.los, d = m.direction();
            let completedPass = false;
            m.onStatEvent = e => { if (e.type === 'pass_complete') {
                completedPass = true;
                completions++;
            } if (e.type === 'receiving_gain')
                yac += (e as any).yards ?? 0; };
            m.snap();
            let frames = 0;
            const attempts = new Set<string>();
            for (; frames < 60 * 16 && m.phase !== 'dead' && m.phase !== 'over'; frames++) {
                m.step(1 / 60, { move: { x: 0, z: 0 }, sprint: true });
                for (const p of m.players) {
                    if (p.attempt)
                        attempts.add(p.id + ':' + p.actionSerial + ':' + (p.cooldown + p.attempt.elapsed).toFixed(1));
                }
                if (frames % 12 === 0 && m.aiV2) {
                    decisionFrames++;
                    const covered = new Map<string, number>();
                    for (const decision of m.defensiveCoordinator.decisions.values())
                        if (decision.primary)
                            covered.set(decision.primary, (covered.get(decision.primary) ?? 0) + 1);
                    if (m.players.slice(1, 5).some(r => (r.position.z - los) * d > 10 * FIELD.yard && !covered.has(r.id)))
                        uncoveredFrames++;
                    if (m.activeDefensePlan.id !== 'D08' && Array.from(covered.values()).some(n => n > 2))
                        duplicateFrames++;
                    if (m.players.slice(5).some(p => !m.defensiveCoordinator.rules.legalRush(p.id, m.passed, m.handoffDone) && (p.position.z - los) * d < -.3))
                        illegalRushFrames++;
                }
            }
            flagAttempts += attempts.size;
            if (m.lastResult === '拔旗')
                flagSuccess++;
            if (m.phase !== 'dead')
                timeouts++;
            const yards = m.lastResult.includes('达阵') ? ((d * FIELD.goal - los) * d / FIELD.yard) : (m.los - los) * d / FIELD.yard;
            gain += yards;
            if (yards >= 20)
                explosive++;
            if (m.score.home >= 6)
                td++;
            if (m.lastResult.includes('抄截'))
                interceptions++;
            if (m.lastResult === '拔旗' && !completedPass)
                sacks++;
        }
        rows.push({ offense: offense.id, defense: defense.id, plays: count, yardsPerPlay: gain / count, explosiveRate: explosive / count, touchdownRate: td / count, completionRate: completions / count, interceptionRate: interceptions / count, sackOrPreCatchFlagRate: sacks / count, yacPerPlay: yac / count, flagPullSuccessRate: flagAttempts ? flagSuccess / flagAttempts : null, uncoveredDeepAssignmentRate: decisionFrames ? uncoveredFrames / decisionFrames : null, duplicateCoverageRate: decisionFrames ? duplicateFrames / decisionFrames : null, illegalRushFrameRate: decisionFrames ? illegalRushFrames / decisionFrames : null, timeouts });
        if (++completed % 9 === 0)
            console.log(tag, completed, '/81');
    }
mkdirSync('docs/ai-v2', { recursive: true });
writeFileSync('docs/ai-v2/' + tag + '.json', JSON.stringify({ tag, count, seed: 900001, notes: 'Legacy/new play IDs may differ. No-render production simulation. Sack proxy includes pre-catch flag; not official sack statistic.', rows }, null, 2));
