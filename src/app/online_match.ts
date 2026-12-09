import {ACTION_IDS,MatchSimulation} from '../core/sim/match_simulation';
import {QB_DROP_SECONDS} from '../core/sim/match_rules';
import {getDefensePlan,getOffensePlay,OFFENSE_PLAYS,DEFENSE_PLANS} from '../core/playbook';
import {MatchPhase,type MatchStateSnapshot,type DownResetSnapshot} from '../core/net/protocol';
import {MatchSocket,matchSocketUrl,type ControlMessage,type RoomReady} from '../core/net/ws_client';
import type {InputCommand} from '../core/sim/input';
import type {PlayerIntent} from '../contracts';
import type {StickGesture} from '../controllers/stick_gestures';

export class OnlineMatch {
  private readonly socket=new MatchSocket(matchSocketUrl(),()=>performance.now());
  private readonly panel=document.createElement('dialog');
  private readonly bar=document.createElement('div');
  private readonly entry=document.createElement('button');
  private readonly note=document.createElement('span');
  private readonly countdown=document.createElement('p');
  private readonly warmup=document.createElement('button');
  private readonly play=document.createElement('button');
  private readonly leave=document.createElement('button');
  private readonly timer:ReturnType<typeof setInterval>;
  private assigned?:RoomReady;
  private pendingUntil=0;
  private matchingUntil=0;
  private queuedCode?:string;
  private opponentOffline=false;
  private connected=false;
  private reset?:DownResetSnapshot;
  private previous?:MatchStateSnapshot;
  private current?:MatchStateSnapshot;
  private receivedAt=0;
  private action?:Pick<InputCommand,'action'|'targetSlot'|'chargeRatio'>;
  private intent:PlayerIntent={move:{x:0,z:0},sprint:false};
  private sentTick=-1;
  private active=false;
  private choosing=false;
  private warming=false;
  private result="";
  private lastPlayPhase?:MatchPhase;
  get team(){return this.active?this.assigned?.team:undefined;}
  get phase(){return this.current?.phase;}
  constructor(container:HTMLElement,private readonly start:()=>boolean,private readonly stop:()=>void,private readonly heat:()=>void){
    this.entry.className='net-entry';this.entry.textContent='1v1 联机对战';
    this.bar.className='net-status';this.bar.hidden=true;
    this.warmup.textContent='排队期间先打本地 AI 热身';this.warmup.hidden=true;
    this.play.textContent='选择战术';this.play.hidden=true;
    this.leave.textContent='退出联机';
    this.bar.append(this.note,this.warmup,this.play,this.leave);
    this.panel.className='net-dialog';
    container.append(this.entry,this.bar,this.panel);
    this.entry.onclick=()=>this.showLobby();
    this.warmup.onclick=()=>{this.panel.close();this.heat();this.warming=true;this.warmup.hidden=true;};
    this.play.onclick=()=>this.showPlays();
    this.leave.onclick=()=>this.exit();
    this.socket.onControl=message=>this.control(message);
    this.socket.onFrame=frame=>this.receive(frame);
    this.timer=setInterval(()=>this.tick(),50);
    const invite=new URLSearchParams(location.search).get('room');
    if(invite&&/^[A-HJ-NP-Z2-9]{4}$/i.test(invite))this.request('join_room',invite);
  }
  private dialog(title:string,...items:HTMLElement[]){
    const heading=document.createElement('h2');heading.textContent=title;
    const close=this.button('关闭',()=>this.panel.close());
    this.panel.replaceChildren(heading,...items,close);
    if(!this.panel.open)this.panel.showModal();
  }
  private button(label:string,action:()=>void){
    const b=document.createElement('button');b.textContent=label;b.onclick=action;return b;
  }
  showLobby(){
    const code=document.createElement('input');code.maxLength=4;code.placeholder='4 位好友码';code.setAttribute('aria-label','好友房间码');
    const items=[this.button('创建好友房',()=>this.request('create_room')),code,
      this.button('加入',()=>this.request('join_room',code.value)),this.button('快速匹配',()=>this.request('quick_match'))];
    if(this.queuedCode||this.assigned?.waiting){const room=this.queuedCode??this.assigned!.roomCode;items.push(this.button('复制挑战链接 '+room,()=>this.copy(room)));}
    this.dialog('1v1 联机对战',...items);
  }
  private request(type:'create_room'|'join_room'|'quick_match',code?:string){
    this.panel.close();this.bar.hidden=false;this.note.textContent='正在连接 1v1…';
    try{this.socket.enter(type,code?.trim().toUpperCase());}catch{this.note.textContent='联机地址不可用';}
  }
  private copy(code:string){
    const url=new URL(location.href);url.searchParams.set('room',code);
    void (navigator.clipboard?.writeText(url.href)??Promise.reject()).then(()=>this.note.textContent='挑战链接已复制',()=>{
      const input=document.createElement('input');input.value=url.href;input.readOnly=true;
      this.dialog('复制挑战链接',input);input.select();
    });
  }
  private control(message:ControlMessage){
    switch(message.type){
      case 'matching':this.matchingUntil=performance.now()+message.timeoutMs;break;
      case 'queue_update':
        this.matchingUntil=0;this.queuedCode=message.roomCode;this.warmup.hidden=this.warming;
        this.note.textContent=`排队 ${message.position}/${message.queueLength} · 预计 ${message.estimatedWaitSec} 秒 · ${message.roomCode}`;
        if(!this.bar.querySelector('[data-copy-room]')){
          const copy=this.button('复制挑战链接',()=>{if(this.queuedCode)this.copy(this.queuedCode);});
          copy.dataset.copyRoom='';this.bar.insertBefore(copy,this.leave);
        }
        break;
      case 'room_ready':
        this.connected=true;this.sentTick=-1;this.assigned=message;this.opponentOffline=message.opponentOffline;
        this.matchingUntil=0;this.queuedCode=undefined;this.bar.querySelector('[data-copy-room]')?.remove();this.warmup.hidden=true;
        this.receiveReset(message.downReset);
        if(message.waiting){
          this.note.textContent='好友房 '+message.roomCode;
          this.dialog('好友房 '+message.roomCode,this.button('复制挑战链接',()=>this.copy(message.roomCode)));
        }else if(message.reconnected&&this.active){this.note.textContent='已恢复联机';}
        else{
          this.pendingUntil=performance.now()+5000;
          this.dialog('您的 1v1 球场已就绪！',this.countdown,this.button('立即进入',()=>this.activate()));
        }
        break;
      case 'down_reset':this.receiveReset(message.downReset);this.result=message.result??'';break;
      case 'opponent_disconnected':if(message.team!==this.assigned?.team)this.opponentOffline=true;break;
      case 'opponent_reconnected':if(message.team!==this.assigned?.team)this.opponentOffline=false;break;
      case 'match_ai_fallback':this.matchingUntil=0;this.socket.close();this.panel.close();this.heat();this.note.textContent='匹配超时，已进入本地 AI 对局';break;
      case 'offline':
        this.connected=false;this.note.textContent=this.socket.reconnecting?'连接中断，正在重连…':'联机连接已断开';
        if(!this.socket.reconnecting){this.pendingUntil=0;this.active=false;this.stop();}
        break;
      case 'room_closed':this.exit();this.bar.hidden=false;this.note.textContent='联机房间已结束';break;
      case 'error':this.note.textContent='房间不可加入，请检查好友码';break;
    }
  }
  private activate(){
    if(!this.assigned||!this.connected||!this.start())return;
    this.active=true;this.pendingUntil=0;this.panel.close();this.lastPlayPhase=undefined;
  }
  private receive(frame:MatchStateSnapshot){
    if(this.current&&frame.tick<this.current.tick)return;
    this.previous=this.current??frame;this.current=frame;this.receivedAt=performance.now();
  }
  private receiveReset(reset:DownResetSnapshot){
    this.reset=reset;this.current=this.previous=reset;this.receivedAt=performance.now();
    if(reset.phase!==MatchPhase.LIVE_PLAY)this.action=undefined;
  }
  private showPlays(){
    if(!this.team||!this.reset||this.phase!==MatchPhase.HUDDLE_SELECT)return;
    const offense=this.team===this.reset.possession;
    const select=document.createElement('select');
    for(const plan of offense?OFFENSE_PLAYS:DEFENSE_PLANS){const o=document.createElement('option');o.value=plan.id;o.textContent=plan.name;select.append(o);}
    select.value=offense?this.reset.offensePlayId:this.reset.defensePlayId;
    this.choosing=true;
    this.dialog(offense?'选择进攻战术':'选择防守战术',select,this.button('战术就绪',()=>{this.choose(select.value);this.panel.close();this.choosing=false;}));
  }
  choose(playId:string){if(this.team)this.socket.play({version:1,team:this.team,playId,ready:true});}
  private tick(){
    const now=performance.now();
    if(this.matchingUntil)this.note.textContent=`匹配等待 ${Math.max(0,Math.ceil((this.matchingUntil-now)/1000))} 秒`;
    if(this.pendingUntil){
      this.note.textContent=`球场已就绪 · ${Math.max(0,Math.ceil((this.pendingUntil-now)/1000))} 秒后进入`;
      this.countdown.textContent=this.note.textContent;
      if(now>=this.pendingUntil)this.activate();
    }
    if(!this.team||!this.current||!this.reset||!this.connected)return;
    const phase=this.current.phase;
    const status=['选战术','待开球','1v1 LIVE','吹哨停表','比赛结束'][phase];
    this.note.textContent=`${status} · ${this.team==='home'?'主队':'客队'} · ${this.socket.rtt} ms${this.opponentOffline?' · 对手掉线，AI 接管':''}`;
    this.play.hidden=phase!==MatchPhase.HUDDLE_SELECT;
    if(phase===MatchPhase.HUDDLE_SELECT&&this.lastPlayPhase!==phase)this.showPlays();
    if(phase!==MatchPhase.HUDDLE_SELECT&&this.choosing){this.choosing=false;this.panel.close();}
    this.lastPlayPhase=phase;
    const slot=this.controlledSlot();
    if(slot===undefined||phase!==MatchPhase.LIVE_PLAY&&phase!==MatchPhase.PRE_SNAP)return;
    // PRE_SNAP may have no wire ticks between the reset and snap.
    if(phase===MatchPhase.PRE_SNAP&&!this.action)return;
    const serverTick=this.current.tick+(phase===MatchPhase.PRE_SNAP?Math.floor((now-this.receivedAt)/50):0);
    const tick=Math.max(serverTick,this.sentTick+1);
    if(tick>serverTick+9)return;
    this.sentTick=tick;
    this.socket.input({version:1,tick,slot,input:{moveX:this.intent.move.x,moveY:this.intent.move.z,sprint:this.intent.sprint,action:'none',...this.action}});
    this.action=undefined;
  }
  private controlledSlot(){
    const s=this.reset;
    if(!s||!this.current)return;
    const min=this.team===s.possession?0:5;
    return this.current.players.find(p=>p.slot>=min&&p.slot<min+5&&p.controller==='remote_human')?.slot;
  }
  controls(intent:PlayerIntent){this.intent={...intent,move:{...intent.move}};}
  gesture(g:StickGesture){
    if(this.phase===MatchPhase.PRE_SNAP&&g==='tap'&&this.team===this.reset?.possession)this.action={action:'snap'};
    if(this.phase!==MatchPhase.LIVE_PLAY)return;
    if(this.team!==this.reset?.possession)this.action={action:'flag_pull'};
    else if(g.startsWith('left')||g.startsWith('right'))this.action={action:g.startsWith('left')?'juke_left':'juke_right'};
  }
  pass(slot:number,charge:number){if(this.team===this.reset?.possession&&this.phase===MatchPhase.LIVE_PLAY)this.action={action:charge>=.5?'pass_bullet':'pass_lob',targetSlot:slot,chargeRatio:charge};}
  /** Mirror only the values needed by the existing browser presentation. */
  apply(view:MatchSimulation,now:number,dt:number){
    const s=this.reset,b=this.current,a=this.previous;
    if(!s||!a||!b||!this.team)return;
    view.possession=s.possession;view.half=s.half;view.score={...s.score};view.down=s.down;
    view.los=s.los;view.firstDown=s.firstDown;view.playSerial=s.playSerial;view.clock=b.gameClockMs/1000;
    view.playClock=b.playClockMs/1000;view.totalTime=b.tick/20;
    view.activeOffensePlay=getOffensePlay(s.offensePlayId);view.activeDefensePlan=getDefensePlan(s.defensePlayId);
    view.phase=b.phase===MatchPhase.GAME_OVER?'over':b.phase===MatchPhase.WHISTLE_DEAD?'dead':b.phase===MatchPhase.LIVE_PLAY?(b.ball.flying?'flight':'live'):'ready';
    view.message=b.phase===MatchPhase.HUDDLE_SELECT?'双方选择战术':b.phase===MatchPhase.PRE_SNAP?(this.team===s.possession?'点按右摇杆开球':'等待对手开球'):b.phase===MatchPhase.LIVE_PLAY?(this.team===s.possession?'点击队友头顶传球':'右摇杆拔旗'):'';
    if(view.phase==='dead'||view.phase==='over')view.message=this.result;
    view.passed=b.ball.flying||b.phase===MatchPhase.LIVE_PLAY&&b.ball.ownerSlot!==null&&b.ball.ownerSlot!==0&&b.ball.ownerSlot!==3;
    view.owner=b.ball.ownerSlot===null?null:view.playerIndex(b.ball.ownerSlot);
    view.controlled=view.playerIndex(this.controlledSlot()??(this.team===s.possession?0:5));
    const alpha=Math.max(0,Math.min(1,(now-this.receivedAt)/50));
    const lerp=(x:number,y:number)=>x+(y-x)*alpha;
    for(const next of b.players){
      const prior=a.players[next.slot]??next,p=view.players[view.playerIndex(next.slot)];
      p.position.x=lerp(prior.x,next.x);p.position.z=lerp(prior.z,next.z);
      const dy=next.yaw-prior.yaw;p.yaw=prior.yaw+Math.atan2(Math.sin(dy),Math.cos(dy))*alpha;
      p.velocity.x=next.vx;p.velocity.z=next.vz;p.speed=Math.hypot(next.vx,next.vz);
      const motion=ACTION_IDS[next.action]??'idle';
      p.defenseBackpedal = motion === 'backpedal';
      p.recoveryChase = next.slot >= 5 && motion === 'run';
      p.role = motion.startsWith('rusher_') ? 'rusher' : 'runner';
      if(p.motion!==motion){p.motion=motion;p.actionSerial++;p.visual=undefined;}
      if(!['idle','jog','run','backpedal'].includes(motion)){
        p.visual??={kind:motion,serial:p.actionSerial,elapsed:0};
        const length=view.specs.get(motion)?.length??1;
        const clock=lerp(a.playClockMs,b.playClockMs)/1000;
        p.visual.elapsed = motion === 'qb_drop'
          ? length * Math.max(0, Math.min(1, (clock - view.snapReceiveSeconds) / QB_DROP_SECONDS))
          : Math.min(length,p.visual.elapsed+dt);
      }
      if(next.hasBall)view.carrierFlags={...view.carrierFlags,leftFlag:next.leftFlag,rightFlag:next.rightFlag};
    }
    view.ball={x:lerp(a.ball.x,b.ball.x),y:lerp(a.ball.y,b.ball.y),z:lerp(a.ball.z,b.ball.z)};
  }
  private exit(){
    const wasActive=this.active;
    this.active=false;this.connected=false;this.assigned=undefined;this.pendingUntil=0;this.matchingUntil=0;this.queuedCode=undefined;
    this.action=undefined;this.warming=false;this.warmup.hidden=true;this.play.hidden=true;
    this.bar.querySelector('[data-copy-room]')?.remove();
    this.socket.close();this.panel.close();this.bar.hidden=true;
    if(wasActive)this.stop();
  }
  dispose(){this.exit();clearInterval(this.timer);this.panel.remove();this.bar.remove();this.entry.remove();}
}
