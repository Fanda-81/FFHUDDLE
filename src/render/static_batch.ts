import { BufferGeometry,Group,InstancedMesh,Material,Matrix4,Mesh,Object3D } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
/** Build-time scene construction pass, before animation. Keeps material and shadow semantics. */
export function batchStaticMeshes(root:Group):void{
  root.updateWorldMatrix(true,true);const inverse=new Matrix4().copy(root.matrixWorld).invert();const groups=new Map<string,Mesh[]>();
  root.traverse(o=>{if(!(o instanceof Mesh)||o instanceof InstancedMesh||Array.isArray(o.material)||o.material.transparent)return;const key=o.material.uuid+':'+o.castShadow+':'+o.receiveShadow;const group=groups.get(key)??[];group.push(o);groups.set(key,group);});
  const before=Array.from(groups.values()).reduce((n,g)=>n+g.length,0);let saved=0;
  const removed=new Set<BufferGeometry>();
  for(const meshes of groups.values()){
    if(meshes.length<2)continue;const pieces=meshes.map(m=>m.geometry.clone().applyMatrix4(new Matrix4().multiplyMatrices(inverse,m.matrixWorld))),geometry=mergeGeometries(pieces,false);for(const p of pieces)p.dispose();if(!geometry)continue;
    saved+=meshes.length-1;
    const combined=new Mesh(geometry,meshes[0].material as Material);combined.castShadow=meshes[0].castShadow;combined.receiveShadow=meshes[0].receiveShadow;
    for(const m of meshes){removed.add(m.geometry);m.removeFromParent();}root.add(combined);
  }
  root.userData.staticBatch={before,after:before-saved,saved};
  const retained=new Set<BufferGeometry>();root.traverse((o:Object3D)=>{if(o instanceof Mesh)retained.add(o.geometry);});for(const g of removed)if(!retained.has(g))g.dispose();
}
