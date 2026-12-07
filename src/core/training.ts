import type { PlayerIntent,Skill } from '../contracts';
import { createPlayer,type PlayerState } from './simulation';
export type TrainingCount=2|10;
export function trainingPlayers(count:TrainingCount):PlayerState[]{
  if(count===2)return [createPlayer('you','home',-1,5),createPlayer('ai','away',2,1)];
  return Array.from({length:10},(_,i)=>{const p=createPlayer(i===0?'you':'ai-'+i,i<5?'home':'away',(i%5-2)*3,i<5?5+(i%2)*1.5:-6-(i%2)*1.5);if(i===0)p.position.x=-1;return p;});
}
/** Deterministic moving lanes for rendering load, not a substitute for match AI. */
export function stressIntent(p:PlayerState,index:number,tick:number,out:PlayerIntent):void{
  const time=tick/60,indexPhase=index*.63,goalX=Math.sin(time*.31+indexPhase)*7,goalZ=Math.cos(time*.24+indexPhase)*11;
  const x=goalX-p.position.x,z=goalZ-p.position.z,d=Math.hypot(x,z);out.move.x=d>.6?x/d:0;out.move.z=d>.6?z/d:0;out.sprint=index%3!==0;out.skill=undefined;
  if(tick>180&&(tick+index*37)%420===0){const skills:Skill[]=['cut_left','cut_right','juke'];out.skill=skills[index%3];}
}
