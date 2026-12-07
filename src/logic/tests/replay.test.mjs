/**
 * Replay self-tests: npx tsx --test src/logic/tests/replay.test.mjs
 * Covers bounded sampling/export, immutable data, playback/scrubbing, quaternion continuity and camera transitions.
 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  ReplayRecorder,ReplayPlayer,ReplayCameraController,quaternionFromYaw,quaternionFromEuler,replaySlerp,
  interpolateReplayFrames,broadcastReplayCamera,cinematicReplayCamera,
} from '../index.ts';
const near=(a,b,epsilon=1e-7)=>assert.ok(Math.abs(a-b)<=epsilon,a+' != '+b);
function snapshot(t,segmentId='play1') {
  return {
    segmentId,
    players:Array.from({length:10},(_,i)=>({
      id:'p'+i,position:{x:i-5+t,y:0.1*Math.sin(t),z:t*2+i},rotation:quaternionFromYaw(t),
      motion:'run',animationTime:t,actionSerial:1,leftFlag:true,rightFlag:true,
    })),
    ball:{position:{x:t,y:1+t*0.1,z:t*2},rotation:quaternionFromEuler(t,t*0.5,t*0.2),ownerId:'p0'},
  };
}
function clip(seconds=2) {
  const r=new ReplayRecorder({seconds:10,sampleHz:30});
  for (let i=0;i<=seconds*60;i++) r.record(i/60,snapshot(i/60));
  return r.freezeHighlight({eventId:'event1',reason:'touchdown'});
}
test('recorder remains bounded over many windows and exports chronological latest N seconds',()=>{
  const r=new ReplayRecorder({seconds:8,sampleHz:30});
  for(let i=0;i<=6000;i++) {r.record(i/60,snapshot(i/60));assert.ok(r.size<=r.capacity);}
  assert.equal(r.capacity,241);assert.equal(r.size,241);
  const frames=r.frames();near(frames.at(-1).time,100);near(frames[0].time,92);
  frames.forEach((f,i)=>{if(i) near(f.time-frames[i-1].time,1/30);assert.equal(f.players.length,10);});
  const c=r.freezeHighlight({eventId:'key',reason:'key_flag'});
  near(c.endTime-c.startTime,8);assert.ok(c.frames.length<=r.capacity+2);
});
test('capture uses exact fixed sampling even with irregular source ticks and bounds huge-gap work',()=>{
  const r=new ReplayRecorder({seconds:2,sampleHz:30});
  for(const t of [0,0.01,0.04,0.075,0.11]) r.record(t,snapshot(t));
  r.frames().forEach((f,i)=>{near(f.time,i/30);near(f.ball.position.x,f.time);});
  r.record(3600,snapshot(3600));
  assert.equal(r.size,r.capacity);near(r.frames().at(-1).time,3600);
  assert.throws(()=>r.record(Number.MAX_VALUE,snapshot(1)));
  assert.equal(r.size,r.capacity);
});
test('highlight captures off-grid event endpoint, detaches/freeze data, pauses writes and resumes cleanly',()=>{
  const r=new ReplayRecorder();
  const input=snapshot(0);r.record(0,input);input.players[0].position.x=900;
  const last=snapshot(1/60);last.players[0].leftFlag=false;r.record(1/60,last);
  const c=r.freezeHighlight({eventId:'pull',reason:'key_flag'});
  assert.equal(c.frames[0].players[0].position.x,-5);
  assert.equal(c.frames.at(-1).players[0].leftFlag,false);near(c.endTime,1/60);
  assert.ok(Object.isFrozen(c.frames[0].ball.rotation));
  assert.throws(()=>{c.frames[0].players[0].position.x=99;});
  last.players[0].position.x=800;assert.notEqual(c.frames.at(-1).players[0].position.x,800);
  assert.equal(r.record(1,snapshot(1)),false);
  r.resume();assert.equal(r.size,0);r.record(100,snapshot(100));assert.equal(r.frames()[0].time,100);
});
test('recording rejects invalid snapshots/times/budgets before mutating the ring',()=>{
  assert.throws(()=>new ReplayRecorder({seconds:0}));
  const r=new ReplayRecorder();assert.throws(()=>r.freezeHighlight({eventId:'a',reason:'custom'}));
  r.record(0,snapshot(0));
  assert.throws(()=>r.record(0,snapshot(0)));
  const bad=snapshot(1);bad.players[0].position.x=NaN;assert.throws(()=>r.record(1,bad));
  const duplicate=snapshot(1);duplicate.players[1].id='p0';assert.throws(()=>r.record(1,duplicate));
  const zero=snapshot(1);zero.ball.rotation={x:0,y:0,z:0,w:0};assert.throws(()=>r.record(1,zero));
  assert.equal(r.size,1);
});
test('player supports play/pause/replay/slow motion/scrubbing/end without mutating clip',()=>{
  const c=clip(),p=new ReplayPlayer(c);
  p.play();p.setSpeed(0.5);p.step(1);near(p.state.time,0.5);
  p.pause();p.step(1);near(p.state.time,0.5);
  p.seekProgress(0.75);near(p.state.time,1.5);
  p.setSpeed(1);p.play();p.step(10);near(p.state.progress,1);assert.equal(p.state.playing,false);
  p.replay();near(p.state.time,0);assert.equal(p.state.playing,true);
  near(p.seek(-10).time,c.startTime);near(p.seek(100).time,c.endTime);
  const frame=p.sample();frame.players[0].leftFlag=false;assert.equal(c.frames.at(-1).players[0].leftFlag,true);
  assert.throws(()=>p.setSpeed(0));assert.throws(()=>p.step(NaN));
  assert.throws(()=>p.load({...c,frames:[c.frames[1],c.frames[0]],startTime:c.frames[1].time,endTime:c.frames[0].time}));
});
test('30Hz recording interpolates continuously at 60/120 rendered frames, with no boundary jumps',()=>{
  const c=clip(),p=new ReplayPlayer(c);
  let previous=p.sample().ball.position.x;
  for(let i=1;i<=240;i++) {
    const frame=p.seek(i/120);
    near(frame.ball.position.x,i/120);near(frame.ball.position.x-previous,1/120);previous=frame.ball.position.x;
    near(Math.hypot(...Object.values(frame.ball.rotation)),1);
  }
});
test('shortest-arc slerp handles yaw wrap, antipodal quaternions and complete Euler rotations',()=>{
  const a=quaternionFromYaw(170*Math.PI/180),b=quaternionFromYaw(-170*Math.PI/180);
  const mid=replaySlerp(a,b,0.5);near(Math.abs(mid.y),1);near(mid.w,0);
  const opposite=Object.fromEntries(Object.entries(a).map(([k,v])=>[k,-v]));
  const same=replaySlerp(a,opposite,0.5);
  near(Math.abs(a.x*same.x+a.y*same.y+a.z*same.z+a.w*same.w),1);
  near(Math.hypot(...Object.values(quaternionFromEuler(0.8,1.2,-0.5))),1);
});
test('flags/owner/animation transitions are discrete; players match by stable ID; teleport segment does not smear',()=>{
  const a={...snapshot(0),time:0},b={...snapshot(1),time:1};
  b.players.reverse();b.players.find(p=>p.id==='p0').leftFlag=false;
  b.players.find(p=>p.id==='p0').motion='dive';b.players.find(p=>p.id==='p0').actionSerial=2;
  b.ball.ownerId='p1';
  const mid=interpolateReplayFrames(a,b,0.5),actor=mid.players.find(p=>p.id==='p0');
  near(actor.position.x,-4.5);assert.equal(actor.leftFlag,true);assert.equal(actor.motion,'run');assert.equal(mid.ball.ownerId,'p0');
  const end=interpolateReplayFrames(a,b,1);
  assert.equal(end.players.find(p=>p.id==='p0').leftFlag,false);assert.equal(end.ball.ownerId,'p1');
  const reset=interpolateReplayFrames(a,{...b,segmentId:'new-down'},0.9);
  near(reset.players[0].position.x,a.players[0].position.x);
});
test('short zero-duration highlights and exact cutoff windows remain playable',()=>{
  const r=new ReplayRecorder();r.record(0,snapshot(0));
  const c=r.freezeHighlight({eventId:'one',reason:'custom'},0),p=new ReplayPlayer(c);
  assert.equal(c.frames.length,1);p.play();assert.equal(p.state.playing,false);near(p.sample().time,0);
  const r2=new ReplayRecorder();
  for(let i=0;i<=120;i++) r2.record(i/60,snapshot(i/60));
  const window=r2.freezeHighlight({eventId:'trim',reason:'long_catch'},0.713);
  near(window.startTime,2-0.713);near(window.endTime,2);
});
test('broadcast and cinematic are distinct finite cameras for passes/carriers/goals/focus targets',()=>{
  for(const direction of [1,-1]) for(let i=0;i<100;i++) {
    const focus={x:Math.sin(i)*12,y:i%3,z:(i/100)*40-20};
    const input={ball:{x:0,y:5,z:0},carrier:focus,carrierYaw:i,attackDirection:direction,goalZ:direction*21.25,players:[focus,{x:-10,y:0,z:18}]};
    const wide=broadcastReplayCamera(input),close=cinematicReplayCamera(input);
    for(const pose of [wide,close]) {
      assert.ok(Object.values(pose.position).every(Number.isFinite));assert.ok(Object.values(pose.lookAt).every(Number.isFinite));
      assert.ok(pose.position.y>pose.lookAt.y);
    }
    assert.ok(wide.position.y>close.position.y+10);assert.ok(wide.fov>close.fov);
  }
  const pool=cinematicReplayCamera({ball:{x:0,y:1,z:0},focusOverride:{x:3,y:2,z:24},attackDirection:1});
  near(pool.lookAt.x,3);near(pool.lookAt.z,24);
  assert.throws(()=>broadcastReplayCamera({ball:{x:NaN,y:0,z:0},attackDirection:1}));
});
test('switching camera views starts at current pose, stays finite and can be interrupted seamlessly',()=>{
  const input={ball:{x:0,y:1,z:0},carrier:{x:1,y:0,z:3},attackDirection:1};
  const c=new ReplayCameraController(),wide=c.update(0,input);
  c.switchView('cinematic');assert.deepEqual(c.update(0,input),wide);
  let previous=wide;
  for(let i=0;i<20;i++) {
    const next=c.update(1/60,input);
    assert.ok(Math.hypot(next.position.x-previous.position.x,next.position.y-previous.position.y,next.position.z-previous.position.z)<2);
    previous=next;
  }
  c.switchView('broadcast');assert.deepEqual(c.update(0,input),previous);
  for(let i=0;i<60;i++) previous=c.update(1/60,input);
  near(previous.position.x,wide.position.x);near(previous.position.y,wide.position.y);
  const returned=c.update(0,input);returned.position.x=999;assert.notEqual(c.update(0,input).position.x,999);
});
test('optional four-node flag chains are interpolated, detached and frozen without physical simulation',()=>{
  const a={...snapshot(0),time:0},b={...snapshot(1),time:1};
  a.players[0].flagChains={left:Array.from({length:4},(_,i)=>({x:i,y:1,z:0})),right:Array.from({length:4},(_,i)=>({x:i,y:1,z:1}))};
  b.players[0].flagChains={left:Array.from({length:4},(_,i)=>({x:i+1,y:1,z:0})),right:Array.from({length:4},(_,i)=>({x:i+1,y:1,z:1}))};
  const mid=interpolateReplayFrames(a,b,0.5);near(mid.players[0].flagChains.left[2].x,2.5);
  const r=new ReplayRecorder();r.record(0,a);r.record(1,b);
  const c=r.freezeHighlight({eventId:'chain',reason:'key_flag'});
  assert.ok(Object.isFrozen(c.frames[0].players[0].flagChains.left[0]));
  const malformed=snapshot(2);malformed.players[0].flagChains={left:[],right:[]};
  r.resume();assert.throws(()=>r.record(2,malformed));
});
