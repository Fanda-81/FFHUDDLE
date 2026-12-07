export interface CaptureProfile {width?:number;height?:number;secondaryMotion?:boolean;secondaryActors?:number;shadowBudget?:number;role?:string;modelSha256?:string}
export interface FrameInfo extends CaptureProfile { calls:number;triangles:number;geometries:number;textures:number;actors:number;dpr:number;poseUpdates:number;simSteps:number }
export interface CaptureResult extends CaptureProfile { durationSeconds:number;frames:number;p50:number;p95:number;p99:number;cpuP95:number;over50ms:number;longTasks:number;maxCalls:number;maxTriangles:number;memoryStart:{geometries:number;textures:number};memoryEnd:{geometries:number;textures:number};actors:number;dpr:number;maxPoseUpdates:number;maxSimSteps:number;note:string }
export class FrameCapture {
  private times=new Float32Array(18000);private cpu=new Float32Array(18000);private count=0;private elapsed=0;private maxCalls=0;private maxTriangles=0;private over50=0;private taskCount=0;private observer?:PerformanceObserver;
  private startInfo?:FrameInfo;private maxPoseUpdates=0;private maxSimSteps=0;private target=30;active=false;result?:CaptureResult;
  start(seconds=30):void{this.cancel();this.target=seconds;this.count=0;this.elapsed=0;this.maxCalls=0;this.maxTriangles=0;this.over50=0;this.taskCount=0;this.maxPoseUpdates=0;this.maxSimSteps=0;this.startInfo=undefined;this.result=undefined;this.active=true;
    if(typeof PerformanceObserver!=='undefined'&&PerformanceObserver.supportedEntryTypes.includes('longtask')){this.observer=new PerformanceObserver(list=>this.taskCount+=list.getEntries().length);this.observer.observe({type:'longtask',buffered:false});}
  }
  cancel():void{this.active=false;this.observer?.disconnect();this.observer=undefined;}
  sample(frameMs:number,cpuMs:number,info:FrameInfo):CaptureResult|undefined{
    if(!this.active||frameMs<=0)return;this.startInfo??={...info};this.elapsed+=frameMs;
    if(this.count<this.times.length){this.times[this.count]=frameMs;this.cpu[this.count]=cpuMs;this.count++;}
    this.maxCalls=Math.max(this.maxCalls,info.calls);this.maxTriangles=Math.max(this.maxTriangles,info.triangles);this.maxPoseUpdates=Math.max(this.maxPoseUpdates,info.poseUpdates);this.maxSimSteps=Math.max(this.maxSimSteps,info.simSteps);if(frameMs>50)this.over50++;
    if(this.elapsed<this.target*1000&&this.count<this.times.length)return;
    const frame=Array.from(this.times.subarray(0,this.count)).sort((a,b)=>a-b),cpu=Array.from(this.cpu.subarray(0,this.count)).sort((a,b)=>a-b),pct=(values:number[],p:number)=>values[Math.min(values.length-1,Math.floor(values.length*p))]??0;
    this.result={width:info.width,height:info.height,secondaryMotion:info.secondaryMotion,secondaryActors:info.secondaryActors,shadowBudget:info.shadowBudget,role:info.role,modelSha256:info.modelSha256,durationSeconds:this.elapsed/1000,frames:this.count,p50:pct(frame,.5),p95:pct(frame,.95),p99:pct(frame,.99),cpuP95:pct(cpu,.95),over50ms:this.over50,longTasks:this.taskCount,maxCalls:this.maxCalls,maxTriangles:this.maxTriangles,memoryStart:{geometries:this.startInfo.geometries,textures:this.startInfo.textures},memoryEnd:{geometries:info.geometries,textures:info.textures},actors:info.actors,dpr:info.dpr,maxPoseUpdates:this.maxPoseUpdates,maxSimSteps:this.maxSimSteps,note:'Main color + shadow passes, renderer.info autoReset=false/reset once per frame. CPU timing excludes asynchronous GPU completion; resource counters are not VRAM bytes. Not mobile device FPS acceptance.'};this.cancel();return this.result;
  }
  get progress():number{return Math.min(1,this.elapsed/(this.target*1000));}
}
