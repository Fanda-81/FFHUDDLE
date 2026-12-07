import {RecordedMatchAudio} from '../src/ui/recorded_match_audio';
import {MATCH_RECORDINGS} from '../src/core/match_recordings';
const audio=new RecordedMatchAudio(),status=document.querySelector('#status')!,log=document.querySelector('#log')!;
let started=0;audio.onPlayback=(name,channel,duration)=>{started++;log.textContent+='实际开始: '+name+' / '+channel+' / '+duration.toFixed(2)+'秒\n';};
const unlock=()=>{audio.unlock();audio.setPaused(false);};
document.querySelector('#male')!.addEventListener('click',()=>{unlock();audio.step(2);const ok=audio.cue('snap','male');status.textContent='男性 QB 请求='+ok;});
document.querySelector('#female')!.addEventListener('click',()=>{unlock();audio.step(2);const before=started,ok=audio.cue('snap','female');status.textContent='女性 QB 请求='+ok+'；播放计数='+before+'（应不新增）';});
document.querySelector('#catch')!.addEventListener('click',()=>{unlock();audio.step(2);audio.cue('catch');});
document.querySelector('#td')!.addEventListener('click',()=>{unlock();audio.step(2);audio.cue('touchdown');});
document.querySelector('#pause')!.addEventListener('click',()=>{audio.setPaused(true);status.textContent=JSON.stringify(audio.state);});
document.querySelector('#resume')!.addEventListener('click',()=>{unlock();status.textContent=JSON.stringify(audio.state);});
document.querySelector('#volume')!.addEventListener('input',e=>audio.setVolume(Number((e.target as HTMLInputElement).value)));
document.querySelector('#decode')!.addEventListener('click',async()=>{
 unlock();const ctx=new AudioContext();await ctx.resume();let count=0;const failures:string[]=[];
 for(const name of new Set(Object.values(MATCH_RECORDINGS).flat())){
  try{
   const r=await fetch('/assets/audio/match/'+name+'.ogg');if(!r.ok)throw new Error('HTTP '+r.status);
   const buffer=await ctx.decodeAudioData(await r.arrayBuffer());
   let peak=0;for(let c=0;c<buffer.numberOfChannels;c++){const samples=buffer.getChannelData(c);for(let i=0;i<samples.length;i++)peak=Math.max(peak,Math.abs(samples[i]));}
   if(!(buffer.duration>0&&peak>.001))throw new Error('silent/empty');
   count++;status.textContent='已解码 '+count+'/36；峰值、时长有效';
  }catch(e){failures.push(name+':'+String(e));}
 }
 await ctx.close();status.textContent='解码完成 '+count+'/36；失败 '+failures.length+'\n'+failures.join('\n');
});
window.addEventListener('pagehide',()=>audio.dispose());
