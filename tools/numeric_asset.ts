/** Node-only audit adapter: textures are omitted, skin/animation bytes stay identical. */
import { readFile } from 'node:fs/promises';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
export async function loadNumericAsset(url:URL){
  const b=await readFile(url),jsonSize=b.readUInt32LE(12),d=JSON.parse(b.subarray(20,20+jsonSize).toString());
  delete d.materials;delete d.images;delete d.textures;delete d.samplers;
  for(const m of d.meshes)for(const p of m.primitives)delete p.material;
  const text=Buffer.from(JSON.stringify(d)),padded=Buffer.concat([text,Buffer.alloc((4-text.length%4)%4,32)]),binary=b.subarray(20+jsonSize),header=Buffer.alloc(20);
  header.writeUInt32LE(0x46546c67,0);header.writeUInt32LE(2,4);header.writeUInt32LE(20+padded.length+binary.length,8);header.writeUInt32LE(padded.length,12);header.writeUInt32LE(0x4e4f534a,16);
  const packed=Buffer.concat([header,padded,binary]);return new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(packed.buffer.slice(packed.byteOffset,packed.byteOffset+packed.byteLength),'');
}
