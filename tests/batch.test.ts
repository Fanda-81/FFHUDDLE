import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
type Gltf=ReturnType<typeof JSON.parse>;
function load(path:string){const bytes=readFileSync(new URL(path,import.meta.url)),size=bytes.readUInt32LE(12);return {bytes,json:JSON.parse(bytes.subarray(20,20+size).toString()) as Gltf,binary:bytes.subarray(28+size)};}
function attribute(asset:ReturnType<typeof load>,id:number,start=0,count?:number){const a=asset.json.accessors[id],view=asset.json.bufferViews[a.bufferView],components=({SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16} as Record<string,number>)[a.type],size=({5120:1,5121:1,5122:2,5123:2,5125:4,5126:4} as Record<number,number>)[a.componentType]*components,stride=view.byteStride??size,offset=(view.byteOffset??0)+(a.byteOffset??0),parts=[];for(let i=start;i<start+(count??a.count);i++)parts.push(asset.binary.subarray(offset+i*stride,offset+i*stride+size));return Buffer.concat(parts);}
test('runtime batching preserves every uniform attribute, image, inverse bind and animation sample',()=>{
 const source=load('../source-assets/player.glb'),runtime=load('../public/assets/player-runtime.glb'),report=JSON.parse(readFileSync(new URL('../docs/player-batch-report.json',import.meta.url),'utf8'));
 assert.equal(createHash('sha256').update(source.bytes).digest('hex'),report.sourceSha256);assert.ok(report.afterPrimitives<report.beforePrimitives);assert.ok(report.triangles>40000);
 const merged=runtime.json.meshes.find((m:Gltf)=>m.name==='WD_Uniform');assert.ok(merged);
 for(const range of report.uniformRanges){const node=source.json.nodes.find((n:Gltf)=>n.name===range.node),original=source.json.meshes[node.mesh].primitives.find((p:Gltf)=>p.material===range.material),batched=merged.primitives.find((p:Gltf)=>p.material===range.material);
  for(const [name,id] of Object.entries(original.attributes))assert.deepEqual(attribute(source,id as number),attribute(runtime,batched.attributes[name],range.vertexStart,range.vertexCount),range.node+'/'+name);
 }
 for(let i=0;i<source.json.images.length;i++){const a=source.json.bufferViews[source.json.images[i].bufferView],b=runtime.json.bufferViews[runtime.json.images[i].bufferView];assert.deepEqual(source.binary.subarray(a.byteOffset,a.byteOffset+a.byteLength),runtime.binary.subarray(b.byteOffset,b.byteOffset+b.byteLength));}
 assert.deepEqual(attribute(source,source.json.skins[0].inverseBindMatrices),attribute(runtime,runtime.json.skins[0].inverseBindMatrices));
 for(let i=0;i<source.json.animations.length;i++){const a=source.json.animations[i],b=runtime.json.animations[i];assert.equal(a.name,b.name);assert.deepEqual(a.channels,b.channels);for(let j=0;j<a.samplers.length;j++){assert.deepEqual(attribute(source,a.samplers[j].input),attribute(runtime,b.samplers[j].input));assert.deepEqual(attribute(source,a.samplers[j].output),attribute(runtime,b.samplers[j].output));}}
});
