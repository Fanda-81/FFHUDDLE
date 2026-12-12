import { GODOT_EXTRA_GAMEPLAY_MOTIONS, GODOT_RECEPTION_MOTIONS } from '../../contracts/godot_motion';
import {MatchRules, type MatchPlayer} from './match_rules';
import type {PlayerIntent} from '../../contracts';
import {FIXED_DT,RULE_SUBSTEPS} from './fixed_step';
import {sanitizeInput,type InputCommand,type SlotControllerType} from './input';
import {MatchPhase,PROTOCOL_VERSION,type MatchStateSnapshot,type DownResetSnapshot} from '../net/protocol';
export {FIXED_DT,SIM_TICK_RATE} from './fixed_step';
/** Wire action IDs are stable v1 constants, never inferred from asset load order. */
export const ACTION_IDS=['idle','jog','run','backpedal','cut_left','cut_right','juke','hop_right','spin_left','spin_right','duck','pass','catch','one_hand','jump_catch','flag','dive','recover','snap','quick_pass','lob_pass','back_turn','low_catch','wr_stance','cb_stance','celebrate','reveal_1','reveal_2','reveal_3','reveal_4','qb_snap','qb_signal','qb_motion','qb_drop','pass_left','pass_right','lob_pass_2','rusher_ready','rusher_ready_mirror','rusher_accel','rusher_accel_mirror','rusher_block','rusher_block_mirror','rusher_transition','rusher_transition_mirror','rusher_stop_flag','rusher_stop_flag_mirror','stop_45_l','stop_45_l_mirror','turn_start_l','turn_start_l_mirror','lateral_run_l','lateral_run_l_mirror','snap_stance','snap_stance_mirror','receiver_start','receiver_start_mirror','juke_rl','juke_rl_mirror','front_catch','front_catch_mirror',...GODOT_RECEPTION_MOTIONS,...GODOT_EXTRA_GAMEPLAY_MOTIONS] as const;
export class MatchSimulation extends MatchRules {
 tick=0;
 private bindings=new Map<string,SlotControllerType>();
 private followLocal=true;
 private huddleRemaining=0;
 private calls=new Map<string,boolean>();
 private transitions:{phase:MatchPhase;snapshot:DownResetSnapshot;result:string}[]=[];
 drainTransitions(){return this.transitions.splice(0);}
 private queuedGestures:{gesture:import('../../controllers/stick_gestures').StickGesture;meta?:import('../../controllers/stick_gestures').GestureMeta}[]=[];
 private queuedPass?:{slot:number;target:number;charge:number};
 queueGesture(g:import('../../controllers/stick_gestures').StickGesture,meta?:import('../../controllers/stick_gestures').GestureMeta){if(this.queuedGestures.length<16)this.queuedGestures.push({gesture:g,meta});}
 queuePass(targetIndex:number,charge:number){this.queuedPass={slot:this.slotIndex(this.quarterback),target:this.slotIndex(targetIndex),charge};}
 get slots():readonly MatchPlayer[]{return [...this.players.slice(this.offenseBase,this.offenseBase+5),...this.players.slice(this.defenseBase,this.defenseBase+5)];}
 playerIndex(slot:number):number {if(!Number.isInteger(slot)||slot<0||slot>9)throw new RangeError('slot');return slot<5?this.offenseBase+slot:this.defenseBase+slot-5;}
 slotIndex(index:number):number {return index>=this.offenseBase&&index<this.offenseBase+5?index-this.offenseBase:5+index-this.defenseBase;}
 bindController(slot:number,type:SlotControllerType){this.followLocal=false;this.bindings.set(this.stablePlayerId(this.playerIndex(slot)),type);}
 useSinglePlayerControllers(){this.followLocal=true;this.bindings.clear();}
 private teamHumans = new Set<'home'|'away'>();
 bindTeamHuman(team:'home'|'away',enabled:boolean):void {
  this.networkSnap=true;
  this.networkPlayCalls??={};
  if(enabled)this.teamHumans.add(team);else this.teamHumans.delete(team);
 }
 humanSlot(team:'home'|'away'):number {
  if(team!==this.possession)return 5;
  return this.owner!==null&&this.players[this.owner].team===team?this.slotIndex(this.owner):this.slotIndex(this.quarterback);
 }
 controller(slot:number):SlotControllerType {const index=this.playerIndex(slot);if(this.networkSnap){const team=this.players[index].team;return this.teamHumans.has(team)&&slot===this.humanSlot(team)?'remote_human':'ai_bot';}return this.followLocal?(index===this.controlled&&!this.autoPlay&&!(this.localDefense&&this.defenseAutoPilot)?'local_human':'ai_bot'):(this.bindings.get(this.stablePlayerId(index))??'ai_bot');}
 beginHuddle(timeoutSeconds=15){if(this.phase!=='ready')throw new Error('not pre snap');this.huddleRemaining=Math.max(FIXED_DT,timeoutSeconds);this.calls.clear();}
 submitPlay(team:'home'|'away',playId:string,ready=true){if(this.networkPlayCalls){
  if(this.huddleRemaining<=0)return;
  this.networkPlayCalls[team===this.possession?'offense':'defense']=playId;
  this.lineup();
 }else if(team===this.possession)this.setOffensePlay(playId);else this.setDefensePlan(playId);this.calls.set(team,ready);if(this.calls.get('home')&&this.calls.get('away'))this.huddleRemaining=0;}
 get networkPhase():MatchPhase {return this.huddleRemaining>0?MatchPhase.HUDDLE_SELECT:this.phase==='ready'?MatchPhase.PRE_SNAP:this.phase==='dead'?MatchPhase.WHISTLE_DEAD:this.phase==='over'?MatchPhase.GAME_OVER:MatchPhase.LIVE_PLAY;}
 step(inputs:Record<number,InputCommand>):void;
 /** Legacy signature for retained integrations; new callers use step(commands). */
 step(dt:number,human:PlayerIntent):void;
 step(inputs:Record<number,InputCommand>|number,human?:PlayerIntent):void {
  if(typeof inputs==='number'){super.step(inputs,human!);return;}
  this.tick++;
  if(this.huddleRemaining>0){this.huddleRemaining=Math.max(0,this.huddleRemaining-FIXED_DT);return;}
  for(const item of this.queuedGestures.splice(0))this.gesture(item.gesture,item.meta);
  if(this.queuedPass){
   const queued=this.queuedPass;
   this.queuedPass=undefined;
   if(this.guidePass){
    if(this.playerIndex(queued.slot)===this.owner)
     this.requestPass(this.playerIndex(queued.target),false,queued.charge);
   }else{
    inputs={...inputs,[queued.slot]:{
     ...(inputs[queued.slot]??{moveX:0,moveY:0,sprint:false}),
     action:queued.charge>=.5?'pass_bullet':'pass_lob',
     targetSlot:queued.target,chargeRatio:queued.charge,
    }};
   }
  }
  const oldControlled=this.controlled, overrides=new Map<number,PlayerIntent>();
  for(const key of Object.keys(inputs).sort((a,b)=>+a-+b)){
   const slot=+key,index=this.playerIndex(slot);if(this.controller(slot)==='ai_bot')continue;
   const c=sanitizeInput(inputs[slot]);overrides.set(index,{move:{x:c.moveX,z:c.moveY},sprint:c.sprint,boost:c.boost});
   if(c.action==='snap'&&index===this.quarterback)this.snap();
   else if((c.action==='pass_lob'||c.action==='pass_bullet')&&index===this.owner&&c.targetSlot!==undefined)this.requestPass(this.playerIndex(c.targetSlot),false,c.chargeRatio??(c.action==='pass_bullet'?1:0));
   else if(c.action==='flag_pull'&&(c.targetSlot===undefined||this.playerIndex(c.targetSlot)===this.owner))this.requestFlagPull(index,c.moveX<-.3?'left':c.moveX>.3?'right':c.moveY<0?'down':'up');
   else if(c.action==='juke_left'||c.action==='juke_right'){this.controlled=index;this.gesture(c.action==='juke_left'?'left_right':'right_left');this.controlled=oldControlled;}
   else if(c.action==='dive'){const p=this.players[index];if(index!==this.owner)this.requestFlagPull(index,'up');else if(p.cooldown<=0&&!p.action&&p.recovery<=0)overrides.get(index)!.skill='dive';}
  }
  // Neutral movement keeps slot ownership and delegates locomotion to the AI.
  for(let slot=0;slot<10;slot++)if(this.controller(slot)!=='ai_bot'&&!overrides.has(this.playerIndex(slot)))overrides.set(this.playerIndex(slot),{move:{x:0,z:0},sprint:false});
  this.slotIntents=overrides;this.externalControllers=true;
  const fallback={move:{x:0,z:0},sprint:false};
  const localIntent = this.followLocal && !this.networkSnap && this.controller(this.slotIndex(this.controlled)) === 'local_human'
   ? overrides.get(this.controlled) : undefined;
  for(let i=0;i<RULE_SUBSTEPS;i++){
   const before=this.networkPhase;
   const beforeControl=this.controlled;
   super.step(FIXED_DT/RULE_SUBSTEPS,overrides.get(this.controlled)??fallback);
   if(localIntent && this.controlled!==beforeControl){
    overrides.delete(beforeControl);
    // Transfer direction on the same tick, without replaying one-shot actions or defensive boosts.
    overrides.set(this.controlled,{move:localIntent.move,sprint:localIntent.sprint});
   }
   if(this.networkPhase!==before&&[MatchPhase.PRE_SNAP,MatchPhase.WHISTLE_DEAD,MatchPhase.GAME_OVER].includes(this.networkPhase)){
    this.transitions.push({phase:this.networkPhase,snapshot:this.downResetSnapshot(),result:this.lastResult});
    if(this.transitions.length>32)this.transitions.shift();
   }
  }
  this.slotIntents=new Map();this.externalControllers=false;
 }
 snapshot():MatchStateSnapshot {
  const ownerSlot=this.owner===null?null:this.slotIndex(this.owner);
  return {tick:this.tick,phase:this.networkPhase,playClockMs:Math.round(this.playClock*1000),gameClockMs:Math.round(this.clock*1000),ball:{...this.ball,ownerSlot,flying:!!this.flight},players:this.slots.map((p,slot)=>({slot,id:this.stablePlayerId(this.playerIndex(slot)),x:p.position.x,z:p.position.z,vx:p.velocity.x,vz:p.velocity.z,yaw:p.yaw,action:Math.max(0,ACTION_IDS.indexOf((p.visual?.kind??p.motion) as typeof ACTION_IDS[number])),hasBall:slot===ownerSlot,leftFlag:slot!==ownerSlot||this.carrierFlags.leftFlag,rightFlag:slot!==ownerSlot||this.carrierFlags.rightFlag,sprint:p.speed>4,controller:this.controller(slot)}))};
 }
 downResetSnapshot():DownResetSnapshot {return {...this.snapshot(),version:PROTOCOL_VERSION,playSerial:this.playSerial,score:{...this.score},down:this.down,los:this.los,firstDown:this.firstDown,possession:this.possession,half:this.half,offensePlayId:this.activeOffensePlay.id,defensePlayId:this.activeDefensePlan.id};}
 /** Detached data in persistent team order for the existing renderer/replay adapter. */
 renderPlayers():MatchPlayer[]{return this.players.map(p=>({...p,position:{...p.position},velocity:{...p.velocity},action:p.action?{...p.action,origin:{...p.action.origin}}:undefined,visual:p.visual?{...p.visual}:undefined}));}
}

export {FIELD,STARS,DEF_SLOT_BY_INDEX} from './match_rules';
export type {MatchPlayer,HighlightEvent,HighlightEventType,LooseBallState} from './match_rules';
