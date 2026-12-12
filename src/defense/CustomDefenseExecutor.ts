import type {Vec2} from '../contracts';
import type {FieldCoordinates,Observation,ObservablePlayer,Decision} from '../core/ai/coordinator';
import {OFFENSE_SLOTS, isRedZone, type DefensePlan, type DefenseSlot, type DefenseZone} from '../core/playbook';
import {DEF_SLOTS,mirrorDefense,normalizeDefense,type CustomDefensivePlay} from '../playbook/customDefenseTypes';
import {findZoneCell} from '../playbook/customPlayTypes';
import {compactCushion,compactDepth} from './RedZoneDefenseAI';

const clamp=(x:number,a:number,b:number)=>Math.max(a,Math.min(b,x));
const gap=(a:Vec2,b:Vec2)=>Math.hypot(a.x-b.x,a.z-b.z);
export function compileDefense(source:CustomDefensivePlay,mirror=false,goal=50,limit=40):DefensePlan {
  const play=normalizeDefense(mirror?mirrorDefense(source):source);
  const compact=isRedZone(goal)&&play.autoCompressInRedZone;
  const plan:DefensePlan={id:play.id,name:play.name,custom:play,mirrored:mirror,blitzers:[],deepShell:false,
    assignments:{} as DefensePlan['assignments'],starts:{} as DefensePlan['starts']};
  for(const p of play.defenders){
    const rush=p.role==='RUSHER', man=p.role==='MAN_COVERAGE';
    if(rush)plan.blitzers.push(p.slot);
    const cell=findZoneCell(play.zoneGridMode,p.targetZoneId);
    const area=p.zoneArea;
    let zone:DefenseZone|undefined;
    if(p.role==='ZONE_COVERAGE'||p.role==='ROBBER_SPY'){
      zone=area?{shape:'ellipse',a:[area.center.x-area.rx,area.center.y-area.ry],b:[area.center.x+area.rx,area.center.y+area.ry]}
        :cell?{shape:'rect',a:[cell.minX,cell.minY],b:[cell.maxX,cell.maxY]}
        :{shape:'rect',a:[-4,.5],b:[4,7]};
    }
    const deep=!!zone&&zone.a[1]>=9;
    if(zone){
      const k=compact?Math.min(1,limit/21.5):1;
      zone.a[1]=clamp(zone.a[1]*k,0,limit-.5);
      zone.b[1]=clamp(zone.b[1]*k,zone.a[1]+.5,limit);
    }
    const start=p.initialOffset;
    const depth=compact&&!rush?compactDepth(start.y,deep,goal,limit,play.id):Math.min(start.y,limit);
    plan.starts[p.slot]=[start.x,depth];
    if(p.route){
      const k=compact?Math.min(1,limit/21.5):1;
      p.route={...p.route,sampledPoints:p.route.sampledPoints.map(pt=>({x:pt.x,y:clamp(depth+(pt.y-start.y)*k,rush?-6.5:.35,limit)}))};
    }
    plan.assignments[p.slot]={mode:man||rush?'man':'zone',target:man&&p.manTargetSlot&&p.manTargetSlot!=='AUTO_NEAREST'?p.manTargetSlot:'QB',
      zone,deep,cushion:({PRESS:1.8,STANDARD:3,OFF:5})[p.cushion??'STANDARD'],leverage:'inside'};
  }
  return plan;
}

/** Bypass the first body in the running corridor, keeping one chosen side through contact. */
export function detour(start:Vec2,goal:Vec2,blockers:readonly ObservablePlayer[],side:number):Vec2 {
  const dx=goal.x-start.x,dz=goal.z-start.z,len=Math.hypot(dx,dz);
  if(len<.5)return goal;
  let nearest=Infinity,hit:Vec2|undefined;
  for(const b of blockers){
    const x=b.position.x-start.x,z=b.position.z-start.z;
    const along=(dx*x+dz*z)/len;
    if(along>.05&&along<Math.min(len,3.5,nearest)&&Math.abs(x*dz-z*dx)/len<.94){
      nearest=along;hit=b.position;
    }
  }
  return hit?{x:hit.x+side*1.28,z:hit.z+dz/len*.42}:goal;
}

