import {randomBytes, randomInt} from 'node:crypto';
import {readFileSync} from 'node:fs';
import WebSocket, {WebSocketServer} from 'ws';
import type {ClipSpec, MotionKind, Team} from '../src/contracts';
import {MatchSimulation} from '../src/core/sim/match_simulation';
import {MatchPhase, encodeFramePacket} from '../src/core/net/protocol';
import {getDefensePlan, getOffensePlay} from '../src/core/playbook';
import type {InputCommand} from '../src/core/sim/input';

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const actions = new Set(['none','snap','pass_lob','pass_bullet','flag_pull','juke_left','juke_right','dive']);
type Peer = {socket?: WebSocket; sessionId: string; expires: number; room?: Room; team?: Team; input?: {slot:number; until:number; command:InputCommand}; tick:number};
type Request = {code:string; peers:Peer[]};
type Room = Request & {sim:MatchSimulation; started:boolean; expires:number; phase:MatchPhase; snapDeadline:number};
export interface RoomServerOptions {
  port?:number; host?:string; maxRooms?:number; aiTimeoutMs?:number;
  reconnectMs?:number; gameOverMs?:number; halfSeconds?:number;
  allowedOrigins?:readonly string[];
}
function loadSpecs() {
  const files = ['motion.json','qb/motion.json','mocap-20261208/motion.json','godot-motion-v1/motion.json'];
  const specs = new Map<MotionKind,ClipSpec>();
  for (const file of files) {
    const {clips} = JSON.parse(readFileSync(new URL('../public/assets/'+file, import.meta.url),'utf8')) as {clips:ClipSpec[]};
    for (const clip of clips) specs.set(clip.name,clip);
  }
  const forwardCatch = specs.get('front_catch');
  if (forwardCatch) specs.set('catch', { ...forwardCatch, name: 'catch' });
  return specs;
}
function validInput(value:unknown):value is InputCommand {
  if (!value || typeof value !== 'object') return false;
  const c = value as InputCommand;
  return Number.isFinite(c.moveX) && Math.abs(c.moveX)<=1 && Number.isFinite(c.moveY) && Math.abs(c.moveY)<=1 &&
    typeof c.sprint==='boolean' && actions.has(c.action) &&
    (c.targetSlot===undefined || Number.isInteger(c.targetSlot) && c.targetSlot>=0 && c.targetSlot<10) &&
    (c.chargeRatio===undefined || Number.isFinite(c.chargeRatio) && c.chargeRatio>=0 && c.chargeRatio<=1);
}
export function startRoomServer(options:RoomServerOptions = {}) {
  const specs=loadSpecs();
  const cap=options.maxRooms??40;
  if (!Number.isInteger(cap)||cap<1) throw new RangeError('maxRooms must be positive');
  const wss=new WebSocketServer({port:options.port??8787,host:options.host,maxPayload:2048,perMessageDeflate:false,
    verifyClient:({origin}:{origin:string})=>!options.allowedOrigins?.length||options.allowedOrigins.includes(origin)});
  const rooms=new Map<string,Room>(), sessions=new Map<string,Peer>(), quick=new Map<Peer,number>();
  const queue:Request[]=[];
  let nextHeartbeat=Date.now()+5000;
  const live=new WeakSet<WebSocket>();
  const send=(peer:Peer,message:object|Uint8Array)=>{
    const ws=peer.socket;
    if(ws?.readyState!==WebSocket.OPEN)return;
    if(ws.bufferedAmount>65536){ws.terminate();return;}
    ws.send(message instanceof Uint8Array?message:JSON.stringify(message), error=>{if(error)ws.terminate();});
  };
  const broadcast=(room:Room,message:object|Uint8Array)=>room.peers.forEach(peer=>send(peer,message));
  function code() {
    let value:string;
    do {value=Array.from({length:4},()=>alphabet[randomInt(alphabet.length)]).join('');}
    while(rooms.has(value)||queue.some(entry=>entry.code===value));
    return value;
  }
  function announceQueue(){
    queue.forEach((entry,index)=>entry.peers.forEach(peer=>send(peer,{type:'queue_update',roomCode:entry.code,position:index+1,queueLength:queue.length,estimatedWaitSec:(index+1)*45})));
  }
  function ready(room:Room,peer:Peer,reconnected=false){
    send(peer,{type:'room_ready',roomCode:room.code,team:peer.team,waiting:!room.started,reconnected,opponentOffline:room.started&&room.peers.some(other=>!other.socket),downReset:room.sim.downResetSnapshot()});
  }
  function attach(room:Room,peer:Peer){
    peer.room=room;peer.tick=-1;
    peer.team=room.peers.indexOf(peer)===0?'home':'away';
    room.sim.bindTeamHuman(peer.team,true);
  }
  function start(room:Room){
    room.started=true;
    room.sim.beginHuddle(15);
    room.phase=MatchPhase.HUDDLE_SELECT;
    room.peers.forEach(peer=>ready(room,peer));
  }
  function drainQueue(){
    while(rooms.size<cap && queue.length){
      const request=queue.shift()!;
      if(!request.peers.every(peer=>peer.socket))continue;
      const sim=new MatchSimulation(specs,randomInt(1,0x7fffffff));
      if(options.halfSeconds!==undefined)sim.halfSeconds=sim.clock=options.halfSeconds;
      const room:Room={...request,sim,started:false,expires:Date.now()+120000,phase:MatchPhase.PRE_SNAP,snapDeadline:0};
      rooms.set(room.code,room);
      room.peers.forEach(peer=>attach(room,peer));
      if(room.peers.length===2)start(room);else ready(room,room.peers[0]);
    }
    announceQueue();
  }
  function removeRoom(room:Room){
    rooms.delete(room.code);
    for(const peer of room.peers){
      send(peer,{type:'room_closed'});
      peer.room=undefined;peer.team=undefined;peer.input=undefined;
      if(!peer.socket)sessions.delete(peer.sessionId);
    }
    drainQueue();
  }
  function matchmaking(peer:Peer,type:string,value:unknown){
    if(peer.room||quick.has(peer)||queue.some(entry=>entry.peers.includes(peer)))return;
    if(type==='quick_match'){
      const opponent=quick.keys().next().value;
      if(!opponent){quick.set(peer,Date.now()+(options.aiTimeoutMs??15000));send(peer,{type:'matching',timeoutMs:options.aiTimeoutMs??15000});return;}
      quick.delete(opponent);queue.push({code:code(),peers:[opponent,peer]});
    }else if(type==='create_room')queue.push({code:code(),peers:[peer]});
    else {
      const roomCode=typeof value==='string'?value.toUpperCase().trim():'';
      const room=rooms.get(roomCode), queued=queue.find(entry=>entry.code===roomCode);
      if(room&&!room.started&&room.peers.length===1){room.peers.push(peer);attach(room,peer);start(room);return;}
      if(queued&&queued.peers.length===1)queued.peers.push(peer);
      else {send(peer,{type:'error',code:'room_unavailable'});return;}
    }
    drainQueue();
  }
  wss.on('connection',(socket,request)=>{
    if(wss.clients.size>Math.max(128,cap*5)){socket.close(1013,'capacity');return;}
    const token=new URL(request.url??'/', 'http://localhost').searchParams.get('sessionId');
    const previous=token?sessions.get(token):undefined;
    if(previous?.socket){socket.close(4002,'session busy');return;}
    if(token&&(!previous||!previous.room||previous.expires<=Date.now())){socket.close(4001,'resume rejected');return;}
    const peer:Peer=previous??{sessionId:randomBytes(24).toString('hex'),expires:0,tick:-1};
    peer.socket=socket;
    sessions.set(peer.sessionId,peer);
    live.add(socket);
    socket.on('pong',()=>live.add(socket));
    socket.on('error',()=>socket.terminate());
    send(peer,{type:'session',sessionId:peer.sessionId,version:1});
    if(previous?.room&&peer.team){
      peer.tick=-1;
      previous.room.sim.bindTeamHuman(peer.team,true);
      ready(previous.room,peer,true);
      broadcast(previous.room,{type:'opponent_reconnected',team:peer.team});
    }
    let allowance=80, windowAt=Date.now();
    socket.on('message',(data,binary)=>{
      if(Date.now()-windowAt>=1000){allowance=80;windowAt=Date.now();}
      if(--allowance<0){socket.close(1008,'rate');return;}
      if(binary)return;
      let msg;
      try {msg=JSON.parse(data.toString());}catch{return;}
      if(!msg||typeof msg!=='object')return;
      const room=peer.room,team=peer.team;
      if(msg.type==='ping'&&Number.isFinite(msg.at)){send(peer,{type:'pong',at:msg.at});return;}
      if(msg.type==='create_room'||msg.type==='join_room'||msg.type==='quick_match'){matchmaking(peer,msg.type,msg.roomCode);return;}
      if(msg.type==='leave'){socket.close(1000,'leave');return;}
      if(!room?.started||!team||msg.version!==1)return;
      const sim=room.sim;
      if(msg.type==='play_call'&&sim.networkPhase===MatchPhase.HUDDLE_SELECT&&msg.team===team&&typeof msg.playId==='string'&&typeof msg.ready==='boolean'){
        const plan=team===sim.possession?getOffensePlay(msg.playId):getDefensePlan(msg.playId);
        if(plan.id.toLowerCase()===msg.playId.toLowerCase())sim.submitPlay(team,plan.id,msg.ready);
      }
      if(msg.type==='client_input'&&Number.isSafeInteger(msg.tick)&&msg.tick>peer.tick&&msg.tick<=sim.tick+10&&msg.tick>=sim.tick-40&&validInput(msg.input)){
        if(msg.slot!==sim.humanSlot(team)){send(peer,{type:'input_rejected',code:'slot'});return;}
        peer.tick=msg.tick;
        const previous=peer.input;
        const command={...msg.input};
        if(previous&&previous.slot===msg.slot&&previous.command.action!=='none'&&command.action==='none'){
          command.action=previous.command.action;command.targetSlot=previous.command.targetSlot;command.chargeRatio=previous.command.chargeRatio;
        }
        peer.input={slot:msg.slot,until:sim.tick+5,command};
      }
    });
    socket.on('close',(_,reason)=>{
      peer.socket=undefined;peer.input=undefined;quick.delete(peer);
      const queued=queue.findIndex(entry=>entry.peers.includes(peer));
      if(queued>=0){
        const entry=queue[queued];
        if(entry.peers[0]===peer||entry.peers.length===1){
          queue.splice(queued,1);
          for(const other of entry.peers)if(other!==peer)send(other,{type:'room_closed'});
        }else entry.peers=entry.peers.filter(other=>other!==peer);
        drainQueue();
      }
      const room=peer.room;
      if(!room||!peer.team){sessions.delete(peer.sessionId);return;}
      room.sim.bindTeamHuman(peer.team,false);
      peer.expires=Date.now()+(reason.toString()==='leave'?0:options.reconnectMs??20000);
      if(!room.peers.some(other=>other.socket))removeRoom(room);
      else broadcast(room,{type:'opponent_disconnected',team:peer.team,reconnectMs:Math.max(0,peer.expires-Date.now())});
    });
  });
  const timer=setInterval(()=>{
    const now=Date.now();
    if(now>=nextHeartbeat){
      nextHeartbeat=now+5000;
      for(const ws of wss.clients){if(!live.has(ws)){ws.terminate();continue;}live.delete(ws);ws.ping();}
    }
    for(const [peer,deadline] of quick)if(now>=deadline){quick.delete(peer);send(peer,{type:'match_ai_fallback'});}
    for(const room of [...rooms.values()]){
      if(!room.started||room.phase===MatchPhase.GAME_OVER){if(now>=room.expires)removeRoom(room);continue;}
      const sim=room.sim, inputs:Record<number,InputCommand>={};
      for(const peer of room.peers){
        if(!peer.socket&&now>=peer.expires)sessions.delete(peer.sessionId);
        const input=peer.input;
        if(peer.socket&&peer.team&&input&&input.until>=sim.tick&&sim.humanSlot(peer.team)===input.slot){
          inputs[input.slot]={...input.command};input.command.action='none';
        }
      }
      const before=room.phase;
      if(before===MatchPhase.PRE_SNAP&&now>=room.snapDeadline)sim.snap();
      sim.step(inputs);
      for(const event of sim.drainTransitions()){
        if(event.phase===MatchPhase.WHISTLE_DEAD||event.phase===MatchPhase.GAME_OVER)
          broadcast(room,{type:'down_reset',downReset:event.snapshot,result:event.result,yards:sim.lastPlayYards});
      }
      room.phase=sim.networkPhase;
      if(before===MatchPhase.WHISTLE_DEAD&&room.phase===MatchPhase.PRE_SNAP){
        sim.beginHuddle(15);room.phase=sim.networkPhase;
      }
      if(room.phase!==before){
        if(room.phase===MatchPhase.PRE_SNAP){
          const offense=room.peers.find(peer=>peer.team===sim.possession);
          room.snapDeadline=now+(offense?.socket?12000:800);
        }
        if(room.phase===MatchPhase.GAME_OVER)room.expires=now+(options.gameOverMs??2000);
        if(room.phase!==MatchPhase.WHISTLE_DEAD&&room.phase!==MatchPhase.GAME_OVER)
          broadcast(room,{type:'down_reset',downReset:sim.downResetSnapshot()});
      }
      if(room.phase===MatchPhase.LIVE_PLAY)broadcast(room,encodeFramePacket(sim.snapshot()));
    }
  },50);
  return {wss,activeRooms:()=>rooms.size,close:()=>new Promise<void>((resolve,reject)=>{
    clearInterval(timer);queue.length=0;quick.clear();
    for(const ws of wss.clients)ws.terminate();
    wss.close(error=>error?reject(error):resolve());
  })};
}
