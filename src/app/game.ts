import {viewportWidth,viewportHeight} from './viewport';
import { ACESFilmicToneMapping,AmbientLight,Color,DirectionalLight,Fog,HemisphereLight,PerspectiveCamera,Scene,SRGBColorSpace,Vector3,WebGLRenderer } from 'three';
import type { ClipSpec,MotionKind,PlayerIntent } from '../contracts';
import { InputController } from '../controllers/input';
import { aiIntent } from '../controllers/ai';
import { angleDelta,STEP,stepPlayer } from '../core/simulation';
import { stressIntent,trainingPlayers,type TrainingCount } from '../core/training';
import { ActorView,loadActorAsset,type ActorAsset } from '../render/actors';
import { disposeTree } from '../render/resources';
import { buildStreet } from '../render/street';
import { Hud } from '../ui/hud';
import { FrameCapture,type FrameInfo } from './performance';
export class Game {
  private hud:Hud;private renderer:WebGLRenderer;private scene=new Scene();private camera=new PerspectiveCamera(43,1,.1,180);
  private input:InputController;private street=buildStreet();private asset?:ActorAsset;private actors:ActorView[]=[];
  private count:TrainingCount=10;private players=trainingPlayers(10);private specs=new Map<MotionKind,ClipSpec>();
  private role:'runner'|'rusher'='runner';private secondary=true;private secondaryClock=0;private secondaryActors=0;
  private previous=new Float32Array(30);private aiInputs:PlayerIntent[]=Array.from({length:10},()=>({move:{x:0,z:0},sprint:false}));private playerInput:PlayerIntent={move:{x:0,z:0},sprint:false};
  private frame=0;private last=0;private accumulator=0;private time=0;private tick=0;private abort=new AbortController();private disposed=false;private wide=false;private pixelRatio=matchMedia('(pointer:coarse)').matches?1:1.5;private ready=false;private spawning=0;
  private target=new Vector3();private look=new Vector3();private uiClock=0;private capture=new FrameCapture();private autoCapture=false;private captureWarmup=0;private pendingCapture=0;
  private frameInfo:FrameInfo={calls:0,triangles:0,geometries:0,textures:0,actors:0,dpr:1,poseUpdates:0,simSteps:0};
  constructor(container:HTMLElement){
    this.hud=new Hud(container);this.input=new InputController(this.hud.pad,this.hud.knob,this.hud.canvas);this.hud.bindInput(this.input);
    try{this.renderer=new WebGLRenderer({canvas:this.hud.canvas,antialias:true,powerPreference:'high-performance'});}catch(error){this.input.dispose();this.hud.dispose();disposeTree(this.street.root);throw error;}
    this.renderer.outputColorSpace=SRGBColorSpace;this.renderer.toneMapping=ACESFilmicToneMapping;this.renderer.toneMappingExposure=1.06;this.renderer.shadowMap.enabled=true;this.renderer.info.autoReset=false;
    this.scene.background=new Color('#9bd6fa');this.scene.fog=new Fog('#cbe9fb',90,200);this.scene.add(new HemisphereLight(0xf0f9ff,0x6755a0,1.35),new AmbientLight(0xd4c7f7,.3));
    const sun=new DirectionalLight(0xfff4d8,2.55);sun.position.set(-22,34,16);sun.castShadow=true;sun.shadow.mapSize.set(1024,1024);sun.shadow.camera.left=-34;sun.shadow.camera.right=34;sun.shadow.camera.top=36;sun.shadow.camera.bottom=-36;sun.shadow.bias=-.0004;sun.shadow.normalBias=.035;this.scene.add(sun,this.street.root);
    this.camera.position.set(15,19,26);this.camera.lookAt(0,0,-1);
    const params=new URLSearchParams(location.search);if(params.get('players')==='2')this.count=2;this.wide=params.has('capture');this.autoCapture=params.has('capture');
    if(params.get('dpr'))this.pixelRatio=Math.max(.75,Math.min(2,Number(params.get('dpr'))||1.5));
    this.hud.setQuality(this.pixelRatio);
    const signal=this.abort.signal;window.addEventListener('resize',()=>this.resize(),{signal});document.addEventListener('visibilitychange',()=>{this.input.reset();this.accumulator=0;this.last=0;this.capture.cancel();this.pendingCapture=0;},{signal});
    this.hud.onReset=()=>{this.capture.cancel();this.resetPositions();};this.hud.onCamera=()=>this.wide=!this.wide;
    this.hud.onQuality=value=>{this.pixelRatio=value;this.capture.cancel();this.applyShadows();this.applySecondaryBudget();this.resize();};
    this.hud.onCount=count=>{this.capture.cancel();void this.spawn(count).catch(e=>this.hud.fail(String(e)));};
    this.hud.onRole=role=>{this.capture.cancel();this.role=role;this.players[0].role=role;this.players[0].focusDistance=Infinity;this.input.reset();this.applyFocus();};this.hud.onSecondary=enabled=>{this.capture.cancel();this.secondary=enabled;this.applySecondaryBudget();};
    this.hud.onCapture=()=>{this.wide=true;this.pendingCapture=30;this.captureWarmup=0;};this.resize();
  }
  async start():Promise<void>{
    this.frame=requestAnimationFrame(t=>this.loop(t));
    try{const asset=await loadActorAsset(t=>this.hud.progress(t));if(this.disposed){disposeTree(asset.model);return;}this.asset=asset;this.specs=new Map(asset.manifest.clips.map(c=>[c.name,c]));await this.spawn(this.count);if(this.disposed)return;this.hud.ready();
      if(this.autoCapture){this.pendingCapture=Math.max(5,Math.min(60,Number(new URLSearchParams(location.search).get('capture'))||30));this.captureWarmup=0;}
    }catch(error){console.error(error);this.hud.fail('载入失败：'+(error instanceof Error?error.message:String(error)));}
  }
  private resetPositions():void{this.players=trainingPlayers(this.count);this.players[0].role=this.role;this.tick=0;this.time=0;this.accumulator=0;this.input.reset();for(const actor of this.actors)actor.reset();this.storePrevious();}
  private storePrevious():void{for(let i=0;i<this.players.length;i++){const p=this.players[i];this.previous[i*3]=p.position.x;this.previous[i*3+1]=p.position.z;this.previous[i*3+2]=p.yaw;}}
  private async spawn(count:TrainingCount):Promise<void>{
    if(!this.asset)return;const token=++this.spawning;this.ready=false;for(const a of this.actors)a.dispose();this.actors=[];this.count=count;this.resetPositions();this.hud.setCount(count);
    for(let i=0;i<count;i++){
      if(this.disposed||token!==this.spawning)return;const a=new ActorView(this.asset,this.players[i].team==='home'?0xd7ff86:0xff7858,i/count);a.setSecondary(this.secondary);this.actors.push(a);this.scene.add(a.root);a.update(this.players[i],0);
      if(i%2===1)await new Promise(resolve=>setTimeout(resolve,0));
    }
    this.applyFocus();this.applyShadows();this.applySecondaryBudget();await this.renderer.compileAsync(this.scene,this.camera);if(this.disposed||token!==this.spawning)return;this.ready=true;this.last=0;
  }
  private applySecondaryBudget():void{
    const player=this.players[0];let nearest=-1,second=-1,firstDistance=Infinity,secondDistance=Infinity;
    for(let i=1;i<this.players.length;i++){const p=this.players[i],d=(p.position.x-player.position.x)**2+(p.position.z-player.position.z)**2;if(d<firstDistance){second=nearest;secondDistance=firstDistance;nearest=i;firstDistance=d;}else if(d<secondDistance){second=i;secondDistance=d;}}
    this.secondaryActors=0;for(let i=0;i<this.actors.length;i++){const enabled=this.secondary&&(this.pixelRatio>1||i===0||i===nearest||i===second);this.actors[i].setSecondary(enabled);if(enabled)this.secondaryActors++;}
  }
  private applyFocus():void{for(let i=0;i<this.actors.length;i++)this.actors[i].setFocus(this.role==='rusher'&&i===(this.count===2?1:5));}
  private applyShadows():void{for(let i=0;i<this.actors.length;i++)this.actors[i].setShadows(this.pixelRatio>1?(i<3||i===5):i===0);}
  private resize():void{const width=viewportWidth(),height=viewportHeight();this.frameInfo.width=width;this.frameInfo.height=height;this.renderer.setPixelRatio(Math.min(devicePixelRatio,this.pixelRatio));this.renderer.setSize(width,height,false);this.camera.aspect=width/height;this.camera.updateProjectionMatrix();}
  private loop(now:number):void{
    if(this.disposed)return;this.frame=requestAnimationFrame(t=>this.loop(t));const cpuStart=performance.now(),rawDt=this.last?Math.max(0,(now-this.last)/1000):0,dt=Math.min(rawDt,.1);this.last=now;
    let simSteps=0,poses=0;
    if(this.ready&&!this.hud.paused&&!document.hidden){
      this.accumulator+=dt;
      while(this.accumulator+1e-10>=STEP){
        this.storePrevious();this.input.read(this.playerInput);const mx=this.playerInput.move.x,mz=this.playerInput.move.z,rightX=this.camera.matrixWorld.elements[0],rightZ=this.camera.matrixWorld.elements[2];this.playerInput.move.x=mx*rightX-mz*rightZ;this.playerInput.move.z=mx*rightZ+mz*rightX;this.playerInput.faceTarget=this.role==='rusher'?this.players[this.count===2?1:5].position:undefined;stepPlayer(this.players[0],this.playerInput,STEP,this.specs);
        for(let i=1;i<this.players.length;i++){const p=this.players[i];if(this.count===2){const intent=aiIntent(p,this.players[0],this.time);stepPlayer(p,intent,STEP,this.specs);}else{stressIntent(p,i,this.tick,this.aiInputs[i]);stepPlayer(p,this.aiInputs[i],STEP,this.specs);}}
        this.tick++;this.time+=STEP;simSteps++;this.accumulator-=STEP;
      }
      this.secondaryClock+=dt;if(this.secondaryClock>=.5){this.secondaryClock=0;this.applySecondaryBudget();}
      const alpha=Math.max(0,this.accumulator/STEP);
      for(let i=0;i<this.actors.length;i++){const p=this.players[i],o=i*3;this.actors[i].update(p,dt,this.previous[o]+(p.position.x-this.previous[o])*alpha,this.previous[o+1]+(p.position.z-this.previous[o+1])*alpha,this.previous[o+2]+angleDelta(this.previous[o+2],p.yaw)*alpha,p.action?Math.max(0,p.action.elapsed-STEP*(1-alpha)):undefined);poses++;}
      this.street.update(this.time);
      if(this.pendingCapture){this.captureWarmup+=dt;if(this.captureWarmup>=3){this.capture.start(this.pendingCapture);this.pendingCapture=0;}}
    }else this.accumulator=0;
    const p=this.players[0],portrait=this.camera.aspect<.8;
    if(this.wide){this.target.set(22,29,36);this.look.set(0,0,-2);}else{this.target.set(p.position.x+8,portrait?17:10,p.position.z+14);this.look.set(p.position.x+(portrait?0:1),.5,p.position.z-2);}
    this.camera.position.lerp(this.target,1-Math.exp(-dt*2.4));this.camera.lookAt(this.look);this.renderer.info.reset();this.renderer.render(this.scene,this.camera);
    const info=this.frameInfo;info.secondaryMotion=this.secondary;info.secondaryActors=this.secondaryActors;info.shadowBudget=this.pixelRatio>1?Math.min(3,this.actors.length)+(this.actors.length>5?1:0):Math.min(1,this.actors.length);info.role=this.role;info.modelSha256=this.asset?.database.index.sourceSha256;info.calls=this.renderer.info.render.calls;info.triangles=this.renderer.info.render.triangles;info.geometries=this.renderer.info.memory.geometries;info.textures=this.renderer.info.memory.textures;info.actors=this.actors.length;info.dpr=this.renderer.getPixelRatio();info.poseUpdates=poses;info.simSteps=simSteps;
    if(this.ready&&!this.hud.paused&&!document.hidden){const result=this.capture.sample(rawDt*1000,performance.now()-cpuStart,info);if(result)this.hud.showCapture(result);}
    this.uiClock+=dt;if(this.uiClock>=.1){this.uiClock=0;this.hud.update(p.cooldown,this.capture.active?this.capture.progress:undefined);}
  }
  dispose():void{if(this.disposed)return;this.disposed=true;this.spawning++;this.capture.cancel();cancelAnimationFrame(this.frame);this.abort.abort();this.input.dispose();this.hud.dispose();for(const actor of this.actors)actor.dispose();if(this.asset)disposeTree(this.asset.model);disposeTree(this.scene);this.scene.clear();this.renderer.dispose();this.renderer.forceContextLoss();}
}
