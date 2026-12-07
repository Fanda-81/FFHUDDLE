/**
 * Diagnostic only: real ActorView + real male/female GLBs, sampled without changing production renderer/UI.
 * Local evidence is saved by the localhost-only acceptance Vite config. Numeric checks are NOT visual approval.
 */
import {AmbientLight,Box3,Color,DirectionalLight,GridHelper,HemisphereLight,Mesh,MeshStandardMaterial,OrthographicCamera,PlaneGeometry,Scene,SphereGeometry,SRGBColorSpace,Vector3,WebGLRenderer} from 'three';
import {ActorView,loadActorAsset} from '../src/render/actors';
import {createPlayer,sampleRoot,sampleYaw} from '../src/core/simulation';
import type {ClipSpec,MotionKind,Skill} from '../src/contracts';
const $=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T;
const status=$('status'),select=$<HTMLSelectElement>('clip'),seek=$<HTMLInputElement>('seek'),summary=$('summary');
const canvas=$<HTMLCanvasElement>('view'),renderer=new WebGLRenderer({canvas,antialias:true,preserveDrawingBuffer:true});
renderer.setSize(1280,580,false);renderer.setPixelRatio(1);renderer.outputColorSpace=SRGBColorSpace;
const scene=new Scene();scene.background=new Color('#dce7eb');scene.add(new HemisphereLight(0xffffff,0x6c7181,2),new AmbientLight(0xffffff,0.6));
const sun=new DirectionalLight(0xffffff,2);sun.position.set(4,8,6);scene.add(sun);
const floor=new Mesh(new PlaneGeometry(20,20),new MeshStandardMaterial({color:0xc4d4da,roughness:1}));floor.rotation.x=-Math.PI/2;floor.position.y=-.005;scene.add(floor,new GridHelper(12,24,0x778d94,0xa5b8be));
const camera=new OrthographicCamera(-1.35,1.35,1.7,-1.7,.01,100);
const asset=await loadActorAsset(text=>status.textContent=text);
if(!asset.femaleModel||!asset.femaleClips)throw new Error('Female GLB missing: cannot substitute male rig');
const actors=(['male','female'] as const).map(gender=>{
  const actor=new ActorView(asset,0x44a8ff,0,0.0085,gender);
  actor.applyLook({gender,hairStyle:0,hairColor:0,face:0,headgear:0,topStyle:'short_sleeve',bottomStyle:'pants',shoeStyle:0,gloveStyle:0,outfit:0,number:12});
  actor.setRingVisible(false);actor.setSecondary(false);scene.add(actor.root);return actor;
});
const rest=actors.map(actor=>{
  const transforms:any[]=[];actor.model.traverse(node=>{if((node as any).isBone)transforms.push({node,position:node.position.clone(),quaternion:node.quaternion.clone(),scale:node.scale.clone()});});return transforms;
});
const ball=new Mesh(new SphereGeometry(.09,12,8),new MeshStandardMaterial({color:0xe58427}));ball.scale.set(.7,1.3,.7);scene.add(ball);
const names=[...new Set([...asset.clips,...asset.femaleClips].map(c=>c.name))];
names.forEach(name=>{const option=document.createElement('option');option.value=name;option.textContent=name;select.append(option);});
let movingMode=false;
const skillNames=new Set(['cut_left','cut_right','juke','hop_right','spin_left','spin_right','dive']);
const catches=new Set(['catch','low_catch','jump_catch','one_hand']);
const specs=new Map(asset.manifest.clips.map(s=>[s.name,s]));
function specFor(name:string):ClipSpec {
  return specs.get(name as MotionKind)??{name:name as MotionKind,length:asset.femaleClips!.find(c=>c.name===name)!.duration,loop:true,root_hz:60,root_path:[],interrupt_after:1};
}
function refreshPalette(actor:ActorView){actor.root.updateMatrixWorld(true);const seen=new Set();actor.model.traverse(node=>{const mesh=node as any;if(mesh.isSkinnedMesh&&!seen.has(mesh.skeleton)){seen.add(mesh.skeleton);mesh.skeleton.update();}});}
function freshActor(index:number){
  actors[index].dispose();
  const gender=index===0?'male':'female';
  const actor=new ActorView(asset,0x44a8ff,0,0.0085,gender);
  actor.applyLook({gender,hairStyle:0,hairColor:0,face:0,headgear:0,topStyle:'short_sleeve',bottomStyle:'pants',shoeStyle:0,gloveStyle:0,outfit:0,number:12});
  actor.setRingVisible(false);actor.setSecondary(false);scene.add(actor.root);actors[index]=actor;
  const transforms:any[]=[];actor.model.traverse(node=>{if((node as any).isBone)transforms.push({node,position:node.position.clone(),quaternion:node.quaternion.clone(),scale:node.scale.clone()});});rest[index]=transforms;
}
function prepare(actorIndex:number){actors[actorIndex].reset();for(const saved of rest[actorIndex]){saved.node.position.copy(saved.position);saved.node.quaternion.copy(saved.quaternion);saved.node.scale.copy(saved.scale);}refreshPalette(actors[actorIndex]);}
function pose(actorIndex:number,name:string,time:number) {
  const source=actorIndex===0?asset.clips:asset.femaleClips!,clip=source.find(c=>c.name===name);
  if(!clip)return undefined;
  const spec=specFor(name),p=createPlayer('audit','home',0,0);p.yaw=0;
  if(movingMode){p.speed=5.4;p.velocity.z=5.4;p.position.z=time*5.4;p.movementPhase='cruising';}
  p.visual={kind:name as MotionKind,elapsed:Math.min(time,Math.max(0,clip.duration-.0001)),serial:1};
  if(skillNames.has(name)){
    const d=sampleRoot(spec,time);p.position=d;p.yaw=sampleYaw(spec,time);
    p.action={kind:name as Skill,elapsed:time,serial:1,startYaw:0,origin:{x:0,z:0}};
  }
  actors[actorIndex].update(p,1/60,p.position.x,p.position.z,p.yaw);refreshPalette(actors[actorIndex]);
  return p;
}
function renderTile(actorIndex:number,name:string,time:number,side:boolean,x:number,y:number,w:number,h:number) {
  actors.forEach((a,i)=>a.root.visible=i===actorIndex);ball.visible=false;
  // Reach the requested keyframe through the same 60Hz progression as live gameplay.
  prepare(actorIndex);for(let t=0;t<time;t+=1/60)pose(actorIndex,name,t);
  const p=pose(actorIndex,name,time);if(!p)return false;
  const actor=actors[actorIndex],root=actor.root.position;
  if(catches.has(name)||['duck','pass','quick_pass','lob_pass'].includes(name)) {
    ball.visible=true;actor.grip(ball.position,name==='duck'?'two':name==='one_hand'?'one':'normal');
  }
  const aspect=w/h,extent=1.5;camera.left=-extent*aspect;camera.right=extent*aspect;camera.top=extent;camera.bottom=-extent;camera.updateProjectionMatrix();
  camera.position.set(root.x+(side?5:0),1.7,root.z+(side?0:5));camera.lookAt(root.x,1.0,root.z);
  renderer.setViewport(x,580-y-h,w,h);renderer.setScissor(x,580-y-h,w,h);renderer.setScissorTest(true);renderer.render(scene,camera);
  return true;
}
const overlay=document.createElement('canvas');overlay.width=1280;overlay.height=650;const ctx=overlay.getContext('2d')!;
function sheet(name:string) {
  const spec=specFor(name),contact=spec.event_seconds!==undefined&&spec.event_seconds>=0?spec.event_seconds:spec.length*.5;
  const phases=[{label:'起始 / front',time:Math.min(.04,spec.length*.1),side:false},{label:'接触/中段 / front',time:contact,side:false},{label:'收尾 / side',time:Math.max(0,spec.length-.06),side:true}];
  renderer.setScissorTest(false);renderer.clear();ctx.fillStyle='#edf3f5';ctx.fillRect(0,0,1280,650);
  ctx.fillStyle='#15252d';ctx.font='bold 20px system-ui';ctx.fillText(name+(movingMode?' | RUN + UPPER MASK':'')+' | '+spec.length.toFixed(3)+'s'+(spec.event_estimated?' | event ESTIMATED':''),12,24);
  const labels:{text:string;x:number;y:number;ok:boolean}[]=[];
  for(let gender=0;gender<2;gender++)for(let phase=0;phase<3;phase++){
    freshActor(gender);prepare(gender);const cell=phases[phase],ok=renderTile(gender,name,cell.time,cell.side,phase*426,gender*290,426,290);
    ctx.font='16px system-ui';ctx.fillStyle=ok?'#15252d':'#b00020';
    labels.push({text:(gender?'F':'M')+' '+cell.label+' t='+cell.time.toFixed(3)+(ok?'':' MISSING'),x:phase*426+8,y:gender*290+84,ok});
  }
  ctx.drawImage(canvas,0,0,1280,580,0,64,1280,580);
  for(const label of labels){ctx.fillStyle='#edf3f5';ctx.fillRect(label.x-4,label.y-20,420,26);ctx.fillStyle=label.ok?'#15252d':'#b00020';ctx.fillText(label.text,label.x,label.y);}
  return overlay.toDataURL('image/png');
}
function metrics(index:number,name:string) {
  const clips=index===0?asset.clips:asset.femaleClips!,clip=clips.find(c=>c.name===name);
  if(!clip)return {gender:index?'female':'male',missing:true};
  freshActor(index);prepare(index);const actor=actors[index],samples=Math.ceil(clip.duration*60)+1;let finite=true,minY=Infinity,maxY=-Infinity,spread=0,minSoleY=Infinity,maxSoleY=-Infinity,first:Vector3|undefined,last:Vector3|undefined;
  const hips:any=(()=>{let found:any;actor.model.traverse(n=>{if(n.name.endsWith('Hips'))found=n;});return found;})();
  for(let i=0;i<samples;i++){
    pose(index,name,(clip.duration-.001)*i/(samples-1));actor.root.updateMatrixWorld(true);
    const p=new Vector3();hips.getWorldPosition(p);if(!first)first=p.clone();last=p.clone();
    actor.model.traverse(n=>{if((n as any).isBone){const v=new Vector3();n.getWorldPosition(v);finite&&=[v.x,v.y,v.z].every(Number.isFinite);}});
    if(i%Math.max(1,Math.floor(samples/24))!==0&&i!==samples-1)continue;
    actor.model.traverse(node=>{if((node as any).isSkinnedMesh)(node as any).computeBoundingBox();});
    let sole=Infinity;
    for(const support of asset.database.index.soles){const mesh=actor.model.getObjectByName(support.mesh) as any;if(!mesh)continue;mesh.skeleton.update();for(const i of support.indices){const v=new Vector3();mesh.getVertexPosition(i,v);mesh.localToWorld(v);sole=Math.min(sole,v.y);}}
    minSoleY=Math.min(minSoleY,sole);maxSoleY=Math.max(maxSoleY,sole);
    const bounds=new Box3().setFromObject(actor.model);minY=Math.min(minY,bounds.min.y);maxY=Math.max(maxY,bounds.max.y);spread=Math.max(spread,bounds.max.x-bounds.min.x);
  }
  const spec=specFor(name),contact=spec.event_seconds!==undefined&&spec.event_seconds>=0?spec.event_seconds:clip.duration*.5;
  // Rewind from a fresh instance, avoiding residual pose/ground offsets during diagnostic seeks.
  actor.model.position.set(0,0,0);prepare(index);for(let t=0;t<Math.min(contact,clip.duration-.001);t+=1/60)pose(index,name,t);
  pose(index,name,Math.min(contact,clip.duration-.001));
  const grip=actor.grip(new Vector3(),name==='duck'?'two':name==='one_hand'?'one':'normal');
  const left:any=(()=>{let n:any;actor.model.traverse(x=>{if(x.name.endsWith('LeftHand'))n=x;});return n;})();
  const right:any=(()=>{let n:any;actor.model.traverse(x=>{if(x.name.endsWith('RightHand'))n=x;});return n;})();
  const leftP=new Vector3(),rightP=new Vector3();left?.getWorldPosition(leftP);right?.getWorldPosition(rightP);
  return {gender:index?'female':'male',missing:false,timelineSamples:samples,contactGripY:grip.y,handSeparation:leftP.distanceTo(rightP),minSoleY,maxSoleY,duration:clip.duration,resolved:actor.clip,finite,minVisibleY:minY,maxVisibleY:maxY,maxWidth:spread,hipEndDisplacement:first!.distanceTo(last!),durationMatchesSharedManifest:Math.abs(clip.duration-specFor(name).length)<.002,upperMaskActive:(actor as any).activeUpper?.getClip().name??null,
    varyingTracks:clip.tracks.filter(t=>{const width=t.getValueSize();return t.values.some((v,i)=>i>=width&&Math.abs(v-t.values[i%width])>1e-5);}).length};
}
async function save(payload:unknown){const response=await fetch('/__motion_evidence',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});if(!response.ok)throw new Error(await response.text());}
let busy=false,playing=false,time=0,last=0;
function live(){if(!busy){const name=select.value,spec=specFor(name);if(playing){time=(time+1/60)%spec.length;seek.value=String(time/spec.length);}else time=Number(seek.value)*spec.length;
  renderer.setScissorTest(false);renderer.clear();renderTile(0,name,time,false,0,0,640,580);renderTile(1,name,time,true,640,0,640,580);
  $('clock').textContent=time.toFixed(2)+' / '+spec.length.toFixed(2)+'s';}last=requestAnimationFrame(live);}
