/**
 * Godot-aligned receiving rules. Input: world-space ball/receiver context and available ClipSpec map.
 * Output: geometry-selected existing motion, authored contact clock and strict receiving envelope.
 * Example: selectReception({height:2.34,lateral:0,edgeDistance:4},specs).
 * One shared action set for ALL genders; gender never chooses a different clip/take/event.
 * Catch geometry and presentation are independent. A variant never changes reach or outcome odds.
 */
import type {ClipSpec,MotionKind,Vec2} from '../contracts';
import {finite,unitRandom} from './types';
export const CATCH_HEIGHTS={chest:1.22,low:0.62,high:2.34} as const;
export function rollCatchHeight(high:boolean,rand:()=>number):number {
  const roll=unitRandom(rand);
  return high ? roll<0.58?CATCH_HEIGHTS.high:roll<0.88?CATCH_HEIGHTS.chest:CATCH_HEIGHTS.low
    : roll<0.58?CATCH_HEIGHTS.chest:CATCH_HEIGHTS.low;
}
export interface ReceptionContext {height:number;lateral:number;edgeDistance:number;anatomicalRightSign?:1|-1}
export interface ReceptionPlan {kind:MotionKind;contactSeconds:number;estimated:boolean;requestedClip?:string}
export function receptionContact(spec:ClipSpec):{seconds:number;estimated:boolean} {
  if (!Number.isFinite(spec.length)||spec.length<=0) throw new RangeError('Invalid reception clip');
  const known=Number.isFinite(spec.event_seconds) && spec.event_seconds!>=0;
  return {seconds:Math.max(0,Math.min(spec.length-0.02,known?spec.event_seconds!:spec.length*0.55)),estimated:!known||spec.event_estimated===true};
}
export function selectReception(context:ReceptionContext,specs:ReadonlyMap<MotionKind,ClipSpec>):ReceptionPlan {
  finite(context.height,context.lateral,context.edgeDistance);
  const desired:MotionKind=context.height<=0.86?'low_catch':context.height>=1.65?'jump_catch':Math.abs(context.lateral)>0.6?'one_hand':'catch';
  const kind=specs.has(desired)?desired:specs.has('catch')?'catch':undefined;
  if (!kind) throw new Error('No usable receiving clip');
  const contact=receptionContact(specs.get(kind)!);
  return {kind,contactSeconds:contact.seconds,estimated:contact.estimated,
    ...(context.edgeDistance<0.85?{requestedClip:context.anatomicalRightSign===undefined?'sideline_catch':context.lateral*context.anatomicalRightSign<0?'sideline_catch_left':'sideline_catch_right'}:{})};
}

export function selectReceptionMotion(
  category: MotionKind,
  context: ReceptionContext & { speed: number; turn: number; stars: 1 | 2 | 3; variation: number },
  specs: ReadonlyMap<MotionKind, ClipSpec>,
): MotionKind {
  const { lateral, edgeDistance, speed, turn, stars, variation } = context;
  const offset = Math.abs(lateral);
  const left = lateral < 0;
  let clip: MotionKind = category;
  if (category === 'jump_catch') {
    if (offset > 0.55 && stars > 1 && variation < (stars === 3 ? 0.32 : 0.13)) {
      clip = left ? 'catch_one_left' : 'one_hand';
    } else if (edgeDistance < 1.2 && offset > 0.25) {
      clip = left ? 'catch_sideline_left' : 'catch_sideline_right';
    } else if (offset < 0.48 && variation > 0.65) {
      clip = 'catch_jump_open';
    } else if (variation > 0.35) {
      clip = 'catch_jump_alt';
    }
  } else if (category === 'low_catch') {
    if (offset >= 0.55 && speed > 1.4) clip = left ? 'catch_dive_left' : 'catch_dive_right';
    else if (variation > 0.5) clip = 'catch_low_alt';
  } else if (category === 'one_hand' && left) {
    clip = 'catch_one_left';
  } else if (category === 'catch') {
    if (speed > 2.4 && Math.abs(turn) > 0.55 && offset > 0.22) {
      clip = left ? 'catch_cut_left' : 'catch_cut_right';
    } else if (speed > 1.4 && variation > 0.68) {
      clip = 'catch_turn';
    }
  }
  return specs.has(clip) ? clip : category;
}

export function receptionGrip(kind?: MotionKind): 'left' | 'one' | 'two' | 'normal' {
  if (kind === 'catch_one_left') return 'left';
  if (kind === 'one_hand') return 'one';
  if (kind === 'jump_catch' || kind?.startsWith('catch_jump') || kind?.startsWith('catch_dive')
    || kind?.startsWith('catch_sideline')) return 'two';
  return 'normal';
}
/** Body-local +X projection, not world X or an assumed anatomical Left/Right sign. */
export function receivingLateral(receiver:Vec2,yaw:number,ball:Vec2):number {
  finite(receiver.x,receiver.z,ball.x,ball.z,yaw);
  return (ball.x-receiver.x)*Math.cos(yaw)-(ball.z-receiver.z)*Math.sin(yaw);
}
export function canReceiveBall(input:{
  player:Vec2;ball:{x:number;y:number;z:number};kind:MotionKind;available:boolean;
  halfWidth:number;halfLength:number;
}):boolean {
  const {player,ball,kind}=input;
  finite(player.x,player.z,ball.x,ball.y,ball.z,input.halfWidth,input.halfLength);
  if (!input.available || input.halfWidth<=0 || input.halfLength<=0) return false;
  if (Math.abs(player.x)>input.halfWidth || Math.abs(player.z)>input.halfLength ||
      Math.abs(ball.x)>input.halfWidth || Math.abs(ball.z)>input.halfLength) return false;
  const high=kind==='jump_catch',low=kind==='low_catch';
  const radius=kind==='one_hand'?1.35:high?1.25:1.15;
  const minY=low?0.05:high?1.3:0.55,maxY=low?1.05:high?2.65:1.85;
  return ball.y>=minY && ball.y<=maxY && Math.hypot(player.x-ball.x,player.z-ball.z)<=radius;
}
export function prepareReceptionClock(plan:ReceptionPlan,remaining:number):{rate:number;elapsed:number} {
  finite(remaining,plan.contactSeconds);
  if (plan.contactSeconds<0) throw new RangeError('Negative contact time');
  const rate=Math.max(0.75,Math.min(3,plan.contactSeconds/Math.max(0.05,remaining)));
  return {rate,elapsed:Math.max(0,plan.contactSeconds-Math.max(0,remaining)*rate)};
}
