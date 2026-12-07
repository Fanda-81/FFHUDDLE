import {Float32BufferAttribute,Mesh,SkinnedMesh,Vector3,CanvasTexture,SRGBColorSpace} from 'three';
/** Equipment projection uses REST bind-space positions, never current animated hands.
 * prepareEquipmentUv(mesh,kind) adds private uv3, preserving original UV/position/weights.
 * atlasTexture(image,row,rows) owns its GPU map; caller disposes it with other look textures.
 */
const clamp=(x:number,a=0,b=1)=>Math.max(a,Math.min(b,x));
export function equipmentRow(id:string):number|undefined{
 const rows:Record<string,number>={ref_pink_blue:0,ref_grey_lime:1,ref_white_red:2,ref_bolt:3,
 ref_glove_black:0,ref_glove_red:1,ref_glove_shark:2,ref_glove_blue:3,ref_glove_rainbow:4};
 return rows[id];
}
export function atlasTexture(image:HTMLImageElement,row:number,rows:number):CanvasTexture{
 const c=document.createElement('canvas');c.width=1024;c.height=512;
 c.getContext('2d')!.drawImage(image,0,image.height*row/rows,image.width,image.height/rows,0,0,c.width,c.height);
 const t=new CanvasTexture(c);t.flipY=false;t.colorSpace=SRGBColorSpace;t.channel=3;t.anisotropy=4;return t;
}
export function prepareEquipmentUv(mesh:Mesh,kind:'shoe'|'glove'):void{
 if(mesh.userData.equipmentUv)return;
 mesh.geometry=mesh.geometry.clone(); // per actor; shared source and normal/roughness UVs remain untouched
 mesh.userData.equipmentUv=true;
 const g=mesh.geometry,p=g.attributes.position,n=g.attributes.normal,uv=new Float32Array(p.count*2);
 g.computeBoundingBox();const b=g.boundingBox!,size=b.getSize(new Vector3()),v=new Vector3(),normal=new Vector3();
 const fingers=['Thumb','Index','Middle','Ring','Pinky'];
 const frames=new Map<string,{w:Vector3;axis:Vector3;across:Vector3;palm:Vector3;width:number;length:number;bases:Vector3[];tips:Vector3[]}>();
 if(kind==='glove'&&mesh instanceof SkinnedMesh){
 const bone=(suffix:string)=>{const i=mesh.skeleton.bones.findIndex(b=>b.name.endsWith(suffix));if(i<0)throw new Error('Missing equipment bind bone '+suffix);
 return new Vector3().setFromMatrixPosition(mesh.skeleton.boneInverses[i].clone().invert());};
 for(const side of ['Left','Right']){
 const w=bone(side+'Hand'),bases=fingers.map(f=>bone(side+'Hand'+f+'1'));
 const tips=fingers.map(f=>{const b=bone(side+'Hand'+f+'3');return b.addScaledVector(b.clone().sub(bone(side+'Hand'+f+'2')),.8);});
 const axis=tips[2].clone().sub(w).normalize(),across=bases[1].clone().sub(bases[4]);
 across.addScaledVector(axis,-across.dot(axis)).normalize();
 if(across.dot(bases[0].clone().sub(bases[2]))<0)across.negate();
 const palm=axis.clone().cross(across).normalize();if(palm.y>0)palm.negate();
 frames.set(side,{w,axis,across,palm,width:Math.max(.01,bases[1].distanceTo(bases[4])),length:tips[2].distanceTo(w),bases,tips});
 }
 }
 for(let i=0;i<p.count;i++){
 v.fromBufferAttribute(p,i);
 if(kind==='shoe'){
 // +Z is toe on BOTH source shoes. Do not mirror an entire shoe with negative scale.
 uv[i*2]=.13+.74*(1-(v.z-b.min.z)/Math.max(1e-6,size.z));
 uv[i*2+1]=.04+.92*(1-(v.y-b.min.y)/Math.max(1e-6,size.y));
 }else{
 const f=frames.get(v.x>=0?'Left':'Right');if(!f)continue;
 normal.fromBufferAttribute(n,i);
 const col=normal.dot(f.palm)>=0?0:1;
 const local=v.clone().sub(f.w),along=local.dot(f.axis)/f.length;
 let u=.50+local.dot(f.across)/f.width*.15,y=.94-along*.88;
 // Finger strips follow skin joint identity, with independent thumb and anatomical tip anchors.
 if(mesh instanceof SkinnedMesh){
 const si=g.attributes.skinIndex,sw=g.attributes.skinWeight;
 let strongest=0,which=-1;
 for(let j=0;j<4;j++){const weight=sw.getComponent(i,j);const name=mesh.skeleton.bones[si.getComponent(i,j)]?.name??'';
 const finger=fingers.findIndex(f=>name.includes('Hand'+f));if(finger>=0&&weight>strongest){strongest=weight;which=finger;}}
 if(which>=0&&strongest>.25){
 const a=f.bases[which],delta=f.tips[which].clone().sub(a);
 const t=clamp(v.clone().sub(a).dot(delta)/delta.lengthSq());
 const xs=[.66,.55,.50,.445,.39],ys=[.45,.10,.035,.08,.18];
 u=xs[which]+clamp(v.clone().sub(a).addScaledVector(delta,-t).dot(f.across)/f.width,-.12,.12)*.16;
 y=.44+(ys[which]-.44)*t;
 }
 }
 uv[i*2]=(col+clamp(u,.30,.72))/2;uv[i*2+1]=clamp(y,.02,.98);
 }
 }
 g.setAttribute('uv3',new Float32BufferAttribute(uv,2));
}
