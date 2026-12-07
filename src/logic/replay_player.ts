/**
 * Input: load(clip), play/pause/replay, setSpeed(0.5|1|...), seek(seconds) or seekProgress(0..1).
 * Output: step(realDt) / sample() return isolated interpolated frames with absolute recorded time.
 * Example: const p=new ReplayPlayer(clip); p.play(); const frame=p.step(1/60);
 * No live simulation step, events, scoring, RNG or physical secondary motion runs during playback.
 */
import { finite, nonnegative } from './types';
import { copyReplaySample, freezeReplayClip, interpolateReplayFrames, type ReplayClip, type ReplaySample } from './replay_types';
export class ReplayPlayer {
  private clip?:ReplayClip;
  private elapsed=0;
  private speed=1;
  private playing=false;
  constructor(clip?:ReplayClip) {if (clip) this.load(clip);}
  load(clip:ReplayClip):void {
    if (clip.schemaVersion!==1 || !clip.frames.length || clip.frames.length>7203) throw new Error('Invalid replay clip/budget');
    nonnegative(clip.sampleHz);nonnegative(clip.startTime);nonnegative(clip.endTime);
    if (clip.sampleHz<1 || clip.sampleHz>120 || clip.endTime-clip.startTime>60.000001 ||
        clip.startTime!==clip.frames[0].time || clip.endTime!==clip.frames.at(-1)!.time) throw new Error('Invalid clip bounds');
    for (let i=0;i<clip.frames.length;i++) {
      copyReplaySample(clip.frames[i]);
      if (i>0 && clip.frames[i].time<=clip.frames[i-1].time) throw new Error('Non-increasing replay timeline');
    }
    this.clip=freezeReplayClip(clip);this.elapsed=0;this.playing=false;
  }
  get duration():number {return this.clip ? this.clip.endTime-this.clip.startTime : 0;}
  get state() {return {playing:this.playing,speed:this.speed,time:this.elapsed,duration:this.duration,progress:this.duration?this.elapsed/this.duration:1};}
  play():void {if (!this.clip) throw new Error('No replay loaded');this.playing=this.elapsed<this.duration;}
  pause():void {this.playing=false;}
  replay():void {this.elapsed=0;this.play();}
  setSpeed(speed:number):void {finite(speed);if (speed<=0 || speed>4) throw new RangeError('Replay speed must be >0..4');this.speed=speed;}
  seek(seconds:number):ReplaySample {
    finite(seconds);this.elapsed=Math.max(0,Math.min(this.duration,seconds));
    if (this.elapsed===this.duration) this.playing=false;return this.sample();
  }
  seekProgress(progress:number):ReplaySample {finite(progress);return this.seek(Math.max(0,Math.min(1,progress))*this.duration);}
  step(dt:number):ReplaySample {
    nonnegative(dt);
    if (this.playing) {
      this.elapsed=Math.min(this.duration,this.elapsed+dt*this.speed);
      if (this.elapsed===this.duration) this.playing=false;
    }
    return this.sample();
  }
  sample():ReplaySample {
    if (!this.clip) throw new Error('No replay loaded');
    const frames=this.clip.frames,time=this.clip.startTime+this.elapsed;
    if (time>=this.clip.endTime) return copyReplaySample(frames.at(-1)!);
    let low=0,high=frames.length-1;
    while (low+1<high) {const mid=(low+high)>>1;if (frames[mid].time<=time) low=mid;else high=mid;}
    const a=frames[low],b=frames[high];
    return a===b ? copyReplaySample(a) : interpolateReplayFrames(a,b,(time-a.time)/(b.time-a.time));
  }
}
