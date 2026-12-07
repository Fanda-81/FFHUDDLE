/** Run: npx tsx --test src/logic/tests/celebration.test.mjs */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {TouchdownCelebration,christmasFoamPools} from '../index.ts';
const request=(direction=1)=>({
  eventId:'td1',kind:'touchdown',scorerId:'scorer',attackDirection:direction,
  players:[
    {id:'scorer',team:'home',position:{x:0,y:0,z:direction*22}},
    {id:'b',team:'home',position:{x:2,y:0,z:direction*21}},
    {id:'a',team:'home',position:{x:-2,y:0,z:direction*21}},
    {id:'far',team:'home',position:{x:0,y:0,z:-direction*10}},
    {id:'enemy',team:'away',position:{x:0,y:0,z:direction*22}},
  ],
});
test('both pools stay beyond playable ground; select scorer and nearest two same-team IDs deterministically',()=>{
  const pools=christmasFoamPools();
  assert.equal(pools.length,2);
  for(const p of pools) assert.ok(p.center.z*p.end-p.depth/2>29.75);
  for(const direction of [-1,1]) {
    const c=new TouchdownCelebration();c.start(request(direction));
    assert.deepEqual(c.state.participantIds,['scorer','a','b']);assert.equal(c.state.pool.end,direction);
    assert.equal(c.start(request(direction)),false);
    assert.equal(c.step(0).events[0].type,'christmas_touchdown');
    assert.equal(c.step(0).events.length,0);
  }
});
test('every selected actor runs to a distinct rim lane, jumps once and splashes once; no duplicate score writes',()=>{
  const c=new TouchdownCelebration();c.start(request());
  let all=[],last,cues=new Set();
  for(let i=0;i<1800 && (c.active || i===0);i++) {
    const state=c.step(1/60);all.push(...state.events);last=state;
    for(const actor of state.actors) {
      assert.ok(Object.values(actor.position).every(Number.isFinite));assert.ok(Number.isFinite(actor.yaw));
      assert.ok(actor.animationProgress>=0 && actor.animationProgress<=1);cues.add(actor.motionCue);
    }
  }
  assert.equal(all.filter(e=>e.type==='jump_start').length,3);
  assert.equal(all.filter(e=>e.type==='foam_impact').length,3);
  assert.equal(all.filter(e=>e.type==='celebration_finished').length,1);
  assert.equal(new Set(all.filter(e=>e.type==='foam_impact').map(e=>e.position.x)).size,3);
  assert.equal(last.active,false);assert.ok(last.actors.every(a=>a.phase==='done'));
  assert.ok(cues.has('run')&&cues.has('jump_into_foam')&&cues.has('foam_react'));
  assert.equal(c.step(10).events.length,0);
});
test('frame partition does not change end poses/events, including large dt crossing all event boundaries',()=>{
  const a=new TouchdownCelebration(),b=new TouchdownCelebration();
  a.start(request(-1));b.start(request(-1));
  const one=a.step(100),events=[];
  while(b.active) events.push(...b.step(1/120).events);
  assert.deepEqual(one.actors,b.step(0).actors);
  assert.deepEqual(one.events.map(e=>e.type),events.map(e=>e.type));
  assert.equal(one.actors[0].position.z<0,true);
});
test('a single jump clip progresses continuously across takeoff and source snapshot is isolated',()=>{
  const c=new TouchdownCelebration(),input=request();c.start(input);input.players[0].position.x=900;
  assert.equal(c.step(0).actors[0].position.x,0);
  const progress=new Map();
  while(c.active) {
    for(const actor of c.step(1/120).actors) if(actor.motionCue==='jump_into_foam') {
      assert.ok(actor.animationProgress >= (progress.get(actor.id)??0));progress.set(actor.id,actor.animationProgress);
    }
  }
});
test('try score is ignored; recovery eligibility, invalid pools and skip are explicit',()=>{
  const c=new TouchdownCelebration();
  assert.equal(c.start({...request(),kind:'try'}),false);
  const insufficient=request();insufficient.players=insufficient.players.filter(p=>p.id!=='far');insufficient.players.find(p=>p.id==='a').eligible=false;
  assert.throws(()=>c.start(insufficient));assert.equal(c.active,false);
  const bad=christmasFoamPools();bad[0].center.z=0;assert.throws(()=>new TouchdownCelebration(bad));
  c.start(request());assert.deepEqual(c.skip().map(e=>e.type),['celebration_finished']);
  assert.equal(c.skip().length,0);assert.equal(c.step(0).events.length,0);
  c.reset();assert.equal(c.start(request()),true);
});
