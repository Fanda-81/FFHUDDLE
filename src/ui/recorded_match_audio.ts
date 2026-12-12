import {MATCH_RECORDINGS,resolveMatchCue,type MatchCue,type AmbienceContext} from '../core/match_recordings';
/** Recorded field audio: unlock() from trusted pointer/key gesture, cue(kind,gender?), setAmbience(ctx).
 * SFX slider controls recording and ambience gains, separate from music. setPaused(true) cancels pending
 * loads and current playback; restart/scene disposal cannot leave delayed voices or loops running.
 * onPlayback is a diagnostic callback emitted only when a decoded source actually starts.
 */
export class RecordedMatchAudio{
 private ctx?:AudioContext;private gain?:GainNode;
 private cache=new Map<string,Promise<AudioBuffer>>();
 private active=new Set<AudioBufferSourceNode>();private bed?:AudioBufferSourceNode;
 private context?:AmbienceContext;private index=0;private generation=0;private unlocked=false;
 private paused=true;private volume=.35;private time=0;private last=new Map<MatchCue,number>();
 private sequence=new Map<MatchCue,number>();private disposed=false;private ambiencePending=false;private bedGeneration=0;
 onPlayback?:(name:string,channel:'cue'|'ambience',duration:number)=>void;
 get state(){return {unlocked:this.unlocked,paused:this.paused,contextState:this.ctx?.state??'none',voices:this.active.size,cached:this.cache.size};}
 unlock():void{
  if(this.disposed||typeof window==="undefined"||this.ctx?.state==="running")return;
  const Ctx=window.AudioContext||(window as unknown as {webkitAudioContext:typeof AudioContext}).webkitAudioContext;
  if(!Ctx)return;
  if(!this.ctx){
   try{this.ctx=new Ctx();this.gain=this.ctx.createGain();this.gain.gain.value=this.volume;this.gain.connect(this.ctx.destination);}
   catch{void this.ctx?.close().catch(()=>{});this.ctx=undefined;return;}
  }
  this.unlocked=true;void this.ctx.resume().then(()=>this.startBed()).catch(()=>{this.unlocked=false;});
 }
 private load(name:string):Promise<AudioBuffer>{
  const cached=this.cache.get(name);if(cached)return cached;
  const ctx=this.ctx!;
  const promise=(async()=>{
   let error:unknown;
   for(const ext of ['ogg','mp3']){
    try{const r=await fetch('/assets/audio/match/'+name+'.'+ext);if(!r.ok)throw new Error(r.statusText);
     return await ctx.decodeAudioData(await r.arrayBuffer());
    }catch(e){error=e;}
   }throw error;
  })();
  this.cache.set(name,promise);void promise.catch(()=>{this.cache.delete(name);});return promise;
 }
 setVolume(v:number):void{this.volume=Math.min(1,Math.max(0,Number.isFinite(v)?v:0));if(this.gain)this.gain.gain.value=this.volume;}
 setPaused(value:boolean):void{
  if(value===this.paused)return;this.paused=value;
  if(value){this.generation++;this.stopSources();}
  else this.startBed();
 }
 private stopSources():void{
  for(const src of this.active){src.onended=null;try{src.stop();}catch{}src.disconnect();}
  this.active.clear();this.bed=undefined;this.ambiencePending=false;
 }
 step(dt:number):void{if(!this.paused)this.time+=Math.max(0,dt);}
 cue(cue:MatchCue,gender?:'male'|'female'):boolean{
  const clips=resolveMatchCue(cue,gender);
  if(!clips.length||!this.unlocked||this.paused||this.volume===0||this.disposed)return false;
  if(this.time-(this.last.get(cue)??-Infinity)<(cue==='snap'?1:.35))return false;
  this.last.set(cue,this.time);
  const next=this.sequence.get(cue)??0;this.sequence.set(cue,next+1);
  const name=clips[next%clips.length],generation=this.generation;
  void this.load(name).then(buffer=>{
   if(generation!==this.generation||this.paused||this.disposed||this.volume===0||this.active.size>=6)return;
   this.play(name,buffer,'cue');
  }).catch(()=>{});
  return true;
 }
 private play(name:string,buffer:AudioBuffer,channel:'cue'|'ambience'):void{
  const src=this.ctx!.createBufferSource();src.buffer=buffer;
  const gain=this.ctx!.createGain();gain.gain.value=channel==='ambience'?.2:1;src.connect(gain);gain.connect(this.gain!);
  this.active.add(src);if(channel==='ambience')this.bed=src;
  src.onended=()=>{this.active.delete(src);src.disconnect();gain.disconnect();if(this.bed===src){this.bed=undefined;this.startBed();}};
  src.start();this.onPlayback?.(name,channel,buffer.duration);
 }
 setAmbience(context:AmbienceContext|undefined):void{
  if(context===this.context)return;
  this.context=context;this.index=0;this.bedGeneration++;
  // A bed transition must never cancel the just-triggered snap/catch recording.
  if(this.bed){const previous=this.bed;this.bed=undefined;previous.onended=null;try{previous.stop();}catch{}previous.disconnect();this.active.delete(previous);}
  this.ambiencePending=false;this.startBed();
 }
 private startBed():void{
  if(this.paused||!this.unlocked||!this.context||this.bed||this.ambiencePending||this.disposed)return;
  const generation=this.generation,bedGeneration=this.bedGeneration,clips=MATCH_RECORDINGS[this.context],name=clips[this.index++%clips.length];
  this.ambiencePending=true;
  void this.load(name).then(buffer=>{
   if(generation!==this.generation||bedGeneration!==this.bedGeneration||this.paused||this.disposed)return;
   this.ambiencePending=false;this.play(name,buffer,'ambience');
  }).catch(()=>{if(generation===this.generation&&bedGeneration===this.bedGeneration)this.ambiencePending=false;});
 }
 reset():void{this.generation++;this.stopSources();this.last.clear();this.context=undefined;this.sequence.clear();}
 dispose():void{this.disposed=true;this.reset();void this.ctx?.close().catch(()=>{});}
}
