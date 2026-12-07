/**
 * Wave 2 pure-module regressions. Run: npx tsx --test src/logic/tests/wave2.test.mjs
 * Tests live inside the authorized logic directory; no changes to shared test scripts or package files.
 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {PlayerNames,AnnouncementBus,MatchStats,netYards,AudioRouter,TacticEditor,fromOffensePlay,clampTacticPoint,choosePerformancePolicy,detectMobile} from '../index.ts';
import {OFFENSE_PLAYS} from '../../core/playbook.ts';
const defaults=[
  {id:'qb',name:'默认四分卫',number:12,gender:'female',team:'home'},
  {id:'wr',name:'默认接球手',number:8,gender:'male',team:'home'},
  {id:'def',name:'默认防守者',number:3,gender:'female',team:'away'},
];
test('names are isolated session memory; subscriptions/reset and fresh instances restore defaults',()=>{
  const names=new PlayerNames(defaults), changed=[];
  const unsubscribe=names.subscribe(p=>changed.push(p));
  names.rename('qb','  小林  ');
  assert.equal(names.get('qb').name,'小林');
  assert.equal(new PlayerNames(defaults).get('qb').name,'默认四分卫');
  assert.equal(defaults[0].name,'默认四分卫');
  const snapshot=names.get('qb');snapshot.name='outside';
  assert.equal(names.get('qb').name,'小林');
  assert.throws(()=>names.rename('qb',' '));
  assert.throws(()=>names.rename('qb','a'.repeat(25)));
  assert.throws(()=>names.rename('qb','bad\nname'));
  assert.throws(()=>names.rename('unknown','name'));
  names.reset('qb');assert.equal(changed.at(-1).name,'默认四分卫');
  unsubscribe();names.rename('qb','阿星');assert.equal(changed.length,2);
  names.reset();assert.equal(names.get('qb').name,'默认四分卫');
});
test('queued and currently displayed notices resolve CURRENT name, number and action',()=>{
  const names=new PlayerNames(defaults), bus=new AnnouncementBus(names,2);
  assert.equal(bus.publish('a','wr','catch'),true);
  assert.equal(bus.publish('a','wr','catch'),false);
  names.rename('wr','新接球手');
  const [notice]=bus.drain();
  assert.equal(notice.name,'新接球手');assert.equal(notice.number,8);assert.equal(notice.action,'catch');
  assert.ok(notice.holdSeconds>=4);
  names.rename('wr','第二次改名');assert.equal(bus.resolve(notice).name,'第二次改名');
  bus.publish('b','qb','touchdown');bus.publish('c','def','flag_pull');bus.publish('d','def','interception');
  assert.deepEqual(bus.drain().map(e=>e.eventId),['c','d']);
  assert.equal(bus.drain().length,0);
});
test('stats aggregate one match, deduplicate, preserve signed net gains and late-bound names',()=>{
  const names=new PlayerNames(defaults), stats=new MatchStats(names);
  const attempt={id:'a',type:'pass_attempt',passId:'pass1',passerId:'qb'};
  assert.equal(stats.consume(attempt),true);assert.equal(stats.consume(attempt),false);
  stats.consume({id:'b',type:'pass_complete',passId:'pass1',receiverId:'wr',yards:12});
  stats.consume({id:'c',type:'pass_attempt',passId:'pass2',passerId:'qb'});
  stats.consume({id:'d',type:'pass_incomplete',passId:'pass2'});
  stats.consume({id:'e',type:'rush',playerId:'wr',yards:-2});
  stats.consume({id:'f',type:'touchdown',playerId:'wr'});
  stats.consume({id:'g',type:'flag_pull',playerId:'def'});
  stats.consume({id:'h',type:'flag_pull',playerId:'def'});
  names.rename('wr','赛后新名');
  const rows=stats.finish(), qb=rows.find(p=>p.id==='qb'), wr=rows.find(p=>p.id==='wr');
  assert.equal(qb.passAttempts,2);assert.equal(qb.passCompletions,1);assert.equal(qb.completionRate,0.5);assert.equal(qb.passingYards,12);
  assert.equal(wr.name,'赛后新名');assert.equal(wr.receptions,1);assert.equal(wr.advancementYards,10);assert.equal(wr.touchdowns,1);
  assert.equal(rows.find(p=>p.id==='def').flagPulls,2);
  assert.equal(stats.announcements.drain().find(e=>e.action==='touchdown').name,'赛后新名');
  wr.receptions=99;assert.equal(stats.snapshot().find(p=>p.id==='wr').receptions,1);
  assert.throws(()=>stats.consume({id:'late',type:'rush',playerId:'wr',yards:1}));
  assert.equal(stats.consume(attempt),false);
  names.rename('wr','结算表实时名');assert.equal(stats.snapshot().find(p=>p.id==='wr').name,'结算表实时名');
  assert.equal(new MatchStats(names).snapshot().find(p=>p.id==='wr').receptions,0);
});
test('invalid stats events are atomic; pending passes must resolve; both field directions use yard scale once',()=>{
  const stats=new MatchStats(new PlayerNames(defaults));
  stats.consume({id:'a',type:'pass_attempt',passId:'p',passerId:'qb'});
  assert.throws(()=>stats.finish());
  assert.throws(()=>stats.consume({id:'b',type:'pass_complete',passId:'p',receiverId:'def',yards:3}));
  assert.equal(stats.snapshot().find(p=>p.id==='qb').passCompletions,0);
  stats.consume({id:'b',type:'pass_complete',passId:'p',receiverId:'wr',yards:3});
  assert.throws(()=>stats.consume({id:'c',type:'pass_complete',passId:'p',receiverId:'wr',yards:3}));
  const yac={id:'yac',type:'receiving_gain',passId:'p',yards:2};
  assert.equal(stats.consume(yac),true);assert.equal(stats.consume(yac),false);
  assert.equal(stats.snapshot().find(p=>p.id==='wr').receivingYards,5);
  assert.equal(stats.snapshot().find(p=>p.id==='qb').passingYards,5);
  assert.equal(stats.snapshot().find(p=>p.id==='wr').receptions,1);
  assert.throws(()=>stats.consume({id:'bad-yac',type:'receiving_gain',passId:'unknown',yards:2}));
  assert.throws(()=>stats.consume({id:'d',type:'rush',playerId:'wr',yards:NaN}));
  assert.equal(netYards(10,1.5,-1),10);assert.equal(netYards(1.5,10,1),10);
  assert.throws(()=>netYards(0,1,1,0));
});
const catalog=Object.fromEntries(['sprint','flag','touchdown','fall'].map(key=>[key,{male:'male/'+key,female:'female/'+key}]));
test('audio routes gender, globally throttles same effect and caps simultaneous voices',()=>{
  const router=new AudioRouter(catalog,0.12,2);
  router.drain();
  assert.equal(router.effect('flag',{gender:'female'}),true);
  assert.equal(router.effect('flag',{gender:'male'}),false);
  assert.equal(router.effect('fall',{gender:'male'}),true);
  assert.equal(router.effect('sprint',{gender:'male'}),false);
  assert.deepEqual(router.drain().map(c=>c.resourceId),['female/flag','male/fall']);
  router.step(0.7);
  assert.equal(router.drain().filter(c=>c.type==='stop').length,2);
  assert.equal(router.effect('flag',{gender:'male'}),true);
  assert.equal(router.drain()[0].resourceId,'male/flag');
  assert.throws(()=>router.effect('flag',{gender:'unknown'}));
});
test('audio music/SFX volumes are independent and music never switches with player gender',()=>{
  const router=new AudioRouter(catalog);router.drain();
  router.setVolume('music',0.2);router.setVolume('sfx',0);
  assert.equal(router.getVolume('music'),0.2);assert.equal(router.getVolume('sfx'),0);
  assert.equal(router.effect('touchdown',{gender:'female'}),false);
  router.playMusic('theme');router.playMusic('theme');
  assert.equal(router.drain().filter(c=>c.type==='play').length,1);
  router.playMusic('other');assert.deepEqual(router.drain().map(c=>c.type),['stop','play']);
  router.stopAll();assert.equal(router.drain().length,1);
  assert.throws(()=>router.setVolume('music',1.1));assert.throws(()=>router.step(-1));
});
const tactic=()=>({id:'custom',name:'自定义',side:'offense',formation:{wr:{x:0,z:0}},routes:[{playerId:'wr',waypoints:[{x:0,z:1},{x:1,z:2}]}]});
test('tactic edits add/move/delete nodes; invalid edits never mutate draft and saved copies stay isolated',()=>{
  const e=new TacticEditor(tactic());
  e.insertNode('wr',1,{x:0.5,z:1.5});e.moveNode('wr',1,{x:0.8,z:1.5});e.removeNode('wr',0);
  assert.equal(e.snapshot().routes[0].waypoints.length,2);
  const before=e.snapshot();
  assert.throws(()=>e.moveNode('wr',0,{x:100,z:0}));
  assert.throws(()=>e.moveNode('wr',-1,{x:0,z:0}));
  assert.throws(()=>e.insertNode('wr',0,{x:Infinity,z:0}));
  assert.throws(()=>e.insertNode('wr',0,{...before.routes[0].waypoints[0]}));
  assert.deepEqual(e.snapshot(),before);
  e.save(before);before.routes[0].waypoints[0].x=99;
  assert.notEqual(e.load('custom').routes[0].waypoints[0].x,99);
  const listed=e.list('offense');listed[0].formation.wr.x=99;
  assert.equal(e.load('custom').formation.wr.x,0);
  assert.equal(e.list('defense').length,0);
  assert.deepEqual(clampTacticPoint({x:100,z:-100}),{x:13.35,z:-29.75});
  e.setFormation('new',{x:1,z:0});e.addRoute('new');e.insertNode('new',0,{x:1,z:1});
  assert.throws(()=>e.addRoute('new'));
  assert.equal(e.delete('custom'),true);assert.throws(()=>e.load('custom'));
});
test('every existing offense preset converts through the shared world route builder in both directions',()=>{
  const ids={QB:'qb',C:'c',X:'x',Y:'y',Z:'z'};
  for (const play of OFFENSE_PLAYS) for (const direction of [1,-1]) {
    const tactic=fromOffensePlay(play,ids,-direction*17,direction);
    const editor=new TacticEditor(tactic);editor.save(tactic);
    assert.equal(tactic.routes.length,4);assert.equal(Object.keys(tactic.formation).length,5);
    assert.deepEqual(editor.load(play.id),tactic);
    assert.ok(tactic.routes.every(r=>r.waypoints.length>0 && r.waypoints.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.z))));
  }
});
test('device policy is deterministic; all tiers preserve subjects/UI/simulation while only reducing surroundings',()=>{
  const low=choosePerformancePolicy({mobile:true}), mid=choosePerformancePolicy({mobile:true,memoryGB:8,logicalCores:8}), desktop=choosePerformancePolicy({});
  assert.equal(low.tier,'mobile-low');assert.equal(mid.tier,'mobile-mid');assert.equal(desktop.tier,'desktop');
  assert.deepEqual(low.preserve,desktop.preserve);assert.equal(low.simulationHz,60);assert.equal(low.surroundings.castShadows,false);
  assert.equal(mid.surroundings.decorations,false);assert.ok(mid.surroundings.textureMaxSize<desktop.surroundings.textureMaxSize);
  assert.equal(detectMobile({platform:'MacIntel',maxTouchPoints:5}),true);
  assert.equal(detectMobile({userAgent:'Android'}),true);assert.equal(detectMobile({mobile:false,userAgent:'Android'}),false);
  assert.equal(choosePerformancePolicy({},'mobile-mid').tier,'mobile-mid');
  assert.throws(()=>choosePerformancePolicy({memoryGB:NaN}));
});
test('Wave 2 modules have no renderer, browser storage, implicit clock or randomness dependencies',()=>{
  const root=new URL('../',import.meta.url);
  for (const file of readdirSync(root).filter(f=>f.endsWith('.ts'))) {
    const content=readFileSync(new URL(file,root),'utf8');
    assert.doesNotMatch(content,/from\s+['"]three|\b(?:window|document|localStorage|sessionStorage|indexedDB|performance)\s*[.(]|Math\.random\s*\(|\b(?:setTimeout|setInterval|requestAnimationFrame)\s*\(/,file);
  }
});
