export const SIM_TICK_RATE=20;
export const FIXED_DT=1/SIM_TICK_RATE;
/** Preserve existing contact/animation windows within a network tick. */
export const RULE_SUBSTEPS=3;
export class FixedStepClock {
 accumulator=0;
 advance(dt:number,step:()=>void):number {if(!Number.isFinite(dt)||dt<0)throw new RangeError('delta');this.accumulator+=Math.min(dt,.25);while(this.accumulator+1e-10>=FIXED_DT){step();this.accumulator=Math.max(0,this.accumulator-FIXED_DT);}return this.accumulator/FIXED_DT;}
 reset(){this.accumulator=0;}
}
