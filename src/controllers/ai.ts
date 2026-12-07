import type { PlayerIntent } from '../contracts';
import type { PlayerState } from '../core/simulation';
export function aiIntent(ai: PlayerState, target: PlayerState, time: number): PlayerIntent {
  const x=target.position.x-ai.position.x+Math.sin(time*.7)*1.1,z=target.position.z-ai.position.z+2.8;
  const d=Math.hypot(x,z);return {move:d>.8?{x:x/d,z:z/d}:{x:0,z:0},sprint:d>5};
}
