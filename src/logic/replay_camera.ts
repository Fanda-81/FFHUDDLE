/**
 * In: interpolated world positions + attack direction; optional players, carrier yaw and cinematic focus.
 * Out: CameraPose(position,lookAt,fov), no camera/renderer objects.
 * Example: const c=new ReplayCameraController(); c.update(1/60,input); c.switchView('cinematic'); c.update(1/60,input);
 * broadcast = wide elevated sideline; cinematic = low trailing/goal-area close-up.
 * Switching blends from CURRENT pose, including interruption; dt=0 causes no cut. Seek -> reset(input).
 */
import { finite, nonnegative, type Vec3 } from './types';
import { replayLerp, replayLerpPosition } from './replay_types';
export type ReplayView='broadcast'|'cinematic';
export interface ReplayCameraInput {
  ball:Vec3;carrier?:Vec3;carrierYaw?:number;players?:readonly Vec3[];
  attackDirection:1|-1;goalZ?:number;focusOverride?:Vec3;
}
export interface CameraPose {position:Vec3;lookAt:Vec3;fov:number}
export interface ReplayCameraOptions {sideline?:1|-1;halfWidth?:number;transitionSeconds?:number;followResponse?:number}
function point(p:Vec3):void {finite(p.x,p.y,p.z);}
function validate(input:ReplayCameraInput):void {
  point(input.ball);if (input.carrier) point(input.carrier);if (input.focusOverride) point(input.focusOverride);
  input.players?.forEach(point);
  if (input.carrierYaw!==undefined) finite(input.carrierYaw);
  if (input.goalZ!==undefined) finite(input.goalZ);
  if (input.attackDirection!==1 && input.attackDirection!==-1) throw new RangeError('Invalid attack direction');
}
function checked(pose:CameraPose):CameraPose {
  point(pose.position);point(pose.lookAt);finite(pose.fov);
  if (Math.hypot(pose.position.x-pose.lookAt.x,pose.position.y-pose.lookAt.y,pose.position.z-pose.lookAt.z)<0.001) throw new RangeError('Degenerate camera');
  return pose;
}
function clone(pose:CameraPose):CameraPose {return {position:{...pose.position},lookAt:{...pose.lookAt},fov:pose.fov};}
function blend(a:CameraPose,b:CameraPose,t:number):CameraPose {
  const result={position:replayLerpPosition(a.position,b.position,t),lookAt:replayLerpPosition(a.lookAt,b.lookAt,t),fov:replayLerp(a.fov,b.fov,t)};
  // Both views stay above their target. Preserve this invariant even during a cross-field transition.
  result.position.y=Math.max(result.position.y,result.lookAt.y+0.5);
  return checked(result);
}
export function broadcastReplayCamera(input:ReplayCameraInput,side:1|-1=1,halfWidth=13.35):CameraPose {
  validate(input);nonnegative(halfWidth);
  if (side!==1 && side!==-1) throw new RangeError('Invalid sideline');
  const points=[input.ball,...(input.carrier?[input.carrier]:[]),...(input.players??[])];
  const minZ=Math.min(...points.map(p=>p.z)),maxZ=Math.max(...points.map(p=>p.z));
  const minX=Math.min(...points.map(p=>p.x)),maxX=Math.max(...points.map(p=>p.x));
  const target={x:minX/2+maxX/2,y:Math.max(0,input.ball.y*0.25)+0.8,z:minZ/2+maxZ/2};
  const spread=Math.max(maxZ-minZ,maxX-minX);
  return checked({position:{x:target.x+side*(halfWidth+10+spread*0.2),y:target.y+17+spread*0.25,z:target.z-input.attackDirection*7},
    lookAt:target,fov:58});
}
export function cinematicReplayCamera(input:ReplayCameraInput):CameraPose {
  validate(input);
  const focus=input.focusOverride??input.carrier??input.ball;
  const yaw=input.carrierYaw??(input.attackDirection===1?0:Math.PI),fx=Math.sin(yaw),fz=Math.cos(yaw);
  const goalNear=input.goalZ!==undefined && Math.abs(input.goalZ-focus.z)<6;
  const target={x:focus.x,y:focus.y+0.75,z:goalNear ? replayLerp(focus.z,input.goalZ!,0.12) : focus.z};
  return checked({position:{x:focus.x-fx*4.2+fz*2,y:target.y+1.4,z:focus.z-fz*4.2-fx*2},lookAt:target,fov:42});
}
export class ReplayCameraController {
  private view:ReplayView='broadcast';
  private current?:CameraPose;
  private from?:CameraPose;
  private elapsed=0;
  private readonly side:1|-1;
  private readonly width:number;
  private readonly transition:number;
  private readonly follow:number;
  constructor(options:ReplayCameraOptions={}) {
    this.side=options.sideline??1;this.width=options.halfWidth??13.35;
    this.transition=options.transitionSeconds??0.65;this.follow=options.followResponse??8;
    nonnegative(this.width);nonnegative(this.transition);nonnegative(this.follow);
    if ((this.side!==1 && this.side!==-1) || this.transition<=0 || this.follow<=0) throw new RangeError('Invalid camera options');
  }
  get selectedView():ReplayView {return this.view;}
  switchView(view:ReplayView):void {
    if (view!=='broadcast' && view!=='cinematic') throw new Error('Unknown replay view');
    if (view===this.view) return;
    this.view=view;this.from=this.current?clone(this.current):undefined;this.elapsed=0;
  }
  private target(input:ReplayCameraInput):CameraPose {
    return this.view==='broadcast'?broadcastReplayCamera(input,this.side,this.width):cinematicReplayCamera(input);
  }
  reset(input:ReplayCameraInput):CameraPose {this.current=this.target(input);this.from=undefined;this.elapsed=0;return clone(this.current);}
  update(dt:number,input:ReplayCameraInput):CameraPose {
    nonnegative(dt);const desired=this.target(input);
    if (!this.current) return this.reset(input);
    if (this.from) {
      this.elapsed=Math.min(this.transition,this.elapsed+dt);
      const t=this.elapsed/this.transition,smooth=t*t*(3-2*t);
      this.current=blend(this.from,desired,smooth);
      if (t===1) this.from=undefined;
    } else this.current=blend(this.current,desired,1-Math.exp(-this.follow*dt));
    return clone(this.current);
  }
}
