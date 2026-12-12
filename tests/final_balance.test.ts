import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync, readdirSync} from 'node:fs';
import {MatchSimulation} from '../src/core/sim/match_simulation';
import {hasActivePlayerMoveInput} from '../src/core/sim/match_rules';
import {MATCH_RECORDINGS} from '../src/core/match_recordings';
import type {MotionManifest} from '../src/contracts';

const manifest:MotionManifest=JSON.parse(readFileSync('public/assets/motion.json','utf8'));
const specs = new Map(manifest.clips.map(c=>[c.name,c]));
const idle = {move:{x:0,z:0},sprint:false};
function chase(gap=1.65) {
  const m=new MatchSimulation(specs,42);
  m.restart('away');
  m.snap();
  m.snapElapsed=m.snapReceiveSeconds+.6;
  m.totalTime=2;
  m.passed=true;
  m.owner=7;
  m.controlled=3;
  m.defenseAssist=true;
  for(const p of m.players) p.position={x:10,z:-10};
  const d=m.players[3], c=m.players[7];
  d.position={x:0,z:-gap};
  c.position={x:0,z:0};
  d.velocity={x:0,z:5};
  c.velocity={x:0,z:5};
  d.stars=3;
  return {m,d,c};
}
test('last-line dive requires a runner, a narrow closing angle, no help or reachable stride, and a free team slot',()=>{
  for(const scenario of ['stride','angle','help','tooFar','stationary','last']){
    const {m,d,c}=chase(scenario==='tooFar'?1.86:1.65);
    if(scenario==='stride')d.velocity.z=7;
    if(scenario==='angle')d.velocity.x=6;
    if(scenario==='help')m.players[1].position={x:1,z:3};
    if(scenario==='stationary')c.velocity.z=0;
    assert.equal(m.requestFlagPull(3,'up',true),scenario==='last',scenario);
    if(scenario!=='last')continue;
    assert.equal(d.attempt?.dive,true);
    assert.ok(d.diveReadyAt!>=m.totalTime+2.5);
    const second=m.players[2];
    second.stars=3;second.position={x:.5,z:-1.65};second.velocity={x:0,z:5};
    assert.equal(m.requestFlagPull(2,'up',true),false);
    d.action=undefined;d.attempt=undefined;d.cooldown=0;
    d.velocity={x:0,z:5};
    m.totalTime+=2.49;
    assert.equal(m.requestFlagPull(3,'up',true),false);
    m.totalTime+=.02;
    assert.equal(m.requestFlagPull(3,'up',true),true);
  }
});
test('100 evenly spaced rolls per valid contact exercise both manual and AI hit gates',()=>{
  for (const mode of ['manualDive','aiDive','reach','blocked','evade','repeat']) {
    const dive=mode.endsWith('Dive');
    let successes=0;
    for(let i=0;i<100;i++){
      const {m,d,c}=chase(dive?1.65:1.1);
      c.isBlockedByDefenders=mode==='blocked';
      const evading=mode==='evade'||mode==='repeat';
      if(evading)c.evadeUntil=m.totalTime+1;
      if(mode==='repeat')c.lastDodge=m.totalTime-.3;
      const sim=m as unknown as {random:()=>number;contact:(a:NonNullable<typeof d.attempt>)=>void};
      let roll=0;
      sim.random=()=>evading && roll++===0 ? 0 : (i+.5)/100;
      assert.equal(mode==='manualDive'?m.requestFlagPull(3,'down',false,{x:0,y:1}):m.requestFlagPull(3,'up',true),true);
      assert.equal(d.attempt!.dive,dive);
      sim.contact(d.attempt!);
      if(m.lastResult==='拔旗')successes++;
      else if(evading)assert.equal(c.lastDodge,m.totalTime);
    }
    const expected=dive?92:mode==='blocked'?98:mode==='evade'?48:mode==='repeat'?71:94;
    assert.equal(successes,expected,mode);
  }
});
test('neutral movement resumes pocket and defense assignments on the next substep without issuing a pass',()=>{
  assert.equal(hasActivePlayerMoveInput({x:.12,z:0}),false);
  assert.equal(hasActivePlayerMoveInput({x:.09,z:.09}),true);
  for(const side of ['home','away'] as const){
    const m=new MatchSimulation(specs,81);
    m.restart(side);m.snap();m.snapElapsed=m.snapReceiveSeconds+1;
    const i=m.controlled;
    const p=m.players[i];
    const intents=(m as unknown as {aiIntents:typeof idle[]}).aiIntents;
    for (const x of [.121,1]) {
      m.step(1/60,{move:{x,z:0},sprint:true});
      assert.deepEqual(intents[i].move,{x,z:0});
      m.step(1/60,idle);
      const intent=intents[i];
      assert.ok(Math.hypot(intent.move.x,intent.move.z)>.05,side);
      assert.notEqual(intent.move.z,0);
      assert.equal(m.pendingPass,undefined);
    }
    assert.equal(m.controlled,i);
  }
});
test('field audio sources are packaged recordings only, no oscillator or generated noise in game, replay, training or OBS',()=>{
  for (const name of Object.values(MATCH_RECORDINGS).flat()) {
    for (const ext of ['mp3','ogg']) assert.ok(existsSync('public/assets/audio/match/'+name+'.'+ext),name);
  }
  for (const path of readdirSync('src',{recursive:true,encoding:'utf8'})) {
    if (/\.tsx?$/.test(path)) assert.doesNotMatch(readFileSync('src/'+path,'utf8'),/createOscillator\s*\(|new OscillatorNode|\.createBuffer\s*\(|playReplayWhoosh|playEvasionSwish|interceptionAirCue|playDiveFlagSnap/,path);
  }
});
