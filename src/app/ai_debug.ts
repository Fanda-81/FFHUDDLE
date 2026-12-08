import type { MatchSimulation } from '../core/match';
export class AIDebugOverlay {
    private node?: HTMLPreElement;
    private next = 0;
    constructor() { if (!import.meta.env.DEV || !new URLSearchParams(location.search).has('aidebug'))
        return; this.node = document.createElement('pre'); Object.assign(this.node.style, { position: 'fixed', top: '75px', left: '8px', maxWidth: 'min(480px,60vw)', maxHeight: '35dvh', overflow: 'auto', font: '10px monospace', color: '#c5ffdc', background: '#071b22d9', zIndex: '100', pointerEvents: 'none', padding: '8px' }); document.body.append(this.node); }
    update(m: MatchSimulation) { if (!this.node || m.totalTime < this.next)
        return; this.next = m.totalTime + .25; const d = m.defensiveCoordinator; const covered = new Map<string, number>(); for (const row of d.decisions.values())
        if (row.primary)
            covered.set(row.primary, (covered.get(row.primary) ?? 0) + 1); this.node.textContent = `${m.activeOffensePlay.id} / ${m.activeDefensePlan.id} QB ${m.playClock.toFixed(2)}s | ${m.activeOffensePlay.formationType??'STANDARD'} depth=${m.snapDepthYards.toFixed(1)}yd owner=${m.owner} ${m.transferState}\nflag requests=${m.flagDebug.requests} resolved=${m.flagDebug.resolutions} range=${m.flagDebug.lastRange.toFixed(2)} result=${m.flagDebug.lastResult} lanes=${m.rushLanes.lanes.filter(l=>l.active).length}\n` + Array.from(d.decisions, ([id, r]) => `${id} ${r.role} ${r.assignment} ${r.state}\n  receiver=${r.primary ?? '-'} target=${r.target.x.toFixed(1)},${r.target.z.toFixed(1)} threat=${r.threat.toFixed(2)} handoff=${r.handoff} deep=${r.deep} rush=${r.legalRush}`).join('\n') + '\nUncovered: ' + Array.from(d.threats.keys()).filter(id => !covered.has(id)).join(','); }
    dispose() { this.node?.remove(); }
}
