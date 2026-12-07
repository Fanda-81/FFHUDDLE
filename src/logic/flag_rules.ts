/** Input: defender/carrier waist origins in world units and anatomical flag anchors.
 * Output: one-side disappearance + immutable drop coordinate; dead_ball only after BOTH flags.
 * Game-specific two-flag rule, not an assertion of standard IFAF deflagging.
 * Example: pullFlag(state, { defender, carrier, config: DEFAULT_FLAG_CONFIG }).
 * Host updates authoritative anchors AFTER movement; no future prediction extends reach.
 */
import { finite, nonnegative, type Vec3 } from './types';
export type FlagSide = 'left' | 'right';
export interface FlagState { readonly playerId: string; readonly leftFlag: boolean; readonly rightFlag: boolean }
export interface FlagBody { id: string; team: string; position: Vec3; yaw: number }
export interface FlagCarrier extends FlagBody { anchors: Readonly<Record<FlagSide, Vec3>> }
export interface FlagConfig { reach: number; maxBodyDistance: number; maxVertical: number; halfAngle: number; dimension: '2d' | '3d' }
export const DEFAULT_FLAG_CONFIG: Readonly<FlagConfig> = Object.freeze({ reach: 0.85, maxBodyDistance: 1.15, maxVertical: 0.65, halfAngle: Math.PI / 2, dimension: '3d' });
export type FlagEvent =
  | { type: 'flag_pulled'; playerId: string; defenderId: string; side: FlagSide; dropPosition: Vec3 }
  | { type: 'dead_ball'; playerId: string; reason: 'both_flags_pulled' };
export const createFlagState = (playerId: string): FlagState => ({ playerId, leftFlag: true, rightFlag: true });
export function flagContact(defender: FlagBody, carrier: FlagCarrier, side: FlagSide, config: FlagConfig = DEFAULT_FLAG_CONFIG): boolean {
  const a = defender.position, b = carrier.position, target = carrier.anchors[side];
  finite(a.x,a.y,a.z,b.x,b.y,b.z,target.x,target.y,target.z,defender.yaw);
  nonnegative(config.reach); nonnegative(config.maxBodyDistance); nonnegative(config.maxVertical);
  finite(config.halfAngle);
  if (config.halfAngle < 0 || config.halfAngle > Math.PI) throw new RangeError('Invalid angle');
  if (defender.id === carrier.id || defender.team === carrier.team) return false;
  if (Math.hypot(b.x-a.x,b.z-a.z) > config.maxBodyDistance) return false;
  const dx = target.x-a.x, dy = target.y-a.y, dz = target.z-a.z, horizontal = Math.hypot(dx,dz);
  if (Math.abs(dy) > config.maxVertical) return false;
  if ((config.dimension === '3d' ? Math.hypot(dx,dy,dz) : horizontal) > config.reach) return false;
  return horizontal < 1e-9 || (dx*Math.sin(defender.yaw)+dz*Math.cos(defender.yaw))/horizontal >= Math.cos(config.halfAngle)-1e-12;
}
export function pullFlag(state: FlagState, input: { defender: FlagBody; carrier: FlagCarrier; config?: FlagConfig; side?: FlagSide }): { state: FlagState; events: readonly FlagEvent[] } {
  if (state.playerId !== input.carrier.id) throw new Error('Flag owner mismatch');
  const candidates = (input.side ? [input.side] : ['left','right'] as FlagSide[])
    .filter(side => state[side === 'left' ? 'leftFlag' : 'rightFlag'] && flagContact(input.defender,input.carrier,side,input.config))
    .sort((s,t) => {
      const d = (side: FlagSide) => { const p = input.carrier.anchors[side], q = input.defender.position; return Math.hypot(p.x-q.x,p.y-q.y,p.z-q.z); };
      return d(s)-d(t);
    });
  if (!candidates.length) return { state, events: [] };
  const side = candidates[0], next = { ...state, [side === 'left' ? 'leftFlag' : 'rightFlag']: false };
  const events: FlagEvent[] = [{ type: 'flag_pulled', playerId: state.playerId, defenderId: input.defender.id, side, dropPosition: {...input.carrier.anchors[side]} }];
  if (!next.leftFlag && !next.rightFlag) events.push({ type:'dead_ball',playerId:state.playerId,reason:'both_flags_pulled' });
  return { state: next, events };
}