/** Keeps per-down route progress and man assignments outside the serializable play. */
export class CustomDefenseExecutor {
  private snapTime=0;
  private marks=new Map<DefenseSlot,string>();
  private cursor=new Map<DefenseSlot,number>();
  snap(o:Observation){
    this.snapTime=o.now;this.cursor.clear();this.marks.clear();
    for(const p of o.plan.custom?.defenders??[]){
      if(p.role!=='MAN_COVERAGE'||(p.manTargetSlot&&p.manTargetSlot!=='AUTO_NEAREST'))continue;
      const start=o.defenders.find(d=>d.slot===DEF_SLOTS.indexOf(p.slot))!.position;
      const closest=o.receivers.reduce((a,b)=>gap(b.position,start)<gap(a.position,start)?b:a);
      this.marks.set(p.slot,closest.id);
    }
  }
  coverage(o:Observation,field:FieldCoordinates,def:ObservablePlayer,slot:DefenseSlot,goal:number,legal:boolean,prior:Map<string,Decision>){
    const custom=o.plan.custom;
    const cfg=custom?.defenders.find(d=>d.slot===slot);
    const compact=isRedZone(goal)&&custom?.autoCompressInRedZone!==false;
    const assignment=o.plan.assignments[slot];
    const [x,y]=o.plan.starts[slot];
    const rush=o.plan.blitzers.includes(slot);
    const out=(target:Vec2,state:Decision['state'],primary?:ObservablePlayer)=>({target,state,primary});
    if(rush&&(!legal||o.now-this.snapTime<(cfg?.delayedRushSec??0)))return out(field.world(x,y),'READ_RELEASE');
    const path=cfg?.route?.sampledPoints;
    const spy=cfg?.role==='ROBBER_SPY';
    let waypoint:Vec2|undefined;
    if(path?.length&&(rush||spy)){
      let i=this.cursor.get(slot)??0;
      // Ping-pong patrol. Rush paths end at the live QB, never at a stale endpoint.
      const last=path.length-1;
      for(let n=0;n<path.length;n++){
        if(!spy&&i>last)break;
        const pt=path[spy&&i>last?2*last-i:i];
        waypoint=field.world(pt.x,pt.y);
        // A drawn corner can be occupied by the centre. Advance once within
        // detour distance rather than circling the blocked point indefinitely.
        const blocked=rush&&o.receivers.some(r=>gap(r.position,waypoint!)<.85);
        if(gap(def.position,waypoint)>(blocked?1.55:.96))break;
        waypoint=undefined;i=spy&&i>=2*last?1:i+1;
        if(!last){i=0;break}
      }
      this.cursor.set(slot,i);
    }
    if(rush){
      const qb=o.qb;
      const destination=waypoint??{x:qb.position.x+qb.velocity.x*.18,z:qb.position.z+qb.velocity.z*.18};
      const side=Math.abs(def.position.x)>o.halfWidth-1.8?-Math.sign(def.position.x):Math.sign(x|| (slot==='CB1'?-1:1))*field.lateralSign;
      return out(detour(def.position,destination,o.receivers.filter(r=>r.id!==qb.id),side),'RUSH_QB');
    }
    if(assignment.mode==='man'){
      const mark=o.receivers.find(r=>this.marks.get(slot)===r.id||OFFENSE_SLOTS[r.slot]===assignment.target);
      if(!mark)return out(field.world(x,y),'READ_RELEASE');
      const pos=field.local(mark.position);
      const pad=compact?compactCushion(o.plan,slot):(assignment.cushion??3);
      const leverage=assignment.leverage==='outside'?-.44:.48;
      return out(field.world(pos.x-Math.sign(pos.x)*leverage+mark.velocity.x*.09*field.lateralSign,
        Math.max(.6,pos.d+pad)),'MAN_TRACK',mark);
    }
    const z=assignment.zone!;
    const cx=(z.a[0]+z.b[0])/2,cy=(z.a[1]+z.b[1])/2;
    const qb=field.local(o.qb.position);
    const yaw=o.qb.yaw??0;
    const read=qb.x+Math.sin(yaw)*field.lateralSign*3.5;
    let threat:ObservablePlayer|undefined, best=-Infinity;
    for(const r of o.receivers){
      const q=field.local(r.position);
      const inside=z.shape==='ellipse'?Math.hypot((q.x-cx)/(cx-z.a[0]),(q.d-cy)/(cy-z.a[1]))<=1:
        q.x>=z.a[0]&&q.x<=z.b[0]&&q.d>=z.a[1]&&q.d<=z.b[1];
      const over=assignment.deep&&Math.abs(q.x-cx)<=z.b[0]-cx+.5&&q.d>=z.a[1]-4;
      if(!inside&&!over)continue;
      const score=q.d-(spy?Math.abs(q.x-read)*.85:0);
      if(score>best){best=score;threat=r}
    }
    if(spy&&waypoint&&!threat&&!o.exchanged)return out(waypoint,'ZONE_DROP');
    const mark=threat&&field.local(threat.position);
    const pad=compact?compactCushion(o.plan,slot):assignment.deep?4:1.8;
    let tx=mark?.x??(spy?clamp(read,z.a[0],z.b[0]):cx);
    // Respect the chosen cell even if its centre is far from the initial stance.
    let depth=mark?mark.d+pad:custom?cy:Math.max(y,cy);
    if(assignment.deep)depth=Math.max(depth,compact?goal+2:custom?cy:y);
    if(spy&&o.exchanged&&o.holder)return out(o.holder.position,'PURSUE_BALL_CARRIER',o.holder);
    for(const other of prior.values()){
      const q=field.local(other.target);
      if(Math.abs(depth-q.d)<1.6&&Math.abs(tx-q.x)<1.5)tx+=tx>=q.x?1.25:-1.25;
    }
    return out(field.world(clamp(tx,z.a[0],z.b[0]),depth),assignment.deep?'DEEP_PROTECTION':mark?'ZONE_MATCH':'ZONE_DROP',threat);
  }
}
