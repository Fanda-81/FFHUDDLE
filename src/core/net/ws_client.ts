import {decodeFramePacket, type ClientInputPacket, type DownResetSnapshot, type MatchStateSnapshot, type PlayCallPacket} from './protocol';
import type {Team} from '../../contracts';

export type RoomReady = {type:'room_ready';roomCode:string;team:Team;waiting:boolean;reconnected:boolean;opponentOffline:boolean;downReset:DownResetSnapshot};
export type ControlMessage = RoomReady
  | {type:'session';sessionId:string}
  | {type:'down_reset';downReset:DownResetSnapshot;result?:string}
  | {type:'queue_update';roomCode:string;position:number;queueLength:number;estimatedWaitSec:number}
  | {type:'matching';timeoutMs:number}
  | {type:'opponent_disconnected'|'opponent_reconnected';team:Team}
  | {type:'match_ai_fallback'|'room_closed'|'offline'}
  | {type:'error'|'input_rejected';code:string}
  | {type:'pong';at:number};

export class MatchSocket {
  private socket?:WebSocket;
  private sessionId?:string;
  private retry?:ReturnType<typeof setTimeout>;
  private heartbeat?:ReturnType<typeof setInterval>;
  private resumeUntil=0;
  private lastPong=0;
  private pending?:{type:string;roomCode?:string};
  rtt=0;
  onControl?:(message:ControlMessage)=>void;
  onFrame?:(frame:MatchStateSnapshot)=>void;
  constructor(private readonly url:string,private readonly now:()=>number=Date.now){}
  enter(type:'create_room'|'join_room'|'quick_match',roomCode?:string){
    this.pending={type,roomCode};
    if(this.socket?.readyState===WebSocket.OPEN){this.send(this.pending);this.pending=undefined;}
    else if(!this.socket)this.connect();
  }
  private connect(){
    const url=new URL(this.url);
    if(this.sessionId&&this.resumeUntil>0)url.searchParams.set('sessionId',this.sessionId);
    const socket=new WebSocket(url);
    this.socket=socket;socket.binaryType='arraybuffer';
    socket.onopen=()=>{
      this.lastPong=this.now();
      this.heartbeat=setInterval(()=>{
        const now=this.now();
        if(now-this.lastPong>10000){socket.close();return;}
        this.send({type:'ping',at:now});
      },2000);
      if(this.pending){this.send(this.pending);this.pending=undefined;}
    };
    socket.onmessage=event=>{
      if(this.socket!==socket)return;
      try {
        if(event.data instanceof ArrayBuffer){this.onFrame?.(decodeFramePacket(new Uint8Array(event.data)));return;}
        const message=JSON.parse(event.data) as ControlMessage;
        if(message.type==='session')this.sessionId=message.sessionId;
        if(message.type==='room_ready')this.resumeUntil=Infinity;
        if(message.type==='room_closed')this.resumeUntil=0;
        if(message.type==='pong'){this.lastPong=this.now();this.rtt=Math.round(this.lastPong-message.at);}
        this.onControl?.(message);
      }catch(error){console.warn('FF-HUDDLE network message',error);}
    };
    socket.onclose=event=>{
      if(this.socket!==socket)return;
      this.socket=undefined;clearInterval(this.heartbeat);
      if(this.resumeUntil===Infinity)this.resumeUntil=Date.now()+20000;
      if(event.code!==4001&&this.sessionId&&Date.now()<this.resumeUntil){
        this.retry=setTimeout(()=>this.connect(),700);
      }else {this.resumeUntil=0;this.sessionId=undefined;this.pending=undefined;}
      this.onControl?.({type:'offline'});
    };
  }
  private send(message:object){
    if(this.socket?.readyState===WebSocket.OPEN&&this.socket.bufferedAmount<8192)this.socket.send(JSON.stringify(message));
  }
  input(packet:ClientInputPacket){this.send({...packet,type:'client_input'});}
  play(packet:PlayCallPacket){this.send({...packet,type:'play_call'});}
  get reconnecting(){return this.resumeUntil>0;}
  close(){
    clearTimeout(this.retry);clearInterval(this.heartbeat);
    this.send({type:'leave'});
    this.socket?.close();this.socket=undefined;
    this.resumeUntil=0;this.sessionId=undefined;this.pending=undefined;
  }
}
export function matchSocketUrl(){
  const configured=import.meta.env.VITE_WS_URL as string|undefined;
  return configured||(`${location.protocol==='https:'?'wss':'ws'}://${location.hostname||'127.0.0.1'}:8787/`);
}
