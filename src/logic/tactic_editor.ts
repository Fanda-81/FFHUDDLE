/**
 * In: existing Tactic/PlaybookPort DTOs; all draft routes/formation points are WORLD X/Z coordinates.
 * Out: copy-isolated draft/save/load; invalid edits throw BEFORE changing state. No persistence or rendering.
 * Example: const e=new TacticEditor(tactic); e.insertNode('p1',0,{x:1,z:2}); e.save(e.snapshot());
 * fromOffensePlay reuses core buildRouteWaypoints, including existing yard scale and mirrored direction.
 * Named RouteId cannot represent arbitrary edited polylines: host consumes snapshot.routes directly.
 */
import type { Tactic, PlaybookPort, Vec2 } from '../contracts';
import { buildRouteWaypoints, FIELD_YARD, OFFENSE_SLOTS, type OffensePlaySpec, type OffenseSlot } from '../core/playbook';
import { finite } from './types';
export interface TacticBounds { minX:number;maxX:number;minZ:number;maxZ:number }
export interface EditableTactic extends Tactic { formation?:Record<string,Vec2> }
export const DEFAULT_TACTIC_BOUNDS:Readonly<TacticBounds> = Object.freeze({minX:-13.35,maxX:13.35,minZ:-29.75,maxZ:29.75});
function copy(tactic:EditableTactic):EditableTactic {
  return {...tactic,routes:tactic.routes.map(route=>({...route,waypoints:route.waypoints.map(point=>({...point}))})),
    ...(tactic.formation ? {formation:Object.fromEntries(Object.entries(tactic.formation).map(([id,p])=>[id,{...p}]))} : {})};
}
function validBounds(bounds:TacticBounds):void {
  finite(bounds.minX,bounds.maxX,bounds.minZ,bounds.maxZ);
  if (bounds.minX >= bounds.maxX || bounds.minZ >= bounds.maxZ) throw new RangeError('Invalid bounds');
}
export function clampTacticPoint(point:Vec2,bounds:TacticBounds=DEFAULT_TACTIC_BOUNDS):Vec2 {
  validBounds(bounds); finite(point.x,point.z);
  return {x:Math.max(bounds.minX,Math.min(bounds.maxX,point.x)),z:Math.max(bounds.minZ,Math.min(bounds.maxZ,point.z))};
}
export function validateTactic(tactic:EditableTactic,bounds:TacticBounds=DEFAULT_TACTIC_BOUNDS):void {
  validBounds(bounds);
  if (!tactic.id?.trim() || !tactic.name?.trim() || !['offense','defense'].includes(tactic.side)) throw new Error('Invalid tactic metadata');
  const checkPoint=(p:Vec2)=> {
    finite(p.x,p.z);
    if (p.x < bounds.minX || p.x > bounds.maxX || p.z < bounds.minZ || p.z > bounds.maxZ) throw new RangeError('Point outside field');
  };
  const ids=new Set<string>();
  for (const route of tactic.routes) {
    if (!route.playerId || ids.has(route.playerId) || route.waypoints.length > 256) throw new Error('Invalid/duplicate route');
    ids.add(route.playerId);
    route.waypoints.forEach((p,i)=>{
      checkPoint(p);
      if (i > 0 && Math.hypot(p.x-route.waypoints[i-1].x,p.z-route.waypoints[i-1].z) < 0.001) throw new Error('Adjacent route points overlap');
    });
  }
  if (tactic.formation) {
    for (const [id,p] of Object.entries(tactic.formation)) { if (!id) throw new Error('Missing formation player'); checkPoint(p); }
    for (const id of ids) if (!Object.hasOwn(tactic.formation,id)) throw new Error('Route player missing from formation');
  }
}
export class TacticEditor implements PlaybookPort {
  private draft:EditableTactic;
  private readonly bounds:TacticBounds;
  private readonly saved=new Map<string,EditableTactic>();
  constructor(initial:EditableTactic,bounds:TacticBounds=DEFAULT_TACTIC_BOUNDS) {
    this.bounds={...bounds}; validateTactic(initial,this.bounds); this.draft=copy(initial);
  }
  snapshot():EditableTactic { return copy(this.draft); }
  private edit(change:(draft:EditableTactic)=>void):void {
    const next=this.snapshot(); change(next); validateTactic(next,this.bounds); this.draft=next;
  }
  private route(draft:EditableTactic,playerId:string) {
    const route=draft.routes.find(route=>route.playerId===playerId);
    if (!route) throw new Error('Unknown route player'); return route;
  }
  private index(index:number,length:number,inserting=false):void {
    if (!Number.isInteger(index) || index < 0 || index >= length+(inserting?1:0)) throw new RangeError('Invalid node index');
  }
  addRoute(playerId:string):void { this.edit(draft=>{draft.routes.push({playerId,waypoints:[]});}); }
  insertNode(playerId:string,index:number,point:Vec2):void {
    this.edit(draft=>{const r=this.route(draft,playerId);this.index(index,r.waypoints.length,true);r.waypoints.splice(index,0,{...point});});
  }
  moveNode(playerId:string,index:number,point:Vec2):void {
    this.edit(draft=>{const r=this.route(draft,playerId);this.index(index,r.waypoints.length);r.waypoints[index]={...point};});
  }
  removeNode(playerId:string,index:number):void {
    this.edit(draft=>{const r=this.route(draft,playerId);this.index(index,r.waypoints.length);r.waypoints.splice(index,1);});
  }
  setFormation(playerId:string,point:Vec2):void {
    if (!playerId) throw new Error('Missing player');
    this.edit(draft=>{draft.formation ??= {};draft.formation[playerId]={...point};});
  }
  save(tactic:EditableTactic):void { validateTactic(tactic,this.bounds);this.saved.set(tactic.id,copy(tactic)); }
  load(id:string):EditableTactic {
    const tactic=this.saved.get(id);if (!tactic) throw new Error('Unknown saved tactic');
    this.draft=copy(tactic);return this.snapshot();
  }
  list(side:Tactic['side']):readonly EditableTactic[] { return [...this.saved.values()].filter(t=>t.side===side).map(copy); }
  delete(id:string):boolean { return this.saved.delete(id); }
}
export function fromOffensePlay(play:OffensePlaySpec,playerIds:Record<OffenseSlot,string>,los:number,direction:1|-1,bounds:TacticBounds=DEFAULT_TACTIC_BOUNDS):EditableTactic {
  finite(los);
  if (new Set(Object.values(playerIds)).size !== 5 || OFFENSE_SLOTS.some(slot=>!playerIds[slot])) throw new Error('Require five distinct slot IDs');
  const formation:Record<string,Vec2>={};
  for (const slot of OFFENSE_SLOTS) {
    const spot=play.formation[slot], dz=slot==='QB' ? -2.6 : Math.min(spot.dz,-0.25)*FIELD_YARD;
    formation[playerIds[slot]]=clampTacticPoint({x:spot.x*(direction<0?1:-1),z:los+direction*dz},bounds);
  }
  const result:EditableTactic={
    id:play.id,name:play.name,side:'offense',formation,
    routes:(['C','X','Y','Z'] as const).map(slot=>({
      playerId:playerIds[slot],
      waypoints:buildRouteWaypoints(play.routes[slot],formation[playerIds[slot]],direction,Math.max(Math.abs(bounds.minZ),Math.abs(bounds.maxZ))-0.5,direction<0?-1:1).map(point=>clampTacticPoint(point,bounds)),
    })),
  };
  // Edge-clamped consecutive nodes are collapsed without changing the core preset.
  for (const route of result.routes) route.waypoints=route.waypoints.filter((p,i,points)=>!i || Math.hypot(p.x-points[i-1].x,p.z-points[i-1].z)>=0.001);
  validateTactic(result,bounds);return result;
}
