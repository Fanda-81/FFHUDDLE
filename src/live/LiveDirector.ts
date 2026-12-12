import type {PlayerIntent} from '../contracts';
import type {MatchGame} from '../app/match_game';
import {FIELD} from '../core/sim/match_simulation';
import {PASS_CHARGE} from '../core/passing';
import {VirtualCursor,type Point} from './VirtualCursor';

type Stage='PICK_PLAY'|'SNAP'|'LIVE_PLAY'|'OUTFIT'|'SETTLEMENT'|'SHOWCASE';
const MOVE_MIN_MS=900;
const MOVE_MAX_MS=1400;
const HOVER_DEFAULT_MS=540;
const OUTFIT_SHOWCASE_MS=2100;
const sessionKey='ff-live-match-count';
const target=(name:string)=>document.querySelector<HTMLElement>(`[data-live-target="${name}"]`);
const center=(el:HTMLElement):Point=>{const r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};};
function easeInOutCubic(t:number){
  return t<.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2;
}
export class LiveDirector {
  readonly cursor:VirtualCursor;
  private readonly banner=document.createElement('div');
  private readonly featureCard=document.createElement('div');
  private readonly events=new AbortController();
  private job?:AbortController;
  private raf=0;
  private driver=false;
  private requested=false;
  private lastHuman=-Infinity;
  private picked=-1;
  private snapped=-1;
  private recentOffensePicks:number[]=[];
  private recentDefensePicks:number[]=[];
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
    this.featureCard.className='studio-feature-card';
    this.featureCard.hidden=true;
    this.featureCard.innerHTML='<span class="studio-feature-tag"></span><strong class="studio-feature-title"></strong><span class="studio-feature-desc"></span>';
    frame.append(this.featureCard);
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
  private showFeature(tag:string,title:string,desc:string){
    this.featureCard.querySelector('.studio-feature-tag')!.textContent=tag;
    this.featureCard.querySelector('.studio-feature-title')!.textContent=title;
    this.featureCard.querySelector('.studio-feature-desc')!.textContent=desc;
    this.featureCard.hidden=false;
  }
  private hideFeature(){this.featureCard.hidden=true;}
  toggle(){this.setRunning(!this.requested);return this.requested;}
  setRunning(value:boolean){
    this.requested=value;this.lastHuman=-Infinity;
    if(value){this.picked=-1;this.snapped=-1;}
    if(!value){this.cancel();this.game.closeDemoPanels();this.setDriver(false);this.game.demoCloseTraining();this.cursor.hide();this.hideFeature();this.stageHint='';}
    else this.startedAt=performance.now();
  }
  showBanner(visible:boolean){this.banner.hidden=!visible;}
  showTips(visible:boolean){this.cursor.tips=visible;this.cursor.label(this.stageHint);}
  toggleSpeed(){this.game.timeScale=this.game.timeScale===1?.75:1;return this.game.timeScale;}
  defense(){this.cancel();this.game.demoDefense();this.picked=-1;this.snapped=-1;this.stageHint='冲传手 · 追四分卫拔旗';}
  demoPlaybook(){if(this.game.demoMatch)this.run('PICK_PLAY',signal=>this.pick(signal));}
  demoOutfit(){if(this.game.demoMatch)this.run('OUTFIT',signal=>this.outfit(signal));}

  /** One-click live demos showcasing EVERY new Round 1 & Round 2 feature visually for viewers! */
  demoPlayDrawer(){
    if(!this.game.demoMatch)return;
    this.cancel();
    this.run('SHOWCASE',signal=>this.showcasePlayDrawer(signal));
  }
  demoDoublePass(){
    if(!this.game.demoMatch)return;
    this.cancel();
    this.run('SHOWCASE',signal=>this.showcaseDoublePass(signal));
  }
  demoNoRunZone(){
    if(!this.game.demoMatch)return;
    this.cancel();
    this.run('SHOWCASE',signal=>this.showcaseNoRunZone(signal));
  }
  demoZoneRoam(){
    if(!this.game.demoMatch)return;
    this.cancel();
    this.run('SHOWCASE',signal=>this.showcaseZoneRoam(signal));
  }
  demoControls(){
    if(!this.game.demoMatch)return;
    this.cancel();
    this.run('SHOWCASE',signal=>this.showcaseControlsPanel(signal));
  }
  demoAllNewFeatures(){
    if(!this.game.demoMatch)return;
    this.cancel();
    this.run('SHOWCASE',async signal=>{
      await this.showcasePlayDrawer(signal);
      if(signal.aborted)return;
      await this.wait(900,signal);
      await this.showcaseDoublePass(signal);
      if(signal.aborted)return;
      await this.wait(900,signal);
      await this.showcaseNoRunZone(signal);
      if(signal.aborted)return;
      await this.wait(900,signal);
      await this.showcaseZoneRoam(signal);
      if(signal.aborted)return;
      await this.wait(800,signal);
      await this.showcaseControlsPanel(signal);
    });
  }

