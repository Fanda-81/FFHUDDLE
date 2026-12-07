import {Box3,Group,Mesh,MeshStandardMaterial,SRGBColorSpace,TextureLoader,Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {batchStaticMeshes} from './static_batch';
/** Original upgraded football; two opaque material batches, never alpha-mixed. */
export async function loadFootball():Promise<Group>{
  const loader=new TextureLoader(),[gltf,color,normal,roughness]=await Promise.all([new GLTFLoader().loadAsync('/assets/football.glb'),loader.loadAsync('/assets/football_basecolor.png'),loader.loadAsync('/assets/football_normal.png'),loader.loadAsync('/assets/football_roughness.png')]);
  color.colorSpace=SRGBColorSpace;for(const t of [color,normal,roughness]){t.flipY=false;t.anisotropy=4;}
  const leather=new MeshStandardMaterial({map:color,normalMap:normal,roughnessMap:roughness,roughness:1}),white=new MeshStandardMaterial({color:0xf4ead7,roughness:.55});let body:Mesh|undefined,largest=0;const old=new Set<MeshStandardMaterial>();
  gltf.scene.traverse(n=>{if(n instanceof Mesh){n.geometry.computeBoundingBox();const size=n.geometry.boundingBox!.getSize(new Vector3()),volume=size.x*size.y*size.z;if(volume>largest){largest=volume;body=n;}}});
  gltf.scene.traverse(n=>{if(n instanceof Mesh){for(const m of Array.isArray(n.material)?n.material:[n.material])old.add(m as MeshStandardMaterial);n.material=n===body?leather:white;n.castShadow=false;}});for(const m of old)m.dispose();
  batchStaticMeshes(gltf.scene);
  const bounds=new Box3().setFromObject(gltf.scene),size=bounds.getSize(new Vector3()),center=bounds.getCenter(new Vector3()),inner=new Group(),pivot=new Group(),root=new Group();gltf.scene.position.sub(center);inner.add(gltf.scene);if(size.x>size.y&&size.x>size.z)inner.rotation.y=Math.PI/2;else if(size.y>size.z)inner.rotation.x=Math.PI/2;const scale=.29/Math.max(size.x,size.y,size.z);pivot.scale.setScalar(scale);pivot.add(inner);root.add(pivot);return root;
}
