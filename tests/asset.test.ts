import {skillTuning} from '../src/core/gameplay_v21';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { AnimationMixer, Bone, Box3, Mesh, SkinnedMesh, Vector3 } from 'three';
import { loadNumericAsset } from '../tools/numeric_asset.ts';
import { createDatabase, type MotionIndex } from '../src/motion/database.ts';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { isBannedMotionClip } from '../src/logic/receiving.ts';
import { ActorView } from '../src/render/actors.ts';
import { DEFAULT_ROSTER_LOOKS, hairStylesForGender } from '../src/render/wardrobe';
import { createPlayer } from '../src/core/simulation.ts';
import type { MotionKind, MotionManifest, Skill } from '../src/contracts/index.ts';

test('real exported rig: every clip moves, clone bones are independent, source scale and sole support are measurable',async()=>{
 const gltf=await loadNumericAsset(new URL('../public/assets/player-runtime.glb',import.meta.url));const instance=clone(gltf.scene),mixer=new AnimationMixer(instance);
 let sourceHip:Bone|undefined,hip:Bone|undefined;const shoes:SkinnedMesh[]=[];
 gltf.scene.traverse(n=>{if(n instanceof Bone&&n.name.endsWith('Hips'))sourceHip=n;});
 instance.traverse(n=>{if(n instanceof Bone&&n.name.endsWith('Hips'))hip=n;if(n instanceof SkinnedMesh&&/WD_Shoe[LR]/.test(n.name))shoes.push(n);});
 assert.ok(sourceHip&&hip);assert.notEqual(sourceHip,hip);assert.equal(shoes.length,2);
 const size=new Box3().setFromObject(instance).getSize(new Vector3());assert.ok(size.y>1.5&&size.y<2.2);
 const report:{name:string;duration:number;minSoleY:number;maxSoleY:number;varyingTracks:number}[]=[];
 for(const clip of gltf.animations){
  const varying=clip.tracks.filter(t=>{const values=t.values,size=t.getValueSize();for(let i=size;i<values.length;i++)if(Math.abs(values[i]-values[i%size])>1e-5)return true;return false;}).length;
  assert.ok(varying>8,clip.name+' became a constant pose');const action=mixer.clipAction(clip);action.play();let min=Infinity,max=-Infinity;
  for(let frame=0;frame<16;frame++){mixer.setTime(clip.duration*frame/16);instance.updateMatrixWorld(true);let low=Infinity;
   for(const shoe of shoes){shoe.skeleton.update();for(let i=0;i<shoe.geometry.getAttribute('position').count;i++){const p=shoe.getVertexPosition(i,new Vector3());shoe.localToWorld(p);assert.ok([p.x,p.y,p.z].every(Number.isFinite));low=Math.min(low,p.y);}}
   min=Math.min(min,low);max=Math.max(max,low);
  }report.push({name:clip.name,duration:clip.duration,minSoleY:min,maxSoleY:max,varyingTracks:varying});action.stop();
 }
 assert.equal(report.length,29);writeFileSync(new URL('../docs/animation-numeric-check.json',import.meta.url),JSON.stringify({height:size.y,clips:report,note:'Numeric source/skin checks only; not a visual naturalness or mobile FPS acceptance.'},null,2));
 mixer.stopAllAction();mixer.uncacheRoot(instance);instance.traverse(n=>{if(n instanceof SkinnedMesh)n.skeleton.dispose();});
 const manifest:MotionManifest=JSON.parse(readFileSync(new URL('../public/assets/motion.json',import.meta.url),'utf8'));
 const index:MotionIndex=JSON.parse(readFileSync(new URL('../public/assets/motion-index.json',import.meta.url),'utf8'));
 const bytes=readFileSync(new URL('../public/assets/motion-features.bin',import.meta.url));
 const database=createDatabase(index,bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
  for(const spec of manifest.clips){const actor=new ActorView({model:gltf.scene,clips:gltf.animations,manifest,database},0xffaa55),p=createPlayer('test','home',0,0);p.yaw=0;p.speed=spec.name==='run'?5.4:spec.name==='jog'?2.8:spec.name==='backpedal'?2.6:0;p.movementPhase=spec.name==='idle'?'idle':'cruising';if(spec.name==='backpedal'){p.role='rusher';p.velocity.z=-2.6;}if(spec.name==='wr_stance'||spec.name==='cb_stance'){p.motion=spec.name;}
   const isReveal=spec.name.startsWith('reveal_');
   const actorShoes:SkinnedMesh[]=[],palettes=new Set();actor.model.traverse(n=>{if(n instanceof SkinnedMesh){palettes.add(n.skeleton);if(/^WD_Shoe[LR]$/.test(n.name))actorShoes.push(n);}});assert.equal(palettes.size,1,'same actor must share one equivalent bone palette');
   let correctedMin=Infinity;
   for(let frame=0;frame<Math.ceil(spec.length*60);frame++){
    if(isReveal){actor.updatePreview(1/60,0,spec.name as MotionKind);}
    else{if(!spec.loop)p.action={kind:spec.name as Skill,elapsed:frame/60,startYaw:0,origin:{x:0,z:0},serial:1};actor.update(p,1/60);}
    actor.root.updateMatrixWorld(true);
    if(p.action)assert.ok(Math.abs(actor.clipTime-Math.min(spec.length,p.action.elapsed*(skillTuning(p.action.kind)?.animation??1)))<1e-6,'action pose must sample the authoritative timeline once per render');
    if(frame%8!==0)continue;
    for(const shoe of actorShoes){shoe.skeleton.update();for(let i=0;i<shoe.geometry.getAttribute('position').count;i++){const v=shoe.getVertexPosition(i,new Vector3());shoe.localToWorld(v);correctedMin=Math.min(correctedMin,v.y);}}
   }
   assert.equal(actor.clip,isBannedMotionClip(spec.name)?'idle':spec.name as MotionKind);assert.ok(correctedMin>=(isReveal?-0.005:.043),`${spec.name} sole penetrates field: ${correctedMin}`);actor.dispose();
  }
 const actor = new ActorView({model:gltf.scene,clips:gltf.animations,manifest,database}, 0xffaa55);
 const documentBefore = Object.getOwnPropertyDescriptor(globalThis,'document');
 const ctx = new Proxy({}, {get: (_, key) => key === 'createLinearGradient'
   ? () => ({addColorStop() {}}) : () => {}});
 Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:() => ({getContext:() => ctx})}});
 try {
  const hairStyle = hairStylesForGender('male').findIndex(x => x.santaHat === 'classic');
  const look = {...DEFAULT_ROSTER_LOOKS[0], hairStyle, headgear:0};
  actor.applyLook(look);
  const hat = actor.model.getObjectByName('__santa_hat');
  assert.ok(hat?.parent instanceof Bone && hat.parent.name.endsWith('Head'));
  const localPosition = hat.position.clone(), localRotation = hat.quaternion.clone();
  const p = createPlayer('hat','home',0,0);
  p.speed = 0.9; p.visual = {kind:'qb_signal', elapsed:0, serial:1};
  actor.update(p,1/60,0,0,0,undefined,true);
  assert.equal(actor.clip,'jog','moving QB must use a gait even while a pocket pose is pending');
  p.speed = 0; p.visual = {kind:'celebrate', elapsed:0, serial:2};
  for(let frame=0;frame<60;frame++){
   p.visual.elapsed=frame/60;
   p.lookTarget={x:5,z:5};
   actor.update(p,1/60,0,0,frame/15);
   assert.equal(actor.clip,'celebrate');
   assert.equal(hat.parent?.name.endsWith('Head'),true);
   assert.ok(hat.position.equals(localPosition) && hat.quaternion.equals(localRotation));
   hat.traverse(node=>{if(node instanceof Mesh)assert.equal(node.frustumCulled,false);});
  }
  actor.applyLook({...look,number:13});
  assert.equal(actor.model.getObjectByName('__santa_hat'),hat,'number update must keep the existing hat');
 } finally {
  if(documentBefore)Object.defineProperty(globalThis,'document',documentBefore);
  else Reflect.deleteProperty(globalThis,'document');
  actor.dispose();
 }
 gltf.scene.traverse(n=>{if(n instanceof Mesh){n.geometry.dispose();for(const m of Array.isArray(n.material)?n.material:[n.material])m.dispose();}});
});