select.onchange=()=>{time=0;seek.value='0';actors.forEach((_,i)=>prepare(i));};$('play').onclick=()=>{playing=!playing;};seek.oninput=()=>{playing=false;};
$<HTMLButtonElement>('run').disabled=false;$<HTMLButtonElement>('overlays').disabled=false;status.textContent='已载入 '+names.length+' 个唯一动作名；点击全量验收。';live();
$('run').onclick=async()=>{
  busy=true;playing=false;$<HTMLButtonElement>('run').disabled=true;const rows:any[]=[];
  try{
    for(let i=0;i<names.length;i++){
      const name=names[i];status.textContent='采样 '+(i+1)+'/'+names.length+' '+name;
      const genders=[metrics(0,name),metrics(1,name)],png=sheet(name);
      await save({name:name+'.png',png});
      rows.push({name,manifest:specFor(name),genders});
      const img=document.createElement('img');img.src=png;img.alt=name+' 男女起始/接触/收尾';$('gallery').append(img);
      await new Promise<void>(resolve=>setTimeout(resolve,0));
    }
    const report={isolatedActorsPerClip:true,date:'2026-12-07',ballMarker:'Production grip anchor only; not the airborne ball path.',renderer:'production ActorView.update, continuous 60Hz advance, palette refreshed as in render submission',uniqueClipNames:names.length,rows,note:'Numeric diagnostics and rendered contact sheets. Human visual review is recorded separately; not an automatic naturalness pass.'};
    await save({name:'runtime_report.json',report});summary.textContent=JSON.stringify(report,null,2);status.textContent='完成 '+rows.length+' 个动作；证据已保存到 docs/motion-acceptance。';
  }catch(error){status.textContent='验收失败 '+String(error);throw error;}finally{busy=false;$<HTMLButtonElement>('run').disabled=false;}
};
window.addEventListener('pagehide',()=>{cancelAnimationFrame(last);actors.forEach(a=>a.dispose());renderer.dispose();});

$('overlays').onclick=async()=>{
  busy=true;playing=false;movingMode=true;$<HTMLButtonElement>('overlays').disabled=true;
  try{
    const report=await fetch('/docs/motion-acceptance/runtime_report.json').then(r=>r.json());
    if(!report.isolatedActorsPerClip)throw new Error('Run the isolated full audit first');
    const overlays=[];
    for(const name of ['catch','low_catch','one_hand','flag']){
      status.textContent='奔跑分层 '+name;
      const genders=[metrics(0,name),metrics(1,name)],png=sheet(name);
      overlays.push({name,genders});
      await save({name:name+'_moving.png',png});
      const img=document.createElement('img');img.src=png;img.alt=name+' 奔跑上半身分层';$('gallery').append(img);
      await new Promise<void>(resolve=>setTimeout(resolve,0));
    }
    report.overlays=overlays;await save({name:'runtime_report.json',report});
    status.textContent='完成4组奔跑分层验收；已补入完整报告。';summary.textContent=JSON.stringify(overlays,null,2);
  }catch(error){status.textContent=String(error);throw error;}finally{movingMode=false;busy=false;$<HTMLButtonElement>('overlays').disabled=false;}
};
