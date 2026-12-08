import { BufferGeometry, DirectionalLight, Line, Material, Mesh, Object3D, Points, SkinnedMesh, Texture } from 'three';
/** SkeletonUtils clones one skeleton per mesh. Share equivalent palettes within one actor only. */
export function deduplicateSkeletons(root:Object3D):Set<SkinnedMesh['skeleton']>{
  const unique=new Set<SkinnedMesh['skeleton']>();
  root.traverse(n=>{if(!(n instanceof SkinnedMesh))return;const skeleton=n.skeleton;let canonical:SkinnedMesh['skeleton']|undefined;
    for(const other of unique)if(other.bones.length===skeleton.bones.length&&other.bones.every((bone,i)=>bone===skeleton.bones[i])&&other.boneInverses.every((matrix,i)=>matrix.equals(skeleton.boneInverses[i]))){canonical=other;break;}
    if(canonical){if(canonical!==skeleton)skeleton.dispose();n.skeleton=canonical;}else unique.add(skeleton);
  });return unique;
}
/** Geometries/textures are shared by actor clones: release once, after every actor is detached. */
export function disposeTree(root: Object3D): void {
  const geometries=new Set<BufferGeometry>(),materials=new Set<Material>(),textures=new Set<Texture>(),skeletons=new Set<SkinnedMesh['skeleton']>();
  root.traverse(o=>{for(const value of Object.values(o.userData))if(value instanceof Texture)textures.add(value);if(o instanceof Mesh||o instanceof Points||o instanceof Line){geometries.add(o.geometry);for(const m of Array.isArray(o.material)?o.material:[o.material])materials.add(m);}if(o instanceof SkinnedMesh)skeletons.add(o.skeleton);if(o instanceof DirectionalLight)o.shadow.dispose();});
  for(const material of materials){for(const v of Object.values(material))if(v instanceof Texture)textures.add(v);material.dispose();}
  for(const texture of textures){texture.dispose();const img=texture.image;if(typeof ImageBitmap!=='undefined'&&img instanceof ImageBitmap)img.close();}
  for(const geometry of geometries)geometry.dispose();for(const skeleton of skeletons)skeleton.dispose();
}
