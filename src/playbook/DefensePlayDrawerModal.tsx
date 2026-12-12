import {clientPointToPlayField,getZoneCells,playFieldToCanvas,type RoutePoint2D as Point} from './customPlayTypes';
import {DEF_SLOTS,ROLES,clampStart,mirrorDefense,newDefense,RUSH_LIMIT,RUSH_WARNING,type CustomDefensivePlay,type DefenderConfig,type Mark} from './customDefenseTypes';
import {saveDefense} from './defenseStorage';
import {paintDefense,TARGETS} from './defenseDiagram';
import {recognizeRouteStroke} from './StrokeRecognizer';
import './defenseDrawer.css';

type Tool='move'|'route'|'ellipse'|'grid'|'mark';
type Options={initial?:CustomDefensivePlay;goal:number;save:(play:CustomDefensivePlay)=>void;cancel:()=>void};
export class DefensePlayDrawerModal {
  private root=document.createElement('div');
  private canvas=document.createElement('canvas');
  private play:CustomDefensivePlay;
  private resize=new ResizeObserver(()=>{
    const rect=this.canvas.getBoundingClientRect();
    if(!rect.height||!rect.width)return;
    this.canvas.width=Math.round(rect.width*Math.min(devicePixelRatio,1.35));
    this.canvas.height=Math.round(rect.height*Math.min(devicePixelRatio,1.35));
    this.draw();
  });
  private selected=0;
  private tool:Tool='move';
  private history:CustomDefensivePlay[]=[];
  private gesture?:{id:number;tool:Tool;points:Point[];before:CustomDefensivePlay};
  private get player(){return this.play.defenders[this.selected]}
  private get rush(){return this.player.role==='RUSHER'}
  private get drawing(){return this.rush||this.player.role==='ROBBER_SPY'}
  private el<T extends HTMLElement=HTMLElement>(id:string){return this.root.querySelector<T>('#df-'+id)!}
  constructor(host:HTMLElement,private options:Options){
    this.play=structuredClone(options.initial??newDefense());
    this.root.className='pd-backdrop df-modal';
    this.root.innerHTML=`<section class="pd-sheet" role="dialog" aria-label="手绘防守战术">
      <div class="df-row"><strong>DEF</strong><input id="df-name" aria-label="防守战术名称" maxlength="20">
        <label><input id="df-compact" type="checkbox">红区压缩</label>
        <button id="df-save">保存应用</button><button id="df-close" aria-label="取消">×</button></div>
      <div class="df-row" id="df-players"></div>
      <div class="df-row" id="df-tools"></div>
      <div id="df-stage"></div>
      <div id="df-note" role="status"></div>
      <div class="df-row"><button id="df-mirror">⇄ 镜像</button><button id="df-undo">撤回</button>
        <button id="df-clear">清除本员</button><button id="df-reset">清空</button>
        <button id="df-grid">9 宫格</button></div>
    </section>`;
    host.append(this.root);
    const canvas=this.canvas;
    canvas.width=1024;canvas.height=680;
    this.el('stage').append(canvas);this.resize.observe(canvas);
    this.root.onpointerdown=e=>e.stopPropagation();
    this.root.onkeydown=e=>{e.stopPropagation();if(e.key==='Escape')this.cancel()};
    this.root.onclick=e=>e.stopPropagation();
    this.el<HTMLInputElement>('name').oninput=e=>this.play.name=(e.target as HTMLInputElement).value;
    this.el('compact').onchange=()=>this.change(()=>this.play.autoCompressInRedZone=!this.play.autoCompressInRedZone);
    this.el('close').onclick=()=>this.cancel();
    this.el('save').onclick=()=>{
      try{const play=saveDefense(this.play);this.dispose();options.save(play)}
      catch(e){this.note(e instanceof Error?e.message:'保存失败，请检查浏览器存储')}
    };
    this.el('mirror').onclick=()=>this.change(()=>this.play=mirrorDefense(this.play));
    this.el('undo').onclick=()=>{this.play=this.history.pop()??this.play;this.setTool();this.render()};
    this.el('clear').onclick=()=>this.change(()=>{this.clear(this.player);this.setTool()});
    this.el('reset').onclick=()=>this.change(()=>{this.play.defenders.forEach(p=>this.clear(p));this.tool='move'});
    this.el('grid').onclick=()=>this.change(()=>{
      const next=this.play.zoneGridMode==='6-zone'?'9-zone':'6-zone';
      for(const p of this.play.defenders){
        const cell=getZoneCells(this.play.zoneGridMode).find(c=>c.id===p.targetZoneId);
        if(cell)p.targetZoneId=getZoneCells(next).find(c=>c.col===cell.col&&c.minY<=(cell.minY+cell.maxY)/2&&c.maxY>=(cell.minY+cell.maxY)/2)?.id;
      }
      this.play.zoneGridMode=next;
    });
    canvas.onpointerdown=e=>this.begin(e);
    canvas.onpointermove=e=>this.drag(e);
    canvas.onpointerup=e=>this.end(e);
    canvas.onpointercancel=()=>{if(this.gesture)this.play=this.gesture.before;this.gesture=undefined;this.render()};
    this.render();
  }
  dispose(){this.resize.disconnect();this.root.remove()}
  private cancel(){this.dispose();this.options.cancel()}
  private clear(p:DefenderConfig){
    p.role='MAN_COVERAGE';p.manTargetSlot='AUTO_NEAREST';p.cushion='STANDARD';
    delete p.zoneArea;delete p.route;delete p.targetZoneId;delete p.delayedRushSec;
  }
  private note(s:string){this.el('note').textContent=s}
  private record(before:CustomDefensivePlay){this.history.push(before);if(this.history.length>32)this.history.shift()}
  private change(fn:()=>void){this.record(structuredClone(this.play));fn();this.render()}
  private setTool(){this.tool=this.drawing?'route':this.player.role==='ZONE_COVERAGE'?'grid':'mark'}
  private role(role:DefenderConfig['role']){
    if(role===this.player.role){this.setTool();this.render();return}
    if(role==='RUSHER'&&this.play.defenders.filter(p=>p.role==='RUSHER').length>=2){this.note(RUSH_LIMIT);return}
    const warn=role==='RUSHER'&&this.player.initialOffset.y<7;
    this.change(()=>{
      const p=this.player;this.clear(p);p.role=role;p.initialOffset=clampStart(p.initialOffset,this.rush);
      this.setTool();
    });
    if(warn)this.note(RUSH_WARNING);
  }
  private render(){
    const p=this.player;
    this.el<HTMLInputElement>('name').value=this.play.name;
    this.el<HTMLInputElement>('compact').checked=this.play.autoCompressInRedZone;
    this.el('grid').textContent=this.play.zoneGridMode[0]+' 宫格';
    this.el<HTMLButtonElement>('undo').disabled=!this.history.length;
    const players=this.el('players'),tools=this.el('tools');
    players.replaceChildren();tools.replaceChildren();
    const button=(host:HTMLElement,name:string,active:boolean,fn:()=>void)=>{
      const b=document.createElement('button');b.textContent=name;b.classList.toggle('chosen',active);b.onclick=fn;host.append(b);
    };
    for(const s of DEF_SLOTS)button(players,s,p.slot===s,()=>{
      this.selected=this.play.defenders.findIndex(d=>d.slot===s);this.setTool();this.render();
    });
    for(const role of Object.keys(ROLES) as DefenderConfig['role'][])button(players,ROLES[role],p.role===role,()=>this.role(role));
    const mode=(label:string,t:Tool)=>button(tools,label,this.tool===t,()=>{this.tool=t;this.render()});
    mode('站位','move');
    if(this.drawing)mode(this.rush?'绕行路线':'巡逻路线','route');
    if(this.rush){
      const label=document.createElement('label');
      label.textContent='延迟冲传 ';
      const delay=document.createElement('select');
      for(let i=0;i<=24;i++)delay.add(new Option(i/4+' s',String(i/4)));
      delay.value=String(p.delayedRushSec??0);delay.onchange=()=>this.change(()=>p.delayedRushSec=Number(delay.value));
      label.append(delay);tools.append(label);
    }else if(p.role==='MAN_COVERAGE'){
      for(const mark of ['AUTO_NEAREST','X','C','Y','Z'] as Mark[])
        button(tools,mark==='AUTO_NEAREST'?'最近':mark,(p.manTargetSlot??'AUTO_NEAREST')===mark,()=>this.change(()=>{p.manTargetSlot=mark;this.tool='mark'}));
      for(const [value,label] of [['PRESS','紧逼'],['STANDARD','标准'],['OFF','放深']] as const)
        button(tools,label,(p.cushion??'STANDARD')===value,()=>this.change(()=>p.cushion=value));
    }else{
      if(!this.drawing)mode('点选防区','grid');
      mode('画椭圆','ellipse');
    }
    this.note(({move:'拖动蓝色球员调整站位',route:'从选中球员拖出路线 · 自动识别折线与曲线',mark:'点选橙色目标或连线盯人',grid:'点击任意网格分配防区',ellipse:'在草坪上拖出椭圆防区'})[this.tool]);
    this.draw();
  }
  private draw(stroke?:Point[]){
    paintDefense(this.canvas.getContext('2d')!,this.play,this.canvas.width,this.canvas.height,
      {selected:this.player.slot,grid:this.tool==='grid',stroke,goal:this.options.goal});
  }
  private point(e:PointerEvent){return clientPointToPlayField(e.clientX,e.clientY,this.canvas.getBoundingClientRect())}
  private near(a:Point,b:Point){
    const rect=this.canvas.getBoundingClientRect(),pa=playFieldToCanvas(a,rect.width,rect.height),pb=playFieldToCanvas(b,rect.width,rect.height);
    return Math.hypot(pa.x-pb.x,pa.y-pb.y)<Math.max(12,Math.min(rect.width/640,rect.height/410)*21);
  }
  private begin(e:PointerEvent){
    if(this.gesture)return;
    const a=this.point(e);
    const hit=this.play.defenders.findIndex(p=>this.near(a,p.initialOffset));
    let tool=this.tool;
    if(hit>=0&&hit!==this.selected&&tool!=='ellipse'&&tool!=='grid'){
      this.selected=hit;this.tool=tool='move';this.render();
    }
    if((tool==='route'||tool==='move')&&hit<0)return;
    this.canvas.setPointerCapture(e.pointerId);
    this.gesture={id:e.pointerId,tool,points:[tool==='route'?this.player.initialOffset:a],before:structuredClone(this.play)};
  }
  private drag(e:PointerEvent){
    const g=this.gesture;if(!g||e.pointerId!==g.id)return;
    const b=this.point(e),p=this.player,a=g.points[0];
    if(g.tool==='move'){
      p.initialOffset=clampStart(b,this.rush);
      if(this.rush&&b.y<7)this.note(RUSH_WARNING);
      this.draw();
    }else if(g.tool==='ellipse'){
      p.zoneArea={center:{x:(a.x+b.x)/2,y:(a.y+b.y)/2},rx:Math.max(.5,Math.abs(a.x-b.x)/2),ry:Math.max(.5,Math.abs(a.y-b.y)/2)};
      delete p.route;delete p.targetZoneId;this.draw();
    }else if(g.tool==='route'||g.tool==='mark'){g.points.push(b);this.draw(g.points)}
  }
  private end(e:PointerEvent){
    const g=this.gesture;if(!g||g.id!==e.pointerId)return;
    const b=this.point(e),p=this.player;
    const moved=Math.hypot(b.x-g.points[0].x,b.y-g.points[0].y)>.15;
    if(moved)this.drag(e);
    this.gesture=undefined;
    if(g.tool==='route'){
      const path=recognizeRouteStroke(g.points);
      if(path){p.route=path;delete p.zoneArea}
    }else if(g.tool==='grid'){
      const cell=getZoneCells(this.play.zoneGridMode).find(c=>b.x>=c.minX&&b.x<=c.maxX&&b.y>=c.minY&&b.y<=c.maxY);
      if(cell){p.targetZoneId=cell.id;delete p.zoneArea}
    }else if(g.tool==='mark'){
      const target=Object.entries(TARGETS).find(([,q])=>this.near(q,b));
      if(target)p.manTargetSlot=target[0] as Mark;
    }
    if(JSON.stringify(g.before)!==JSON.stringify(this.play))this.record(g.before);
    this.render();
    if(g.tool==='move'&&this.rush&&b.y<7)this.note(RUSH_WARNING);
  }
}
