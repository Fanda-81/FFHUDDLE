/**
 * In: publish(uniqueEventId, playerId, action) after an authoritative rule succeeds.
 * Out: drain() yields number + CURRENT name + action, priority and suggested holdSeconds.
 * Example: const bus=new AnnouncementBus(names); bus.publish('play3:catch','p1','catch'); bus.drain();
 * Poll once per tick. Queue resolves identity at drain; resolve(oldNotice) refreshes an on-screen name.
 * Bus has no timers, DOM, sounds, or game-rule effects. reset at match start, not at every down.
 */
import type { PlayerNames, PlayerIdentity } from './player_names';
export type AnnouncementAction = 'catch' | 'touchdown' | 'flag_pull' | 'interception';
export interface Announcement extends PlayerIdentity { readonly eventId:string; readonly action:AnnouncementAction; readonly holdSeconds:number; readonly priority:number }
interface PendingNotice { eventId:string; playerId:string; action:AnnouncementAction }
const presentation:Record<AnnouncementAction,{holdSeconds:number;priority:number}> = {
  catch:{holdSeconds:4,priority:1}, flag_pull:{holdSeconds:4,priority:1},
  interception:{holdSeconds:6,priority:2},touchdown:{holdSeconds:7,priority:3},
};
export class AnnouncementBus {
  private readonly seen=new Set<string>();
  private queue:PendingNotice[]=[];
  constructor(private readonly names:PlayerNames, private readonly capacity=64) {
    if (!Number.isInteger(capacity) || capacity < 1) throw new RangeError('Invalid queue capacity');
  }
  publish(eventId:string,playerId:string,action:AnnouncementAction):boolean {
    if (!eventId) throw new Error('Missing event id');
    this.names.get(playerId);
    if (this.seen.has(eventId)) return false;
    this.seen.add(eventId); this.queue.push({eventId,playerId,action});
    // Bounded UI backlog; dropping an old notice never drops match statistics.
    if (this.queue.length > this.capacity) this.queue.shift();
    return true;
  }
  resolve(notice:Pick<Announcement,'eventId'|'id'|'action'>):Announcement {
    return {...this.names.get(notice.id),eventId:notice.eventId,action:notice.action,...presentation[notice.action]};
  }
  drain():readonly Announcement[] {
    const queue=this.queue; this.queue=[];
    return queue.map(item=>this.resolve({id:item.playerId,eventId:item.eventId,action:item.action}));
  }
  reset():void { this.queue=[]; this.seen.clear(); }
}
