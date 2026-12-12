import type {DefenseSlot, OffenseSlot} from '../core/playbook';
import {findZoneCell, mirrorRoute, mirrorZoneId, type CustomPlayerRoute, type RoutePoint2D as Point, type ZoneGridMode} from './customPlayTypes';

export const ROLES = {RUSHER:'冲传', MAN_COVERAGE:'盯人', ZONE_COVERAGE:'区域', ROBBER_SPY:'游走'} as const;
export const RUSH_WARNING = 'IFAF 规则：冲传手开球前必须在 7 码线后';
export const RUSH_LIMIT = '一套战术最多指定 2 名冲传手';
export const DEF_SLOTS = ['LB','CB1','CB2','SS','FS'] as const;
export type Mark = Exclude<OffenseSlot,'QB'>|'AUTO_NEAREST';
export interface DefenderConfig {
  slot: DefenseSlot;
  initialOffset: Point;
  role: keyof typeof ROLES;
  delayedRushSec?: number;
  manTargetSlot?: Mark;
  cushion?: 'PRESS'|'STANDARD'|'OFF';
  targetZoneId?: string;
  zoneArea?: {center: Point; rx:number; ry:number};
  route?: CustomPlayerRoute;
}
export interface CustomDefensivePlay {
  id:string;
  name:string;
  createdAt:number;
  autoCompressInRedZone:boolean;
  zoneGridMode:ZoneGridMode;
  defenders:DefenderConfig[];
}
export function newDefense():CustomDefensivePlay {
  return {id:'df-'+Date.now().toString(36),name:'海岸封锁',createdAt:Date.now(),autoCompressInRedZone:true,
    zoneGridMode:'9-zone',defenders:[
      {slot:'LB',role:'RUSHER',initialOffset:{x:0,y:7}},
      {slot:'CB1',role:'MAN_COVERAGE',manTargetSlot:'X',cushion:'PRESS',initialOffset:{x:-9,y:3}},
      {slot:'CB2',role:'MAN_COVERAGE',manTargetSlot:'Z',cushion:'PRESS',initialOffset:{x:9,y:3}},
      {slot:'SS',role:'ROBBER_SPY',initialOffset:{x:3,y:5}},
      {slot:'FS',role:'ZONE_COVERAGE',targetZoneId:'Z9_D_M',initialOffset:{x:0,y:13}},
    ]};
}
export function clampStart(p:Point, rush:boolean):Point {
  return {x:Math.max(-13.6,Math.min(13.6,p.x)),y:Math.max(rush?7:.6,Math.min(21.5,p.y))};
}
export function normalizeDefense(play:CustomDefensivePlay):CustomDefensivePlay {
  if(!/^df-[a-z0-9-]+$/i.test(play.id)||!['6-zone','9-zone'].includes(play.zoneGridMode)||
      play.defenders.length!==5||!DEF_SLOTS.every(s=>play.defenders.some(p=>p.slot===s))) throw Error('需要完整的 5 个防守槽位');
  if(play.defenders.filter(p=>p.role==='RUSHER').length>2) throw Error(RUSH_LIMIT);
  const valid=(p:Point)=>Number.isFinite(p.x)&&Number.isFinite(p.y);
  return {...play,name:play.name.trim().slice(0,20)||'手绘防守',autoCompressInRedZone:play.autoCompressInRedZone!==false,
    defenders:play.defenders.map(p=>{
      const zone=p.zoneArea;
      if(!Object.hasOwn(ROLES,p.role)||!valid(p.initialOffset)||!Number.isFinite(p.delayedRushSec??0)||
        (p.route&&(!p.route.sampledPoints.every(valid)||!p.route.segments.every(s=>s.points.every(valid))))||
        (zone&&(!valid(zone.center)||!(zone.rx>0&&zone.rx<=28&&zone.ry>0&&zone.ry<=30))))throw Error('无效的站位或路线');
      if(p.role==='ZONE_COVERAGE'&&!zone&&!findZoneCell(play.zoneGridMode,p.targetZoneId))throw Error(p.slot+' 还未选择防区');
      return {...p,initialOffset:clampStart(p.initialOffset,p.role==='RUSHER'),delayedRushSec:Math.max(0,Math.min(6,p.delayedRushSec??0))};
    })};
}
export function mirrorDefense(play:CustomDefensivePlay):CustomDefensivePlay {
  const flip=(p:Point)=>({x:-p.x,y:p.y});
  return {...play,defenders:play.defenders.map(p=>({...p,initialOffset:flip(p.initialOffset),
    manTargetSlot:p.manTargetSlot==='X'?'Z':p.manTargetSlot==='Z'?'X':p.manTargetSlot,
    targetZoneId:mirrorZoneId(p.targetZoneId),
    zoneArea:p.zoneArea&&{...p.zoneArea,center:flip(p.zoneArea.center)},route:p.route&&mirrorRoute(p.route)}))};
}
