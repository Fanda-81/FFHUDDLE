import type {DefensePlan, DefenseSlot} from '../core/playbook';

export const RED_ZONE = {reaction:.7, lateral:1.15, margin:.8, quickReach:.105} as const;
export function redZoneChoices(yards:number) {
  return yards<=5?['D11','D09']:['D09','D10'];
}
export function compactDepth(depth:number,deep:boolean,goal:number,limit:number,planId:string){
  if(deep) return Math.min(limit,Math.max(goal+1.8,Math.min(goal+4,depth)));
  if(planId==='D11')return Math.min(1.8,Math.max(1,depth));
  if(planId==='D10')return Math.min(3,Math.max(2,depth));
  return Math.min(2.2,Math.max(1.5,depth));
}
export function compactCushion(plan:DefensePlan,slot:DefenseSlot){
  const c=plan.assignments[slot].cushion??1.85;
  return plan.id==='D11'?Math.min(1.8,Math.max(1,c)):plan.id==='D10'?2.4:Math.min(2.2,Math.max(1.5,c));
}
