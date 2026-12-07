/**
 * Input: record(timeSeconds, snapshot) AFTER each authoritative 60Hz tick/animation evaluation.
 * Output: fixed-Hz ring samples; freezeHighlight({eventId,reason}) returns detached immutable bounded clip.
 * Example: const r=new ReplayRecorder({seconds:10,sampleHz:30}); r.record(t,snapshot); const clip=r.freezeHighlight(meta);
 * Freeze includes the latest exact event endpoint and stops writing. resume() clears old segment and restarts.
 * Live simulation is never paused by this class; callers decide when to display the exported clip.
 */
import { nonnegative } from './types';
import { copyReplaySample, copyReplaySnapshot, freezeReplayClip, interpolateReplayFrames, type ReplayClip, type ReplaySample, type ReplaySnapshot, type HighlightReason } from './replay_types';
export interface RecorderOptions { seconds?:number;sampleHz?:number;maxPlayers?:number }
export class ReplayRecorder {
  readonly capacity:number;
  readonly sampleHz:number;
  readonly seconds:number;
  private readonly maxPlayers:number;
  private readonly ring:(ReplaySample|undefined)[];
  private head=0;
  private count=0;
  private origin=0;
  private nextIndex=0;
  private previous?:ReplaySample;
  private frozen=false;
  constructor(options:RecorderOptions={}) {
    this.seconds=options.seconds??10;this.sampleHz=options.sampleHz??30;this.maxPlayers=options.maxPlayers??10;
    nonnegative(this.seconds);nonnegative(this.sampleHz);
    if (this.seconds<=0 || this.seconds>60 || this.sampleHz<1 || this.sampleHz>120 || !Number.isInteger(this.maxPlayers) || this.maxPlayers<1 || this.maxPlayers>64) throw new RangeError('Replay budget: 0..60s, 1..120Hz, 1..64 actors');
    this.capacity=Math.floor(this.seconds*this.sampleHz)+1;this.ring=new Array(this.capacity);
  }
  get size():number {return this.count;}
  get isFrozen():boolean {return this.frozen;}
  private append(frame:ReplaySample):void {
    this.ring[this.head]=frame;this.head=(this.head+1)%this.capacity;this.count=Math.min(this.count+1,this.capacity);
  }
  record(time:number,snapshot:ReplaySnapshot):boolean {
    if (this.frozen) return false;
    nonnegative(time);
    if (this.previous && time<=this.previous.time) throw new RangeError('Source times must strictly increase');
    const current={...copyReplaySnapshot(snapshot,this.maxPlayers),time};
    if (!this.previous) {
      this.origin=time;this.nextIndex=1;this.append(current);this.previous=current;return true;
    }
    // Bound work on a long gap to the ring budget rather than looping through missing hours.
    const last=Math.floor((time-this.origin)*this.sampleHz+1e-8);
    if (!Number.isSafeInteger(last)) throw new RangeError('Replay timeline exceeds safe sampling range');
    const first=Math.max(this.nextIndex,last-this.capacity+1);
    let wrote=false;
    for (let index=first;index<=last;index++) {
      const sampleTime=this.origin+index/this.sampleHz;
      const alpha=Math.max(0,Math.min(1,(sampleTime-this.previous.time)/(time-this.previous.time)));
      this.append({...interpolateReplayFrames(this.previous,current,alpha),time:Math.min(sampleTime,time)});wrote=true;
    }
    this.nextIndex=Math.max(this.nextIndex,last+1);this.previous=current;return wrote;
  }
  frames():readonly ReplaySample[] {
    return Array.from({length:this.count},(_,i)=>copyReplaySample(this.ring[(this.head-this.count+i+this.capacity)%this.capacity]!));
  }
  freezeHighlight(meta:{eventId:string;reason:HighlightReason},lookback=this.seconds):ReplayClip {
    if (!meta.eventId || !['touchdown','long_catch','key_flag','custom'].includes(meta.reason)) throw new Error('Invalid highlight metadata');
    nonnegative(lookback);if (lookback>this.seconds) throw new RangeError('Lookback exceeds recorder budget');
    if (!this.previous) throw new Error('No replay frames');
    const end=this.previous.time,start=Math.max(this.origin,end-lookback);
    let samples=[...this.frames()];
    if (samples.at(-1)!.time<end) samples.push(copyReplaySample(this.previous));
    // Include an interpolated exact start boundary where possible.
    const first=samples.findIndex(frame=>frame.time>=start);
    if (first>0 && samples[first].time>start) {
      const a=samples[first-1],b=samples[first];
      samples=[{...interpolateReplayFrames(a,b,(start-a.time)/(b.time-a.time)),time:start},...samples.slice(first)];
    } else samples=samples.slice(Math.max(0,first));
    const clip=freezeReplayClip({schemaVersion:1,sampleHz:this.sampleHz,...meta,startTime:samples[0].time,endTime:end,frames:samples});
    this.frozen=true;return clip;
  }
  clear():void {this.ring.fill(undefined);this.head=0;this.count=0;this.previous=undefined;this.origin=0;this.nextIndex=0;this.frozen=false;}
  resume():void {this.clear();}
}
