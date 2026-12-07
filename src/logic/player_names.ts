/**
 * In: immutable default identity records; rename(id,name) changes session memory only.
 * Out: get/list return fresh identity snapshots; subscribe receives rename/reset changes.
 * Integration: construct ONCE per page session, share with AnnouncementBus and MatchStats.
 * Example: const names = new PlayerNames(defaults); names.rename('home-O-QB','小林');
 * No persistence adapter exists. A fresh instance restores defaults; names are plain text, never HTML.
 */
export type PlayerGender = 'male' | 'female';
export interface PlayerIdentity { readonly id: string; readonly name: string; readonly number: number; readonly gender: PlayerGender; readonly team: 'home' | 'away' }
export class PlayerNames {
  private readonly defaults = new Map<string,PlayerIdentity>();
  private readonly overrides = new Map<string,string>();
  private readonly listeners = new Set<(player:PlayerIdentity)=>void>();
  private version = 0;
  constructor(players: readonly PlayerIdentity[]) {
    for (const player of players) {
      if (!player.id || this.defaults.has(player.id) || !Number.isInteger(player.number) || player.number < 0 || player.number > 99 ||
          !['male','female'].includes(player.gender) || !['home','away'].includes(player.team)) throw new Error('Invalid/duplicate identity');
      this.defaults.set(player.id,Object.freeze({...player,name:PlayerNames.cleanName(player.name)}));
    }
  }
  private static cleanName(name:string):string {
    const value=name.normalize('NFC').trim();
    if (!value || [...value].length > 24 || /[\u0000-\u001f\u007f-\u009f]/u.test(value)) throw new Error('Name requires 1..24 printable characters');
    return value;
  }
  get revision():number { return this.version; }
  get(id:string):PlayerIdentity {
    const player=this.defaults.get(id);
    if (!player) throw new Error('Unknown player: '+id);
    return {...player,name:this.overrides.get(id) ?? player.name};
  }
  list(): readonly PlayerIdentity[] { return [...this.defaults.keys()].map(id=>this.get(id)); }
  rename(id:string,name:string):PlayerIdentity {
    this.get(id);
    const clean=PlayerNames.cleanName(name);
    if (clean === this.get(id).name) return this.get(id);
    this.overrides.set(id,clean); return this.notify(id);
  }
  reset(id?:string):void {
    if (id !== undefined) { this.get(id); if (this.overrides.delete(id)) this.notify(id); return; }
    const changed=[...this.overrides.keys()]; this.overrides.clear();
    for (const key of changed) this.notify(key);
  }
  subscribe(listener:(player:PlayerIdentity)=>void):()=>void { this.listeners.add(listener); return ()=>this.listeners.delete(listener); }
  private notify(id:string):PlayerIdentity {
    this.version++;
    const player=this.get(id);
    for (const listener of [...this.listeners]) {
      // Observer failure must not roll back an already accepted name or block other observers.
      try { listener({...player}); } catch { /* host observer owns its errors */ }
    }
    return player;
  }
}
