import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import WebSocket from 'ws';
import {startRoomServer,type RoomServerOptions} from '../server/room_server';
import {decodeFramePacket,MatchPhase} from '../src/core/net/protocol';
import type {InputCommand} from '../src/core/sim/input';

const neutral:InputCommand={moveX:0,moveY:0,sprint:false,action:'none'};
async function setup(t:TestContext,options:RoomServerOptions={}){
  const server=startRoomServer({port:0,host:'127.0.0.1',...options});
  t.after(()=>server.close());
  await once(server.wss,'listening');
  const address=server.wss.address();
  assert.ok(address&&typeof address!=='string');
  const url='ws://127.0.0.1:'+address.port+'/';
  async function connect(sessionId?:string){
    const ws=new WebSocket(url+(sessionId?'?sessionId='+sessionId:''));
    const inbox:{type:string;[key:string]:any}[]=[];
    ws.on('message',(raw,binary)=>{
      if(binary){
        assert.equal((raw as Buffer).byteLength,144);
        inbox.push({type:'frame',frame:decodeFramePacket(raw as Buffer)});
      }else inbox.push(JSON.parse(raw.toString()));
    });
    await once(ws,'open');
    const send=(type:string,fields={})=>ws.send(JSON.stringify({type,version:1,...fields}));
    async function next(type:string,when:(msg:any)=>boolean=()=>true,ms=22000){
      const deadline=Date.now()+ms;
      while(Date.now()<deadline){
        const i=inbox.findIndex(m=>m.type===type&&when(m));
        if(i>=0)return inbox.splice(i,1)[0];
        await new Promise(resolve=>setTimeout(resolve,15));
      }
      assert.fail('Timeout '+type+'; '+inbox.map(m=>m.type+':'+(m.downReset?.phase??'')).join(','));
    }
    return {ws,send,next,inbox};
  }
  async function pair(){
    const a=await connect(), b=await connect();
    a.send('create_room');
    const waiting=await a.next('room_ready');
    assert.match(waiting.roomCode,/^[A-HJ-NP-Z2-9]{4}$/);
    b.send('join_room',{roomCode:waiting.roomCode});
    const home=await a.next('room_ready',m=>!m.waiting),away=await b.next('room_ready');
    assert.equal(home.team,'home');assert.equal(away.team,'away');
    return [a,b] as const;
  }
  return {server,connect,pair};
}
type Client=Awaited<ReturnType<Awaited<ReturnType<typeof setup>>['connect']>>;
// Use a non-blitz zone to exercise the seven-second clock even after movement assistance takes over.
function select(a:Client,b:Client,possession:string){
  a.send('play_call',{team:'home',playId:possession==='home'?'O01':'D04',ready:true});
  b.send('play_call',{team:'away',playId:possession==='away'?'O02':'D04',ready:true});
}
function submit(client:Client,tick:number,slot:number,input:InputCommand){
  client.send('client_input',{tick,slot,input});
}

test('real WS: four consecutive downs, possession flip, authority, 144-byte frames and score resets',{timeout:90000},async t=>{
  const {pair}=await setup(t);
  const [a,b]=await pair();
  let possession='home', priorTick=-1;
  const settled:{down:number;possession:string;result:string;score:unknown}[]=[];
  for(let round=0;round<5;round++){
    if(round>0){
      const h=await a.next('down_reset',m=>m.downReset.phase===MatchPhase.HUDDLE_SELECT&&m.downReset.tick>priorTick);
      possession=h.downReset.possession;
    }
    select(a,b,possession);
    const pre=await a.next('down_reset',m=>m.downReset.phase===MatchPhase.PRE_SNAP&&m.downReset.tick>priorTick);
    const offense=possession==='home'?a:b,defense=offense===a?b:a;
    if(round===0){
      submit(defense,pre.downReset.tick,0,{...neutral,action:'snap'});
      await defense.next('input_rejected');
      assert.ok(!a.inbox.some(m=>m.type==='frame'));
    }
    submit(offense,pre.downReset.tick,0,{...neutral,action:'snap'});
    const first=await a.next('frame',m=>m.frame.tick>pre.downReset.tick);
    assert.equal(first.frame.players.length,10);
    const deadline=Date.now()+20000;
    const drive=setInterval(()=>{
      const frame=[...a.inbox].reverse().find(m=>m.type==='frame')?.frame;
      if(!frame||frame.tick>=first.frame.tick+350||Date.now()>deadline)return;
      submit(defense,frame.tick,5,{...neutral,moveX:frame.tick-first.frame.tick<5?.4:0,sprint:true});
    },50);
    try{
      const dead=await a.next('down_reset',m=>m.downReset.phase===MatchPhase.WHISTLE_DEAD&&m.downReset.tick>pre.downReset.tick);
      priorTick=dead.downReset.tick;
      assert.equal(dead.result,'\u4e03\u79d2\u51fa\u7403\u8d85\u65f6');
      settled.push({down:pre.downReset.down,possession,result:dead.result,score:dead.downReset.score});
      assert.deepEqual(dead.downReset.score,{home:0,away:0});
    }finally{clearInterval(drive);}
  }
  assert.deepEqual(settled.slice(0,4).map(s=>s.down),[1,2,3,4]);
  assert.equal(settled[4].possession,'away');
  console.log('1v1 144 bytes, four downs and turnover',JSON.stringify(settled));
});

