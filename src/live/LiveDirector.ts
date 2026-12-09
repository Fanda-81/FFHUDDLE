import type {PlayerIntent} from '../contracts';
import type {MatchGame} from '../app/match_game';
import {PASS_CHARGE} from '../core/passing';
import {VirtualCursor,type Point} from './VirtualCursor';

type Stage='PICK_PLAY'|'SNAP'|'LIVE_PLAY'|'OUTFIT'|'SETTLEMENT';
const MOVE_MS=240;
const sessionKey='ff-live-match-count';
const target=(name:string)=>document.querySelector<HTMLElement>(`[data-live-target="${name}"]`);
const center=(el:HTMLElement):Point=>{const r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};};
function ease(t:number){
  // cubic-bezier(.22,.72,.28,1), inverted on the horizontal axis.
  const curve=(u:number,a:number,b:number)=>3*(1-u)**2*u*a+3*(1-u)*u*u*b+u**3;
  let lo=0,hi=1;
  for(let i=0;i<10;i++){const mid=(lo+hi)/2;if(curve(mid,.22,.28)<t)lo=mid;else hi=mid;}
  return curve((lo+hi)/2,.72,1);
}
export class LiveDirector {
  readonly cursor:VirtualCursor;
  private readonly banner=document.createElement('div');
  private readonly events=new AbortController();
  private job?:AbortController;
  private raf=0;
  private driver=false;
  private requested=false;
  private lastHuman=-Infinity;
  private picked=-1;
  private menuSequence=0;
  private stage:Stage='PICK_PLAY';
  private frames=0;
  private pass?:{index:number;charge:number;at:number};
  private startedAt=0;
  private stageHint='';
  private matchCount=0;
  private initialized=false;
  private forcedJob=false;
  constructor(private readonly game:MatchGame,private readonly frame:HTMLElement){
    this.cursor=new VirtualCursor(frame);
    this.banner.className='studio-banner';this.banner.setAttribute('role','status');frame.append(this.banner);
    try{this.matchCount=Math.max(0,Number(sessionStorage.getItem(sessionKey))||0);}catch{}
    const activity=(event:Event)=>{
      if(!event.isTrusted||event instanceof KeyboardEvent&&event.code==='F9')return;
      if(event.target instanceof Element&&event.target.closest('[data-owner-dock]'))return;
      if(!this.requested&&!this.forcedJob)return;
      this.lastHuman=performance.now();
      if(this.job||this.driver){this.cancel();this.setDriver(false);this.cursor.hide();}
      this.stageHint='主播亲自操控中';
    };
    for(const name of ['pointerdown','keydown','pointermove','pointerup']){
      const listener=(event:Event)=>{
        if(event.type==='pointermove'&&!(event as PointerEvent).buttons)return;
        if((event.type==='pointermove'||event.type==='pointerup')&&this.lastHuman===-Infinity)return;
        activity(event);
      };
      window.addEventListener(name,listener,{capture:true,signal:this.events.signal});
    }
    this.raf=requestAnimationFrame(this.tick);
  }
  toggle(){this.setRunning(!this.requested);return this.requested;}
  setRunning(value:boolean){
    this.requested=value;this.lastHuman=-Infinity;
    if(value)this.picked=-1;
    if(!value){this.cancel();this.game.closeDemoPanels();this.setDriver(false);this.cursor.hide();this.stageHint='';}
    else this.startedAt=performance.now();
  }
  showBanner(visible:boolean){this.banner.hidden=!visible;}
  showTips(visible:boolean){this.cursor.tips=visible;this.cursor.label(this.stageHint);}
  toggleSpeed(){this.game.timeScale=this.game.timeScale===1?.75:1;return this.game.timeScale;}
  defense(){this.cancel();this.game.demoDefense();this.picked=-1;this.stageHint='冲传手 · 追四分卫拔旗';}
  demoPlaybook(){if(this.game.demoMatch)this.run('PICK_PLAY',signal=>this.pick(signal));}
  demoOutfit(){if(this.game.demoMatch)this.run('OUTFIT',signal=>this.outfit(signal));}
  private cancel(){this.job?.abort();this.job=undefined;this.forcedJob=false;this.pass=undefined;this.cursor.rest();this.game.resetDemoInput();}
  private setDriver(on:boolean){
    if(this.driver===on)return;
    this.driver=on;
    this.game.setDemoDriver(on,intent=>this.move(intent),(index,charge)=>{
      if(performance.now()-this.startedAt<350)return false;
      this.pass??={index,charge,at:performance.now()};
      // Allow the existing AI to proceed if a receiver is outside the usable HUD.
      if(performance.now()-this.pass.at>1800&&!this.job){this.pass=undefined;return false;}
      return true;
    });
  }
  private move(intent:PlayerIntent){
    if((this.job&&this.stage!=='LIVE_PLAY')||this.pass){intent.move.x=intent.move.z=0;return;}
    const pad=target('left-joystick');if(!pad)return;
    const base=center(pad),sign=this.game.demoScreenSign;
    const desired={x:base.x+intent.move.x*42*sign,y:base.y+intent.move.z*42*sign};
    const old=this.cursor.point;
    if(Math.hypot(old.x-base.x,old.y-base.y)>65){intent.move.x=intent.move.z=0;return;}
    const next={x:old.x+(desired.x-old.x)*.54,y:old.y+(desired.y-old.y)*.54};
    this.cursor.drag(next);
    this.game.demoMove(intent,next.x,next.y);
  }
  private tick=(now:number)=>{
    this.raf=requestAnimationFrame(this.tick);
    const m=this.game.demoMatch;
    if(!m)return;
    if(!this.initialized){
      this.initialized=true;
      const r=this.frame.getBoundingClientRect();this.cursor.place({x:r.left+r.width*.5,y:r.top+r.height*.54});
      this.stageHint='点开战术簿，再用右摇杆开球';
    }
    if(this.requested&&this.lastHuman!==-Infinity){
      const elapsed=now-this.lastHuman;
      if(elapsed>=18000){this.lastHuman=-Infinity;this.game.closeDemoPanels();this.picked=-1;}
      else{
        this.status(elapsed<15000?'主播亲自操控中':`自动直播将在 ${Math.ceil((18000-elapsed)/1000)} 秒后恢复`);
        return;
      }
    }
    if(!this.requested&&!this.job){this.status(this.stageHint);return;}
    if(this.requested)this.setDriver(true);
    const play=m.possession==='home'?m.activeOffensePlay.name:m.activeDefensePlan.name;
    this.status([play,this.stageHint].filter(Boolean).join('  /  '));
    if(this.job||!this.requested)return;
    if(m.phase==='ready'){
      this.pass=undefined;
      if(this.picked!==m.playSerial)this.run('PICK_PLAY',signal=>this.pick(signal));
      else this.run('SNAP',async signal=>{
        const p=await this.fly(()=>this.position('right-joystick'),'点按右摇杆开球',signal);
        if(p){this.cursor.click();this.game.demoSnap(p.x,p.y);}
        await this.wait(300,signal);
      });
    }else if(m.phase==='over'){
      this.pass=undefined;
      this.run('SETTLEMENT',signal=>this.finish(signal));
    }else if(m.phase==='dead'){
      this.pass=undefined;this.cursor.rest();this.game.resetDemoInput();this.stageHint='本档结束 · 准备下一档';
    }else{
      if(this.pass&&m.phase==='live'){
        const p=this.pass;
        if(this.game.demoReceiver(p.index))this.run('LIVE_PLAY',signal=>this.throwBall(p,signal));
        // Let the next AI decision fall back if the receiver has left the visible HUD.
      }else if(m.phase==='flight')this.pass=undefined;
      if(!this.job&&++this.frames%5===0){
        const p=this.position('left-joystick');
        if(p&&Math.hypot(this.cursor.point.x-p.x,this.cursor.point.y-p.y)>65)
          this.run('LIVE_PLAY',async signal=>{await this.fly(()=>this.position('left-joystick'),'拖动左摇杆跑位',signal);});
        else this.tip('拖动左摇杆跑位');
      }
    }
  };
  private status(text:string){if(this.banner.textContent!==text)this.banner.textContent=text;}
  private tip(text:string){this.stageHint=text;this.cursor.label(text);}
  private run(stage:Stage,work:(signal:AbortSignal)=>Promise<void>){
    if(this.job)return;
    const job=new AbortController();
    this.job=job;this.stage=stage;this.forcedJob=!this.requested;
    this.cursor.show();this.cursor.rest();
    void work(job.signal).catch(error=>{if(!job.signal.aborted)console.error('Live Studio',error);}).finally(()=>{
      if(this.job!==job)return;
      this.job=undefined;this.forcedJob=false;this.cursor.rest();
      if(!this.requested)this.cursor.hide();
    });
  }
  private position(name:string){const el=target(name);return el?.getClientRects().length?center(el):undefined;}
  private wait(ms:number,signal:AbortSignal){return this.animate(ms,signal,()=>{});}
  private animate(ms:number,signal:AbortSignal,draw:(fraction:number)=>void){
    return new Promise<void>(resolve=>{
      if(signal.aborted){resolve();return;}
      let frame=0;const start=performance.now();
      const stop=()=>{cancelAnimationFrame(frame);signal.removeEventListener('abort',stop);resolve();};
      const step=(now:number)=>{
        const t=Math.min(1,(now-start)/ms);draw(t);
        if(t===1)stop();else frame=requestAnimationFrame(step);
      };
      signal.addEventListener('abort',stop,{once:true});frame=requestAnimationFrame(step);
    });
  }
  private async fly(point:()=>Point|undefined,text:string,signal:AbortSignal){
    this.tip(text);this.cursor.rest();
    const from=this.cursor.point;
    await this.animate(MOVE_MS,signal,t=>{const to=point();if(to){const k=ease(t);this.cursor.place({x:from.x+(to.x-from.x)*k,y:from.y+(to.y-from.y)*k});}});
    const end=point();
    if(!signal.aborted&&end){this.cursor.place(end);return end;}
  }
  private async click(name:string,text:string,signal:AbortSignal,previewMs=0){
    const el=target(name);if(!el)return false;
    el.scrollIntoView({block:'nearest',inline:'nearest'});
    if(!await this.fly(()=>this.position(name),text,signal))return false;
    if(previewMs){el.classList.add('studio-preview');await this.wait(previewMs,signal);el.classList.remove('studio-preview');}
    if(signal.aborted||!el.isConnected)return false;
    this.cursor.click();el.click();return true;
  }
  private async pick(signal:AbortSignal){
    if(!await this.click('playbook-btn','点开战术簿选路线',signal))return;
    const count=Math.min(9,document.querySelectorAll('[data-live-target^="play-card-"]').length);
    if(!count)return;
    const index=this.menuSequence++%count;
    if(await this.click('play-card-'+index,'先看跑位，再选战术',signal,360)){
      this.picked=this.game.demoMatch?.playSerial??-1;
      await this.wait(190,signal);
    }
  }
  private async throwBall(pass:NonNullable<LiveDirector['pass']>,signal:AbortSignal){
    const bullet=pass.charge>=.5;
    const receiver=()=>this.game.demoReceiver(pass.index);
    const p=await this.fly(receiver,bullet?'长按蓄力 = 平快球':'轻点队友 = 吊高球',signal);
    if(!p||this.game.demoMatch?.phase!=='live'){this.pass=undefined;return;}
    this.game.demoPassStart(p.x,p.y);
    await this.animate(bullet?350:70,signal,t=>{
      const next=receiver();if(next)this.cursor.place(next);
      if(bullet)this.cursor.charge(t);
    });
    if(!signal.aborted&&this.game.demoMatch?.phase==='live'){
      this.cursor.click();
      // Map the 350 ms broadcast cue to the game's full charge through its existing release handler.
      const end=receiver()??p;
      this.game.demoPassEnd(end.x,end.y,bullet?PASS_CHARGE.maxMs:70);
    }
    this.pass=undefined;
    if(!signal.aborted)await this.fly(()=>this.position('left-joystick'),'拖摇杆接球后冲刺',signal);
  }
  private async outfit(signal:AbortSignal){
    const started=performance.now();
    if(!await this.click('outfit-btn','换装时刻',signal))return;
    while(!signal.aborted&&!this.position('outfit-random-btn')&&performance.now()-started<8000)await this.wait(150,signal);
    if(!await this.click('outfit-random-btn','随机搭一套',signal))return;
    await this.wait(3000,signal);
    await this.click('outfit-random-btn','再换一套',signal);
    await this.wait(Math.max(100,12000-(performance.now()-started)-MOVE_MS),signal);
    await this.click('outfit-done-btn','换装完成，回到球场',signal);
  }
  private async finish(signal:AbortSignal){
    this.tip('全场比分');
    await this.wait(4000,signal);
    if(signal.aborted)return;
    this.matchCount++;
    try{sessionStorage.setItem(sessionKey,String(this.matchCount));}catch{}
    const rematch=this.matchCount%5!==0||this.matchCount%3===0;
    if(rematch&&await this.click('rematch-btn','再来一局',signal)){
      this.picked=-1;
      if(this.matchCount%3===0)await this.outfit(signal);
    }
    if(!signal.aborted&&this.matchCount%5===0)location.replace(location.pathname+'?autostart=1');
  }
  dispose(){this.cancel();this.events.abort();cancelAnimationFrame(this.raf);this.cursor.dispose();this.banner.remove();}
}
