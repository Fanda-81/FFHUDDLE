/**
 * In: effect + triggering player's gender; externally injected resource IDs and fixed dt.
 * Out: drain() yields play/stop/volume commands; host Audio backend executes them.
 * Example: const audio=new AudioRouter(catalog); audio.effect('flag',names.get(id)); audio.step(1/60); audio.drain();
 * Same-effect throttle is GLOBAL across players/genders to prevent bursts; music and SFX have separate buses.
 * This module does not load audio, create a context, read a clock, or assume media autoplay permission.
 */
import { nonnegative } from './types';
import type { PlayerGender } from './player_names';
export type FieldEffect = 'sprint'|'flag'|'touchdown'|'fall';
export type AudioCatalog = Readonly<Record<FieldEffect,Readonly<Record<PlayerGender,string>>>>;
export type AudioCommand =
  | {type:'play';channel:'sfx'|'music';voiceId:number;resourceId:string;loop:boolean}
  | {type:'stop';voiceId:number}
  | {type:'volume';channel:'sfx'|'music';volume:number};
export class AudioRouter {
  private readonly catalog:AudioCatalog;
  private time=0;
  private serial=0;
  private last=new Map<FieldEffect,number>();
  private active=new Map<number,number>();
  private commands:AudioCommand[]=[];
  private music?:{resourceId:string;voiceId:number};
  private volumes={music:0.5,sfx:0.8};
  constructor(catalog:AudioCatalog,private readonly throttleSeconds=0.12,private readonly maxVoices=6) {
    nonnegative(throttleSeconds);
    if (!Number.isInteger(maxVoices) || maxVoices < 1) throw new RangeError('Invalid voice limit');
    this.catalog=Object.fromEntries((['sprint','flag','touchdown','fall'] as const).map(effect=>{
      const entry=catalog[effect];
      if (!entry?.male || !entry?.female) throw new Error('Both gender resources are required: '+effect);
      return [effect,Object.freeze({...entry})];
    })) as unknown as AudioCatalog;
    this.commands.push({type:'volume',channel:'music',volume:this.volumes.music},{type:'volume',channel:'sfx',volume:this.volumes.sfx});
  }
  step(dt:number):void {
    nonnegative(dt); this.time+=dt;
    for (const [id,end] of this.active) if (end <= this.time) { this.active.delete(id); this.commands.push({type:'stop',voiceId:id}); }
  }
  effect(effect:FieldEffect,player:{gender:PlayerGender},durationSeconds=0.7):boolean {
    nonnegative(durationSeconds);
    if (!['male','female'].includes(player.gender)) throw new Error('Unknown gender');
    if (this.time-(this.last.get(effect) ?? -Infinity) < this.throttleSeconds || this.active.size >= this.maxVoices || durationSeconds === 0 || this.volumes.sfx === 0) return false;
    const voiceId=++this.serial;
    this.last.set(effect,this.time); this.active.set(voiceId,this.time+durationSeconds);
    this.commands.push({type:'play',channel:'sfx',voiceId,resourceId:this.catalog[effect][player.gender],loop:false}); return true;
  }
  setVolume(channel:'music'|'sfx',volume:number):void {
    nonnegative(volume); if (volume > 1) throw new RangeError('Volume must be 0..1');
    this.volumes[channel]=volume; this.commands.push({type:'volume',channel,volume});
  }
  getVolume(channel:'music'|'sfx'):number { return this.volumes[channel]; }
  playMusic(resourceId:string):void {
    if (!resourceId) throw new Error('Missing music resource');
    if (this.music?.resourceId === resourceId) return;
    if (this.music) this.commands.push({type:'stop',voiceId:this.music.voiceId});
    this.music={resourceId,voiceId:++this.serial};
    this.commands.push({type:'play',channel:'music',voiceId:this.music.voiceId,resourceId,loop:true});
  }
  stopAll():void {
    for (const id of this.active.keys()) this.commands.push({type:'stop',voiceId:id});
    if (this.music) this.commands.push({type:'stop',voiceId:this.music.voiceId});
    this.active.clear(); this.music=undefined; this.last.clear();
  }
  drain():readonly AudioCommand[] { const commands=this.commands; this.commands=[]; return commands; }
}
