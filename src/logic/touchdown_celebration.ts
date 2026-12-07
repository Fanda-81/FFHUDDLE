/**
 * In: authoritative touchdown event + live field roster (stable IDs, world root positions).
 * Out: 3-player deterministic run/gather/jump/foam poses and once-only presentation events.
 * Example: const c=new TouchdownCelebration(); c.start(td); const {actors,events}=c.step(1/60);
 * Host owns models/action clips; suspend dead-ball lineup/input/physics while active. No score mutation.
 * New jump_into_foam cue is a REQUEST for Gemini's animation asset, not a claim an asset exists.
 */
import { finite, nonnegative, type Team, type Vec3 } from './types';
import { replayLerpPosition } from './replay_types';
export interface FoamPool {
  id:string;end:1|-1;center:Vec3;width:number;depth:number;surfaceY:number;rimZ:number;
}
export function christmasFoamPools():readonly FoamPool[] {
  return ([-1,1] as const).map(end=>({
    id:end===1?'foam-north':'foam-south',end,center:{x:0,y:0,z:end*34},width:8,depth:4,surfaceY:0.5,rimZ:end*31.6,
  }));
}
export interface CelebrationActor {id:string;team:Team;position:Vec3;eligible?:boolean}
export interface TouchdownRequest {
  eventId:string;kind:'touchdown'|'try';scorerId:string;attackDirection:1|-1;players:readonly CelebrationActor[];
}
export interface CelebrationConfig {
  runSpeed:number;gatherSeconds:number;windupSeconds:number;jumpSeconds:number;staggerSeconds:number;
  jumpHeight:number;foamSeconds:number;fieldHalfLength:number;
}
export const DEFAULT_CELEBRATION:Readonly<CelebrationConfig>=Object.freeze({
  runSpeed:5.8,gatherSeconds:0.3,windupSeconds:0.25,jumpSeconds:0.9,staggerSeconds:0.18,
  jumpHeight:2,foamSeconds:1.1,fieldHalfLength:29.75,
});
export type CelebrationPhase='run'|'gather'|'windup'|'airborne'|'foam'|'done';
export interface CelebrationPose {
  id:string;position:Vec3;yaw:number;phase:CelebrationPhase;
  motionCue:'run'|'cheer'|'jump_into_foam'|'foam_react'|'idle';animationProgress:number;phaseProgress:number;motionSeconds:number;speed:number;
}
export type CelebrationEvent =
  | {type:'christmas_touchdown';eventId:string;poolId:string;scorerId:string;team:Team}
  | {type:'jump_start';eventId:string;playerId:string;poolId:string;position:Vec3;at:number}
  | {type:'foam_impact';eventId:string;playerId:string;poolId:string;position:Vec3;at:number}
  | {type:'celebration_finished';eventId:string;skipped:boolean;at:number};
