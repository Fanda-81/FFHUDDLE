/** Input: confirmed possession exchanges, signed attack direction, LOS and proposed QB position.
 * Output: immutable per-down rule state and clamped movement with reason.
 * reset via createQbState at snap; recordExchange ONLY on completed legal transfer, never pitch release.
 * Example: constrainQbRun(state, {playerId,hasBall:true,position,leadingExtent:0.2}, los, -1).
 * Other-player sole possession + return unlocks QB; separate forward-pass crossing lock persists.
 */
import { finite, nonnegative, unitRandom, type Vec2 } from './types';
export interface QbState { readonly qbId: string; readonly legalExchange: boolean; readonly otherPossessed: boolean; readonly crossedLos: boolean; readonly defenderTouchedFlight: boolean }
export const createQbState = (qbId: string): QbState => ({ qbId,legalExchange:false,otherPossessed:false,crossedLos:false,defenderTouchedFlight:false });
export function recordExchange(state: QbState, e: { fromId: string; toId: string; legal: boolean; kind: 'handoff' | 'pitch' }): QbState {
  if (!e.legal || !e.fromId || !e.toId || e.fromId === e.toId) return state;
  const otherPossessed = state.otherPossessed || (e.fromId === state.qbId && e.toId !== state.qbId);
  return {...state,otherPossessed,legalExchange:state.legalExchange || otherPossessed};
}
export function recordDefenderTouch(state: QbState): QbState { return {...state,defenderTouchedFlight:true}; }
export function observeBallCrossing(state: QbState, ballZ: number, los: number, direction: 1 | -1): QbState {
  finite(ballZ,los); return {...state,crossedLos:state.crossedLos || (ballZ-los)*direction > 0};
}
export const canForwardPass = (state: QbState): boolean => !state.crossedLos;
export function constrainQbRun(state: QbState, input: { playerId: string; hasBall: boolean; position: Vec2; leadingExtent?: number }, los: number, direction: 1 | -1) {
  finite(input.position.x,input.position.z,los);
  const extent = nonnegative(input.leadingExtent ?? 0);
  const blocked = input.playerId === state.qbId && input.hasBall && !state.legalExchange && !state.defenderTouchedFlight && (input.position.z-los)*direction + extent > 0;
  return { position: { ...input.position, z: blocked ? los-direction*extent : input.position.z }, blocked, reason: blocked ? 'qb_run_before_exchange' as const : undefined };
}
export interface PassTuning { releaseSeconds: number; baseScatter: number; scatterPerUnit: number; runningScatter: number; maxScatter: number }
export const DEFAULT_PASS_TUNING: Readonly<PassTuning> = Object.freeze({ releaseSeconds:0.22,baseScatter:0.08,scatterPerUnit:0.018,runningScatter:0.35,maxScatter:1.4 });
export function planPass(origin: Vec2, target: Vec2, runningRatio: number, rand: () => number, tuning: PassTuning = DEFAULT_PASS_TUNING) {
  finite(origin.x,origin.z,target.x,target.z,runningRatio);
  Object.values(tuning).forEach(nonnegative);
  const radius = Math.min(tuning.maxScatter,tuning.baseScatter + Math.hypot(target.x-origin.x,target.z-origin.z)*tuning.scatterPerUnit + Math.max(0,Math.min(1,runningRatio))*tuning.runningScatter);
  const angle = unitRandom(rand)*Math.PI*2, distance = Math.sqrt(unitRandom(rand))*radius;
  return { releaseSeconds:tuning.releaseSeconds, target:{x:target.x+Math.cos(angle)*distance,z:target.z+Math.sin(angle)*distance}, scatterRadius:radius };
}
