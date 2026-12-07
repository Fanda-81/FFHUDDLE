import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {Mesh,SkinnedMesh} from 'three';
import {loadNumericAsset} from '../tools/numeric_asset';
import {prepareEquipmentUv,equipmentRow} from '../src/render/equipment';
import {SHOE_STYLES,GLOVE_STYLES,OUTFIT_PRESETS} from '../src/render/wardrobe';
const hash=(x:ArrayLike<number>)=>createHash('sha256').update(JSON.stringify(Array.from(x))).digest('hex');
test('four shoe and five glove rows appended without moving saved original/bare indexes',()=>{
 assert.equal(SHOE_STYLES[0].id,'original');assert.equal(GLOVE_STYLES[7].id,'bare');
 const shoes=SHOE_STYLES.filter(s=>s.id.startsWith('ref_')),gloves=GLOVE_STYLES.filter(s=>s.id.startsWith('ref_'));
 assert.equal(shoes.length,4);assert.equal(gloves.length,5);
 assert.deepEqual(shoes.map(s=>equipmentRow(s.id)),[0,1,2,3]);
 assert.deepEqual(gloves.map(s=>equipmentRow(s.id)),[0,1,2,3,4]);
 assert.ok(OUTFIT_PRESETS.some(p=>p.id==='green_zebra'));assert.ok(OUTFIT_PRESETS.some(p=>p.id==='vienna_wolves'));
});
test('male and female equipment UVs finite; preserve position, weights, index and original UV; palm/back separated',async()=>{
 for(const name of ['player-runtime.glb','player-female-runtime.glb']){
 const g=await loadNumericAsset(new URL('../public/assets/'+name,import.meta.url));let count=0;
 g.scene.traverse(n=>{
 if(!(n instanceof Mesh)||!/^WD_(Shoe[LR]|Gloves)/.test(n.name))return;count++;
 const original=n.geometry,attrs=['position','normal','skinIndex','skinWeight','uv'];
 const before=attrs.map(key=>hash(original.attributes[key].array));
 const index=original.index?hash(original.index.array):'';
 prepareEquipmentUv(n,n.name.startsWith('WD_Shoe')?'shoe':'glove');
 assert.notEqual(n.geometry,original);assert.equal(original.getAttribute('uv3'),undefined);
 assert.deepEqual(attrs.map(key=>hash(n.geometry.attributes[key].array)),before);
 assert.equal(n.geometry.index?hash(n.geometry.index.array):'',index);
 const uv=n.geometry.attributes.uv3;assert.equal(uv.count,n.geometry.attributes.position.count);
 assert.ok(Array.from(uv.array).every(x=>Number.isFinite(x)&&x>=0&&x<=1));
 if(n.name==='WD_Gloves'){assert.ok(Array.from({length:uv.count},(_,i)=>uv.getX(i)).some(x=>x<.5));assert.ok(Array.from({length:uv.count},(_,i)=>uv.getX(i)).some(x=>x>.5));}
 const once=n.geometry;prepareEquipmentUv(n,n.name.startsWith('WD_Shoe')?'shoe':'glove');assert.equal(n.geometry,once);
 });assert.equal(count,3);
 }
});
