/** Deterministic endless exhibition lifecycle; no renderer or storage dependencies.
 * nextRound() picks a distinct opponent kit and increments round. User-selected kits stay fixed.
 */
export interface AutoMatchOptions{mode:'off'|'single'|'loop';homeKit:number;awayKit:number;rotateHome:boolean;rotateAway:boolean;halfSeconds:number;}
export class AutoMatchSeries{
 options:AutoMatchOptions={mode:'off',homeKit:0,awayKit:1,rotateHome:false,rotateAway:true,halfSeconds:90};
 round=0;
 configure(options:AutoMatchOptions){this.options={...options,halfSeconds:Math.max(5,Math.min(90,options.halfSeconds))};}
 nextRound(kitCount:number){
 if(kitCount<2)throw new RangeError('Two kits required');
 this.round++;
 const home=this.options.rotateHome?(this.options.homeKit+this.round-1)%kitCount:this.options.homeKit%kitCount;
 let away=this.options.rotateAway?(this.options.awayKit+this.round-1)%kitCount:this.options.awayKit%kitCount;
 if(away===home)away=(away+1)%kitCount;
 return {round:this.round,homeKit:home,awayKit:away,halfSeconds:this.options.halfSeconds};
 }
}
