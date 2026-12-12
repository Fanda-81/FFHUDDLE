import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {AnimationMixer,Vector3,Bone} from 'three';
import {loadNumericAsset} from '../tools/numeric_asset';
import {sampleGodotPass,solvePassTrajectory,chargeFromHoldMs,chooseQbPass} from '../src/core/passing';
import {AutoMatchSeries} from '../src/core/auto_match_series';
import {MatchSimulation} from '../src/core/match';
import type {MotionManifest} from '../src/contracts';
test('Godot charge thresholds and parabolic progress with the Web match lob timing curve',()=>{
 assert.equal(chargeFromHoldMs(120),0);assert.equal(chargeFromHoldMs(375),.5);assert.equal(chargeFromHoldMs(750),1);
 for(const d of [5,10,20,35])for(const charge of [0,.5,1]){
 const s=solvePassTrajectory({x:0,z:0},{x:0,z:d},{x:0,z:0},charge,{x:30,z:60});
 const effCharge=charge>=.5&&d>15*0.9144?0:charge;
 assert.equal(s.charge, effCharge);
 if (effCharge===0) assert.ok(s.duration >= .55 && s.duration <= 2.2);
 else assert.ok(s.duration >= .12 && s.duration < .55);
 const from={x:0,y:1.48,z:0},to={x:0,y:1.22,z:d};
 const end=sampleGodotPass(from,to,s.duration,s.duration,s.drag,s.gravityScale);
 assert.deepEqual(end.position,to);
 for(let i=0;i<=100;i++){
 const t=i/100*s.duration,u=(1-Math.exp(-s.drag*t))/(1-Math.exp(-s.drag*s.duration));
 const expected=(1-u)**2*from.y+2*(1-u)*u*((from.y+to.y)/2+9.8*s.gravityScale*s.duration**2/4)+u*u*to.y;
 const p=sampleGodotPass(from,to,s.duration,t,s.drag,s.gravityScale);
 assert.ok(Math.abs(p.position.y-expected)<1e-10);
 }
 if(d<=10&&charge===1)assert.ok(s.arcHeight<.1,'short bullet must not acquire old artificial high arc');
 }
 assert.equal(chooseQbPass(8,1,0),'quick_pass');assert.equal(chooseQbPass(20,1,1),'pass_left');
 assert.equal(chooseQbPass(20,1,-1),'pass_right');assert.equal(chooseQbPass(20,0,0,.8),'lob_pass_2');
});
test('new QB clips drive real male/female skeletons with valid source event metadata',async()=>{
 const qb:MotionManifest=JSON.parse(readFileSync(new URL('../public/assets/qb/motion.json',import.meta.url),'utf8'));
 assert.equal(qb.clips.length,7);
 for(const gender of ['male','female']){
 const base=await loadNumericAsset(new URL('../public/assets/'+(gender==='male'?'player-runtime.glb':'player-female-runtime.glb'),import.meta.url));
 const extra=await loadNumericAsset(new URL('../public/assets/qb/'+gender+'.glb',import.meta.url));
 const hand=base.scene.getObjectByName('mixamorig_RightHand') as Bone;assert.ok(hand);
 const mixer=new AnimationMixer(base.scene);
 for(const clip of extra.animations){
 const spec=qb.clips.find(s=>s.name===clip.name)!;assert.ok(spec&&spec.event_seconds!>=0&&spec.event_seconds!<clip.duration);
 const action=mixer.clipAction(clip).play();mixer.setTime(0);base.scene.updateMatrixWorld(true);const a=hand.getWorldPosition(new Vector3());
 mixer.setTime(clip.duration*.5);base.scene.updateMatrixWorld(true);const b=hand.getWorldPosition(new Vector3());
 assert.ok(a.distanceTo(b)>.002,gender+' '+clip.name+' must move real wrist');action.stop();
 }
 }
});
test('continuous series runs repeated complete games, rotates distinct kits, resets score/clock/ball',()=>{
 const base:MotionManifest=JSON.parse(readFileSync(new URL('../public/assets/motion.json',import.meta.url),'utf8'));
 const qb:MotionManifest=JSON.parse(readFileSync(new URL('../public/assets/qb/motion.json',import.meta.url),'utf8'));
 const specs=new Map([...base.clips,...qb.clips].map(s=>[s.name,s]));
 const series=new AutoMatchSeries();series.configure({mode:'loop',homeKit:0,awayKit:1,rotateHome:true,rotateAway:true,halfSeconds:5});
 const m=new MatchSimulation(specs);const kits=new Set<number>();
 for(let n=0;n<6;n++){
 const round=series.nextRound(7);assert.notEqual(round.homeKit,round.awayKit);kits.add(round.homeKit);
 m.halfSeconds=round.halfSeconds;m.restart();m.setAutoPlay(true);
 assert.equal(m.score.home+m.score.away,0);assert.equal(m.clock,5);assert.equal(m.owner,0);
 let frames=0;while(m.phase!=='over'&&frames++<60*180)m.step(1/60,{move:{x:0,z:0},sprint:false});
 assert.equal(m.phase,'over','round '+n+' must finish without player intervention');
 }
 assert.equal(series.round,6);assert.ok(kits.size>1);
});
