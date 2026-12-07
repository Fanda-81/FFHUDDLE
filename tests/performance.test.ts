import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {BoxGeometry,Group,Mesh,MeshBasicMaterial,Box3,Vector3} from 'three';
import {createDatabase,matchDatabase,FEATURE_STRIDE,type MotionIndex} from '../src/motion/database.ts';
import {batchStaticMeshes} from '../src/render/static_batch.ts';
import {FrameCapture,type FrameInfo} from '../src/app/performance.ts';
import {trainingPlayers,stressIntent} from '../src/core/training.ts';
import {stepPlayer,STEP} from '../src/core/simulation.ts';
import type {ClipSpec,MotionKind,MotionManifest,PlayerIntent} from '../src/contracts/index.ts';
const index:MotionIndex=JSON.parse(readFileSync(new URL('../public/assets/motion-index.json',import.meta.url),'utf8'));
const bytes=readFileSync(new URL('../public/assets/motion-features.bin',import.meta.url));
const database=createDatabase(index,bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
test('offline cache fingerprints track model, manifest and binary; query excludes action rows',()=>{
 const hash=(name:string)=>createHash('sha256').update(readFileSync(new URL('../public/assets/'+name,import.meta.url))).digest('hex');
 assert.equal(hash('player-runtime.glb'),index.sourceSha256);assert.equal(hash('motion.json'),index.manifestSha256);assert.equal(hash('motion-features.bin'),index.featuresSha256);
 assert.equal(index.rowCount,bytes.length/FEATURE_STRIDE/4);assert.ok(index.rowCount>400);assert.equal(index.soles.length,2);
 for(const clip of index.clips.filter(c=>c.locomotion)){const o=clip.start*FEATURE_STRIDE,feet=new Float32Array(database.features.slice(o+4,o+10)),velocity=new Float32Array(database.features.slice(o+10,o+16));const row=matchDatabase(database,database.features[o+2],0,feet,velocity,clip.name);assert.equal(index.clips[database.features[row*FEATURE_STRIDE]].name,clip.name);}
 assert.throws(()=>createDatabase(index,new ArrayBuffer(4)),/长度/);
});
test('ten player stress simulation stays finite and in bounds with fixed sixty-hertz rules',()=>{
 const manifest:MotionManifest=JSON.parse(readFileSync(new URL('../public/assets/motion.json',import.meta.url),'utf8')),specs=new Map<MotionKind,ClipSpec>(manifest.clips.map(c=>[c.name,c]));
 const players=trainingPlayers(10),intent:PlayerIntent={move:{x:0,z:0},sprint:false};assert.equal(players.filter(p=>p.team==='home').length,5);assert.equal(players.filter(p=>p.team==='away').length,5);
 for(let tick=0;tick<3600;tick++)for(let i=1;i<players.length;i++){stressIntent(players[i],i,tick,intent);stepPlayer(players[i],intent,STEP,specs);}
 for(const p of players){assert.ok(Number.isFinite(p.yaw));assert.ok(Math.abs(p.position.x)<=9.2);assert.ok(Math.abs(p.position.z)<=15.2);}assert.ok(players.slice(1).some(p=>p.actionSerial>0));
});
test('static batching preserves bounds and separates shadow semantics',()=>{
 const root=new Group(),material=new MeshBasicMaterial(),shared=new BoxGeometry();for(let i=0;i<3;i++){const mesh=new Mesh(shared,material);mesh.position.x=i*3;mesh.castShadow=i<2;root.add(mesh);}const before=new Box3().setFromObject(root).getSize(new Vector3());batchStaticMeshes(root);assert.equal(root.children.length,2);const after=new Box3().setFromObject(root).getSize(new Vector3());assert.ok(before.distanceTo(after)<1e-9);root.traverse(n=>{if(n instanceof Mesh)n.geometry.dispose();});material.dispose();
});
test('bounded capture records frame percentiles, counters and cancels without false completion',()=>{
 const capture=new FrameCapture(),info:FrameInfo={calls:200,triangles:500000,geometries:50,textures:30,actors:10,dpr:1,poseUpdates:10,simSteps:1};capture.start(1);let result;
 for(let i=0;i<60;i++)result=capture.sample(1000/60,3,info)??result;
 if(!result)result=capture.sample(1000/60,3,info);assert.ok(result);assert.ok(Math.abs(result.p95-1000/60)<.01);assert.equal(result.maxPoseUpdates,10);assert.equal(result.memoryStart.geometries,result.memoryEnd.geometries);capture.start(30);capture.cancel();assert.equal(capture.sample(2000,3,info),undefined);
});
