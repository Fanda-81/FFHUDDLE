import { BufferGeometry,Group,InstancedMesh,Material,Mesh,Object3D } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
/** Build-time scene construction pass, before animation. Keeps material and shadow semantics. */
export function batchStaticMeshes(root:Group):void{
  root.updateMatrixWorld(true);const groups=new Map<string,Mesh[]>();
  root.traverse(o=>{if(!(o instanceof Mesh)||o instanceof InstancedMesh||Array.isArray(o.material))return;const key=o.material.uuid+':'+o.castShadow+':'+o.receiveShadow;const group=groups.get(key)??[];group.push(o);groups.set(key,group);});
  const removed=new Set<BufferGeometry>();
  for(const meshes of groups.values()){
    if(meshes.length<2)continue;const pieces=meshes.map(m=>m.geometry.clone().applyMatrix4(m.matrixWorld)),geometry=mergeGeometries(pieces,false);for(const p of pieces)p.dispose();if(!geometry)continue;
    const combined=new Mesh(geometry,meshes[0].material as Material);combined.castShadow=meshes[0].castShadow;combined.receiveShadow=meshes[0].receiveShadow;
    for(const m of meshes){removed.add(m.geometry);m.removeFromParent();}root.add(combined);
  }
  const retained=new Set<BufferGeometry>();root.traverse((o:Object3D)=>{if(o instanceof Mesh)retained.add(o.geometry);});for(const g of removed)if(!retained.has(g))g.dispose();
}
