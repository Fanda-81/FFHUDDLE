import {test} from 'node:test';import assert from 'node:assert/strict';
import {RecordedMatchAudio} from '../src/ui/recorded_match_audio';
test('recorded backend survives bed transitions, rejects female cadence, cancels late playback on pause',async()=>{
 const oldWindow=globalThis.window,oldFetch=globalThis.fetch;
 let pending:((v:unknown)=>void)[]=[];
 const sources:{started:boolean;stopped:boolean;onended:(()=>void)|null;connect:()=>void;disconnect:()=>void;start:()=>void;stop:()=>void}[]=[];
 class Context{
 state='running';destination={};
 resume(){return Promise.resolve();}close(){return Promise.resolve();}
 createGain(){return {gain:{value:1},connect(){},disconnect(){}};}
 createBufferSource(){const src={started:false,stopped:false,onended:null,connect(){},disconnect(){},start(){this.started=true;},stop(){this.stopped=true;}};sources.push(src);return src;}
 decodeAudioData(){return new Promise(resolve=>pending.push(resolve));}
 }
 globalThis.window={AudioContext:Context} as unknown as Window & typeof globalThis;
 globalThis.fetch=(async()=>({ok:true,arrayBuffer:async()=>new ArrayBuffer(1)})) as unknown as typeof fetch;
 const flush=async()=>{for(let i=0;i<10;i++)await Promise.resolve();};
 try{
 const audio=new RecordedMatchAudio(),played:string[]=[];audio.onPlayback=name=>played.push(name);
 audio.unlock();audio.setPaused(false);
 assert.equal(audio.cue('snap','female'),false);
 assert.equal(audio.cue('snap','male'),true);
 audio.setAmbience('ambience');await flush();
 pending.splice(0).forEach(resolve=>resolve({duration:2}));await flush();
 assert.ok(played.includes('snap_1'),'ambience change must not swallow snap');
 audio.step(2);assert.equal(audio.cue('catch'),true);await flush();
 audio.setPaused(true);pending.splice(0).forEach(resolve=>resolve({duration:2}));await flush();
 assert.ok(!played.includes('catch_1'),'decode completion after pause must stay silent');
 assert.ok(sources.filter(s=>s.started).every(s=>s.stopped));
 audio.setVolume(0);audio.setPaused(false);assert.equal(audio.cue('snap','male'),false);
 audio.dispose();
 }finally{globalThis.window=oldWindow;globalThis.fetch=oldFetch;}
});
