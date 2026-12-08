import { readFile,writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { AnimationMixer,Bone,Mesh,SkinnedMesh,Vector3 } from 'three';
import { ConvexHull } from 'three/addons/math/ConvexHull.js';
import { loadNumericAsset } from './numeric_asset.ts';
import { FEATURE_STRIDE,type MotionIndex } from '../src/motion/database.ts';
import type { MotionKind,MotionManifest } from '../src/contracts/index.ts';
import { sampleRoot,sampleYaw } from '../src/core/simulation.ts';
const mobile=process.env.FF_MOBILE_ASSETS==='1';
const modelFile=mobile?'player-runtime.opt.glb':'player-runtime.glb';
const indexFile=mobile?'motion-index.mobile.json':'motion-index.json';
const featuresFile=mobile?'motion-features.mobile.bin':'motion-features.bin';
const base=new URL('../public/assets/',import.meta.url),source=await readFile(new URL(modelFile,base)),manifestBytes=await readFile(new URL('motion.json',base));
const hash=(data:Uint8Array)=>createHash('sha256').update(data).digest('hex');
const gltf=await loadNumericAsset(new URL(modelFile,base)),model=gltf.scene,mixer=new AnimationMixer(model),manifest:MotionManifest=JSON.parse(manifestBytes.toString());
model.updateMatrixWorld(true);
const index:MotionIndex={version:1,sourceSha256:hash(source),manifestSha256:hash(manifestBytes),featuresSha256:'',sourceBytes:source.length,sampleHz:30,stride:FEATURE_STRIDE,rowCount:0,clips:[],soles:[]};
model.traverse(n=>{if(n instanceof SkinnedMesh&&/^WD_Shoe[LR]$/.test(n.name)){n.skeleton.update();const points:Vector3[]=[],lookup=new Map<Vector3,number>();for(let i=0;i<n.geometry.getAttribute('position').count;i++){const p=n.getVertexPosition(i,new Vector3());n.localToWorld(p);points.push(p);lookup.set(p,i);}const hull=new ConvexHull().setFromPoints(points),indices=new Set<number>();for(const face of hull.faces){let edge=face.edge;do{indices.add(lookup.get(edge.head().point)!);edge=edge.next;}while(edge!==face.edge);}index.soles.push({mesh:n.name,vertexCount:points.length,indices:[...indices].sort((a,b)=>a-b)});}});
const bone=(suffix:string)=>{let result:Bone|undefined;model.traverse(n=>{if(n instanceof Bone&&n.name.endsWith(suffix))result=n;});if(!result)throw new Error('Missing '+suffix);return result;};
const hips=bone('Hips'),left=bone('LeftFoot'),right=bone('RightFoot'),h=new Vector3(),l=new Vector3(),r=new Vector3(),rows:number[]=[];
for(const spec of manifest.clips){
  const clip=gltf.animations.find(c=>c.name===spec.name);if(!clip||Math.abs(clip.duration-spec.length)>.002)throw new Error('Manifest/clip mismatch: '+spec.name);
  const id=index.clips.length,start=rows.length/FEATURE_STRIDE,action=mixer.clipAction(clip);action.play();let previous:number[]|undefined;
  for(let time=0;time<clip.duration;time+=1/index.sampleHz){
    mixer.setTime(time);model.updateMatrixWorld(true);hips.getWorldPosition(h);left.getWorldPosition(l).sub(h);right.getWorldPosition(r).sub(h);
    const feet=[l.x,l.y,l.z,r.x,r.y,r.z],speed=spec.name==='run'?5.4:spec.name==='jog'?2.8:spec.name==='backpedal'?2.6:spec.loop?0:Math.hypot(sampleRoot(spec,Math.min(time+.033,clip.duration)).x-sampleRoot(spec,time).x,sampleRoot(spec,Math.min(time+.033,clip.duration)).z-sampleRoot(spec,time).z)/.033;
    const turn=sampleYaw(spec,time),trajectory=spec.loop?[0,speed*.2,0,speed*.5]:[sampleRoot(spec,time+.2).x-sampleRoot(spec,time).x,sampleRoot(spec,time+.2).z-sampleRoot(spec,time).z,sampleRoot(spec,time+.5).x-sampleRoot(spec,time).x,sampleRoot(spec,time+.5).z-sampleRoot(spec,time).z];
    rows.push(id,time,speed,turn,...feet,...feet.map((v,i)=>previous?(v-previous[i])*index.sampleHz:0),...trajectory);previous=feet;
  }
  index.clips.push({name:spec.name as MotionKind,duration:clip.duration,start,count:rows.length/FEATURE_STRIDE-start,locomotion:spec.name==='idle'||spec.name==='jog'||spec.name==='run'});action.stop();
}
const wardrobe=JSON.parse(await readFile(new URL('../../assets/models/generated/wardrobe/reference_default/manifest.json',import.meta.url),'utf8'));
index.cloth=wardrobe.cloth_bones.filter((b:{part:string})=>['WD_Vest','WD_ShortSleeve'].includes(b.part)).map((b:{name:string;driver:string;max_offset_m:number})=>({name:b.name,driver:b.driver,maxOffsetM:b.max_offset_m}));
const features=new Float32Array(rows);index.rowCount=rows.length/FEATURE_STRIDE;index.featuresSha256=hash(new Uint8Array(features.buffer));
if(index.soles.length!==2)throw new Error('Missing sole supports');
await writeFile(new URL(featuresFile,base),new Uint8Array(features.buffer));await writeFile(new URL(indexFile,base),JSON.stringify(index,null,2)+'\n');
mixer.stopAllAction();mixer.uncacheRoot(model);model.traverse(n=>{if(n instanceof SkinnedMesh)n.skeleton.dispose();if(n instanceof Mesh){n.geometry.dispose();for(const m of Array.isArray(n.material)?n.material:[n.material])m.dispose();}});
console.log(`PREPARE_OK rows=${index.rowCount} featureBytes=${features.byteLength} soleSupports=${index.soles.map(s=>s.indices.length).join('/')} source=${index.sourceSha256.slice(0,12)}`);
