import {Box3,CanvasTexture,Group,Mesh,MeshStandardMaterial,SRGBColorSpace,TextureLoader,Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
/** Ball API: loadFootball(style?) -> 28.5cm, long +Z Group.
 * setFootballStyle(group,id) changes one view; setBallStyle(id) notifies match/locker.
 * Example: scene.add(await loadFootball('neon-lime')). No gender/animation dependencies.
 */
export const BALL_STYLES=[
 {id:'flag',label:'Wilson FLAG 参考款',color:'#39241c',glow:0},
 {id:'nfl',label:'经典 NFL 皮革',color:'#a95824',glow:0},
 {id:'ice',label:'冰白蓝',color:'#dce9ef',glow:0},
 {id:'red',label:'烈焰红',color:'#c42d37',glow:0},
 {id:'neon-lime',label:'夜场 · 荧光绿',color:'#b4ff27',glow:1.4},
 {id:'neon-cyan',label:'夜场 · 荧光青',color:'#24e8ff',glow:1.4},
] as const;
export type BallStyleId=typeof BALL_STYLES[number]['id'];
let selected:BallStyleId='flag';
try{const v=localStorage.getItem('ff-ball-style');if(BALL_STYLES.some(s=>s.id===v))selected=v as BallStyleId;}catch{}
const listeners=new Set<(id:BallStyleId)=>void>();
export function getBallStyle():BallStyleId{return selected;}
export function subscribeBallStyle(fn:(id:BallStyleId)=>void):()=>void{listeners.add(fn);return()=>{listeners.delete(fn);};}
export function setBallStyle(id:BallStyleId):void{
 if(!BALL_STYLES.some(s=>s.id===id))return;
 selected=id;try{localStorage.setItem('ff-ball-style',id);}catch{}
 for(const fn of listeners)fn(id);
}
function pattern(id:BallStyleId):CanvasTexture{
 const style=BALL_STYLES.find(s=>s.id===id)!;
 const canvas=document.createElement('canvas');canvas.width=canvas.height=1024;
 const c=canvas.getContext('2d')!;c.fillStyle=style.color;c.fillRect(0,0,1024,1024);
 let seed=72;
 for(let i=0;i<38000;i++){
 seed=(Math.imul(seed,1664525)+1013904223)>>>0;const x=seed%1024;
 seed=(Math.imul(seed,1664525)+1013904223)>>>0;
 c.fillStyle=i%2?'#ffffff12':'#00000022';c.fillRect(x,seed%1024,2,2);
 }
 // Lace islands and printed leather panels match the supplied FBX UV layout.
 c.fillStyle=id==='flag'?'#17191a':'#f5f0de';
 c.fillRect(0,0,330,500);c.fillRect(910,450,114,574);c.fillRect(580,735,330,289);
 c.fillStyle=id==='flag'?'#d8cc9e':'#142d44';c.textAlign='center';
 for(const [x,y,w] of [[670,145,350],[340,625,330]]){
 c.save();c.translate(x,y);if(y<300)c.rotate(Math.PI);
 c.font='bold 48px sans-serif';c.fillText(id==='flag'?'W':'FF',0,-28,w);
 c.font='bold 19px sans-serif';c.fillText('OFFICIAL',0,3,w);
 c.font='bold 53px sans-serif';c.fillText('FLAG',0,55,w);
 c.font='bold 17px sans-serif';c.fillText('FOOTBALL',0,82,w);c.restore();
 }
 const t=new CanvasTexture(canvas);t.colorSpace=SRGBColorSpace;t.flipY=false;t.anisotropy=4;return t;
}
export function setFootballStyle(root:Group,id:BallStyleId):void{
 const style=BALL_STYLES.find(s=>s.id===id)!;
 root.traverse(n=>{if(n instanceof Mesh&&n.userData.football){
 const m=n.material as MeshStandardMaterial,old=m.map;
 m.map=id==='nfl'?root.userData.originalMap:pattern(id);
 if(old&&old!==root.userData.originalMap)old.dispose();
 m.emissive.set(style.glow?style.color:0);m.emissiveMap=style.glow?m.map:null;
 m.emissiveIntensity=style.glow;n.userData.striped=id==='flag';m.needsUpdate=true;
 }});
 root.userData.ballStyle=id;
}
export async function loadFootball(style:BallStyleId=getBallStyle()):Promise<Group>{
 const l=new TextureLoader();
 const [gltf,color,normal,roughness]=await Promise.all([
 new GLTFLoader().loadAsync('/assets/football/nfl_ball.glb'),
 l.loadAsync('/assets/football/basecolor.png'),l.loadAsync('/assets/football/normal.png'),l.loadAsync('/assets/football/roughness.png')]);
 color.colorSpace=SRGBColorSpace;
 for(const t of [color,normal,roughness]){t.flipY=false;t.anisotropy=4;}
 const bounds=new Box3().setFromObject(gltf.scene),size=bounds.getSize(new Vector3()),center=bounds.getCenter(new Vector3());
 const inner=new Group(),pivot=new Group(),root=new Group();
 gltf.scene.position.sub(center);inner.add(gltf.scene);
 if(size.x>size.y&&size.x>size.z)inner.rotation.y=Math.PI/2;
 else if(size.y>size.z)inner.rotation.x=Math.PI/2;
 pivot.scale.setScalar(.285/Math.max(size.x,size.y,size.z));pivot.add(inner);root.add(pivot);root.userData.originalMap=color;
 gltf.scene.traverse(n=>{if(n instanceof Mesh){
 const m=new MeshStandardMaterial({map:color,normalMap:normal,roughnessMap:roughness,roughness:1});
 n.geometry.computeBoundingBox();const b=n.geometry.boundingBox!;
 const d=b.getSize(new Vector3()),axis=d.x>d.y&&d.x>d.z?'x':d.y>d.z?'y':'z';
 const min=b.min[axis],length=b.max[axis]-min;
 m.onBeforeCompile=shader=>{
 shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying float vBallAxis;')
 .replace('#include <begin_vertex>','#include <begin_vertex>\nvBallAxis=(position.'+axis+'-('+min.toFixed(8)+'))/'+length.toFixed(8)+'-0.5;');
 shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nvarying float vBallAxis;')
 .replace('#include <color_fragment>','#include <color_fragment>\nif(abs(abs(vBallAxis)-0.31)<0.041 && '+(n.userData.striped?'true':'false')+') diffuseColor.rgb=vec3(0.91,0.90,0.84);');
 };
 m.customProgramCacheKey=()=>String(n.userData.striped);
 (m as MeshStandardMaterial & {originalBallMap:typeof color}).originalBallMap=color;
 n.material=m;n.userData.football=true;n.castShadow=true;
 }});
 setFootballStyle(root,style);return root;
}
