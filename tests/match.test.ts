import{test}from'node:test';import assert from'node:assert/strict';import{readFileSync}from'node:fs';import{MatchSimulation,FIELD,STARS}from'../src/core/match.ts';import{STEP,angleDelta}from'../src/core/simulation.ts';import{StickRecognizer}from'../src/controllers/stick_gestures.ts';import type{MotionManifest,PlayerIntent}from'../src/contracts/index.ts';
const manifest:MotionManifest=JSON.parse(readFileSync(new URL('../public/assets/motion.json',import.meta.url),'utf8'));const specs=new Map(manifest.clips.map(c=>[c.name,c]));const idle:PlayerIntent={move:{x:0,z:0},sprint:true};const advance=(m:MatchSimulation,seconds:number,input=idle)=>{for(let i=0;i<Math.round(seconds/STEP);i++)m.step(STEP,input);};
test('right stick distinguishes immediate singles, doubles, reversals, circles and down-hold release',()=>{
 const r=new StickRecognizer();r.start(0,0,0);r.end(-40,0,70);assert.equal(r.read(100),'left');assert.equal(r.read(330),undefined);
 r.start(0,0,400);r.end(40,0,450);assert.equal(r.read(451),'right');r.start(0,0,500);r.end(40,0,550);assert.equal(r.read(551),'right_right');
 r.start(0,0,700);r.move(-40,0,730);r.end(10,0,770);assert.equal(r.read(771),'left_right');
 r.start(35,0,900);for(let i=1;i<=32;i++){const a=i/32*Math.PI*2;r.move(Math.cos(a)*35,Math.sin(a)*35,900+i*8);}r.end(35,0,1170);assert.equal(r.read(1171),'circle_cw');
 r.start(0,0,1400);r.move(0,45,1500);assert.equal(r.read(1770),'duck_start');r.end(0,45,1800);assert.equal(r.read(1801),'duck_end');r.reset();assert.equal(r.read(9000),undefined);
});
test('pass rules: snap required, QB behind LOS, once-only release, eligible teammates only',()=>{
 const m=new MatchSimulation(specs);assert.equal(m.requestPass(2),false);m.snap();advance(m,.57);assert.equal(m.requestPass(0),false);assert.equal(m.requestPass(6),false);m.players[0].position.z=m.los-1;assert.equal(m.requestPass(2),false);m.players[0].position.z=m.los+2;assert.equal(m.requestPass(2),true);assert.equal(m.requestPass(3),false);advance(m,.15);assert.equal(m.owner,0);assert.ok(m.pendingPass);advance(m,.5);assert.equal(m.owner,null);assert.ok(m.flight);assert.equal(m.requestPass(3),false);
});
test('four dead downs change possession; next lineup and restart clear ball and action state',()=>{
 const m=new MatchSimulation(specs);for(let down=1;down<=4;down++){assert.equal(m.down,down);m.snap();m.players[0].position.z=m.los;for(const p of m.players)if(p.team==='away'){p.cooldown=100;p.recovery=100;};for(let t=0;t<60*19&&m.phase!=='dead';t++)m.step(STEP,idle);assert.equal(m.phase,'dead');for(const p of m.players)if(p.recovery>10)p.recovery=0;m.gesture('tap');}
 assert.equal(m.possession,'away');assert.equal(m.phase,'ready');assert.equal(m.owner,5);assert.equal(m.controlled,0);assert.equal(m.down,1);assert.equal(m.los,-17,'IFAF turnover on downs starts from own 5-yard line');m.restart();assert.equal(m.owner,0);assert.equal(m.possession,'home');assert.equal(m.players.length,10);assert.ok(m.players.every(p=>!p.action&&!p.visual&&!p.attempt));
});
test('touchdown scores once, one point try follows, first down crosses midfield and clock ends a full match',()=>{
 const m=new MatchSimulation(specs);m.snap();m.players[0].position.z=-FIELD.goal-.05;m.step(STEP,idle);assert.equal(m.score.home,6);advance(m,.8);assert.equal(m.score.home,6);m.gesture('tap');assert.equal(m.extra,true);assert.equal(m.down,1);m.snap();m.players[0].position.z=-FIELD.goal-.05;m.step(STEP,idle);assert.equal(m.score.home,7);m.gesture('tap');assert.equal(m.possession,'away');
 const game=new MatchSimulation(specs,47);let sawDefense=false,sawFlight=false,sawCatch=false;for(let i=0;i<60*650&&game.phase!=='over';i++){if(game.phase==='ready')game.snap();if(game.possession==='home'&&game.playClock>.3&&game.eligible(4))game.requestPass(4);game.step(STEP,idle);sawDefense ||=game.possession==='away';sawFlight ||=game.phase==='flight';sawCatch ||=game.owner!==null&&game.players[game.owner].slot>0;for(const p of game.players)assert.ok(Number.isFinite(p.position.x+p.position.z+p.yaw));}assert.equal(game.phase,'over');assert.equal(game.half,2);assert.ok(sawDefense&&sawFlight&&sawCatch);
});
test('single-shot duck step runs strictly for original clip.duration and exits cleanly; star gates and cooldown apply',()=>{
 const m=new MatchSimulation(specs);m.snap();m.players[0].stars=3;m.gesture('duck_start');assert.equal(m.players[0].duck,true);advance(m,.7,{move:{x:1,z:0},sprint:true});assert.ok(m.players[0].speed<=5.75*1.06*1.2+.1);m.gesture('duck_end');assert.equal(m.players[0].duck,true,'releasing key must not prematurely cut fixed-duration duck');advance(m,1.5,{move:{x:-1,z:0},sprint:true});assert.equal(m.players[0].duck,false,'duck must exit cleanly once original clip.duration elapses');assert.ok(m.players[0].speed>3);assert.ok(STARS[2].cooldown<STARS[0].cooldown);
 m.restart();m.snap();m.players[0].stars=1;m.gesture('duck_start');assert.equal(m.players[0].duck,false);m.gesture('up_up');assert.equal(m.players[0].visual,undefined);
});
test('rusher stays facing QB and reverse input before crossing causes a slow approach',()=>{
 const m=new MatchSimulation(specs);m.setDefensePlan('D01');m.restart('away');m.snap();const p=m.players[0],qb=m.players[m.quarterback];const start=Math.hypot(p.position.x-qb.position.x,p.position.z-qb.position.z);advance(m,.5,{move:{x:0,z:1},sprint:true});const end=Math.hypot(p.position.x-qb.position.x,p.position.z-qb.position.z);assert.ok(end<start);assert.ok(p.speed<2);assert.ok(Math.abs(angleDelta(p.yaw,Math.atan2(qb.position.x-p.position.x,qb.position.z-p.position.z)))<.1);
});
test('flag input is directional and human defenders never auto-pull; midfield grants a new series',()=>{
 const m=new MatchSimulation(specs);m.setDefensePlan('D01');m.restart('away');m.snap();for(const p of m.players)if(p.id!=='0')p.recovery=100;const r=m.players[0],qb=m.players[5];r.stars=1;r.position={x:0,z:0};r.yaw=0;qb.position={x:0,z:.8};advance(m,1.1);assert.equal(m.phase,'live');m.gesture('up');advance(m,1.1);assert.equal(m.phase,'dead');assert.equal(m.lastResult,'拔旗');
 const drive=new MatchSimulation(specs);drive.snap();drive.players[0].position={x:FIELD.halfWidth+.2,z:-.5};drive.step(STEP,idle);assert.equal(drive.phase,'dead');drive.gesture('tap');assert.equal(drive.down,1);assert.equal(drive.firstDown,-FIELD.goal);
});
test('standing in own end zone is legal until the play ends; a dead ball there awards safety once',()=>{
 const m=new MatchSimulation(specs);m.snap();m.players[0].position.z=FIELD.goal+.5;m.step(STEP,idle);assert.equal(m.phase,'live');assert.equal(m.score.away,0);m.players[0].position.x=FIELD.halfWidth+.2;m.step(STEP,idle);assert.equal(m.lastResult,'安全分 +2');assert.equal(m.score.away,2);advance(m,.3);assert.equal(m.score.away,2);m.gesture('tap');assert.equal(m.possession,'away');assert.equal(m.los,-17);
});
test('a second swipe upgrades an immediate hip turn without bypassing subsequent cooldown',()=>{
 const m=new MatchSimulation(specs);m.snap();const p=m.players[0];p.stars=3;m.gesture('left');assert.equal(p.action?.kind,'spin_left');advance(m,.1);m.gesture('left_left');assert.equal(p.action?.kind,'juke');const serial=p.actionSerial;m.gesture('right_right');assert.equal(p.actionSerial,serial);
});
test('dead-ball lineup cannot interrupt a dive landing and the full authored recovery',()=>{
 let match:MatchSimulation|undefined;for(let seed=1;seed<30;seed++){const candidate=new MatchSimulation(specs,seed);candidate.restart('away');candidate.snap();candidate.players[0].stars=3;candidate.gesture('up');if(candidate.players[0].action?.kind==='dive'){match=candidate;break;}}
 assert.ok(match);const m=match;m.players[5].position.z=FIELD.goal+.1;m.step(STEP,idle);assert.equal(m.phase,'dead');m.gesture('tap');assert.equal(m.phase,'dead');let recoveryFrames=0;for(let i=0;i<60*5&&m.phase==='dead';i++){m.step(STEP,idle);if(m.players[0].recovery>0)recoveryFrames++;}assert.ok(recoveryFrames>=118);assert.equal(m.players[0].recovery,0);assert.equal(m.players[0].action,undefined);assert.equal(m.phase,'ready');
});
test('double snap tap on defense does not trigger an immediate LB dive right after snap',()=>{
 for(let seed=1;seed<20;seed++){const m=new MatchSimulation(specs,seed);m.setDefensePlan('D01');m.restart('away');m.gesture('tap');assert.equal(m.phase,'live');m.gesture('tap');assert.equal(m.players[0].action,undefined);assert.equal(m.players[0].attempt,undefined);}
});
