export type SlotControllerType = 'local_human' | 'remote_human' | 'ai_bot';
export type PlayerActionType = 'none'|'snap'|'pass_lob'|'pass_bullet'|'flag_pull'|'juke_left'|'juke_right'|'dive';
export interface InputCommand { moveX:number; moveY:number; sprint:boolean; boost?:boolean; action:PlayerActionType; targetSlot?:number; chargeRatio?:number }
export const SLOT_ROLES = ['QB','C','X','Y','Z','R/LB','CB1','CB2','SS','FS'] as const;
export function sanitizeInput(v:InputCommand):InputCommand {
 if(!['none','snap','pass_lob','pass_bullet','flag_pull','juke_left','juke_right','dive'].includes(v.action))throw new RangeError('action');
 const finite=(n:number)=>Number.isFinite(n)?n:0;
 let x=Math.max(-1,Math.min(1,finite(v.moveX))),y=Math.max(-1,Math.min(1,finite(v.moveY))); const length=Math.hypot(x,y);if(length>1){x/=length;y/=length;}
 return {...v,moveX:x,moveY:y,chargeRatio:v.chargeRatio===undefined?undefined:Math.max(0,Math.min(1,finite(v.chargeRatio))),targetSlot:Number.isInteger(v.targetSlot)&&v.targetSlot!>=0&&v.targetSlot!<10?v.targetSlot:undefined};
}
