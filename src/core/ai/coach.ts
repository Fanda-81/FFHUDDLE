import type { DefensePlan, OffensePlaySpec } from '../playbook';
import { DEFENSE_PLANS, DEFENSE_WEIGHTS, OFFENSE_PLAYS } from '../playbook';
export interface PlayHistory {
    yards: number;
    depth: number;
    receiver?: string;
    releaseSeconds: number;
    run: boolean;
}
export class MatchAnalytics {
    readonly recent: PlayHistory[] = [];
    record(play: PlayHistory) { this.recent.push(play); if (this.recent.length > 12)
        this.recent.shift(); }
    get longRate() { return this.recent.length ? this.recent.filter(p => p.depth >= 15).length / this.recent.length : 0; }
}
export interface CoachContext {
    down: number;
    distance: number;
    goalDistance: number;
    lead: number;
    seconds: number;
    noRun: boolean;
    history: MatchAnalytics;
}
export class AICoach {
    private lastBlitz = -5;
    private serial = 0;
    defense(c: CoachContext, rand: () => number): DefensePlan { if (c.goalDistance <= 7)
        return DEFENSE_PLANS[8]; const weights = Array.from(DEFENSE_WEIGHTS, Number); if (c.distance >= 12 || c.history.longRate > .4) {
        weights[4] *= 1.6;
        weights[5] *= 2;
    } if (c.distance <= 3) {
        weights[0] *= 1.5;
        weights[7] *= 1.6;
    } if (c.lead > 0 && c.seconds < 60)
        weights[5] *= 3; if (this.serial - this.lastBlitz < 3)
        weights[6] = 0; let roll = rand() * weights.reduce((a, b) => a + b, 0); this.serial++; for (let i = 0; i < weights.length; i++) {
        roll -= weights[i];
        if (roll < 0) {
            if (i === 6)
                this.lastBlitz = this.serial;
            return DEFENSE_PLANS[i];
        }
    } return DEFENSE_PLANS[3]; }
    offense(c: CoachContext, rand: () => number): OffensePlaySpec { const plays = OFFENSE_PLAYS.filter(p => !c.noRun || p.kind !== 'run'); if (c.goalDistance <= 7)
        return OFFENSE_PLAYS[8]; return plays[Math.min(plays.length - 1, Math.floor(rand() * plays.length))]; }
}
