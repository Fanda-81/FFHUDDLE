import {NodeIO,PropertyType} from '@gltf-transform/core';
import {ALL_EXTENSIONS,EXTMeshoptCompression} from '@gltf-transform/extensions';
import {textureCompress,dedup} from '@gltf-transform/functions';
import {MeshoptEncoder,MeshoptDecoder} from 'meshoptimizer';
import sharp from 'sharp';
import{readFile,writeFile}from'node:fs/promises';import{createHash}from'node:crypto';
await MeshoptEncoder.ready;await MeshoptDecoder.ready;
const io=new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({'meshopt.encoder':MeshoptEncoder,'meshopt.decoder':MeshoptDecoder});
const sha=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex'),files=[];
for(const name of ['player-runtime','player-female-runtime','qb/male','qb/female','stadiums/sydney_env']){
 const source='public/assets/'+name+'.glb',output='public/assets/'+name+'.opt.glb',before=await readFile(source),doc=await io.read(source);
 for(const mesh of doc.getRoot().listMeshes())for(const primitive of mesh.listPrimitives()){const indices=primitive.getIndices();if(indices?.getArray() instanceof Uint8Array)indices.setArray(new Uint16Array(indices.getArray()!));}
 await doc.transform(dedup({propertyTypes:[PropertyType.TEXTURE]}),textureCompress({encoder:sharp,targetFormat:'webp',resize:[1024,1024]}));
 // Encode original float accessors directly: no quantize/reorder/skin splitting; bounded normals/animation filters.
 doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({method:EXTMeshoptCompression.EncoderMethod.FILTER});
 await io.write(output,doc);const after=await readFile(output);if(sha(await readFile(source))!==sha(before))throw Error('Source changed');
 files.push({source,output,sourceBytes:before.length,bytes:after.length,sourceSha256:sha(before),sha256:sha(after)});console.log(name,before.length,'->',after.length);
}
await writeFile('public/assets/mobile-assets.json',JSON.stringify({tool:'gltf-transform 4.5.1, direct EXT_meshopt_compression FILTER without geometry quantize or skin splitting',textureMaxSize:1024,note:'Position/UV/weights/bindings preserved; normal/animation filters and WebP/resizing lossy. Originals unchanged.',files},null,2)+'\n');
