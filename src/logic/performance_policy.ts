/**
 * In: host-collected device hints (no browser APIs here). Out: deterministic tier + rendering policy DTO.
 * Example: choosePerformancePolicy({mobile:true,memoryGB:4,logicalCores:4,pointerCoarse:true}).
 * Heuristic only, not measured FPS. Unknown mobile hardware defaults low; no automatic oscillation.
 * Player/field precision, animation rate, UI resolution and 60Hz rules are invariant across tiers.
 */
import { finite } from './types';
export interface DeviceHints { mobile?:boolean;userAgent?:string;platform?:string;maxTouchPoints?:number;pointerCoarse?:boolean;memoryGB?:number;logicalCores?:number }
export type PerformanceTier='mobile-low'|'mobile-mid'|'desktop';
export interface PerformancePolicy {
  tier:PerformanceTier;
  simulationHz:60;
  preserve:{playerGeometry:'highest';playerTextures:'highest';fieldGeometry:'highest';fieldTextures:'highest';playerAnimationRate:'full';uiResolution:'native'};
  surroundings:{decorations:boolean;crowd:boolean;particles:boolean;textureMaxSize:512|1024|4096;shadowMapSize:0|512|2048;castShadows:boolean};
  reason:string;
}
export function detectMobile(hints:DeviceHints):boolean {
  if (hints.mobile !== undefined) return hints.mobile;
  const ua=hints.userAgent ?? '';
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) ||
    ((hints.platform==='MacIntel' || /Macintosh/i.test(ua)) && (hints.maxTouchPoints ?? 0)>1) ||
    (hints.pointerCoarse===true && (hints.maxTouchPoints ?? 0)>0);
}
export function choosePerformancePolicy(hints:DeviceHints,override?:PerformanceTier):PerformancePolicy {
  for (const value of [hints.memoryGB,hints.logicalCores,hints.maxTouchPoints]) {
    if (value !== undefined) { finite(value);if (value < 0) throw new RangeError('Invalid device hint'); }
  }
  if (override !== undefined && !['mobile-low','mobile-mid','desktop'].includes(override)) throw new Error('Invalid tier override');
  const mobile=detectMobile(hints);
  const low=hints.memoryGB===undefined || hints.logicalCores===undefined || hints.memoryGB<=4 || hints.logicalCores<=4;
  const tier=override ?? (mobile ? low?'mobile-low':'mobile-mid' : 'desktop');
  const surroundings:PerformancePolicy['surroundings']=tier==='mobile-low'
    ? {decorations:false,crowd:false,particles:false,textureMaxSize:512,shadowMapSize:0,castShadows:false}
    : tier==='mobile-mid'
      ? {decorations:false,crowd:false,particles:true,textureMaxSize:1024,shadowMapSize:512,castShadows:true}
      : {decorations:true,crowd:true,particles:true,textureMaxSize:4096,shadowMapSize:2048,castShadows:true};
  return {tier,simulationHz:60,preserve:{playerGeometry:'highest',playerTextures:'highest',fieldGeometry:'highest',fieldTextures:'highest',playerAnimationRate:'full',uiResolution:'native'},
    surroundings,reason:override?'explicit override':!mobile?'desktop hints':low?'mobile conservative budget':'mobile higher budget'};
}
