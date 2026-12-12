/**
 * Godot-aligned receiving rules. Input: world-space ball/receiver context and available ClipSpec map.
 * Output: geometry-selected existing motion, authored contact clock and strict receiving envelope.
 * Example: selectReception({height:2.34,lateral:0,edgeDistance:4},specs).
 * One shared action set for ALL genders; gender never chooses a different clip/take/event.
 * Catch geometry and presentation are independent. A variant never changes reach or outcome odds.
 */
import type {ClipSpec,MotionKind,Vec2} from '../contracts';
import {finite,unitRandom} from './types';

/** Exact 50% probability that a Lob pass triggers a high-point Jump Catch (`JUMP_CATCH`). */
export const JUMP_CATCH_LOB_PROBABILITY = 0.5;
/** Elevated intercept height range (meters) for high-point Jump Catch matching outstretched hands apex. */
export const JUMP_CATCH_HEIGHT_RANGE = { min: 2.10, default: 2.26, max: 2.38 } as const;
/** Pre-takeoff lead span (seconds before ball arrival) so hands meet the football at the apex. */
export const JUMP_CATCH_PRE_TAKEOFF_SECONDS = { min: 0.30, default: 0.35, max: 0.40 } as const;
/** Verified two-handed Jump Catch clip pool (zero banned clips). */
export const JUMP_CATCH_CLIPS: readonly MotionKind[] = ['jump_catch', 'catch_jump_alt', 'catch_jump_open'];

/**
 * Hard runtime blacklist for awkward / unwanted clips that must NEVER play anywhere in the game:
 * - Catch Spin / Turn (`catch_turn`, `catch_spin`, `spin_catch`)
 * - Tai Chi (`reveal_1` / `godot_reveal_m1` / `taichi` / `tai_chi` / `taiji`)
 */
export const BANNED_MOTION_CLIPS: ReadonlySet<string> = new Set([
  'catch_turn',
  'catch_spin',
  'spin_catch',
  'reveal_1',
  'godot_reveal_m1',
  'taichi',
  'tai_chi',
  'taiji',
]);

export function isBannedMotionClip(name: string | undefined | null): boolean {
  if (!name) return false;
  const lower = name.toLowerCase();
  return (
    BANNED_MOTION_CLIPS.has(name) ||
    BANNED_MOTION_CLIPS.has(lower) ||
    lower.includes('taichi') ||
    lower.includes('tai_chi') ||
    lower.includes('taiji') ||
    lower.includes('catch_turn') ||
    lower.includes('catch_spin') ||
    lower.includes('spin_catch')
  );
}

export function sanitizeMotionClip(name: MotionKind, fallback: MotionKind = 'idle'): MotionKind {
  if (!isBannedMotionClip(name)) return name;
  return isBannedMotionClip(fallback) ? 'idle' : fallback;
}

export const CATCH_HEIGHTS={chest:1.22,low:0.62,high:JUMP_CATCH_HEIGHT_RANGE.default} as const;
export function rollCatchHeight(high:boolean,rand:()=>number):number {
  const roll=unitRandom(rand);
  if (high) {
    // Strictly 50% high-point jump catch (2.10..2.38m) vs 50% standard chest-level lob catch
    return roll < JUMP_CATCH_LOB_PROBABILITY ? CATCH_HEIGHTS.high : CATCH_HEIGHTS.chest;
  }
  return roll<0.58?CATCH_HEIGHTS.chest:CATCH_HEIGHTS.low;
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
    } else {
      // Equal 1/3 probability across all 3 verified two-handed jump catch variants (zero banned clips)
      const pool: MotionKind[] = JUMP_CATCH_CLIPS.filter((k) => specs.has(k) && !isBannedMotionClip(k));
      if (pool.length) {
        const idx = Math.min(pool.length - 1, Math.floor(Math.max(0, Math.min(0.9999, variation)) * pool.length));
        clip = pool[idx];
      }
    }
  } else if (category === 'low_catch') {
    if (offset >= 0.55 && speed > 1.4) clip = left ? 'catch_dive_left' : 'catch_dive_right';
    else {
      // Equal 50/50 probability across both low catch variants
      const pool: MotionKind[] = (['low_catch', 'catch_low_alt'] as MotionKind[]).filter((k) => specs.has(k));
      if (pool.length) {
        const idx = Math.min(pool.length - 1, Math.floor(Math.max(0, Math.min(0.9999, variation)) * pool.length));
        clip = pool[idx];
      }
    }
  } else if (category === 'one_hand' && left) {
    clip = 'catch_one_left';
  } else if (category === 'catch') {
    if (speed > 2.4 && Math.abs(turn) > 0.55 && offset > 0.22) {
      clip = left ? 'catch_cut_left' : 'catch_cut_right';
    } else {
      // Equal 50/50 probability across clean forward/chest catch variants (`catch_turn` permanently removed!)
      const pool: MotionKind[] = (['catch', 'front_catch_mirror'] as MotionKind[]).filter(
        (k) => specs.has(k) && !isBannedMotionClip(k),
      );
      if (pool.length) {
        const idx = Math.min(pool.length - 1, Math.floor(Math.max(0, Math.min(0.9999, variation)) * pool.length));
        clip = pool[idx];
      }
    }
  }
  const resolved = specs.has(clip) ? clip : category;
  return sanitizeMotionClip(resolved, specs.has('front_catch') ? 'front_catch' : 'catch');
}

export function receptionGrip(kind?: MotionKind): 'left' | 'one' | 'two' | 'normal' {
  if (kind === 'catch_one_left') return 'left';
  if (kind === 'one_hand') return 'one';
  if (kind === 'jump_catch' || kind?.startsWith('catch_jump') || kind?.startsWith('catch_dive')
    || kind?.startsWith('catch_sideline') || kind?.startsWith('foam_pit_dive_')) return 'two';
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
