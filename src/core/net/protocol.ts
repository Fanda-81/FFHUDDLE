import type {InputCommand,SlotControllerType} from '../sim/input';
export const PROTOCOL_VERSION=1;
export enum MatchPhase { HUDDLE_SELECT, PRE_SNAP, LIVE_PLAY, WHISTLE_DEAD, GAME_OVER }
export interface ClientInputPacket {version:1;tick:number;slot:number;input:InputCommand}
export interface PlayCallPacket {version:1;team:'home'|'away';playId:string;ready:boolean}
export interface PlayerSnapshot {slot:number;id:string;x:number;z:number;vx:number;vz:number;yaw:number;action:number;hasBall:boolean;leftFlag:boolean;rightFlag:boolean;sprint:boolean;controller:SlotControllerType}
export interface MatchStateSnapshot {tick:number;phase:MatchPhase;playClockMs:number;gameClockMs:number;ball:{x:number;y:number;z:number;ownerSlot:number|null;flying:boolean};players:PlayerSnapshot[]}
export interface DownResetSnapshot extends MatchStateSnapshot {version:1;playSerial:number;score:{home:number;away:number};down:number;los:number;firstDown:number;possession:'home'|'away';half:number;offensePlayId:string;defensePlayId:string}
export interface WhistlePacket {version:1;tick:number;playSerial:number;result:string;yards:number;reset:DownResetSnapshot}
export type FrameSyncData=MatchStateSnapshot;
/** Little endian v1: header 24 bytes + ten 12-byte players = 144 bytes.
 * Positions/velocity: signed centimetres; yaw: round(angle*256/2pi) modulo 256.
 * Player: slot u8,x i16,z i16,vx i16,vz i16,yaw u8,action u8,flags u8.
 * flags: holder bit0,left bit1,right bit2,sprint bit3,controller bits4..5.
 * Identity/roster, tactics and score travel in reliable down reset JSON only.
 */
export const FRAME_BYTES=144;
const controllers:SlotControllerType[]=['local_human','remote_human','ai_bot'];
function integer(n:number,max:number){if(!Number.isInteger(n)||n<0||n>max)throw new RangeError('integer out of range');return n;}
function cm(n:number){if(!Number.isFinite(n)||Math.abs(Math.round(n*100))>32767)throw new RangeError('centimetre range');return Math.round(n*100);}
function validate(s:MatchStateSnapshot){integer(s.tick,0xffffffff);integer(s.phase,4);integer(s.playClockMs,0xffffffff);integer(s.gameClockMs,0xffffffff);if(s.players.length!==10)throw new RangeError('ten slots required');const seen=new Set<number>();for(const p of s.players){integer(p.slot,9);if(seen.has(p.slot))throw new RangeError('duplicate slot');seen.add(p.slot);integer(p.action,255);if(!controllers.includes(p.controller)||!Number.isFinite(p.yaw))throw new RangeError('player state');for(const n of [p.x,p.z,p.vx,p.vz])cm(n);}for(const n of [s.ball.x,s.ball.y,s.ball.z])cm(n);if(s.ball.ownerSlot!==null)integer(s.ball.ownerSlot,9);for(const p of s.players)if(p.hasBall!==(p.slot===s.ball.ownerSlot))throw new RangeError('owner mismatch');}
export function encodeFramePacket(s:MatchStateSnapshot):Uint8Array {
 validate(s);const out=new Uint8Array(FRAME_BYTES),d=new DataView(out.buffer);let o=0;
 const u8=(n:number)=>d.setUint8(o++,n),u32=(n:number)=>{d.setUint32(o,n,true);o+=4;},i16=(n:number)=>{d.setInt16(o,cm(n),true);o+=2;};
 u8(PROTOCOL_VERSION);u8(s.phase);u32(s.tick);u32(s.playClockMs);u32(s.gameClockMs);i16(s.ball.x);i16(s.ball.y);i16(s.ball.z);u8(s.ball.ownerSlot===null?255:s.ball.ownerSlot);u8(+s.ball.flying);u8(0);u8(0);
 for(const p of [...s.players].sort((a,b)=>a.slot-b.slot)){u8(p.slot);i16(p.x);i16(p.z);i16(p.vx);i16(p.vz);u8(((Math.round(p.yaw*256/(Math.PI*2))%256)+256)%256);u8(p.action);u8(+p.hasBall|(+p.leftFlag<<1)|(+p.rightFlag<<2)|(+p.sprint<<3)|(controllers.indexOf(p.controller)<<4));}
 return out;
}
export function decodeFramePacket(buffer:Uint8Array):FrameSyncData {
 if(buffer.byteLength!==FRAME_BYTES)throw new RangeError('frame length');const d=new DataView(buffer.buffer,buffer.byteOffset,buffer.byteLength);let o=0;
 const u8=()=>d.getUint8(o++),u32=()=>{const n=d.getUint32(o,true);o+=4;return n;},i16=()=>{const n=d.getInt16(o,true)/100;o+=2;return n;};
 if(u8()!==PROTOCOL_VERSION)throw new Error('protocol version');const phase=u8(),tick=u32(),playClockMs=u32(),gameClockMs=u32(),x=i16(),y=i16(),z=i16(),owner=u8(),flying=u8();if(flying>1||u8()!==0||u8()!==0)throw new RangeError('ball flags');const players:PlayerSnapshot[]=[];
 for(let i=0;i<10;i++){const slot=u8(),x=i16(),z=i16(),vx=i16(),vz=i16(),yaw=u8()*Math.PI*2/256,action=u8(),f=u8();if(f&192)throw new RangeError('reserved flags');players.push({slot,id:'',x,z,vx,vz,yaw,action,hasBall:!!(f&1),leftFlag:!!(f&2),rightFlag:!!(f&4),sprint:!!(f&8),controller:controllers[(f>>4)&3]});}
 const s={tick,phase,playClockMs,gameClockMs,ball:{x,y,z,ownerSlot:owner===255?null:owner,flying:!!flying},players};validate(s);return s;
}
export function encodeDownResetJson(s:DownResetSnapshot):string {validateReset(s);return JSON.stringify(s);}
function validateReset(s:DownResetSnapshot){validate(s);if(s.version!==PROTOCOL_VERSION||!['home','away'].includes(s.possession)||!Number.isFinite(s.los)||!Number.isFinite(s.firstDown)||!s.score||!Number.isInteger(s.score.home)||!Number.isInteger(s.score.away)||s.score.home<0||s.score.away<0||!Number.isInteger(s.down)||s.down<1||s.down>4||!Number.isInteger(s.playSerial)||s.playSerial<0||![1,2].includes(s.half)||typeof s.offensePlayId!=='string'||typeof s.defensePlayId!=='string'||s.players.some(p=>typeof p.id!=='string'))throw new Error('invalid down reset');}
export function decodeDownResetJson(text:string):DownResetSnapshot {const s=JSON.parse(text) as DownResetSnapshot;validateReset(s);return s;}