test('real WS: disconnect switches opponent to AI and session reconnect restores control',{timeout:10000},async t=>{
  const {pair,connect}=await setup(t);
  const [a,b]=await pair();
  const session=await b.next('session');
  select(a,b,'home');
  const pre=await a.next('down_reset',m=>m.downReset.phase===MatchPhase.PRE_SNAP);
  submit(a,pre.downReset.tick,0,{...neutral,action:'snap'});
  const {frame}=await a.next('frame');
  b.ws.close();
  await a.next('opponent_disconnected');
  const after=await a.next('frame',m=>m.frame.tick>frame.tick&&m.frame.players[5].controller==='ai_bot');
  const restored=await connect(session.sessionId);
  await restored.next('room_ready',m=>m.reconnected);
  await a.next('opponent_reconnected');
  await a.next('frame',m=>m.frame.tick>after.frame.tick&&m.frame.players[5].controller==='remote_human');
});

test('real WS: MAX_ACTIVE_ROOMS=1 queues FIFO and releases on room close',{timeout:10000},async t=>{
  const {server,pair,connect}=await setup(t,{maxRooms:1});
  const [a,b]=await pair();
  const c=await connect(),d=await connect();
  c.send('create_room');d.send('create_room');
  const first=await c.next('queue_update',m=>m.position===1);
  await d.next('queue_update',m=>m.position===2);
  assert.equal(server.activeRooms(),1);
  a.ws.close();b.ws.close();
  const ready=await c.next('room_ready');
  assert.equal(ready.roomCode,first.roomCode);
  await d.next('queue_update',m=>m.position===1);
  assert.equal(server.activeRooms(),1);
  console.log('MAX_ACTIVE_ROOMS=1: position 1 promoted; next waiter moved to position 1');
});

test('real WS: solo quick-match falls back and consumes no room',{timeout:5000},async t=>{
  const {server,connect}=await setup(t,{aiTimeoutMs:150});
  const a=await connect();
  a.send('quick_match');
  await a.next('matching');
  await a.next('match_ai_fallback');
  assert.equal(server.activeRooms(),0);
});

test('real WS: two quick players pair immediately, including when capacity is full',{timeout:5000},async t=>{
  const {server,pair,connect}=await setup(t,{maxRooms:1});
  const [a,b]=await pair();
  const c=await connect(),d=await connect();
  c.send('quick_match');await c.next('matching');d.send('quick_match');
  await c.next('queue_update',m=>m.position===1);
  await d.next('queue_update',m=>m.position===1);
  a.ws.close();b.ws.close();
  const [home,away]=await Promise.all([c.next('room_ready'),d.next('room_ready')]);
  assert.equal(home.roomCode,away.roomCode);
  assert.equal(home.waiting,false);
  assert.equal(away.waiting,false);
  assert.equal(server.activeRooms(),1);
});

test('real WS: terminal game releases capacity even while both clients stay connected',{timeout:35000},async t=>{
  const {pair,connect,server}=await setup(t,{maxRooms:1,halfSeconds:.2,gameOverMs:50});
  const [a,b]=await pair(), queued=await connect();
  queued.send('create_room');await queued.next('queue_update',m=>m.position===1);
  for(const team of ['home','away'] as const){
    select(a,b,team);
    const pre=await a.next('down_reset',m=>m.downReset.phase===MatchPhase.PRE_SNAP&&m.downReset.possession===team);
    submit(team==='home'?a:b,pre.downReset.tick,0,{...neutral,action:'snap'});
    await a.next('down_reset',m=>m.downReset.phase===MatchPhase.WHISTLE_DEAD&&m.downReset.tick>pre.downReset.tick);
    if(team==='home')await a.next('down_reset',m=>m.downReset.phase===MatchPhase.HUDDLE_SELECT&&m.downReset.half===2);
  }
  await a.next('down_reset',m=>m.downReset.phase===MatchPhase.GAME_OVER);
  await queued.next('room_ready');
  assert.equal(server.activeRooms(),1);
  console.log('MAX_ACTIVE_ROOMS=1: GAME_OVER released capacity with both players connected');
});
