/** Input: two teams, each with disjoint five-player offense/defense units.
 * Output: immutable lineup DTOs; call switchPossession after turnover or AFTER the TD try.
 * Example: const c = new LineupController(createDefaultRosters()); c.switchPossession('away');
 */
import type { Team } from './types';
export type Unit = 'offense' | 'defense';
export interface RosterPlayer { readonly id: string; readonly position: string }
export interface TeamRoster { readonly offense: readonly RosterPlayer[]; readonly defense: readonly RosterPlayer[] }
export type Rosters = Readonly<Record<Team, TeamRoster>>;
export function validateRosters(rosters: Rosters): void {
  const ids = new Set<string>();
  for (const team of ['home', 'away'] as const) for (const unit of ['offense', 'defense'] as const) {
    const players = rosters[team][unit];
    if (players.length !== 5) throw new Error('Each unit requires five players');
    const positions = new Set<string>();
    for (const p of players) {
      if (!p.id || !p.position || ids.has(p.id) || positions.has(p.position)) throw new Error('Duplicate/missing player or position');
      ids.add(p.id); positions.add(p.position);
    }
  }
}
export function createDefaultRosters(): Rosters {
  const team = (name: Team): TeamRoster => ({
    offense: ['QB','C','X','Y','Z'].map(position => ({ id: name + '-O-' + position, position })),
    defense: ['LB','CB1','CB2','SS','FS'].map(position => ({ id: name + '-D-' + position, position })),
  });
  return { home: team('home'), away: team('away') };
}
export class LineupController {
  private readonly rosters: Rosters;
  private possession: Team;
  constructor(rosters: Rosters, possession: Team = 'home') {
    validateRosters(rosters);
    this.rosters = Object.fromEntries((['home','away'] as const).map(t => [t,
      Object.fromEntries((['offense','defense'] as const).map(u => [u, Object.freeze(rosters[t][u].map(p => Object.freeze({...p})))]))
    ])) as unknown as Rosters;
    this.possession = possession;
  }
  lineup(team: Team): readonly RosterPlayer[] { return this.rosters[team][team === this.possession ? 'offense' : 'defense']; }
  snapshot() { return { possession: this.possession, home: this.lineup('home'), away: this.lineup('away') } as const; }
  switchPossession(next: Team) { this.possession = next; return this.snapshot(); }
}
