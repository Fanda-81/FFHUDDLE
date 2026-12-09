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
  private seenHalf=1;
  private nextSkill=0;
  private swipeSide=1;
  private readonly leftFinger=this.finger();
  private readonly rightFinger=this.finger();
  private readonly passFinger=this.finger();
  private pass?:{index:number;charge:number;at:number};
  private startedAt=0;
  private stageHint='';
  private matchCount=0;
  private initialized=false;
  private forcedJob=false;
  constructor(private readonly game:MatchGame,private readonly frame:HTMLElement){
    this.cursor=new VirtualCursor(frame);
    frame.append(this.leftFinger,this.rightFinger,this.passFinger);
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
  private finger(){
    const el=document.createElement('i');el.className='studio-finger';el.hidden=true;return el;
  }
  private touch(el:HTMLElement,p:Point,charge=0){
    const rect=this.frame.getBoundingClientRect();
    el.hidden=false;
    el.style.transform='translate3d('+(p.x-rect.left)+'px,'+(p.y-rect.top)+'px,0)';
    el.style.setProperty('--charge',charge+'turn');
  }
  private clearTouches(){for(const el of [this.leftFinger,this.rightFinger,this.passFinger])el.hidden=true;}
  toggle(){this.setRunning(!this.requested);return this.requested;}
  setRunning(value:boolean){
    this.requested=value;this.lastHuman=-Infinity;
    if(value)this.picked=-1;
    if(!value){this.cancel();this.game.closeDemoPanels();this.setDriver(false);this.game.demoCloseTraining();this.cursor.hide();this.stageHint='';}
    else this.startedAt=performance.now();
  }
  showBanner(visible:boolean){this.banner.hidden=!visible;}
  showTips(visible:boolean){this.cursor.tips=visible;this.cursor.label(this.stageHint);}
  toggleSpeed(){this.game.timeScale=this.game.timeScale===1?.75:1;return this.game.timeScale;}
  defense(){this.cancel();this.game.demoDefense();this.picked=-1;this.stageHint='冲传手 · 追四分卫拔旗';}
  demoPlaybook(){if(this.game.demoMatch)this.run('PICK_PLAY',signal=>this.pick(signal));}
  demoOutfit(){if(this.game.demoMatch)this.run('OUTFIT',signal=>this.outfit(signal));}
  private cancel(){this.job?.abort();this.job=undefined;this.forcedJob=false;this.pass=undefined;this.cursor.rest();this.clearTouches();this.game.demoTraining();this.game.resetDemoInput();}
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
    const p=this.position('left-joystick');
    if(!p)return;
    const sign=this.game.demoScreenSign;
    const point={x:p.x+intent.move.x*42*sign,y:p.y+intent.move.z*42*sign};
    this.touch(this.leftFinger,point);
    this.game.demoMove(intent,point.x,point.y);
  }
  private async rightTouch(signal:AbortSignal,swipe=0){
    const p=this.position('right-joystick');
    if(!p||signal.aborted)return;
    this.tip(swipe?'边跑边滑右摇杆':'指按右摇杆开球');
    this.touch(this.rightFinger,p);
    this.game.demoRight('down',p.x,p.y);
    await this.animate(swipe?145:85,signal,t=>{
      const x=p.x+swipe*44*t;
      this.touch(this.rightFinger,{x,y:p.y});
      this.game.demoRight('move',x,p.y);
    });
    if(!signal.aborted)this.game.demoRight('up',p.x+swipe*44,p.y);
    this.rightFinger.hidden=true;
  }
  private tick=(now:number)=>{
    this.raf=requestAnimationFrame(this.tick);
    const m=this.game.demoMatch;
    if(!m)return;
    if(!this.initialized){
      this.initialized=true;
      const seconds=Number(new URLSearchParams(location.search).get('roundSeconds'));
      if(seconds>=5&&seconds<=90){m.halfSeconds=seconds;m.clock=seconds;}
      this.game.demoTeams(this.matchCount);
      this.seenHalf=m.half;
      const r=this.frame.getBoundingClientRect();this.cursor.place({x:r.left+r.width*.5,y:r.top+r.height*.54});
      this.stageHint='点开战术簿，再用右摇杆开球';
    }
    if(this.requested&&this.lastHuman!==-Infinity){
      const elapsed=now-this.lastHuman;
      if(elapsed>=18000){this.lastHuman=-Infinity;this.game.closeDemoPanels();this.game.demoCloseTraining();this.picked=-1;}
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
      this.pass=undefined;this.clearTouches();
      if(m.half===2&&this.seenHalf===1){
        this.run('OUTFIT',async signal=>{
          await this.outfit(signal);
          if(!signal.aborted)this.seenHalf=2;
        });
      }else if(this.picked!==m.playSerial)this.run('PICK_PLAY',signal=>this.pick(signal));
      else this.run('SNAP',signal=>this.rightTouch(signal));
    }else if(m.phase==='over'){
      this.pass=undefined;this.clearTouches();
      this.run('SETTLEMENT',signal=>this.finish(signal));
    }else if(m.phase==='dead'){
      this.pass=undefined;this.clearTouches();this.game.resetDemoInput();this.stageHint='本档结束 · 准备下一档';
    }else{
      if(this.pass&&m.phase==='live'){
        const p=this.pass;
        if(this.game.demoReceiver(p.index))this.run('LIVE_PLAY',signal=>this.throwBall(p,signal));
      }else if(m.phase==='flight')this.pass=undefined;
      const p=m.players[m.controlled];
      const defender=m.possession!==p.team;
      const holder=m.owner===m.controlled&&m.controlled!==m.quarterback;
      const carrier=m.owner===null?undefined:m.players[m.owner];
      const nearCarrier=carrier&&Math.hypot(carrier.position.x-p.position.x,carrier.position.z-p.position.z)<2.3;
      if(!this.job&&!this.pass&&m.phase==='live'&&now>=this.nextSkill&&p.cooldown<=0&&(holder||(defender&&nearCarrier))){
        this.nextSkill=now+2600;
        const delta=carrier?carrier.position.x-p.position.x:0;
        this.swipeSide*=-1;
        this.run('LIVE_PLAY',signal=>this.rightTouch(signal,defender&&Math.abs(delta)>.3?Math.sign(delta)*this.game.demoScreenSign:this.swipeSide));
      }else if(!this.job)this.tip('左指移动 · 右指花式');
    }
  };
  private status(text:string){if(this.banner.textContent!==text)this.banner.textContent=text;}
  private tip(text:string){this.stageHint=text;this.cursor.label(text);}
  private run(stage:Stage,work:(signal:AbortSignal)=>Promise<void>){
    if(this.job)return;
    const job=new AbortController();
    this.job=job;this.forcedJob=!this.requested;
    if(stage==='LIVE_PLAY'||stage==='SNAP')this.cursor.hide();
    else this.cursor.show();
    this.cursor.rest();
    void work(job.signal).catch(error=>{if(!job.signal.aborted)console.error('Live Studio',error);}).finally(()=>{
      if(this.job!==job)return;
      this.job=undefined;this.forcedJob=false;this.cursor.rest();
      this.cursor.hide();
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
  private click(name:string,text:string,signal:AbortSignal,previewMs=0){
    return this.clickElement(target(name),text,signal,previewMs);
  }
  private async clickElement(el:HTMLElement|null,text:string,signal:AbortSignal,previewMs=0){
    if(!el||!el.getClientRects().length||signal.aborted)return false;
    this.cursor.show();
    el.scrollIntoView({block:'nearest',inline:'nearest'});
    if(!await this.fly(()=>el.isConnected?center(el):undefined,text,signal))return false;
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
    const p=receiver();
    if(!p||this.game.demoMatch?.phase!=='live'){this.pass=undefined;return;}
    this.tip(bullet?'长按接球标记 = 平快球':'轻点接球标记 = 吊高球');
    this.touch(this.passFinger,p);
    this.game.demoPassStart(p.x,p.y);
    await this.animate(bullet?350:70,signal,t=>{
      const next=receiver();if(next)this.touch(this.passFinger,next,bullet?t:0);
    });
    if(!signal.aborted&&this.game.demoMatch?.phase==='live'){
      const end=receiver()??p;
      this.game.demoPassEnd(end.x,end.y,bullet?PASS_CHARGE.maxMs:70);
    }
    this.passFinger.hidden=true;this.pass=undefined;
  }
  private async outfit(signal:AbortSignal,night?:boolean){
    const started=performance.now();
    if(!await this.click('outfit-btn','更衣室 · 换装时间',signal))return;
    while(!signal.aborted&&!this.position('outfit-random-btn')&&performance.now()-started<8000)await this.wait(150,signal);
    const q=(selector:string)=>this.frame.querySelector<HTMLElement>(selector);
    await this.clickElement(q('[data-gender]:not(.active)'),'换一位球员',signal);
    await this.click('outfit-random-btn','随机搭配',signal);
    await this.clickElement(q('[data-field="outfit"][data-dir="1"]'),'换一套球衣',signal);
    if(this.game.demoKitClash)await this.clickElement(q('[data-field="outfit"][data-dir="1"]'),'换一套球衣',signal);
    await this.clickElement(q('[data-field="face"][data-dir="1"]'),'换一个面孔',signal);
    await this.clickElement(q('[data-field="glove"][data-dir="1"]'),'换一副手套',signal);
    await this.clickElement(q('button[data-row="3"][data-dir="1"]'),'换一双球鞋',signal);
    if(night!==undefined)await this.clickElement(q(night?'[data-ball="neon-lime"]':'[data-ball="flag"]'),night?'夜场换荧光球':'日场换比赛球',signal);
    await this.wait(Math.max(100,12000-(performance.now()-started)-MOVE_MS),signal);
    await this.click('outfit-done-btn','换装完成，回到球场',signal);
  }
  private async training(signal:AbortSignal){
    const q=(selector:string)=>this.frame.querySelector<HTMLElement>(selector);
    if(!await this.click('training-btn','街头训练营',signal))return;
    try{
      if(!await this.clickElement(q('[data-launch="footworkDrill"]'),'进入 3D 脚步与实战',signal))return;
      const limit=performance.now()+12000;
      while(!signal.aborted&&!q('[data-start]')&&performance.now()<limit)await this.wait(120,signal);
      const drills=Array.from(this.frame.querySelectorAll<HTMLElement>('.mg-drill-card [data-start]'));
      const selected=drills[Math.floor(Math.random()*drills.length)];
      if(!selected||!await this.clickElement(selected,'随机抽一个科目',signal))return;
      this.cursor.hide();
      this.game.demoTraining((x,z,action)=>{
        const pad=q('[data-ref="stick-base"]'),right=q('[data-ref="action-btn"]');
        if(pad){const p=center(pad);this.touch(this.leftFinger,{x:p.x+x*42,y:p.y+z*42});}
        if(right&&action){this.touch(this.rightFinger,center(right));}
        else this.rightFinger.hidden=true;
      });
      const end=performance.now()+28000;
      while(!signal.aborted&&!q('[data-act="hub"]')&&performance.now()<end)await this.wait(140,signal);
      this.clearTouches();
      if(signal.aborted)return;
      if(q('[data-act="hub"]')){
        await this.wait(1500,signal);
        await this.clickElement(q('[data-act="hub"]'),'训练完成',signal);
      }
      await this.clickElement(q('.mg-overlay [data-act="close"]'),'返回球场',signal);
    }finally{
      this.game.demoTraining();this.clearTouches();
      if(!signal.aborted)this.game.demoCloseTraining();
    }
  }
  private async finish(signal:AbortSignal){
    if(!this.position('stats-done'))this.game.demoStats();
    this.tip('全场球员数据');
    await this.wait(3000,signal);
    if(!await this.click('stats-done','看完数据，去训练营',signal))return;
    await this.training(signal);
    if(signal.aborted)return;
    const next=this.matchCount+1;
    const night=next%3===0?this.game.demoNight():undefined;
    await this.outfit(signal,night);
    if(signal.aborted)return;
    this.matchCount=next;
    try{sessionStorage.setItem(sessionKey,String(next));}catch{}
    if(next%5===0){
      const url=new URL(location.href);url.searchParams.set('autostart','1');
      if(this.frame.dataset.format==='portrait')url.searchParams.set('frame','portrait');else url.searchParams.delete('frame');
      location.replace(url.href);return;
    }
    this.game.demoRematch();
    this.game.demoTeams(next);this.seenHalf=1;this.picked=-1;this.nextSkill=0;
  }
  dispose(){this.cancel();this.events.abort();cancelAnimationFrame(this.raf);this.cursor.dispose();this.banner.remove();for(const el of [this.leftFinger,this.rightFinger,this.passFinger])el.remove();}
}
