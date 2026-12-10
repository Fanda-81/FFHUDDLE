/** Run: npx tsx --test src/logic/tests/receiving.test.mjs */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {MatchSimulation,FIELD} from '../../core/match.ts';
import {canReceiveBall,receptionContact,receivingLateral,rollCatchHeight,selectReception,prepareReceptionClock} from '../receiving.ts';
const manifest=JSON.parse(readFileSync(new URL('../../../public/assets/motion.json',import.meta.url),'utf8'));
const specs=new Map(manifest.clips.map(c=>[c.name,c]));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,a+' != '+b);
test('Godot catch heights and cutoffs are preserved, with externally supplied random only',()=>{
  assert.equal(rollCatchHeight(true,()=>0.57),2.34);
  assert.equal(rollCatchHeight(true,()=>0.58),1.22);
  assert.equal(rollCatchHeight(true,()=>0.9),0.62);
  assert.equal(rollCatchHeight(false,()=>0.58),0.62);
  assert.throws(()=>rollCatchHeight(true,()=>1));
});
test('motion selection follows actual height and body-relative lateral offset, never random fancy chance',()=>{
  assert.equal(selectReception({height:.62,lateral:0,edgeDistance:5},specs).kind,'low_catch');
  assert.equal(selectReception({height:2.34,lateral:0,edgeDistance:5},specs).kind,'jump_catch');
  assert.equal(selectReception({height:1.22,lateral:0,edgeDistance:5},specs).kind,'catch');
  assert.equal(selectReception({height:1.22,lateral:0.7,edgeDistance:5},specs).kind,'one_hand');
  near(receivingLateral({x:0,z:0},Math.PI,{x:1,z:0}),-1);
  assert.equal(selectReception({height:1.22,lateral:-.8,edgeDistance:.3,anatomicalRightSign:1},specs).requestedClip,'sideline_catch_left');
  assert.equal(selectReception({height:.62,lateral:0,edgeDistance:5},new Map([['catch',specs.get('catch')]])).kind,'catch');
});
test('strict range rejects distant/high/out-of-bounds/recovering receivers',()=>{
  const input={player:{x:0,z:0},ball:{x:0,y:1.22,z:0.5},kind:'catch',available:true,halfWidth:FIELD.halfWidth,halfLength:FIELD.halfLength};
  assert.equal(canReceiveBall(input),true);
  assert.equal(canReceiveBall({...input,ball:{x:2,y:1.22,z:0}}),false);
  assert.equal(canReceiveBall({...input,ball:{x:0,y:3,z:0}}),false);
  assert.equal(canReceiveBall({...input,available:false}),false);
  assert.equal(canReceiveBall({...input,player:{x:14,z:0},ball:{x:14,y:1.22,z:0}}),false);
  assert.equal(canReceiveBall({...input,kind:'jump_catch',ball:{x:0,y:2.34,z:0}}),true);
  assert.equal(canReceiveBall({...input,kind:'low_catch',ball:{x:0,y:.62,z:0}}),true);
});
function matchFlight(kind='catch',height=1.22) {
  const m=new MatchSimulation(specs,123);m.snap();
  for(const p of m.players) {p.position={x:10,z:10};p.velocity={x:0,z:0};p.action=undefined;p.attempt=undefined;p.recovery=0;}
  m.players[2].position={x:0,z:0};m.phase='flight';m.owner=null;
  m.flight={from:{x:0,y:1.48,z:5},to:{x:0,y:height,z:0},elapsed:0,duration:1,arcHeight:1,drag:.22,gravityScale:1,high:height>1.65,charge:0.5,target:2,catchKind:kind,anticipated:false,tested:new Set()};
  return m;
}
test('full simulation resolves catch at the authored contact frame without restarting visual serial',()=>{
  for(const [kind,height] of [['catch',1.22],['low_catch',.62],['jump_catch',2.34],['one_hand',1.22]]) {
    const m=matchFlight(kind,height);
    m.advanceFlight(.5);
    const serial=m.players[2].visual?.serial;
    m.advanceFlight(.5);
    assert.equal(m.owner,2);assert.equal(m.phase,'live');
    near(m.players[2].visual.elapsed,receptionContact(specs.get(kind)).seconds);
    assert.equal(m.players[2].visual.rate,1);
    if(serial!==undefined) assert.equal(m.players[2].visual.serial,serial);
    assert.equal(m.flight,undefined);
  }
});
test('actual flight cannot hand a ball to a 2m-away or recovering target',()=>{
  for(const blocked of ['distance','recovery']) {
    const m=matchFlight();
    if(blocked==='distance') m.players[2].position.x=2;
    else m.players[2].recovery=1;
    m.advanceFlight(1);
    assert.equal(m.owner,null);assert.equal(m.phase,'dead');assert.equal(m.lastResult,'传球未完成');
  }
});
test('preparation clocks preserve estimated markers and timing remains bounded at short flight windows',()=>{
  const plan=selectReception({height:.62,lateral:0,edgeDistance:2},specs);
  assert.equal(plan.estimated,true);
  for(const remaining of [.05,.3,.58]) {
    const clock=prepareReceptionClock(plan,remaining);
    assert.ok(clock.rate>=.75&&clock.rate<=3);assert.ok(clock.elapsed>=0);
  }
  assert.equal(receptionContact({...specs.get('catch'),event_seconds:undefined}).estimated,true);
});
test('motion source inventory is exhaustive for the captured active registry and excludes retired files',()=>{
  const audit=JSON.parse(readFileSync(new URL('../motion_source_audit.json',import.meta.url),'utf8'));
  assert.equal(audit.sources.length,39);assert.equal(audit.webRuntimeClips,29);
  assert.equal(audit.sources.filter(s=>s.status==='exported').length,22);
  assert.ok(audit.sources.every(s=>s.resourcePresent&&!s.godotResource.includes('retired')&&s.selectedTake>=0));
  assert.ok(audit.sources.some(s=>s.label.includes('边线')&&s.status==='needs_shared_export'));
  assert.ok(audit.sources.some(s=>s.label.includes('接球控制脚步倒地')&&s.status==='needs_shared_export'));
});
test('male and female consume exactly the same receiving plan and source timing',()=>{
  const context={height:2.34,lateral:0.2,edgeDistance:3};
  const male=selectReception({...context,gender:'male'},specs);
  const female=selectReception({...context,gender:'female'},specs);
  assert.deepEqual(male,female);
  const audit=JSON.parse(readFileSync(new URL('../motion_source_audit.json',import.meta.url),'utf8'));
  assert.equal(audit.animationPolicy,'one_shared_action_set_for_all_genders');
  assert.ok(!audit.sources.some(s=>s.status==='needs_gender_pair_export'));
  assert.ok(audit.additionalLabSources.some(s=>s.sourceId==='FlatDiveLeft'));
});