interface Plan {id:string;origin:Vec3;edge:Vec3;landing:Vec3;runSeconds:number;jumpAt:number;impactAt:number}
interface Sequence {eventId:string;team:Team;scorerId:string;pool:FoamPool;plans:Plan[];duration:number}
function checkPoint(p:Vec3):void {finite(p.x,p.y,p.z);}
function copyPool(p:FoamPool):FoamPool {return {...p,center:{...p.center}};}
export class TouchdownCelebration {
  private readonly config:CelebrationConfig;
  private readonly pools:readonly FoamPool[];
  private sequence?:Sequence;
  private time=0;
  private finished=false;
  private seen=new Set<string>();
  private pending:CelebrationEvent[]=[];
  constructor(pools:readonly FoamPool[]=christmasFoamPools(),config:Partial<CelebrationConfig>={}) {
    this.config={...DEFAULT_CELEBRATION,...config};
    Object.values(this.config).forEach(nonnegative);
    if (this.config.runSpeed<=0 || this.config.windupSeconds<=0 || this.config.jumpSeconds<=0 || this.config.foamSeconds<=0) throw new RangeError('Invalid celebration timing');
    if (pools.length!==2 || new Set(pools.map(p=>p.end)).size!==2 || new Set(pools.map(p=>p.id)).size!==2) throw new Error('Require two distinct end pools');
    for(const p of pools) {
      checkPoint(p.center);finite(p.surfaceY,p.rimZ);nonnegative(p.width);nonnegative(p.depth);
      if (!p.id || (p.end!==1 && p.end!==-1) || p.width<6 || p.depth<=0 ||
          p.center.z*p.end-p.depth/2<=this.config.fieldHalfLength ||
          p.rimZ*p.end<=this.config.fieldHalfLength || p.rimZ*p.end>=p.center.z*p.end ||
          p.surfaceY<p.center.y) throw new Error('Pool must be outside the playable boundary with clear rim and lanes');
    }
    this.pools=pools.map(copyPool);
  }
  get active():boolean {return !!this.sequence && !this.finished;}
  get state() {
    return {active:this.active,time:this.time,duration:this.sequence?.duration??0,eventId:this.sequence?.eventId,
      pool:this.sequence?copyPool(this.sequence.pool):undefined,participantIds:this.sequence?.plans.map(p=>p.id)??[]};
  }
  start(request:TouchdownRequest):boolean {
    if (request.kind==='try') return false;
    if (!request.eventId) throw new Error('Missing touchdown event ID');
    if (this.seen.has(request.eventId)) return false;
    if (this.active) throw new Error('Finish/skip current celebration before another touchdown');
    if (request.attackDirection!==1 && request.attackDirection!==-1) throw new Error('Invalid scoring direction');
    const ids=new Set<string>();
    for(const p of request.players) {
      if (!p.id || ids.has(p.id) || !['home','away'].includes(p.team)) throw new Error('Invalid field roster');
      ids.add(p.id);checkPoint(p.position);
    }
    const scorer=request.players.find(p=>p.id===request.scorerId);
    if (!scorer || scorer.eligible===false) throw new Error('Scorer must finish recovery before celebration');
    const mates=request.players.filter(p=>p.team===scorer.team && p.id!==scorer.id && p.eligible!==false)
      .sort((a,b)=>{
        const distance=(p:CelebrationActor)=>Math.hypot(p.position.x-scorer.position.x,p.position.z-scorer.position.z);
        const d=distance(a)-distance(b);return d || (a.id<b.id?-1:a.id>b.id?1:0);
      }).slice(0,2);
    if (mates.length!==2) throw new Error('Wait for two eligible same-team field players');
    const pool=this.pools.find(p=>p.end===request.attackDirection)!;
    const plans=[scorer,...mates].map((p,i):Plan=>{
      const x=pool.center.x+[0,-1.8,1.8][i],edge={x,y:pool.center.y,z:pool.rimZ},
        landing={x,y:pool.surfaceY,z:pool.center.z-pool.end*0.3};
      return {id:p.id,origin:{...p.position},edge,landing,runSeconds:Math.hypot(edge.x-p.position.x,edge.y-p.position.y,edge.z-p.position.z)/this.config.runSpeed,jumpAt:0,impactAt:0};
    });
    const gatherAt=Math.max(...plans.map(p=>p.runSeconds))+this.config.gatherSeconds;
    plans.forEach((p,i)=>{
      p.jumpAt=gatherAt+this.config.windupSeconds+i*this.config.staggerSeconds;
      p.impactAt=p.jumpAt+this.config.jumpSeconds;
      finite(p.runSeconds,p.jumpAt,p.impactAt);
    });
    const duration=Math.max(...plans.map(p=>p.impactAt))+this.config.foamSeconds;finite(duration);
    this.sequence={eventId:request.eventId,team:scorer.team,scorerId:scorer.id,pool:copyPool(pool),plans,duration};
    this.time=0;this.finished=false;this.seen.add(request.eventId);
    this.pending=[{type:'christmas_touchdown',eventId:request.eventId,poolId:pool.id,scorerId:scorer.id,team:scorer.team}];
    return true;
  }
  private poses():readonly CelebrationPose[] {
    if (!this.sequence) return [];
    const t=this.time,{pool}=this.sequence;
    return this.sequence.plans.map(p=>{
      const progress=(start:number,length:number)=>Math.max(0,Math.min(1,(t-start)/length));
      let phase:CelebrationPhase,position:Vec3,animationProgress=0;
      if (t<p.runSeconds) {phase='run';animationProgress=progress(0,p.runSeconds);position=replayLerpPosition(p.origin,p.edge,animationProgress);}
      else if (t<p.jumpAt-this.config.windupSeconds) {phase='gather';position={...p.edge};}
      else if (t<p.jumpAt) {phase='windup';position={...p.edge};animationProgress=progress(p.jumpAt-this.config.windupSeconds,this.config.windupSeconds);}
      else if (t<p.impactAt) {
        phase='airborne';animationProgress=progress(p.jumpAt,this.config.jumpSeconds);
        position=replayLerpPosition(p.edge,p.landing,animationProgress);position.y+=4*this.config.jumpHeight*animationProgress*(1-animationProgress);
      } else {
        animationProgress=progress(p.impactAt,this.config.foamSeconds);
        phase=animationProgress>=1?'done':'foam';
        position={...p.landing,y:p.landing.y-0.35*animationProgress};
      }
      const motionCue:CelebrationPose['motionCue']=phase==='run'?'run':phase==='gather'?'cheer':phase==='windup'||phase==='airborne'?'jump_into_foam':phase==='foam'?'foam_react':'idle';
      const yaw=phase==='run'?Math.atan2(p.edge.x-p.origin.x,p.edge.z-p.origin.z):(pool.end===1?0:Math.PI);
      const phaseProgress=animationProgress;
      // One jump clip spans windup AND airborne; do not restart it at takeoff.
      if (phase==='windup' || phase==='airborne') animationProgress=progress(p.jumpAt-this.config.windupSeconds,this.config.windupSeconds+this.config.jumpSeconds);
      const motionSeconds=phase==='run'?t:phase==='gather'?t-p.runSeconds:phase==='windup'||phase==='airborne'?t-(p.jumpAt-this.config.windupSeconds):phase==='foam'?t-p.impactAt:0;
      return {id:p.id,position,yaw,phase,motionCue,animationProgress,phaseProgress,motionSeconds,speed:phase==='run'?this.config.runSpeed:0};
    });
  }
  step(dt:number):{actors:readonly CelebrationPose[];events:readonly CelebrationEvent[];active:boolean} {
    nonnegative(dt);
    if (this.sequence && !this.finished) {
      const sequence=this.sequence,before=this.time,after=Math.min(sequence.duration,this.time+dt);
      const events:CelebrationEvent[]=[];
      for(const plan of sequence.plans) {
        if (before<plan.jumpAt && after>=plan.jumpAt) events.push({type:'jump_start',eventId:sequence.eventId,playerId:plan.id,poolId:sequence.pool.id,position:{...plan.edge},at:plan.jumpAt});
        if (before<plan.impactAt && after>=plan.impactAt) events.push({type:'foam_impact',eventId:sequence.eventId,playerId:plan.id,poolId:sequence.pool.id,position:{...plan.landing},at:plan.impactAt});
      }
      events.sort((a,b)=>('at' in a?a.at:0)-('at' in b?b.at:0));
      this.pending.push(...events);this.time=after;
      if (after>=sequence.duration) {this.finished=true;this.pending.push({type:'celebration_finished',eventId:sequence.eventId,skipped:false,at:after});}
    }
    const events=this.pending;this.pending=[];
    return {actors:this.poses(),events,active:this.active};
  }
  skip():readonly CelebrationEvent[] {
    if (!this.sequence || this.finished) return [];
    this.finished=true;this.time=this.sequence.duration;
    // Skip is a UI transition, not fake splash/score/audio events.
    this.pending=[];return [{type:'celebration_finished',eventId:this.sequence.eventId,skipped:true,at:this.time}];
  }
  reset():void {this.sequence=undefined;this.pending=[];this.seen.clear();this.time=0;this.finished=false;}
}
