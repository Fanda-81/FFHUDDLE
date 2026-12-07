/**
 * Input: world-space DTOs (X/Z ground, +Y up), normalized-or-normalizable XYZW quaternions.
 * Output: validated snapshots and continuous pose interpolation; discrete flags/ownership/clip changes step at B.
 * Example: interpolateReplayFrames(a,b,0.5). Set segmentId at snap/reset/teleport to prevent false travel.
 * Euler adapter: quaternionFromEuler(x,y,z) uses intrinsic XYZ; quaternionFromYaw uses existing +Y yaw.
 */
import { finite, nonnegative, type Vec3 } from './types';
export interface ReplayQuaternion { x:number;y:number;z:number;w:number }
export interface ReplayActor {
  id:string;position:Vec3;rotation:ReplayQuaternion;motion:string;animationTime:number;
  actionSerial:number;leftFlag:boolean;rightFlag:boolean;
  flagChains?:{left:readonly Vec3[];right:readonly Vec3[]};
}
export interface ReplaySnapshot {
  players:readonly ReplayActor[];
  ball:{position:Vec3;rotation:ReplayQuaternion;ownerId?:string};
  segmentId:string;
}
export interface ReplaySample extends ReplaySnapshot { time:number }
export type HighlightReason='touchdown'|'long_catch'|'key_flag'|'custom';
export interface ReplayClip {
  schemaVersion:1;sampleHz:number;eventId:string;reason:HighlightReason;
  startTime:number;endTime:number;frames:readonly ReplaySample[];
}
export function normalizeReplayQuaternion(q:ReplayQuaternion):ReplayQuaternion {
  finite(q.x,q.y,q.z,q.w);
  const scale=Math.max(Math.abs(q.x),Math.abs(q.y),Math.abs(q.z),Math.abs(q.w));
  if (scale===0) throw new RangeError('Zero quaternion');
  const x=q.x/scale,y=q.y/scale,z=q.z/scale,w=q.w/scale,len=Math.hypot(x,y,z,w);
  return {x:x/len,y:y/len,z:z/len,w:w/len};
}
export function quaternionFromEuler(x:number,y:number,z:number):ReplayQuaternion {
  finite(x,y,z);
  const cx=Math.cos(x/2),sx=Math.sin(x/2),cy=Math.cos(y/2),sy=Math.sin(y/2),cz=Math.cos(z/2),sz=Math.sin(z/2);
  return normalizeReplayQuaternion({x:sx*cy*cz+cx*sy*sz,y:cx*sy*cz-sx*cy*sz,z:cx*cy*sz+sx*sy*cz,w:cx*cy*cz-sx*sy*sz});
}
export const quaternionFromYaw=(yaw:number):ReplayQuaternion=>quaternionFromEuler(0,yaw,0);
export function replayLerp(a:number,b:number,t:number):number { return a*(1-t)+b*t; }
export function replayLerpPosition(a:Vec3,b:Vec3,t:number):Vec3 {
  return {x:replayLerp(a.x,b.x,t),y:replayLerp(a.y,b.y,t),z:replayLerp(a.z,b.z,t)};
}
export function replaySlerp(a:ReplayQuaternion,b:ReplayQuaternion,t:number):ReplayQuaternion {
  finite(t);t=Math.max(0,Math.min(1,t));
  a=normalizeReplayQuaternion(a);b=normalizeReplayQuaternion(b);
  let dot=a.x*b.x+a.y*b.y+a.z*b.z+a.w*b.w;
  if (dot<0) { b={x:-b.x,y:-b.y,z:-b.z,w:-b.w};dot=-dot; }
  if (dot>0.9995) return normalizeReplayQuaternion({x:replayLerp(a.x,b.x,t),y:replayLerp(a.y,b.y,t),z:replayLerp(a.z,b.z,t),w:replayLerp(a.w,b.w,t)});
  const theta=Math.acos(Math.max(-1,Math.min(1,dot))),sin=Math.sin(theta),wa=Math.sin((1-t)*theta)/sin,wb=Math.sin(t*theta)/sin;
  return normalizeReplayQuaternion({x:a.x*wa+b.x*wb,y:a.y*wa+b.y*wb,z:a.z*wa+b.z*wb,w:a.w*wa+b.w*wb});
}
function copyPosition(p:Vec3):Vec3 { finite(p.x,p.y,p.z);return {x:p.x,y:p.y,z:p.z}; }
function copyFlagChains(chains:NonNullable<ReplayActor['flagChains']>):NonNullable<ReplayActor['flagChains']> {
  if (chains.left.length!==4 || chains.right.length!==4) throw new Error('Flag chains require four world nodes per side');
  return {left:chains.left.map(copyPosition),right:chains.right.map(copyPosition)};
}
export function copyReplaySnapshot(frame:ReplaySnapshot,maxPlayers=64):ReplaySnapshot {
  if (typeof frame.segmentId!=='string' || !Array.isArray(frame.players) || frame.players.length>maxPlayers) throw new Error('Invalid replay segment/actor budget');
  const ids=new Set<string>();
  const players=frame.players.map(p=>{
    if (!p.id || ids.has(p.id) || !p.motion || !Number.isSafeInteger(p.actionSerial) || p.actionSerial<0 ||
        typeof p.leftFlag!=='boolean' || typeof p.rightFlag!=='boolean') throw new Error('Invalid replay actor');
    ids.add(p.id);nonnegative(p.animationTime);
    return {id:p.id,position:copyPosition(p.position),rotation:normalizeReplayQuaternion(p.rotation),motion:p.motion,
      animationTime:p.animationTime,actionSerial:p.actionSerial,leftFlag:p.leftFlag,rightFlag:p.rightFlag,
      ...(p.flagChains ? {flagChains:copyFlagChains(p.flagChains)} : {})};
  });
  if (frame.ball.ownerId!==undefined && !ids.has(frame.ball.ownerId)) throw new Error('Ball owner is not on field');
  return {segmentId:frame.segmentId,players,ball:{position:copyPosition(frame.ball.position),rotation:normalizeReplayQuaternion(frame.ball.rotation),
    ...(frame.ball.ownerId!==undefined ? {ownerId:frame.ball.ownerId} : {})}};
}
export function copyReplaySample(frame:ReplaySample,maxPlayers=64):ReplaySample {
  nonnegative(frame.time);return {...copyReplaySnapshot(frame,maxPlayers),time:frame.time};
}
export function interpolateReplayFrames(a:ReplaySample,b:ReplaySample,t:number):ReplaySample {
  finite(t);t=Math.max(0,Math.min(1,t));
  if (b.time<a.time) throw new RangeError('Replay frames must be chronological');
  if (t===1) return copyReplaySample(b);
  const result=copyReplaySample(a);
  result.time=replayLerp(a.time,b.time,t);
  if (a.segmentId!==b.segmentId) return result;
  const next=new Map(b.players.map(p=>[p.id,p]));
  result.players=result.players.map(p=>{
    const q=next.get(p.id);if (!q) return p;
    const sameAnimation=p.motion===q.motion && p.actionSerial===q.actionSerial && q.animationTime>=p.animationTime;
    return {...p,position:replayLerpPosition(p.position,q.position,t),rotation:replaySlerp(p.rotation,q.rotation,t),
      animationTime:sameAnimation ? replayLerp(p.animationTime,q.animationTime,t) : p.animationTime,
      ...(p.flagChains && q.flagChains ? {flagChains:{left:p.flagChains.left.map((node,i)=>replayLerpPosition(node,q.flagChains!.left[i],t)),right:p.flagChains.right.map((node,i)=>replayLerpPosition(node,q.flagChains!.right[i],t))}} : {})};
  });
  result.ball={...result.ball,position:replayLerpPosition(a.ball.position,b.ball.position,t),rotation:replaySlerp(a.ball.rotation,b.ball.rotation,t)};
  return result;
}
/** Independent deeply frozen export; recorder/player never retain caller-owned mutable state. */
export function freezeReplayClip(clip:ReplayClip):ReplayClip {
  const frames=clip.frames.map(frame=>{
    const result=copyReplaySample(frame);
    for (const p of result.players) {
      Object.freeze(p.position);Object.freeze(p.rotation);
      if (p.flagChains) {
        for (const side of [p.flagChains.left,p.flagChains.right]) {side.forEach(Object.freeze);Object.freeze(side);}
        Object.freeze(p.flagChains);
      }
      Object.freeze(p);
    }
    Object.freeze(result.players);Object.freeze(result.ball.position);Object.freeze(result.ball.rotation);Object.freeze(result.ball);
    return Object.freeze(result);
  });
  return Object.freeze({...clip,frames:Object.freeze(frames)});
}
