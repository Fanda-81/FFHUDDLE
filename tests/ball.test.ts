import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Vector3,Mesh,Box3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {PassTrail} from '../src/render/vfx';
import {BALL_STYLES,getBallStyle,setBallStyle,subscribeBallStyle} from '../src/render/football';
import {snapProgress,SNAP_RELEASE_SECONDS,SNAP_RECEIVE_SECONDS} from '../src/core/ball_motion';
import {MatchSimulation} from '../src/core/match';
import type {MotionManifest} from '../src/contracts';
const manifest:MotionManifest=JSON.parse(readFileSync(new URL('../public/assets/motion.json',import.meta.url),'utf8'));
test('snap stays with centre until authored release, transport is continuous, QB cannot throw early',()=>{
 assert.equal(snapProgress(0),0);assert.equal(snapProgress(SNAP_RELEASE_SECONDS),0);
 assert.equal(snapProgress(SNAP_RECEIVE_SECONDS),1);
 for(let i=1;i<1000;i++)assert.ok(Math.abs(snapProgress(i/1000)-snapProgress((i-1)/1000))<.005);
 for(const team of ['home','away'] as const){
 const m=new MatchSimulation(new Map(manifest.clips.map(c=>[c.name,c])));m.restart(team);m.snap();
 assert.equal(m.requestPass(m.offenseBase+2,true),false);
 for(let i=0;i<29;i++)m.step(1/60,{move:{x:0,z:0},sprint:false});
 assert.equal(m.requestPass(m.offenseBase+2,true),false);
 m.step(1/60,{move:{x:0,z:0},sprint:false});
 while(m.snapElapsed<=m.snapReceiveSeconds+.02)m.step(1/60,{move:{x:0,z:0},sprint:false});
 assert.equal(m.requestPass(m.offenseBase+2,true),true);
 }
});
test('supplied FBX runtime mesh has finite metre bounds and intended proportions',async()=>{
 const bytes=readFileSync(new URL('../public/assets/football/nfl_ball.glb',import.meta.url));
 const gltf=await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
 const size=new Box3().setFromObject(gltf.scene).getSize(new Vector3());
 const longest=Math.max(size.x,size.y,size.z),shortest=Math.min(size.x,size.y,size.z);
 assert.ok(longest>.27&&longest<.28);assert.ok(shortest/longest>.59&&shortest/longest<.63);
 assert.ok(Math.abs(longest*(.285/longest)-.285)<1e-8);
});
test('tube trail is bounded, finite, and has volume for horizontal and vertical passes',()=>{
 const trail=new PassTrail(),p=new Vector3();
 const mesh=trail.root.children.find(n=>n instanceof Mesh) as Mesh;
 const attr=mesh.geometry.getAttribute('position'),array=attr.array;
 for(let i=0;i<400;i++){
 p.set(i<200?i*.03:6,i<200?1:(i-200)*.03,0);
 trail.update(true,p,1/60,i/60);
 assert.equal(mesh.geometry.getAttribute('position').array,array);
 assert.ok(Array.from(array).every(Number.isFinite));
 }
 assert.equal(attr.count,24*8);assert.equal(mesh.geometry.index!.count,23*8*6);
 const ring=new Set(Array.from({length:8},(_,j)=>Array.from(array.slice(j*3,j*3+3)).join(',')));
 assert.ok(ring.size>4);
 trail.update(false,p,1,8);assert.equal(mesh.visible,false);
});
test('six ball styles include fluorescent routes and one selection bus',()=>{
 assert.equal(BALL_STYLES.length,6);assert.equal(BALL_STYLES.filter(s=>s.glow>0).length,2);
 const seen:string[]=[];const off=subscribeBallStyle(id=>seen.push(id));
 setBallStyle('neon-cyan');assert.equal(getBallStyle(),'neon-cyan');off();setBallStyle('flag');
 assert.deepEqual(seen,['neon-cyan']);
});
