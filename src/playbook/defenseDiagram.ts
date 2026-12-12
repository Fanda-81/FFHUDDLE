import {findZoneCell,getZoneCells,playFieldToCanvas,type RoutePoint2D as Point} from './customPlayTypes';
import type {CustomDefensivePlay,Mark} from './customDefenseTypes';
import type {DefensePlan,DefenseSlot} from '../core/playbook';

export const TARGETS:Record<Exclude<Mark,'AUTO_NEAREST'>,Point>={X:{x:-10,y:-1.9},C:{x:0,y:-1.9},Y:{x:4,y:-1.9},Z:{x:10,y:-1.9}};
const colors={LB:'#1d62c6',CB1:'#1559af',CB2:'#077995',SS:'#873ec5',FS:'#5144c2'};
interface DiagramOptions {
  selected?:DefenseSlot; grid?:boolean; stroke?:Point[]; goal?:number;
  turf?:DefensePlan; targets?:typeof TARGETS; qb?:Point;
}
/** One full-bleed projection for editing, thumbnails, exported cards and the field decal. */
export function paintDefense(ctx:CanvasRenderingContext2D,play:CustomDefensivePlay,w:number,h:number,opt:DiagramOptions={}){
  const {turf,targets=TARGETS}=opt;
  const px=(p:Point)=>playFieldToCanvas(p,w,h);
  const unit=Math.min(w/640,h/410);
  const text=(label:string,x:number,y:number,color:string,size=14)=>{
    ctx.fillStyle=color;ctx.font='900 '+size*unit+'px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.fillText(label,x,y);
  };
  const line=(points:Point[],color:string,dashed=false,arrow=false,weight=3)=>{
    if(points.length<2)return;
    ctx.beginPath();ctx.strokeStyle=color;ctx.lineWidth=weight*unit;
    ctx.setLineDash(dashed?[8*unit,6*unit]:[]);
    for(const pt of points){const q=px(pt);ctx.lineTo(q.x,q.y)}
    ctx.stroke();ctx.setLineDash([]);
    if(!arrow)return;
    const q=px(points.at(-1)!),a=px(points.at(-2)!);
    ctx.save();ctx.translate(q.x,q.y);ctx.rotate(Math.atan2(q.y-a.y,q.x-a.x));ctx.scale(unit,unit);
    ctx.beginPath();ctx.moveTo(3,0);ctx.lineTo(-15,-8);ctx.lineTo(-12,0);ctx.lineTo(-15,8);ctx.closePath();ctx.fillStyle=color;ctx.fill();ctx.restore();
  };
  ctx.save();
  ctx.lineJoin='round';ctx.lineCap='round';
  if(!turf){
    ctx.fillStyle='#fff9e9';ctx.fillRect(0,0,w,h);
    for(let x=-13;x<=13;x++)line([{x,y:-6.5},{x,y:23}],'#173e7019',false,false,1);
    for(let y=-6;y<=22;y++)line([{x:-14,y},{x:14,y}],'#173e7019',false,false,1);
    const goal=Math.min(opt.goal??18,21);
    ctx.fillStyle='#47784719';ctx.fillRect(0,0,w,px({x:0,y:goal}).y);
    for(const [depth,label,color] of [[goal,(opt.goal??50)>21?'端区参考':'GOAL  /  达阵线','#217450'],[goal+10,'END LINE  /  底线','#217450'],[7,'7 YD RUSH LINE','#cb3927'],[0,'LOS  /  启球线','#152f55']] as const){
      if(depth>22.7)continue;
      line([{x:-14,y:depth},{x:14,y:depth}],color,depth===7,false,2.6);
      text(label,w-69*unit,px({x:0,y:depth}).y-10*unit,color,12);
    }
    if(opt.grid)for(const cell of getZoneCells(play.zoneGridMode)){
      const a=px({x:cell.minX,y:cell.maxY}),b=px({x:cell.maxX,y:cell.minY});
      ctx.strokeStyle='#305e99aa';ctx.lineWidth=1.5*unit;ctx.strokeRect(a.x,a.y,b.x-a.x,b.y-a.y);
      text(cell.shortLabel,a.x+24*unit,a.y+15*unit,'#365480');
    }
    for(const [label,p] of Object.entries(targets)){
      const q=px(p);ctx.fillStyle='#c4531b';ctx.beginPath();ctx.arc(q.x,q.y,13*unit,0,Math.PI*2);ctx.fill();text(label,q.x,q.y,'white');
    }
    const qb=px({x:0,y:-5});text('QB',qb.x,qb.y,'#923d1e',17);
  }
  for(const p of play.defenders){
    const [x,y]=turf?.starts[p.slot]??[p.initialOffset.x,p.initialOffset.y];
    const start={x,y},color=colors[p.slot];
    const area=p.zoneArea;
    const cell=findZoneCell(play.zoneGridMode,p.targetZoneId);
    const zone=turf?.assignments[p.slot].zone;
    if(p.role==='ZONE_COVERAGE'||p.role==='ROBBER_SPY'&&area){
      const bounds=zone?[...zone.a,...zone.b]:area?[area.center.x-area.rx,area.center.y-area.ry,area.center.x+area.rx,area.center.y+area.ry]:
        cell?[cell.minX,cell.minY,cell.maxX,cell.maxY]:null;
      if(bounds){
        const a=px({x:bounds[0],y:bounds[3]}),b=px({x:bounds[2],y:bounds[1]});
        ctx.beginPath();
        if(area)ctx.ellipse((a.x+b.x)/2,(a.y+b.y)/2,(b.x-a.x)/2,(b.y-a.y)/2,0,0,2*Math.PI);
        else ctx.rect(a.x,a.y,b.x-a.x,b.y-a.y);
        ctx.fillStyle=color+(turf?'aa':'32');ctx.fill();ctx.lineWidth=3*unit;ctx.strokeStyle=color;ctx.stroke();
        line([start,{x:(bounds[0]+bounds[2])/2,y:(bounds[1]+bounds[3])/2}],color,true);
      }
    }else if(p.role==='MAN_COVERAGE'){
      const target=p.manTargetSlot&&p.manTargetSlot!=='AUTO_NEAREST'?targets[p.manTargetSlot]:
        Object.values(targets).reduce((a,b)=>Math.hypot(a.x-x,a.y-y)<Math.hypot(b.x-x,b.y-y)?a:b);
      line([start,target],turf?'#f4faff':color,true,false,4);
    }else{
      const rush=p.role==='RUSHER';
      const pts=p.route?.sampledPoints??[];
      line([start,...pts,...(rush?[opt.qb??{x:0,y:-5}]:pts.length?[]:[{x:-3,y:4},{x:3,y:4}])],rush?'#ed341d':color,false,true,5);
    }
  }
  if(!turf)for(const p of play.defenders){
    const q=px(p.initialOffset),selected=p.slot===opt.selected;
    ctx.beginPath();ctx.arc(q.x,q.y,17*unit,0,Math.PI*2);ctx.fillStyle=colors[p.slot];ctx.fill();
    ctx.lineWidth=(selected?5:2)*unit;ctx.strokeStyle=selected?'#ff9d19':'#10253b';ctx.stroke();
    text(p.slot,q.x,q.y,'#fff',14);
  }
  if(opt.stroke)line(opt.stroke,'#e85519',false,true,4);
  ctx.restore();
}