  private cancel(){this.job?.abort();this.job=undefined;this.forcedJob=false;this.pass=undefined;this.cursor.rest();this.clearTouches();this.hideFeature();this.game.demoTraining();this.game.resetDemoInput();}
  private setDriver(on:boolean){
    if(this.driver===on)return;
    this.driver=on;
    this.game.setDemoDriver(on,intent=>this.move(intent),(index,charge)=>{
      if(performance.now()-this.startedAt<350)return false;
      this.pass??={index,charge,at:performance.now()};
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
      m.uniformPlayCalling=true;
      const seconds=Number(new URLSearchParams(location.search).get('roundSeconds'));
      if(seconds>=5&&seconds<=90){m.halfSeconds=seconds;m.clock=seconds;}
      this.game.demoTeams(this.matchCount);
      this.seenHalf=m.half;
      const r=this.frame.getBoundingClientRect();this.cursor.place({x:r.left+r.width*.5,y:r.top+r.height*.54});
      this.stageHint='点开战术簿体验手绘战术，或启动自动直播';
    }
    if(this.requested&&this.lastHuman!==-Infinity){
      const elapsed=now-this.lastHuman;
      if(elapsed>=18000){this.lastHuman=-Infinity;this.game.closeDemoPanels();this.game.demoCloseTraining();this.picked=-1;this.snapped=-1;}
      else{
        this.status(elapsed<15000?'主播亲自操控中':`自动直播将在 ${Math.ceil((18000-elapsed)/1000)} 秒后恢复`);
        return;
      }
    }
    if(!this.requested&&!this.job){this.status(this.stageHint);return;}
    if(this.game.isImpactReplayActive){
      this.cursor.hide();
      this.clearTouches();
      this.status('高光特写回放中 · ANIME IMPACT REPLAY');
      return;
    }
    if(this.requested&&!this.job)this.setDriver(true);
    const play=m.possession==='home'?m.activeOffenseDisplayName:m.activeDefensePlan.name;
    this.status([play,this.stageHint].filter(Boolean).join('  /  '));
    if(this.job||!this.requested)return;
    if(m.phase==='ready'){
      this.pass=undefined;this.clearTouches();
      if(m.half===2&&this.seenHalf===1){
        this.run('OUTFIT',async signal=>{
          if(this.matchCount%2===1){
            await this.showcasePlayDrawer(signal);
          }else{
            await this.outfit(signal);
          }
          if(!signal.aborted)this.seenHalf=2;
        });
      }else if(this.picked!==m.playSerial)this.run('PICK_PLAY',signal=>this.pick(signal));
      else if(this.snapped!==m.playSerial){
        const serial=m.playSerial;
        this.run('SNAP',async signal=>{
          this.snapped=serial;
          const remainSettle=Math.max(0,1000-m.phaseClock*1000);
          if(remainSettle>40)await this.wait(remainSettle,signal);
          if(signal.aborted||this.game.demoMatch?.phase!=='ready'||this.game.demoMatch.playSerial!==serial)return;
          await this.rightTouch(signal);
          const until=performance.now()+400;
          while(!signal.aborted&&this.game.demoMatch?.phase==='ready'&&this.game.demoMatch.playSerial===serial&&performance.now()<until){
            await this.wait(40,signal);
          }
          if(!signal.aborted&&this.game.demoMatch?.phase==='ready'&&this.game.demoMatch.playSerial===serial){
            this.snapped=-1;
          }
        });
      }
    }else if(m.phase==='over'){
      this.pass=undefined;this.clearTouches();
      this.run('SETTLEMENT',signal=>this.finish(signal));
    }else if(m.phase==='dead'){
      this.pass=undefined;this.clearTouches();this.game.resetDemoInput();
      this.stageHint=m.tdCelebrationActive?'达阵庆祝！TOUCHDOWN!':'本档结束 · 准备下一档';
    }else{
      if(this.pass&&m.phase==='live'){
        const p=this.pass;
        if(this.game.demoReceiver(p.index))this.run('LIVE_PLAY',signal=>this.throwBall(p,signal));
      }else if(m.phase==='flight')this.pass=undefined;
      const p=m.players[m.controlled];
      const defender=m.possession!==p.team;
      const holder=m.owner===m.controlled&&m.controlled!==m.quarterback;
      const carrier=m.owner===null?undefined:m.players[m.owner];
      const canPullNow=defender&&m.snapElapsed>=m.snapReceiveSeconds&&m.defensiveCoordinator.rules.legalRush(p.id,m.passed,m.handoffDone);
      const nearCarrier=canPullNow&&carrier&&Math.hypot(carrier.position.x-p.position.x,carrier.position.z-p.position.z)<2.3;
      if(!this.job&&!this.pass&&m.phase==='live'&&now>=this.nextSkill&&p.cooldown<=0&&(holder||nearCarrier)){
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
      if(stage==='SHOWCASE')this.hideFeature();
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
  private async fly(point:()=>Point|undefined,text:string,signal:AbortSignal,minMs=MOVE_MIN_MS,maxMs=MOVE_MAX_MS){
    this.tip(text);this.cursor.rest();
    const from=this.cursor.point;
    const dest=point();
    const dist=dest?Math.hypot(dest.x-from.x,dest.y-from.y):400;
    const duration=Math.round(Math.min(maxMs,Math.max(minMs,minMs+dist*.65)));
    await this.animate(duration,signal,t=>{const to=point();if(to){const k=easeInOutCubic(t);this.cursor.place({x:from.x+(to.x-from.x)*k,y:from.y+(to.y-from.y)*k});}});
    const end=point();
    if(!signal.aborted&&end){this.cursor.place(end);return end;}
  }
  private click(name:string,text:string,signal:AbortSignal,hoverMs=HOVER_DEFAULT_MS,postWaitMs=0){
    return this.clickElement(target(name),text,signal,hoverMs,postWaitMs);
  }
  private async clickElement(el:HTMLElement|null,text:string,signal:AbortSignal,hoverMs=HOVER_DEFAULT_MS,postWaitMs=0){
    if(!el||!el.getClientRects().length||signal.aborted)return false;
    this.cursor.show();
    el.scrollIntoView({block:'center',inline:'nearest'});
    await this.wait(60,signal);
    if(!await this.fly(()=>el.isConnected?center(el):undefined,text,signal))return false;
    const pauseMs=Math.min(650,Math.max(420,hoverMs));
    el.classList.add('studio-preview');
    await this.wait(pauseMs,signal);
    el.classList.remove('studio-preview');
    if(signal.aborted||!el.isConnected)return false;
    this.cursor.click();el.click();
    if(postWaitMs>0&&!signal.aborted)await this.wait(postWaitMs,signal);
    return true;
  }

  /**
   * Simulates realistic hand-drawing across the PlayDrawerModal SVG canvas using real PointerEvents
   * so viewers watch the virtual cursor trace raw ink that snaps into recognized polylines/curves!
   */
  private async dragSvgStroke(
    stageEl:HTMLElement,
    normPoints:readonly [number,number][],
    label:string,
    signal:AbortSignal,
  ):Promise<void>{
    const svg=stageEl.querySelector('svg');
    if(!svg||normPoints.length<2||signal.aborted)return;
    const toClient=(nx:number,ny:number):Point=>{
      const r=svg.getBoundingClientRect();
      return {x:r.left+nx*r.width,y:r.top+ny*r.height};
    };
    const startPt=toClient(normPoints[0][0],normPoints[0][1]);
    await this.fly(()=>startPt,label,signal,720,1050);
    if(signal.aborted)return;

    const pid=7;
    const fire=(type:string,pt:Point,buttons:number)=>{
      stageEl.dispatchEvent(new PointerEvent(type,{
        bubbles:true,cancelable:true,pointerId:pid,pointerType:'mouse',isPrimary:true,
        clientX:pt.x,clientY:pt.y,buttons,button:0,
      }));
    };
    this.cursor.show();
    this.cursor.drag(startPt);
    fire('pointerdown',startPt,1);

    const segs=normPoints.length-1;
    const totalMs=Math.min(1450,Math.max(850,segs*110));
    await this.animate(totalMs,signal,u=>{
      const scaled=u*segs;
      const idx=Math.min(segs-1,Math.floor(scaled));
      const f=scaled-idx;
      const nx=normPoints[idx][0]+(normPoints[idx+1][0]-normPoints[idx][0])*f;
      const ny=normPoints[idx][1]+(normPoints[idx+1][1]-normPoints[idx][1])*f;
      const pt=toClient(nx,ny);
      this.cursor.drag(pt);
      fire('pointermove',pt,1);
    });
    const endPt=toClient(normPoints[segs][0],normPoints[segs][1]);
    fire('pointerup',endPt,0);
    this.cursor.rest();
    await this.wait(1100,signal);
  }

  // =========================================================================
  // NEW-FEATURE VISUAL SHOWCASES (Round 1 + Round 2 Live Audience Demos)
  // =========================================================================

  /** 1. Full Interactive Hand-Drawn Playbook Demo (Polyline + Curve + 9-Zone + IFAF Guard + Custom Snap Target) */
  private async showcasePlayDrawer(signal:AbortSignal):Promise<void>{
    const m=this.game.demoMatch;
    if(!m)return;
    this.game.closeDemoPanels();
    if(m.possession!=='home'||m.phase!=='ready'){
      m.restart('home');
      m.los=12*FIELD.yard;
    }
    this.showFeature(
      'NEW · 可手绘战术板',
      '手绘折线/曲线自动识别 + 9区寻空 + 自定义开球',
      '实时演示：在纸质战术板拖拽画线，系统自动拟合折线与贝塞尔曲线！',
    );
    if(!await this.click('playbook-btn','打开战术簿 → 我的手绘战术',signal,520,380))return;
    const customTab=this.frame.querySelector<HTMLElement>('[data-ptab="custom"]');
    if(customTab)await this.clickElement(customTab,'切换到「我的手绘战术」',signal,520,1150);
    const newBtn=this.frame.querySelector<HTMLElement>('#paper-new-custom-btn');
    if(!await this.clickElement(newBtn,'点击「+ 新建手绘战术」打开画板',signal,540,600))return;

    const stage=()=>this.frame.querySelector<HTMLElement>('#pd-svg-stage');
    const q=(sel:string)=>this.frame.querySelector<HTMLElement>(sel);

    // Step A: Draw sharp Slant polyline for X
    this.showFeature(
      '1/5 · 折线自动识别 (Polyline)',
      '选中 X 外接手 · 手绘锐角 Slant 折线',
      'RDP 算法检测 ≥28° 拐点，松手瞬间规整为笔直折线与实心箭头',
    );
    await this.clickElement(q('[data-select-slot="X"]'),'选中外接手 X',signal,450,240);
    if(stage()){
      await this.dragSvgStroke(stage()!,[[0.18,0.74],[0.18,0.52],[0.38,0.34]],'拖拽绘制 Slant 锐利折线',signal);
    }
    if(signal.aborted)return;

    // Step B: Draw smooth Wheel curve for Z
    this.showFeature(
      '2/5 · 曲线自动识别 (Cubic Bezier)',
      '选中 Z 外接手 · 手绘平滑弧线 Wheel',
      '连续曲率自动拟合为 Catmull-Rom / 三次贝塞尔光滑曲线',
    );
    await this.clickElement(q('[data-select-slot="Z"]'),'选中外接手 Z',signal,450,240);
    if(stage()){
      await this.dragSvgStroke(
        stage()!,
        [[0.82,0.74],[0.88,0.64],[0.90,0.52],[0.86,0.40],[0.76,0.28],[0.64,0.20]],
        '拖拽绘制 Wheel 平滑曲线',
        signal,
      );
    }
    if(signal.aborted)return;

    // Step C: Bind 9-Zone Free Roam for Y
    this.showFeature(
      '3/5 · 6区 / 9区自由寻空 (ZONE_ROAM)',
      '选中 Y · 切换 9 宫格并点击「深中」寻空区',
      '实战中球员进入该网格后自动远离防守人、找寻最佳传球视线空档',
    );
    await this.clickElement(q('[data-select-slot="Y"]'),'选中槽位 Y',signal,450,220);
    await this.clickElement(q('[data-assign-role="ZONE_ROAM"]'),'切换为「6/9区自由寻空」',signal,500,520);
    await this.clickElement(q('[data-zmode="6-zone"]'),'支持 6 区 / 9 区一键切换',signal,460,650);
    await this.clickElement(q('[data-zmode="9-zone"]'),'切回 9 宫格精细分区',signal,460,480);
    await this.clickElement(q('[data-zone-cell="Z9_D_M"]'),'点击绑定「深中」自由寻空区',signal,520,900);
    if(signal.aborted)return;

    // Step D: Demonstrate real-time IFAF Rule Guard on Snap Target
    this.showFeature(
      '4/5 · IFAF 规则实时防错校验',
      '尝试把第一接球人 QB 设为「可跑」→ 自动拦截',
      'IFAF 规定第一接球人不可直接跑出启球线，必须先线后交递/横传！',
    );
    await this.clickElement(q('[data-select-slot="QB"]'),'选中当前开球目标 QB',signal,460,260);
    await this.clickElement(q('[data-assign-role="RUN_CARRIER"]'),'尝试设为「可跑」触发 IFAF 防错提示',signal,520,1750);
    if(signal.aborted)return;

    // Step E: Change Snap Target to Y & Save + Apply to Live 3D Pitch!
    this.showFeature(
      '5/5 · 自定义开球目标 + 3D 实战落地',
      '把开球对象从 QB 改为 Y · 保存并立即应用到球场',
      '观察中锋虚线开球箭头与 🏈 标记切换至 Y，回到球场直接发球给 Y！',
    );
    await this.clickElement(q('[data-select-slot="Y"]'),'选中 Y 准备改为开球目标',signal,460,260);
    await this.clickElement(q('#pd-set-snap-btn'),'一键设为开球目标 (Y)',signal,540,1250);
    const nameInput=this.frame.querySelector<HTMLInputElement>('#pd-name-input');
    if(nameInput){nameInput.value='直播演示 · 折线曲线+9区';nameInput.dispatchEvent(new Event('input',{bubbles:true}));}
    await this.clickElement(q('#pd-save-btn'),'保存并立即应用到 3D 赛场',signal,560,1700);
    if(signal.aborted)return;

    // Snap live on pitch so viewers see custom snap to Y + drawn routes running!
    this.cursor.hide();
    if(this.game.demoMatch?.phase==='ready'){
      this.game.demoMatch.snap();
      await this.wait(2200,signal);
    }
  }

  /** 2. Double Pass (Behind-LOS Handoff -> Secondary Forward Pass -> All 4 Teammates Immediately Freeze!) */
  private async showcaseDoublePass(signal:AbortSignal):Promise<void>{
    const m=this.game.demoMatch;
    if(!m)return;
    this.game.closeDemoPanels();
    m.restart('home');
    m.los=12*FIELD.yard;
    this.showFeature(
      'NEW · 双传突袭 & IFAF 前传急停',
      '线后交递后仍可前传 · 一旦前传其余 4 人立刻停步',
      '观察：QB 线后交递给 Y 后，Y 未过线发动二次前传，4 名队友立即刹车观战！',
    );
    if(!await this.click('playbook-btn','打开战术簿选择「双传突袭」',signal,500,320))return;
    await this.clickElement(this.frame.querySelector<HTMLElement>('[data-ptab="custom"]'),'进入我的手绘战术',signal,480,550);
    const card=this.frame.querySelector<HTMLElement>('[data-custom-card="custom_double_pass"]');
    if(card)await this.clickElement(card,'选择「双传突袭 Double Pass」',signal,560,900);
    if(signal.aborted)return;

    this.cursor.hide();
    const cur=this.game.demoMatch;
    if(!cur)return;
    cur.snap();
    // Wait until behind-LOS handoff completes (QB -> Y)
    const start=performance.now();
    while(!signal.aborted&&cur.phase==='live'&&!cur.hasHandedOffOrLateraledBehindLOS&&performance.now()-start<2000){
      await this.wait(50,signal);
    }
    if(signal.aborted||cur.phase!=='live')return;
    this.showFeature(
      'DOUBLE PASS · 二次传递生效中！',
      '线后交递完成 → Y 在启球线后发动二次前传！',
      '注意画面：球一出手的瞬间，除目标接球手外其余 4 名进攻队友立刻急停！',
    );
    await this.wait(220,signal);
    if(!signal.aborted&&cur.phase==='live'){
      cur.requestPass(cur.offenseBase+2,false,0.22);
    }
    await this.wait(3000,signal);
  }

  /** 3. 5-Yard No-Run Zone Visual Lock Demo (Both Preset Runs & Custom Runs Grayed Out + Locked!) */
  private async showcaseNoRunZone(signal:AbortSignal):Promise<void>{
    const m=this.game.demoMatch;
    if(!m)return;
    this.game.closeDemoPanels();
    m.restart('home');
    m.los=-FIELD.goal+3.2*FIELD.yard; // 3.2 yards from defending goal line -> strict 5-yard No-Run Zone!
    m.setOffensePlay('O16');
    this.showFeature(
      'NEW · 5码禁跑区强制校验',
      '距离端区 ≤5 码：预设跑球与手绘跑球全部自动上锁',
      '战术簿红标提示「🔒 5码禁跑区：不可跑球」，且画板同步禁用「可跑」职责',
    );
    await this.wait(450,signal);
    if(!await this.click('playbook-btn','进入 5 码禁跑区 · 打开战术簿查看上锁效果',signal,520,500))return;
    // Flip to custom tab so viewers see locked "双传突袭 Double Pass" with 🔒 5码禁跑区：不可跑球!
    await this.clickElement(this.frame.querySelector<HTMLElement>('[data-ptab="custom"]'),'查看手绘战术页：含跑球战术已灰显上锁',signal,540,1800);
    await this.clickElement(this.frame.querySelector<HTMLElement>('[data-ptab="offense"]'),'切回进攻页：查看预设跑球同步上锁',signal,520,1400);
    const legalPass=this.frame.querySelector<HTMLElement>('[data-off][data-norun-locked="0"]');
    if(legalPass)await this.clickElement(legalPass,'选择合法传球战术继续比赛',signal,500,600);
  }

  /** 4. 9-Zone Dynamic Free Roaming Live Pitch Demo */
  private async showcaseZoneRoam(signal:AbortSignal):Promise<void>{
    const m=this.game.demoMatch;
    if(!m)return;
    this.game.closeDemoPanels();
    m.restart('home');
    m.los=12*FIELD.yard;
    this.showFeature(
      'NEW · 9区自由寻空实战 (ZONE_ROAM)',
      '3 名外接手冲入各自 9 宫格 · 动态远离防守人找空档',
      '观察 Y(深中) / Z(中右) / C(浅左) 在网格内自动滑向防守盲区！',
    );
    if(!await this.click('playbook-btn','打开战术簿选择「9区自由找空」',signal,500,320))return;
    await this.clickElement(this.frame.querySelector<HTMLElement>('[data-ptab="custom"]'),'进入我的手绘战术',signal,480,520);
    const card=this.frame.querySelector<HTMLElement>('[data-custom-card="custom_9zone_roam"]');
    if(card)await this.clickElement(card,'选择「9区自由找空」并开球演示',signal,560,900);
    if(signal.aborted)return;

    this.cursor.hide();
    const cur=this.game.demoMatch;
    if(!cur)return;
    cur.snap();
    await this.wait(1650,signal);
    if(!signal.aborted&&cur.phase==='live'){
      cur.requestPass(cur.offenseBase+3,false,0.18); // Lob to deep-middle roaming Y!
    }
    await this.wait(2600,signal);
  }

  /** 5. Round 1 Custom PC Keyboard (QWER / 1234 / Arrows) + Joystick Toggle + Defense Assist Panel Demo */
  private async showcaseControlsPanel(signal:AbortSignal):Promise<void>{
    this.game.closeDemoPanels();
    this.showFeature(
      'NEW · 自定义键盘 + PC 摇杆开关 + 防守辅助',
      '支持全键位改键（Q/W/E/R 传球 · 123 功能键 · 方向键）',
      'PC 端可自由显示/隐藏虚拟摇杆，防守自动拔旗与子弹时间抄截绿点无缝联动',
    );
    const settingsBtn=this.frame.querySelector<HTMLElement>('[data-menu="3"]');
    if(await this.clickElement(settingsBtn,'打开设置面板展示自定义操控选项',signal,540,2800)){
      this.game.closeDemoPanels();
    }
  }

  private async pick(signal:AbortSignal){
    if(!await this.click('playbook-btn','点开战术簿选路线',signal,520))return;
    const isOff=this.game.demoMatch?.possession==='home';
    // Organically showcase hand-drawn custom plays ~25% of home offense snaps outside No-Run Zone!
    if(isOff&&!this.game.demoMatch?.isNoRunZone&&Math.random()<0.25){
      const customTab=this.frame.querySelector<HTMLElement>('[data-ptab="custom"]');
      if(customTab&&await this.clickElement(customTab,'看看我的手绘战术',signal,480,450)){
        const cards=Array.from(this.frame.querySelectorAll<HTMLElement>('[data-custom-card][data-norun-locked="0"]'));
        if(cards.length){
          const chosen=cards[Math.floor(Math.random()*cards.length)];
          if(await this.clickElement(chosen,'实战使用手绘战术！',signal,560,280)){
            this.picked=this.game.demoMatch?.playSerial??-1;
            return;
          }
        }
      }
    }

    const sheet=this.frame.querySelector<HTMLElement>('.paper-sheet');
    const total=Number(sheet?.dataset.playbookTotal)||this.frame.querySelectorAll('[data-live-target^="play-card-"]').length;
    if(!total)return;
    const inRedZoneDefense=!isOff && Boolean(this.game.demoMatch?.inRedZone);
    const history=isOff?this.recentOffensePicks:this.recentDefensePicks;
    const redZoneCount=Number(sheet?.dataset.redzoneCount)||0;
    const candidateLimit=inRedZoneDefense && redZoneCount>0 ? Math.min(total, redZoneCount) : total;
    const candidates:number[]=[];
    for(let i=0;i<candidateLimit;i++)if(!history.includes(i))candidates.push(i);
    const pool=candidates.length?candidates:Array.from({length:candidateLimit},(_,i)=>i);
    const globalIndex=pool[Math.floor(Math.random()*pool.length)%pool.length];
    history.push(globalIndex);
    const maxHist=Math.min(Math.max(1,total-1),isOff?4:3);
    while(history.length>maxHist)history.shift();
    const targetPage=Math.floor(globalIndex/6);
    const localIndex=globalIndex%6;
    for(let step=0;step<4&&!signal.aborted;step++){
      const curSheet=this.frame.querySelector<HTMLElement>('.paper-sheet');
      const curPage=Number(curSheet?.dataset.playbookPage??0);
      if(curPage===targetPage)break;
      const btn=curPage<targetPage?'play-page-next':'play-page-prev';
      if(!await this.click(btn,'翻页查看更多战术',signal,480,260))break;
    }
    const card=target('play-card-'+localIndex);
    const fallbackCard=card?.dataset.norunLocked==='1'
      ? this.frame.querySelector<HTMLElement>('[data-off][data-norun-locked="0"]')
      : card;
    if(await this.clickElement(fallbackCard,'先看跑位，再选战术',signal,580,280)){
      this.picked=this.game.demoMatch?.playSerial??-1;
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
    if(!await this.click('outfit-btn','中场更衣室 · 换装秀',signal,550))return;
    while(!signal.aborted&&!this.position('outfit-random-btn')&&performance.now()-started<8000)await this.wait(150,signal);
    const q=(selector:string)=>this.frame.querySelector<HTMLElement>(selector);
    await this.clickElement(q('[data-gender]:not(.active)'),'切换球员',signal,520,OUTFIT_SHOWCASE_MS);
    await this.click('outfit-random-btn','随机搭配一身穿搭',signal,580,2300);
    await this.clickElement(q('[data-field="outfit"][data-dir="1"]'),'切换球衣套装',signal,520,OUTFIT_SHOWCASE_MS);
    if(this.game.demoKitClash)await this.clickElement(q('[data-field="outfit"][data-dir="1"]'),'避免撞色再换一套',signal,520,1900);
    await this.clickElement(q('[data-field="glove"][data-dir="1"]'),'换一副手套',signal,500,1900);
    await this.clickElement(q('button[data-row="3"][data-dir="1"]'),'换一双球鞋',signal,500,1900);
    if(night!==undefined)await this.clickElement(q(night?'[data-ball="neon-lime"]':'[data-ball="flag"]'),night?'夜场换荧光球':'日场换比赛球',signal,540,1900);
    await this.click('outfit-done-btn','换装完成，回到球场',signal,560);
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
    this.game.demoTeams(next);this.seenHalf=1;this.picked=-1;this.snapped=-1;this.nextSkill=0;
  }
  dispose(){this.cancel();this.events.abort();cancelAnimationFrame(this.raf);this.cursor.dispose();this.banner.remove();this.featureCard.remove();for(const el of [this.leftFinger,this.rightFinger,this.passFinger])el.remove();}
}
