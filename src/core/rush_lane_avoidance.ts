import type {Vec2} from '../contracts';
export interface RushLane {id:string;from:Vec2;to:Vec2;active:boolean;hasMoved:boolean}
export class RushLaneAvoidance {
 readonly lanes:RushLane[]=[];
 snap(rushers:readonly {id:string;position:Vec2}[],target:Vec2){this.lanes.splice(0);for(const r of rushers)this.lanes.push({id:r.id,from:{...r.position},to:{...target},active:true,hasMoved:false});}
 target(position:Vec2,velocity:Vec2,target:Vec2,rushers:readonly {id:string;position:Vec2;velocity:Vec2}[],released:boolean):Vec2 {
 let output=target;
 for(const lane of this.lanes){if(released)lane.active=false;if(!lane.active)continue;const r=rushers.find(p=>p.id===lane.id);if(!r)continue;
  const dx=lane.to.x-lane.from.x,dz=lane.to.z-lane.from.z,length=Math.hypot(dx,dz);if(length<.01)continue;const speed=Math.hypot(r.velocity.x,r.velocity.z);
  if(speed>.4)lane.hasMoved=true;if(lane.hasMoved&&(speed<.2||(r.velocity.x*dx+r.velocity.z*dz)/(Math.max(.01,speed)*length)<.8)){lane.active=false;continue;}
  const t=Math.max(0,Math.min(1,((position.x-lane.from.x)*dx+(position.z-lane.from.z)*dz)/(length*length)));
  const x=lane.from.x+t*dx,z=lane.from.z+t*dz;const predicted={x:position.x+velocity.x*.25,z:position.z+velocity.z*.25};
  if(Math.hypot(predicted.x-x,predicted.z-z)>.8||Math.hypot(r.position.x-x,r.position.z-z)>Math.max(1,speed*.4))continue;
  const side=((position.x-x)*dz-(position.z-z)*dx)>=0?1:-1;output={x:position.x+side*dz/length*.8,z:position.z-side*dx/length*.8};
 }
 return output;
 }
}
