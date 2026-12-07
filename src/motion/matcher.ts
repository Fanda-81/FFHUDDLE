import type { MotionKind } from '../contracts';
export interface PoseSample { clip: MotionKind; time: number; speed: number; turn: number; feet: number[]; footVelocity: number[]; trajectory: number[] }
export interface MotionQuery { speed: number; turn: number; feet: number[]; footVelocity: number[]; trajectory: number[] }
const distance=(a:readonly number[],b:readonly number[])=>a.reduce((s,v,i)=>s+(v-(b[i]??0))**2,0);
/** Exhaustive search is intentional for this small database. Replace indexing without touching simulation. */
export function matchPose(samples: readonly PoseSample[], query: MotionQuery, current?: MotionKind): PoseSample {
  let best=samples[0],cost=Infinity;
  for(const s of samples){
    if(!['idle','jog','run'].includes(s.clip))continue;
    const score=(s.speed-query.speed)**2*2.5+(s.turn-query.turn)**2*.15+distance(s.feet,query.feet)*.9+distance(s.footVelocity,query.footVelocity)*.025+distance(s.trajectory,query.trajectory)*.6+(current && s.clip!==current ? 0.45 : 0);
    if(score<cost){best=s;cost=score;}
  }
  if(!best)throw new Error('Empty pose database');return best;
}
