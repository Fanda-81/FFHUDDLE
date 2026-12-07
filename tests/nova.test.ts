import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createJerseyNumberTexture,novaNumberLayout,OUTFIT_PRESETS} from '../src/render/wardrobe';
test('NOVA numbers share one value on front/back and both shoulders, 0 through 99',()=>{
 for(const gender of ['male','female'] as const)for(const n of [0,7,27,99]){
  const f=novaNumberLayout(n,false,gender),b=novaNumberLayout(n,true,gender);
  assert.equal(f.value,String(n));assert.equal(f.value,b.value);
  for(const layout of [f,b])for(const p of layout.shoulders){
   assert.ok(p.x>30&&p.x<482&&p.y>=0&&p.y<100);
  }
 }
 assert.ok(novaNumberLayout(27,false,'female').width<novaNumberLayout(27,false,'male').width);
});
test('NOVA appended without migrating older outfit indexes and has real source/artwork',()=>{
 assert.equal(OUTFIT_PRESETS[0].id,'orig_flames');assert.equal(OUTFIT_PRESETS[1].id,'orig_lug');
 const nova=OUTFIT_PRESETS.find(p=>p.id==='chengdu_nova');assert.equal(nova?.name,'成都 NOVA');
 const source=JSON.parse(readFileSync(new URL('../public/assets/uniforms/nova/source.json',import.meta.url),'utf8'));
 assert.equal(source.inputs.length,3);assert.ok(source.inputs.every((p:{sha256:string})=>p.sha256.length===64));
 const svg=readFileSync(new URL('../public/assets/uniforms/nova/logo.svg',import.meta.url),'utf8');
 assert.ok(svg.includes('clip-path="url(#round)"'));assert.ok(svg.includes('data:image/jpeg;base64,'));
});

test('NOVA texture actually draws front/back and both shoulder numbers from the selected value',()=>{
 const previous=globalThis.document;
 const texts:string[]=[];
 const ctx={fillStyle:'',strokeStyle:'',lineWidth:0,font:'',textAlign:'',textBaseline:'',lineJoin:'',
 fillRect(){},drawImage(){},save(){},restore(){},translate(){},rotate(){},scale(){},
 strokeText(text:string){texts.push(text);},fillText(text:string){texts.push(text);}};
 globalThis.document={createElement:()=>({width:0,height:0,getContext:()=>ctx})} as unknown as Document;
 try{
 for(const gender of ['male','female'] as const)for(const n of [0,7,27,99])for(const back of [false,true]){
 texts.length=0;
 const tex=createJerseyNumberTexture(OUTFIT_PRESETS.find(s=>s.id==='chengdu_nova')!,n,back,{novaSheet:{width:2172} as HTMLImageElement},gender);
 assert.equal(texts.length,9);assert.ok(texts.every(t=>t===String(n)));tex.dispose();
 }
 }finally{globalThis.document=previous;}
});
