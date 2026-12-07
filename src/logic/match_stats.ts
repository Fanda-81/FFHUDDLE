/**
 * In: unique authoritative match events with stable player IDs; yard values are SIGNED net gains.
 * Out: snapshot/finish return settlement rows with live names; consume returns false for replay duplicates.
 * Example: const stats=new MatchStats(names,bus); stats.consume({id:'p1',type:'pass_attempt',passId:'a',passerId:'qb'});
 * Then consume pass_complete/pass_incomplete referencing the SAME passId. UI never infers stats from animation.
 * Receiving yards include catch-play YAC; do not also submit those yards as rushing yards.
 */
import { finite } from './types';
import type { PlayerNames, PlayerIdentity } from './player_names';
import { AnnouncementBus } from './announcements';
export interface PlayerTotals {
  passAttempts:number; passCompletions:number; passingYards:number; receptions:number;
  receivingYards:number; rushingYards:number; advancementYards:number; touchdowns:number; flagPulls:number; interceptions:number;
}
export interface SettlementRow extends PlayerIdentity, PlayerTotals { readonly completionRate:number }
export type StatEvent = {id:string} & (
  | {type:'pass_attempt';passId:string;passerId:string}
  | {type:'pass_complete';passId:string;receiverId:string;yards:number}
  | {type:'pass_incomplete';passId:string}
  | {type:'receiving_gain';passId:string;yards:number}
  | {type:'rush';playerId:string;yards:number}
  | {type:'touchdown';playerId:string}
  | {type:'flag_pull';playerId:string}
  | {type:'interception';playerId:string}
);
const zero = ():PlayerTotals => ({passAttempts:0,passCompletions:0,passingYards:0,receptions:0,receivingYards:0,rushingYards:0,advancementYards:0,touchdowns:0,flagPulls:0,interceptions:0});
export function netYards(startZ:number,endZ:number,direction:1|-1,unitsPerYard=0.85):number {
  finite(startZ,endZ,unitsPerYard);
  if (unitsPerYard <= 0) throw new RangeError('Invalid yard scale');
  const yards=((endZ-startZ)*direction)/unitsPerYard; finite(yards); return yards;
}
export class MatchStats {
  private totals=new Map<string,PlayerTotals>();
  private seen=new Set<string>();
  private passes=new Map<string,{passerId:string;resolved:boolean;receiverId?:string}>();
  private ended=false;
  constructor(private readonly names:PlayerNames, readonly announcements=new AnnouncementBus(names)) {
    for (const p of names.list()) this.totals.set(p.id,zero());
  }
  private player(id:string):PlayerTotals {
    const row=this.totals.get(id); if (!row) throw new Error('Unknown player: '+id); return row;
  }
  consume(event:StatEvent):boolean {
    if (!event.id) throw new Error('Missing event id');
    if (this.seen.has(event.id)) return false;
    if (this.ended) throw new Error('Match is already finished');
    if ('yards' in event) finite(event.yards);
    switch (event.type) {
      case 'pass_attempt': {
        if (!event.passId || this.passes.has(event.passId)) throw new Error('Duplicate/missing pass id');
        const passer=this.player(event.passerId);
        this.passes.set(event.passId,{passerId:event.passerId,resolved:false}); passer.passAttempts++; break;
      }
      case 'pass_complete':
      case 'pass_incomplete': {
        const pass=this.passes.get(event.passId);
        if (!pass || pass.resolved) throw new Error('Missing/already resolved pass attempt');
        if (event.type === 'pass_complete') {
          const receiver=this.player(event.receiverId);
          if (event.receiverId === pass.passerId || this.names.get(event.receiverId).team !== this.names.get(pass.passerId).team) throw new Error('Invalid receiver');
          const passer=this.player(pass.passerId);
          finite(passer.passingYards+event.yards,receiver.receivingYards+event.yards,receiver.advancementYards+event.yards);
          passer.passCompletions++; passer.passingYards+=event.yards;
          receiver.receptions++; receiver.receivingYards+=event.yards; receiver.advancementYards+=event.yards;
          pass.receiverId=event.receiverId;
          this.announcements.publish(event.id,event.receiverId,'catch');
        }
        pass.resolved=true; break;
      }
      case 'receiving_gain': {
        const pass=this.passes.get(event.passId);
        if (!pass?.resolved || !pass.receiverId) throw new Error('Receiving gain requires a completed pass');
        const passer=this.player(pass.passerId), receiver=this.player(pass.receiverId);
        finite(passer.passingYards+event.yards,receiver.receivingYards+event.yards,receiver.advancementYards+event.yards);
        passer.passingYards+=event.yards; receiver.receivingYards+=event.yards; receiver.advancementYards+=event.yards;
        break;
      }
      case 'rush': {
        const row=this.player(event.playerId); finite(row.rushingYards+event.yards,row.advancementYards+event.yards); row.rushingYards+=event.yards; row.advancementYards+=event.yards; break;
      }
      case 'touchdown': this.player(event.playerId).touchdowns++; this.announcements.publish(event.id,event.playerId,'touchdown'); break;
      case 'flag_pull': this.player(event.playerId).flagPulls++; this.announcements.publish(event.id,event.playerId,'flag_pull'); break;
      case 'interception': this.player(event.playerId).interceptions++; this.announcements.publish(event.id,event.playerId,'interception'); break;
    }
    this.seen.add(event.id); return true;
  }
  snapshot():readonly SettlementRow[] {
    return this.names.list().map(identity=>{
      const totals=this.player(identity.id);
      return {...identity,...totals,completionRate:totals.passAttempts ? totals.passCompletions/totals.passAttempts : 0};
    });
  }
  finish():readonly SettlementRow[] {
    if ([...this.passes.values()].some(pass=>!pass.resolved)) throw new Error('Resolve pending passes before match end');
    this.ended=true; return this.snapshot();
  }
}
