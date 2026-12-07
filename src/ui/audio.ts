/** Small original synth loop. Audio is created only after the user's explicit play gesture. */
export class VinylAudio {
  private context?: AudioContext; private gain?: GainNode; private timer?: ReturnType<typeof setInterval>; private beat=0;
  volume=.25; playing=false;
  async toggle():Promise<boolean>{if(this.playing){this.stop();return false;}this.context??=new AudioContext();await this.context.resume();this.gain??=this.context.createGain();this.gain.gain.value=this.volume*.12;this.gain.connect(this.context.destination);this.playing=true;this.beat=0;this.tick();this.timer=setInterval(()=>this.tick(),250);return true;}
  private tick():void {if(!this.context||!this.gain)return;const notes=[261.63,329.63,392,329.63,293.66,349.23,440,349.23],osc=this.context.createOscillator(),env=this.context.createGain(),t=this.context.currentTime;osc.type='sine';osc.frequency.value=notes[this.beat++%notes.length]/2;env.gain.setValueAtTime(0,t);env.gain.linearRampToValueAtTime(.7,t+.02);env.gain.exponentialRampToValueAtTime(.001,t+.35);osc.connect(env);env.connect(this.gain);osc.start(t);osc.stop(t+.36);osc.onended=()=>{osc.disconnect();env.disconnect();};}
  setVolume(value:number):void{this.volume=value;if(this.gain)this.gain.gain.value=value*.12;}
  stop():void {if(this.timer)clearInterval(this.timer);this.timer=undefined;this.playing=false;this.gain?.disconnect();}
  dispose():void{this.stop();void this.context?.close();}
}
