/** Core regression tests: run npm test. No renderer or browser required. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createDefaultRosters, LineupController, validateRosters, createFlagState, pullFlag, flagContact, createQbState, recordExchange, constrainQbRun, observeBallCrossing, canForwardPass, planPass, SkillCooldowns, chooseAiUniform, contrastRatio, colorDistance } from '../src/logic/index.ts';
import { requestGameFullscreen, registerGameServiceWorker } from '../pwa-client.ts';

test('independent 20-player roster swaps both units and preserves identity on repeated transitions', () => {
  const rosters=createDefaultRosters(), controller=new LineupController(rosters);
  assert.equal(new Set(Object.values(rosters).flatMap(t=>[...t.offense,...t.defense].map(p=>p.id))).size,20);
  assert.deepEqual(controller.lineup('home'),rosters.home.offense);
  const next=controller.switchPossession('away');
  assert.deepEqual(next.home,rosters.home.defense);
  assert.deepEqual(next.away,rosters.away.offense);
  assert.deepEqual(controller.switchPossession('away'),next);
  assert.deepEqual(controller.switchPossession('home').home,rosters.home.offense);
  const bad=createDefaultRosters();
  assert.throws(()=>validateRosters({...bad,home:{...bad.home,defense:bad.home.offense}}));
  assert.throws(()=>validateRosters({...bad,away:{...bad.away,offense:[]}}));
});
const defender={id:'d',team:'away',position:{x:0,y:1,z:0},yaw:0};
const carrier={id:'c',team:'home',position:{x:0,y:1,z:0.7},yaw:0,anchors:{left:{x:-0.2,y:1,z:0.7},right:{x:0.2,y:1,z:0.7}}};
test('flag reach is strict at boundary, behind attacker, vertically and at long range',()=>{
  assert.equal(flagContact(defender,carrier,'left'),true);
  assert.equal(flagContact({...defender,yaw:Math.PI},carrier,'left'),false);
  assert.equal(flagContact({...defender,team:'home'},carrier,'left'),false);
  assert.equal(flagContact({...defender,position:{x:0,y:3,z:0}},carrier,'left'),false);
  assert.equal(flagContact({...defender,position:{x:0,y:1,z:-5}},carrier,'left'),false);
  const edge={...carrier,anchors:{left:{x:0,y:1,z:0.85},right:carrier.anchors.right}};
  assert.equal(flagContact(defender,edge,'left'),true);
  assert.equal(flagContact(defender,{...edge,anchors:{...edge.anchors,left:{x:0,y:1,z:0.85001}}},'left'),false);
  assert.throws(()=>flagContact({...defender,yaw:NaN},carrier,'left'));
});
test('one pull removes only selected side; second side ends play once; drop position is copied',()=>{
  const first=pullFlag(createFlagState('c'),{defender,carrier,side:'left'});
  assert.equal(first.state.leftFlag,false); assert.equal(first.state.rightFlag,true);
  assert.deepEqual(first.events,[{type:'flag_pulled',playerId:'c',defenderId:'d',side:'left',dropPosition:carrier.anchors.left}]);
  assert.notEqual((first.events[0] as {dropPosition:unknown}).dropPosition,carrier.anchors.left);
  assert.equal(pullFlag(first.state,{defender,carrier,side:'left'}).events.length,0);
  const second=pullFlag(first.state,{defender,carrier,side:'right'});
  assert.deepEqual(second.events.map(e=>e.type),['flag_pulled','dead_ball']);
  assert.equal(pullFlag(second.state,{defender,carrier}).events.length,0);
  assert.equal(createFlagState('c').leftFlag,true);
});
test('QB is blocked at LOS in both directions until confirmed legal sole possession exchange',()=>{
  for (const direction of [1,-1] as const) {
    const state=createQbState('qb'), input={playerId:'qb',hasBall:true,position:{x:2,z:10+direction},leadingExtent:0.2};
    const blocked=constrainQbRun(state,input,10,direction);
    assert.equal(blocked.blocked,true); assert.equal(blocked.position.z,10-direction*0.2);
    const invalid=recordExchange(state,{fromId:'qb',toId:'rb',legal:false,kind:'pitch'});
    assert.equal(constrainQbRun(invalid,input,10,direction).blocked,true);
    const legal=recordExchange(state,{fromId:'qb',toId:'rb',legal:true,kind:'handoff'});
    assert.equal(constrainQbRun(legal,input,10,direction).blocked,false);
    assert.equal(constrainQbRun(state,{...input,hasBall:false},10,direction).blocked,false);
    assert.equal(constrainQbRun(state,{...input,playerId:'rb'},10,direction).blocked,false);
    const crossed=observeBallCrossing(legal,10+direction,10,direction);
    assert.equal(canForwardPass(observeBallCrossing(crossed,10-direction,10,direction)),false);
  }
  assert.equal(createQbState('qb').legalExchange,false);
});
test('pass scatter is seeded, bounded and increases with distance/running; faster default release',()=>{
  const near=planPass({x:0,z:0},{x:0,z:5},0,()=>0.5);
  const far=planPass({x:0,z:0},{x:0,z:25},1,()=>0.5);
  assert.ok(far.scatterRadius>near.scatterRadius);
  assert.ok(Math.hypot(far.target.x,far.target.z-25)<=far.scatterRadius);
  assert.ok(near.releaseSeconds<0.3);
  assert.deepEqual(far,planPass({x:0,z:0},{x:0,z:25},1,()=>0.5));
  assert.throws(()=>planPass({x:0,z:0},{x:0,z:5},0,()=>1));
});
test('cooldown rejects spam, exposes progress and ends at a fixed-step boundary',()=>{
  const c=new SkillCooldowns();
  assert.equal(c.activate('fancy',1),true); assert.equal(c.activate('fancy',1),false);
  c.step(0.5); assert.deepEqual(c.status('fancy'),{remaining:0.5,ready:false,progress:0.5});
  c.step(0.5); assert.equal(c.activate('fancy',1),true);
  c.reset(); assert.equal(c.status('fancy').ready,true); assert.throws(()=>c.step(-1));
});
test('color metrics and deterministic AI uniform avoid primary collisions',()=>{
  assert.equal(colorDistance('#000000','#000000'),0);
  assert.equal(contrastRatio('#ffffff','#000000'),21);
  for (const player of [{primary:'#ff0000',secondary:'#ffffff'},{primary:'#001155',secondary:'#111111'},{primary:'#fff4cf',secondary:'#ffb300'}]) {
    const ai=chooseAiUniform(player);
    assert.equal(ai.meetsThresholds,true);
    assert.ok(ai.distance>=0.5); assert.ok(ai.contrast>=3);
    assert.ok(contrastRatio(ai.primary,ai.secondary)>=4.5);
    assert.deepEqual(ai,chooseAiUniform(player));
  }
  assert.equal(chooseAiUniform({primary:'#777777',secondary:'#ffffff'},10,30).meetsThresholds,false);
  assert.throws(()=>chooseAiUniform({primary:'red',secondary:'#ffffff'}));
});
test('logic modules remain free of rendering, DOM, time and implicit randomness',()=>{
  const directory=new URL('../src/logic/',import.meta.url);
  for (const file of readdirSync(directory).filter(f=>f.endsWith('.ts'))) {
    const text=readFileSync(new URL(file,directory),'utf8');
    assert.doesNotMatch(text,/from\s+['"]three|\b(?:window|document|localStorage|setTimeout|requestAnimationFrame)\s*[.(]|Math\.random\s*\(/);
  }
});
test('fullscreen gracefully handles unsupported, rejection and installed mode',async()=>{
  const target={ownerDocument:{defaultView:{matchMedia:()=>({matches:false}),navigator:{}}}} as unknown as HTMLElement;
  assert.equal(await requestGameFullscreen(target),'unsupported');
  (target as unknown as {requestFullscreen:()=>Promise<void>}).requestFullscreen=async()=>{throw new Error('activation required');};
  assert.equal(await requestGameFullscreen(target),'denied');
  (target.ownerDocument.defaultView!.navigator as Navigator & {standalone:boolean}).standalone=true;
  assert.equal(await requestGameFullscreen(target),'standalone');
  assert.equal(await registerGameServiceWorker('http://example.com/',{} as Navigator),undefined);
});
test('worker offline navigation returns a response even without cache; manifest icons have declared sizes',async()=>{
  const handlers=new Map<string,(event:unknown)=>void>();
  runInNewContext(readFileSync(new URL('../sw.js',import.meta.url),'utf8'),{
    self:{registration:{scope:'https://example.com/game/'},addEventListener:(name:string,fn:(event:unknown)=>void)=>handlers.set(name,fn)},
    URL,Response,fetch:async()=>{throw new Error('offline');},caches:{open:async()=>({match:async()=>undefined})},
  });
  let result:Promise<Response> | undefined;
  handlers.get('fetch')!({request:{url:'https://example.com/game/',method:'GET',mode:'navigate'},respondWith:(value:Promise<Response>)=>result=value});
  assert.equal((await result!).status,503);
  assert.equal((await result!).headers.get('content-disposition'),'inline');

  // Verify empty 0-byte body or attachment header from CDN never triggers a browser .htm download
  const handlers2=new Map<string,(event:unknown)=>void>();
  let callCount=0;
  runInNewContext(readFileSync(new URL('../sw.js',import.meta.url),'utf8'),{
    self:{registration:{scope:'https://example.com/game/'},addEventListener:(name:string,fn:(event:unknown)=>void)=>handlers2.set(name,fn)},
    URL,Response,
    fetch:async()=>{
      callCount++;
      if(callCount===1)return new Response('',{status:200,headers:{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="download.htm"'}});
      return new Response('<!doctype html><html><body>OK</body></html>',{status:200,headers:{'Content-Type':'application/octet-stream','Content-Disposition':'attachment'}});
    },
    caches:{open:async()=>({match:async()=>undefined,put:async()=>{}})},
  });
  let navRes:Promise<Response> | undefined;
  handlers2.get('fetch')!({request:{url:'https://example.com/game/',method:'GET',mode:'navigate'},respondWith:(value:Promise<Response>)=>navRes=value});
  const sanitized=await navRes!;
  assert.equal(sanitized.status,200);
  assert.equal(sanitized.headers.get('content-type'),'text/html; charset=utf-8');
  assert.equal(sanitized.headers.get('content-disposition'),'inline');
  assert.ok((await sanitized.text()).includes('OK'));

  const manifest=JSON.parse(readFileSync(new URL('../manifest.json',import.meta.url),'utf8'));
  for (const icon of manifest.icons) {
    const png=readFileSync(new URL('../'+icon.src,import.meta.url));
    assert.equal(png.readUInt32BE(16)+'x'+png.readUInt32BE(20),icon.sizes);
  }
});
