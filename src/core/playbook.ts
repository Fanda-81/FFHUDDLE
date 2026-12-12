import {RED_ZONE,redZoneChoices} from '../defense/RedZoneDefenseAI';
import type {CustomDefensivePlay} from '../playbook/customDefenseTypes';
import type { Vec2 } from '../contracts';

export type RouteId = string | 'go' | 'slant' | 'out' | 'in' | 'curl' | 'post' | 'corner' | 'drag' | 'short_out';
export type OffenseSlot = 'QB' | 'C' | 'X' | 'Y' | 'Z';
export type DefenseSlot = 'CB1' | 'CB2' | 'LB' | 'SS' | 'FS';

export const OFFENSE_SLOTS: readonly OffenseSlot[] = ['QB', 'C', 'X', 'Y', 'Z'];
export const DEFENSE_SLOTS: readonly DefenseSlot[] = ['CB1', 'CB2', 'LB', 'SS', 'FS'];
export const FIELD_YARD = 0.85;
export const BLITZ_DEPTH_YARDS = 7.35; // 7-yard rush line (scaled by FIELD_YARD)
export const RED_ZONE_THRESHOLD_YARDS = 10;
export const RED_ZONE_GOAL_LINE_YARDS = 5;
export const RED_ZONE_ENDZONE_BACK_MARGIN_YARDS = RED_ZONE.margin / FIELD_YARD;

/** True whenever the offense line of scrimmage is within <= 10 yards of the defending goal line. */
export function isRedZone(losYardsToGoal: number): boolean {
  return Number.isFinite(losYardsToGoal) && losYardsToGoal > 0 && losYardsToGoal <= RED_ZONE_THRESHOLD_YARDS;
}

/**
 * Maximum legal defensive depth (yards ahead of LOS) in the Red Zone:
 * strictly clamped to [goalLine .. endzoneBack - 0.8 m] so defenders never backpedal out of the endzone.
 */
export function redZoneMaxDepthYards(losYardsToGoal: number, endzoneDepthYards = 10): number {
  const usableEndzone = Math.max(2.0, endzoneDepthYards - RED_ZONE_ENDZONE_BACK_MARGIN_YARDS);
  return Math.max(2.5, losYardsToGoal + usableEndzone);
}

export type FormationType='STANDARD'|'SHOTGUN'|'DEEP_SNAP'|'DOUBLE_QB'|'SPLIT_BACK'|'MOTION'|'BUNCH'|'STACK'|'SPREAD';
export interface OffensePlaySpec {
  formationType?:FormationType;
  snapDepth?:number;
  snapTarget?:'QB'|'Y';
  motionSlot?:'Y'|'Z';
  option?:'rpo'|'double'|'switch'|'return';
  transfers?:readonly {from:OffenseSlot;to:OffenseSlot;kind:'handoff'}[];
  rushLaneAvoidance?:boolean;
  redZoneCompatible?:boolean;
  readOrder?: readonly OffenseSlot[];
  canonicalId?: string;
  id: string;
  name: string;
  hint: string;
  kind: 'pass' | 'run';
  runStyle?: 'inside_draw' | 'outside_sweep';
  rbSlot?: OffenseSlot;
  formation: Record<OffenseSlot, { x: number; dz: number }>;
  routes: Record<'C' | 'X' | 'Y' | 'Z', RouteId>;
  mirrored?: boolean;
}

export interface DefenseZone {
  shape: 'rect' | 'ellipse';
  a: [number, number]; // [lateral x, depth yards from LOS]
  b: [number, number];
}

export interface DefenseAssignment {
  mode: 'zone' | 'man';
  target: OffenseSlot;
  deep?: boolean;
  press?: boolean;
  leverage?:'inside'|'outside';
  cushion?:number;
  localGroup?:'wide'|'inside';
  match?:boolean;
  zone?: DefenseZone;
}

export interface DefensePlan {
  custom?: CustomDefensivePlay;
  id: string;
  name: string;
  subtitle?: string;
  deepShell: boolean;
  isRedZonePlay?: boolean;
  forbidInRedZone?: boolean;
  starts: Record<DefenseSlot, [number, number]>; // [lateral x, depth yards from LOS]
  assignments: Record<DefenseSlot, DefenseAssignment>;
  blitzers: DefenseSlot[];
  mirrored?: boolean;
}

export interface RouteCut {
  index: number;
  angle: number; // signed radians (+ left, - right)
  distance: number;
  position: Vec2;
}

/** Ported verbatim from FF scripts/ai/route_library.gd */
export const ROUTE_OFFSETS: Record<RouteId, readonly [number, number][]> = {
  go: [
    [0.0, 9.0],
    [0.0, 18.0],
    [0.0, 27.0],
  ],
  slant: [
    [0.0, 4.5],
    [1.6, 8.0],
    [3.4, 11.5],
  ],
  out: [
    [0.0, 6.0],
    [0.4, 10.0],
    [4.5, 10.5],
  ],
  in: [
    [0.0, 7.0],
    [-0.3, 11.0],
    [-5.0, 12.0],
  ],
  curl: [
    [0.0, 8.0],
    [0.0, 12.0],
    [0.0, 7.5],
  ],
  post: [
    [0.0, 9.0],
    [0.3, 14.0],
    [-6.5, 21.0],
  ],
  corner: [
    [0.0, 9.0],
    [-0.6, 14.0],
    [5.5, 20.0],
  ],
  drag: [
    [0.0, 3.0],
    [-4.0, 4.0],
    [-12.0, 5.0],
  ],
  short_out: [
    [0.0, 2.0],
    [1.6, 4.0],
    [3.6, 5.0],
  ],
};

/** Ported from FF scripts/playbook.gd (6 official offense plays including RB handoff runs) */
export const LEGACY_OFFENSE_PLAYS: readonly OffensePlaySpec[] = [
  {
    id: 'mesh',
    name: '网式',
    hint: '纵深 + 斜插 + 外切',
    kind: 'pass',
    formation: {
      QB: { x: 0.0, dz: -2.6 },
      C: { x: 0.0, dz: -0.35 },
      X: { x: -9.8, dz: -0.4 },
      Y: { x: 5.8, dz: -0.4 },
      Z: { x: 10.2, dz: -0.8 },
    },
    routes: { X: 'go', Y: 'post', Z: 'out', C: 'short_out' },
  },
  {
    id: 'verticals',
    name: '全线冲刺',
    hint: '三路纵深拉扯深区',
    kind: 'pass',
    formation: {
      QB: { x: 0.0, dz: -2.6 },
      C: { x: 0.0, dz: -0.35 },
      X: { x: -11.0, dz: -0.4 },
      Y: { x: -1.8, dz: -0.5 },
      Z: { x: 10.4, dz: -0.4 },
    },
    routes: { X: 'go', Y: 'go', Z: 'go', C: 'short_out' },
  },
  {
    id: 'slants',
    name: '斜插快传',
    hint: '快速内切，克制冲传',
    kind: 'pass',
    formation: {
      QB: { x: 0.0, dz: -2.6 },
      C: { x: 0.0, dz: -0.35 },
      X: { x: -7.2, dz: -0.4 },
      Y: { x: 2.6, dz: -0.4 },
      Z: { x: 9.2, dz: -0.6 },
    },
    routes: { X: 'slant', Y: 'slant', Z: 'in', C: 'short_out' },
  },
  {
    id: 'curl',
    name: '回身接球',
    hint: '深入压迫后急停回身',
    kind: 'pass',
    formation: {
      QB: { x: 0.0, dz: -2.6 },
      C: { x: 0.0, dz: -0.35 },
      X: { x: -9.2, dz: -0.4 },
      Y: { x: 5.6, dz: -0.4 },
      Z: { x: 11.0, dz: -0.6 },
    },
    routes: { X: 'curl', Y: 'curl', Z: 'curl', C: 'in' },
  },
  {
    id: 'smash',
    name: '边角双层',
    hint: '角球深攻 + 回身牵制',
    kind: 'pass',
    formation: {
      QB: { x: 0.0, dz: -2.6 },
      C: { x: 0.0, dz: -0.35 },
      X: { x: -10.4, dz: -0.4 },
      Y: { x: -5.2, dz: -0.6 },
      Z: { x: 9.8, dz: -0.4 },
    },
    routes: { X: 'curl', Y: 'corner', Z: 'post', C: 'short_out' },
  },
  {
    id: 'flood',
    name: '右翼洪水',
    hint: '三层梯度打穿区域防线',
    kind: 'pass',
    formation: {
      QB: { x: 0.0, dz: -2.6 },
      C: { x: 0.0, dz: -0.35 },
      X: { x: -9.6, dz: -0.4 },
      Y: { x: 4.8, dz: -0.5 },
      Z: { x: 10.4, dz: -0.4 },
    },
    routes: { X: 'in', Y: 'out', Z: 'corner', C: 'short_out' },
  },
  {
    id: 'drag_cross',
    name: '浅层交叉',
    hint: '横向穿插撕裂盯人防线',
    kind: 'pass',
    formation: {
      QB: { x: 0.0, dz: -2.6 },
      C: { x: 0.0, dz: -0.35 },
      X: { x: -9.8, dz: -0.4 },
      Y: { x: 4.6, dz: -0.5 },
      Z: { x: 9.8, dz: -0.4 },
    },
    routes: { X: 'post', Y: 'drag', Z: 'drag', C: 'curl' },
  },
  {
    id: 'inside_run',
    name: '中路跑球',
    hint: '双外接拉宽清道 · RB 爆发切中路',
    kind: 'run',
    runStyle: 'inside_draw',
    rbSlot: 'Y',
    formation: {
      QB: { x: 0.0, dz: -2.6 },
      C: { x: 0.0, dz: -0.35 },
      X: { x: -10.2, dz: -0.4 },
      Y: { x: 1.0, dz: -4.2 },
      Z: { x: 10.0, dz: -0.4 },
    },
    routes: { X: 'decoy_out_deep', Y: 'short_out', Z: 'decoy_out_deep', C: 'out6' },
  },
  {
    id: 'outside_run',
    name: '外侧跑球',
    hint: '全员弱侧拉扯 · RB 高速行进绕边',
    kind: 'run',
    runStyle: 'outside_sweep',
    rbSlot: 'Y',
    formation: {
      QB: { x: 0.0, dz: -2.6 },
      C: { x: 0.0, dz: -0.35 },
      X: { x: -10.2, dz: -0.4 },
      Y: { x: -2.8, dz: -3.2 },
      Z: { x: 10.0, dz: -0.4 },
    },
    routes: { X: 'decoy_weak_flood', Y: 'sweep', Z: 'decoy_weak_flood', C: 'decoy_post_clear' },
  },
];

function buildDeepDefense(index: 0 | 1 | 2): DefensePlan {
  const ids = ['cover2', 'cover3', 'four_deep'] as const;
  const names = ['深区 · 双安全卫 Cover 2', '深区 · 三深区 Cover 3', '防长传 · 四深区伞形'] as const;
  const deepSlots: readonly DefenseSlot[] =
    index === 0 ? ['SS', 'FS'] : index === 1 ? ['CB1', 'FS', 'CB2'] : ['CB1', 'SS', 'FS', 'CB2'];
  const lanes = [-9.0, 9.0, 0.0, -5.5, 5.5];
  const starts = {} as Record<DefenseSlot, [number, number]>;
  const assignments = {} as Record<DefenseSlot, DefenseAssignment>;

  for (let i = 0; i < DEFENSE_SLOTS.length; i++) {
    const slot = DEFENSE_SLOTS[i];
    const deep = deepSlots.includes(slot);
    let x = lanes[i];
    let depth = 7.0;
    let a: [number, number] = [Math.max(-13, x - 5.0), 2.0];
    let b: [number, number] = [Math.min(13, x + 5.0), 14.0];
    if (deep) {
      const n = deepSlots.indexOf(slot);
      const width = 26.0 / deepSlots.length;
      x = -13.0 + width * (n + 0.5);
      depth = index < 2 ? 15.0 : 19.0;
      a = [-13.0 + width * n, index < 2 ? 10.0 : 14.0];
      b = [-13.0 + width * (n + 1), index < 2 ? 38.0 : 44.0];
    }
    starts[slot] = [x, depth];
    assignments[slot] = { mode: 'zone', target: 'X', deep, zone: { shape: 'rect', a, b } };
  }
  return { id: ids[index], name: names[index], deepShell: true, starts, assignments, blitzers: [] };
}

/** Ported from FF scripts/tactical_play_data.gd (3 deep shells + zone + man + blitz) */
export const LEGACY_DEFENSE_PLANS: readonly DefensePlan[] = [
  buildDeepDefense(0),
  buildDeepDefense(1),
  buildDeepDefense(2),
  {
    id: 'zone5',
    name: '区域 · 五区交错',
    deepShell: false,
    starts: { CB1: [-9.0, 6.5], CB2: [9.0, 6.5], LB: [0.0, 7.5], SS: [-5.0, 13.0], FS: [5.0, 13.0] },
    assignments: {
      CB1: { mode: 'zone', target: 'X', zone: { shape: 'rect', a: [-12.8, 2.0], b: [-4.5, 13.5] } },
      CB2: { mode: 'zone', target: 'Z', zone: { shape: 'rect', a: [4.5, 2.0], b: [12.8, 13.5] } },
      LB: { mode: 'zone', target: 'C', zone: { shape: 'rect', a: [-5.5, 2.0], b: [5.5, 13.0] } },
      SS: { mode: 'zone', target: 'Y', deep: true, zone: { shape: 'rect', a: [-13.0, 10.0], b: [0.5, 34.0] } },
      FS: { mode: 'zone', target: 'QB', deep: true, zone: { shape: 'rect', a: [-0.5, 10.0], b: [13.0, 34.0] } },
    },
    blitzers: [],
  },
  {
    id: 'man',
    name: '盯人 · 贴防对位',
    deepShell: false,
    starts: { CB1: [-9.0, 5.2], CB2: [9.0, 5.2], LB: [0.0, 6.5], SS: [-4.5, 6.5], FS: [4.5, 11.5] },
    assignments: {
      CB1: { mode: 'man', target: 'X', press: true },
      CB2: { mode: 'man', target: 'Z', press: true },
      LB: { mode: 'man', target: 'C' },
      SS: { mode: 'man', target: 'Y' },
      FS: { mode: 'zone', target: 'Y', deep: true, zone: { shape: 'rect', a: [-13.0, 10.0], b: [13.0, 38.0] } },
    },
    blitzers: [],
  },
  {
    id: 'blitz',
    name: '冲传 · 中路突袭',
    deepShell: false,
    starts: { CB1: [-9.4, 5.5], CB2: [9.4, 5.5], LB: [0.0, 8.0], SS: [-5.0, 10.5], FS: [5.0, 12.5] },
    assignments: {
      CB1: { mode: 'man', target: 'X', press: true },
      CB2: { mode: 'man', target: 'Z', press: true },
      LB: { mode: 'man', target: 'QB' },
      SS: { mode: 'man', target: 'Y' },
      FS: { mode: 'zone', target: 'C', deep: true, zone: { shape: 'rect', a: [-13.0, 10.0], b: [13.0, 38.0] } },
    },
    blitzers: ['LB'],
  },
  {
    id: 'tampa2',
    name: '截断 · 坦帕二区',
    deepShell: false,
    starts: { CB1: [-9.2, 6.0], CB2: [9.2, 6.0], LB: [0.0, 9.2], SS: [-6.0, 14.5], FS: [6.0, 14.5] },
    assignments: {
      CB1: { mode: 'zone', target: 'X', zone: { shape: 'rect', a: [-13.0, 1.5], b: [-5.0, 12.0] } },
      CB2: { mode: 'zone', target: 'Z', zone: { shape: 'rect', a: [5.0, 1.5], b: [13.0, 12.0] } },
      LB: { mode: 'zone', target: 'Y', deep: true, zone: { shape: 'rect', a: [-5.2, 7.0], b: [5.2, 24.0] } },
      SS: { mode: 'zone', target: 'X', deep: true, zone: { shape: 'rect', a: [-13.0, 11.0], b: [0.0, 36.0] } },
      FS: { mode: 'zone', target: 'Z', deep: true, zone: { shape: 'rect', a: [0.0, 11.0], b: [13.0, 36.0] } },
    },
    blitzers: [],
  },
  {
    id: 'robber',
    name: '游击 · 强卫伏击',
    deepShell: false,
    starts: { CB1: [-9.2, 5.2], CB2: [9.2, 5.2], LB: [0.0, 6.5], SS: [-2.5, 9.5], FS: [0.0, 16.0] },
    assignments: {
      CB1: { mode: 'man', target: 'X', press: true },
      CB2: { mode: 'man', target: 'Z', press: true },
      LB: { mode: 'man', target: 'C' },
      SS: { mode: 'zone', target: 'Y', zone: { shape: 'ellipse', a: [-6.5, 4.0], b: [6.5, 14.0] } },
      FS: { mode: 'zone', target: 'Y', deep: true, zone: { shape: 'rect', a: [-13.0, 12.0], b: [13.0, 40.0] } },
    },
    blitzers: [],
  },
  {
    id: 'edge_blitz',
    name: '双突 · 边路施压',
    deepShell: false,
    starts: { CB1: [-9.6, 5.5], CB2: [9.6, 5.5], LB: [-3.8, 7.6], SS: [3.8, 7.6], FS: [0.0, 14.5] },
    assignments: {
      CB1: { mode: 'man', target: 'X', press: true },
      CB2: { mode: 'man', target: 'Z', press: true },
      LB: { mode: 'man', target: 'QB' },
      SS: { mode: 'man', target: 'Y' },
      FS: { mode: 'zone', target: 'C', deep: true, zone: { shape: 'rect', a: [-13.0, 10.0], b: [13.0, 38.0] } },
    },
    blitzers: ['LB', 'SS'],
  },
];

// V2 route library: depths are yards from the receiver release point, authored once for UI and AI.
Object.assign(ROUTE_OFFSETS,{
 slant3:[[0,1.5],[2.5,3]],out3:[[0,3],[3,3]],out10:[[0,10],[4,10]],cross3:[[0,3],[8,3]],cross5:[[0,5],[-8,5]],dig12:[[0,12],[-6,12]],corner8:[[0,5],[4,8]],hitch5:[[0,5],[0,4.5]],post12:[[0,7],[-4,12]],flat2:[[2,1],[4,2]],seam_l:[[-1,8],[-1,20]],seam_r:[[1,8],[1,20]],slant5:[[0,2],[3,5]],curl8:[[0,8],[0,6.5]],out6:[[0,6],[4,6]],sit3:[[0,1.5],[0,3]],pivot:[[0,2],[-2,3],[2,3]],short_corner:[[0,3],[3,5]],clear:[[0,8],[0,16]],sweep:[[3,-2],[7,2]],decoy_out_deep:[[2.4,4],[5.2,11],[6.2,19]],decoy_weak_flood:[[-3.2,3],[-7.2,9],[-9.4,16]],decoy_post_clear:[[-1.8,6],[-4.8,13],[-5.8,21]]
});
const formation=LEGACY_OFFENSE_PLAYS[0].formation;
function tactical(id:string,name:string,type:FormationType,routes:OffensePlaySpec['routes'],readOrder:OffenseSlot[],option?:OffensePlaySpec['option'],hintOverride?:string):OffensePlaySpec{
 const run=['O10','O11'].includes(id),depth=type==='DEEP_SNAP'?8:type==='SHOTGUN'?5:3;
 const runStyle:OffensePlaySpec['runStyle']=id==='O10'?'outside_sweep':id==='O11'?'inside_draw':undefined;
 const align=Object.fromEntries(Object.entries(formation).map(([k,v])=>[k,{...v}])) as OffensePlaySpec['formation'];align.QB.dz=-depth;
 if(id==='O10')align.Y={x:-1.9,dz:-depth-.15};
 else if(id==='O11')align.Y={x:0.85,dz:-depth-.65};
 else if(type==='DOUBLE_QB'||type==='SPLIT_BACK')align.Y={x:2.2,dz:-depth-.5};
 if(type==='DOUBLE_QB')align.QB.dz=-depth-1.5;
 if(type==='BUNCH'){align.X.x=3;align.Y.x=4.5;align.Z.x=6;}
 if(type==='STACK'){align.X={x:-6,dz:-.4};align.Y={x:-6,dz:-1.5};align.Z={x:7,dz:-.4};}
 const transfers:OffensePlaySpec['transfers']=run||option?[{from:'QB',to:'Y',kind:'handoff'},...(option==='return'?[{from:'Y' as const,to:'QB' as const,kind:'handoff' as const}]:[])]:[];
 return {id,canonicalId:id,name,hint:hintOverride??name,kind:run?'run':'pass',runStyle,formationType:type,snapDepth:Math.abs((option==='switch'?align.Y:align.QB).dz),snapTarget:option==='switch'?'Y':'QB',motionSlot:id==='O10'?'Y':undefined,option,transfers,rushLaneAvoidance:true,redZoneCompatible:!run,rbSlot:run||option?'Y':undefined,formation:align,routes,readOrder};
}
export const OFFENSE_PLAYS:readonly OffensePlaySpec[]=[
 tactical('O01','Quick Slants','STANDARD',{X:'slant3',C:'out3',Y:'slant3',Z:'out10'},['Y','X','C','Z']),
 tactical('O02','Mesh','STANDARD',{X:'go',C:'cross3',Y:'cross5',Z:'dig12'},['C','Y','Z','X']),
 tactical('O03','Stick','SHOTGUN',{X:'go',C:'flat2',Y:'sit3',Z:'out3'},['Y','C','Z','X']),
 tactical('O04','Smash','SHOTGUN',{X:'go',C:'out3',Y:'corner8',Z:'hitch5'},['Y','Z','C','X']),
 tactical('O05','Flood','SHOTGUN',{X:'post12',C:'flat2',Y:'out10',Z:'go'},['Y','C','Z','X']),
 tactical('O06','Curl Flat','SHOTGUN',{X:'curl8',C:'flat2',Y:'out6',Z:'go'},['X','C','Y','Z']),
 tactical('O07','Four Verticals','DEEP_SNAP',{X:'go',C:'seam_l',Y:'seam_r',Z:'go'},['X','Z','Y','C']),
 tactical('O08','Dagger','DEEP_SNAP',{X:'slant5',C:'flat2',Y:'seam_r',Z:'dig12'},['Z','X','C','Y']),
 tactical('O09','Deep Cross','DEEP_SNAP',{X:'post12',C:'flat2',Y:'cross5',Z:'dig12'},['Z','Y','X','C']),
 tactical('O10','外侧跑球 · Jet Sweep','MOTION',{X:'decoy_weak_flood',C:'decoy_post_clear',Y:'sweep',Z:'decoy_weak_flood'},['Y'],undefined,'全员弱侧拉扯 · RB高速绕边'),
 tactical('O11','中路跑球 · Inside Draw','STANDARD',{X:'decoy_out_deep',C:'out6',Y:'cross3',Z:'decoy_out_deep'},['Y'],undefined,'两侧拉宽清道 · RB假传切中路'),
 tactical('O12','Run Pass Option','SPLIT_BACK',{X:'slant3',C:'out3',Y:'flat2',Z:'go'},['X','C','Z','Y'],'rpo'),
 tactical('O13','Double QB Option','DOUBLE_QB',{X:'go',C:'out3',Y:'flat2',Z:'post12'},['Z','X','C'],'double'),
 tactical('O14','Double QB Switch','DOUBLE_QB',{X:'slant3',C:'flat2',Y:'sit3',Z:'go'},['QB','X','C','Z'],'switch'),
 tactical('O15','QB Give & Return','DOUBLE_QB',{X:'go',C:'cross3',Y:'flat2',Z:'out6'},['Z','C','X'],'return'),
 tactical('O16','Red Zone Pivot','BUNCH',{X:'slant3',C:'sit3',Y:'pivot',Z:'short_corner'},['Y','X','C','Z']),
 tactical('O17','Red Zone Spacing','SPREAD',{X:'hitch5',C:'sit3',Y:'out3',Z:'short_corner'},['C','Y','X','Z']),
 tactical('O18','Red Zone Switch','STACK',{X:'short_corner',C:'sit3',Y:'slant3',Z:'pivot'},['Y','X','Z','C'])
];

const man=(target:OffenseSlot):DefenseAssignment=>({mode:'man',target});
const zone=(x1:number,x2:number,d1:number,d2:number,deep=false):DefenseAssignment=>({mode:'zone',target:'X',deep,zone:{shape:'rect',a:[x1,d1],b:[x2,d2]}});
const def=(
  id:string,
  name:string,
  a:Record<DefenseSlot,DefenseAssignment>,
  blitzers:DefenseSlot[]=[],
  deepShell=false,
  opts?:{
    isRedZonePlay?:boolean;
    forbidInRedZone?:boolean;
    subtitle?:string;
    startsOverride?:Partial<Record<DefenseSlot,[number,number]>>;
  },
):DefensePlan=>{
  const starts={} as DefensePlan['starts'];
  for(const slot of DEFENSE_SLOTS){
    const custom=opts?.startsOverride?.[slot];
    if(custom){
      starts[slot]=custom;
      continue;
    }
    const z=a[slot].zone;
    if(blitzers.includes(slot)){
      starts[slot]=[slot==='SS'?3.5:slot==='CB1'?-7.5:slot==='CB2'?7.5:0,7.5];
    }else if(z){
      const cx=(z.a[0]+z.b[0])/2;
      const startD=a[slot].deep
        ?(opts?.isRedZonePlay?Math.max(4.8,Math.min(7.5,z.a[1]+1.5)):Math.max(10.5,Math.min(13.5,z.a[1]+1.2)))
        :(opts?.isRedZonePlay?Math.max(1.8,Math.min(3.4,(z.a[1]+z.b[1])*0.45)):Math.max(3.6,Math.min(6.2,(z.a[1]+z.b[1])*0.52)));
      starts[slot]=[cx,startD];
    }else{
      const baseD=opts?.isRedZonePlay?(a[slot].press?2.0:2.6):5;
      starts[slot]=[slot==='CB1'?-9:slot==='CB2'?9:slot==='SS'?4.5:slot==='FS'?-4.5:0,baseD];
    }
  }
  return{
    id,
    name,
    subtitle:opts?.subtitle,
    deepShell,
    isRedZonePlay:opts?.isRedZonePlay,
    forbidInRedZone:opts?.forbidInRedZone??deepShell,
    starts,
    assignments:a,
    blitzers,
  };
};
const middle=()=>zone(-11,11,11,38,true);
const marked=(target:OffenseSlot,cushion=1.8,leverage?:'inside'|'outside',localGroup?:'wide'|'inside',press=false):DefenseAssignment=>({...man(target),cushion,leverage,localGroup,press});
/** 11 authentic 5v5 USA Flag Football / IFAF defensive schemes (8 open-field + 3 dedicated Red Zone schemes) */
export const DEFENSE_PLANS:readonly DefensePlan[]=[
 def('D01','Cover 2 区域冲传',{CB1:zone(-12.5,-2.5,2,9.5),CB2:zone(2.5,12.5,2,9.5),FS:zone(-12.5,0,11,38,true),SS:zone(0,12.5,11,38,true),LB:man('QB')},['LB'],false,{subtitle:'双深区 + 冲传施压'}),
 def('D02','Cover 3 云式防线',{CB1:zone(-12.5,-4.2,10.5,38,true),FS:zone(-4.2,4.2,12,38,true),CB2:zone(4.2,12.5,10.5,38,true),SS:zone(-5.5,5.5,3,9.5),LB:man('QB')},['LB'],true,{forbidInRedZone:true,subtitle:'三深防长传 + 冲传'}),
 def('D03','1-3-1 短区突袭',{CB1:zone(-12.5,-4,1.8,8.5),SS:zone(-4,4,3.5,9.5),CB2:zone(4,12.5,1.8,8.5),FS:middle(),LB:man('QB')},['LB'],false,{subtitle:'三浅卡短传 + 自由深卫'}),
 def('D04','2-3 伞形区域',{CB1:zone(-12.5,-4.2,2,9.5),LB:zone(-4.2,4.2,3.5,10),CB2:zone(4.2,12.5,2,9.5),FS:zone(-12.5,0,12,38,true),SS:zone(0,12.5,12,38,true)},[],true,{forbidInRedZone:true,subtitle:'深区伞形防长传'}),
 def('D05','Cover 3 天空防线',{CB1:zone(-12.5,-4.2,11,38,true),FS:zone(-4.2,4.2,12.5,38,true),CB2:zone(4.2,12.5,11,38,true),LB:zone(-7.2,0,2.5,9.5),SS:zone(0,7.2,2.5,9.5)},[],true,{forbidInRedZone:true,subtitle:'三深两浅稳守'}),
 def('D06','Cover 4 四深防长传',{LB:zone(-6.5,6.5,2.5,9),CB1:zone(-12.5,-6,11,38,true),FS:zone(-6,0,12,38,true),SS:zone(0,6,12,38,true),CB2:zone(6,12.5,11,38,true)},[],true,{forbidInRedZone:true,subtitle:'四深区防长传（红区禁用）'}),
 def('D07','Banjo 换防突袭',{CB1:marked('X',1.8,undefined,'wide'),CB2:marked('Z',1.8,undefined,'wide'),FS:marked('C',1.8,undefined,'inside'),SS:marked('Y',1.8,undefined,'inside'),LB:man('QB')},['LB'],false,{subtitle:'交叉换防盯人 + 突袭'}),
 def('D08','Robber 游弋包夹',{CB1:marked('X',2.2,'outside'),CB2:marked('Z',2.2,'outside'),LB:marked('C',1.8,'inside'),SS:zone(-5.5,5.5,3.5,10),FS:middle()},[],false,{subtitle:'强卫中路伏击抄截'}),
 def(
  'D09',
  '红区紧逼盯人 (RZ Press Man)',
  {
    CB1:marked('X',1.6,'inside','wide',true),
    CB2:marked('Z',1.6,'inside','wide',true),
    SS:marked('Y',1.8,'inside','inside',true),
    FS:marked('C',1.9,'inside','inside',true),
    LB:man('QB'),
  },
  ['LB'],
  false,
  {
    isRedZonePlay:true,
    forbidInRedZone:false,
    subtitle:'四人内卡 1.5–2.2 码 · LB 冲传',
    startsOverride:{CB1:[-9.2,2.1],CB2:[9.2,2.1],SS:[4.2,1.8],FS:[-.7,1.9],LB:[1.1,7.5]},
  },
 ),
 def(
  'D10',
  '红区 3-2 端区压缩 (RZ Tight 3-2)',
  {
    CB1:zone(-12.5,-4.0,0.8,4.6),
    LB:zone(-4.2,4.2,0.8,5.0),
    CB2:zone(4.0,12.5,0.8,4.6),
    FS:zone(-12.5,0.0,4.5,11.5,true),
    SS:zone(0.0,12.5,4.5,11.5,true),
  },
  [],
  false,
  {
    isRedZonePlay:true,
    forbidInRedZone:false,
    subtitle:'3浅锁 0-3码端区前沿 · 2深封边角高球',
    startsOverride:{CB1:[-8.4,2.4],LB:[0.0,2.8],CB2:[8.4,2.4],FS:[-6.2,6.8],SS:[6.2,6.8]},
  },
 ),
 def(
  'D11',
  '红区死守夹击 (RZ Goal-Line Clamp)',
  {
    CB1:marked('X',1.5,'outside','wide',true),
    SS:zone(-12.5,0,3.5,10,true),
    LB:marked('C',1.5,'inside','inside',true),
    CB2:marked('Z',1.6,'inside','wide',true),
    FS:zone(0,12.5,3.5,10,true),
  },
  [],
  false,
  {
    isRedZonePlay:true,
    forbidInRedZone:false,
    subtitle:'三人贴防 1–1.8 码 · 端区双锁',
    startsOverride:{CB1:[-9,1.4],SS:[-5,5],LB:[0,1.2],CB2:[9,1.4],FS:[5,5]},
  },
 ),
];
export const RED_ZONE_DEFENSE_PLANS:readonly DefensePlan[]=DEFENSE_PLANS.filter((p)=>p.isRedZonePlay);
export const DEFENSE_WEIGHTS=[14,12,13,12,12,11,13,13,0,0,0] as const;

export function pickRedZoneDefense(rand:()=>number,recentIds:readonly string[]=[],yards=10):DefensePlan{
  const preferred=RED_ZONE_DEFENSE_PLANS.filter(p=>redZoneChoices(yards).includes(p.id));
  const fresh=preferred.filter(p=>!recentIds.includes(p.id));
  const pool=fresh.length?fresh:preferred;
  return pool[Math.floor(rand()*pool.length)%pool.length]??RED_ZONE_DEFENSE_PLANS[0]??DEFENSE_PLANS[8];
}

export interface RouteDefinition {name:string;waypoints:readonly [number,number][];depthYards:number;breakPoint:number;breakAngle:number;speedProfile:readonly number[];timingSeconds:number;catchWindow:readonly [number,number];mirrorSupport:boolean}
export const CANONICAL_ROUTE_LIBRARY:Readonly<Record<string,RouteDefinition>>=Object.fromEntries(Object.entries(ROUTE_OFFSETS).filter(([id])=>!['go','slant','out','in','curl','post','corner','drag','short_out'].includes(id)).map(([id,waypoints])=>[id,{name:id,waypoints,depthYards:Math.max(...waypoints.map(p=>p[1])),breakPoint:Math.max(0,waypoints.length-2),breakAngle:waypoints.length>1?Math.atan2(waypoints.at(-1)![0]-waypoints.at(-2)![0],waypoints.at(-1)![1]-waypoints.at(-2)![1]):0,speedProfile:[1,.75,1],timingSeconds:Math.max(...waypoints.map(p=>p[1]))*.85/5.4,catchWindow:[.2,1],mirrorSupport:true}]));
export function getOffensePlay(id: string): OffensePlaySpec {
  return OFFENSE_PLAYS.find((p) => p.id === id) ?? LEGACY_OFFENSE_PLAYS.find(p=>p.id===id) ?? OFFENSE_PLAYS[0];
}

export function getDefensePlan(id: string): DefensePlan {
  return DEFENSE_PLANS.find((p) => p.id === id) ?? LEGACY_DEFENSE_PLANS.find(p=>p.id===id) ?? DEFENSE_PLANS[0];
}

/** FF 0.3.4 AI defense selection: 75% deep shells (Cover 2 62% / Cover 3 32% / Four-Deep 6%), 25% classic */
export function pickAiDefense(rand:()=>number):DefensePlan {let roll=rand()*100;for(let i=0;i<DEFENSE_WEIGHTS.length;i++){roll-=DEFENSE_WEIGHTS[i];if(roll<0)return DEFENSE_PLANS[i];}return DEFENSE_PLANS[3];}

export function pickAiOffense(rand: () => number): OffensePlaySpec {
  return OFFENSE_PLAYS[Math.floor(rand() * OFFENSE_PLAYS.length) % OFFENSE_PLAYS.length];
}

/** Build world-space waypoints for a route from start position along attack direction (+1 or -1) */
export function buildRouteWaypoints(
  routeId: RouteId,
  start: Vec2,
  direction: number,
  maxZ: number,
  mirrorX = 1,
): Vec2[] {
  const offsets = ROUTE_OFFSETS[routeId] ?? ROUTE_OFFSETS.go;
  const clampX = (x: number) => Math.max(-12.4, Math.min(12.4, x));
  const clampZ = (z: number) => Math.max(-maxZ + 0.8, Math.min(maxZ - 0.8, z));
  return offsets.map(([ox, oy]) => ({
    x: clampX(start.x + ox * (['slant3','slant5'].includes(routeId)?-Math.sign(start.x||1):['out3','out6','out10','corner8','short_corner','flat2','dig12','post12','decoy_out_deep'].includes(routeId)?Math.sign(start.x||1):mirrorX*direction) * (routeId in CANONICAL_ROUTE_LIBRARY?FIELD_YARD:1)),
    z: clampZ(start.z + oy * FIELD_YARD * direction),
  }));
}

/** Ported from FF scripts/route_cut_detector.gd (30° threshold, 1.2m heading arm, 1.5m cluster merge) */
export function detectRouteCuts(start: Vec2, route: readonly Vec2[]): RouteCut[] {
  const ANGLE = Math.PI / 6; // 30°
  const ARM = 1.2;
  const SPACING = 1.5;

  const points: Vec2[] = [{ x: start.x, z: start.z }];
  const indices: number[] = [-1];
  for (let i = 0; i < route.length; i++) {
    const prev = points[points.length - 1];
    if (Math.hypot(route[i].x - prev.x, route[i].z - prev.z) >= 0.12) {
      points.push({ x: route[i].x, z: route[i].z });
      indices.push(i);
    }
  }
  if (points.length < 3) return [];

  const lengths: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    lengths.push(lengths[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z));
  }
  const totalLen = lengths[lengths.length - 1];

  const sampleAt = (dist: number): Vec2 => {
    for (let i = 1; i < points.length; i++) {
      if (lengths[i] >= dist) {
        const span = Math.max(0.001, lengths[i] - lengths[i - 1]);
        const t = (dist - lengths[i - 1]) / span;
        return {
          x: points[i - 1].x + (points[i].x - points[i - 1].x) * t,
          z: points[i - 1].z + (points[i].z - points[i - 1].z) * t,
        };
      }
    }
    return points[points.length - 1];
  };

  const result: RouteCut[] = [];
  for (let i = 1; i < points.length - 1; i++) {
    const before = sampleAt(Math.max(0, lengths[i] - ARM));
    const after = sampleAt(Math.min(totalLen, lengths[i] + ARM));
    const inX = points[i].x - before.x;
    const inZ = points[i].z - before.z;
    const outX = after.x - points[i].x;
    const outZ = after.z - points[i].z;
    const inLen = Math.hypot(inX, inZ);
    const outLen = Math.hypot(outX, outZ);
    if (Math.min(inLen, outLen) < 0.5) continue;
    // Signed angle around +Y (cross = inZ*outX - inX*outZ)
    const dot = (inX * outX + inZ * outZ) / (inLen * outLen);
    const cross = inZ * outX - inX * outZ;
    const angle = Math.atan2(cross, dot * inLen * outLen);
    if (Math.abs(angle) < ANGLE) continue;
    const cut: RouteCut = { index: indices[i], angle, distance: lengths[i], position: points[i] };
    if (result.length > 0 && lengths[i] - result[result.length - 1].distance < SPACING) {
      if (Math.abs(angle) > Math.abs(result[result.length - 1].angle)) {
        result[result.length - 1] = cut;
      }
    } else {
      result.push(cut);
    }
  }
  return result;
}

export function clampToZone(
  point: Vec2,
  zone: DefenseZone,
  losZ: number,
  direction: number,
): Vec2 {
  const minX = Math.min(zone.a[0], zone.b[0]);
  const maxX = Math.max(zone.a[0], zone.b[0]);
  const minD = Math.min(zone.a[1], zone.b[1]);
  const maxD = Math.max(zone.a[1], zone.b[1]);

  let lx = Math.max(minX, Math.min(maxX, point.x * direction));
  let ld = Math.max(minD, Math.min(maxD, ((point.z - losZ) * direction) / FIELD_YARD));
  if (zone.shape === 'ellipse') {
    const cx = (minX + maxX) * 0.5;
    const cd = (minD + maxD) * 0.5;
    const rx = Math.max(0.1, (maxX - minX) * 0.5);
    const rd = Math.max(0.1, (maxD - minD) * 0.5);
    const nx = (lx - cx) / rx;
    const nd = (ld - cd) / rd;
    const mag = Math.hypot(nx, nd);
    if (mag > 0.98) {
      lx = cx + (nx / mag) * 0.98 * rx;
      ld = cd + (nd / mag) * 0.98 * rd;
    }
  }
  return { x: lx * direction, z: losZ + ld * FIELD_YARD * direction };
}

export function zoneContainsPoint(
  point: Vec2,
  zone: DefenseZone,
  losZ: number,
  direction: number,
  grow = 0,
): boolean {
  const minX = Math.min(zone.a[0], zone.b[0]) - grow;
  const maxX = Math.max(zone.a[0], zone.b[0]) + grow;
  const minD = Math.min(zone.a[1], zone.b[1]) - grow;
  const maxD = Math.max(zone.a[1], zone.b[1]) + grow;
  const lx = point.x * direction;
  const ld = ((point.z - losZ) * direction) / FIELD_YARD;
  return lx >= minX && lx <= maxX && ld >= minD && ld <= maxD;
}

/** Horizontally mirrors a preset OffensePlaySpec (formation X offsets negated & route mirror flag toggled). */
export function mirrorOffensePlay(play: OffensePlaySpec): OffensePlaySpec {
  const flipX = (x: number) => (Math.abs(x) < 1e-6 ? 0 : -x);
  return {
    ...play,
    mirrored: !play.mirrored,
    formation: {
      QB: { x: flipX(play.formation.QB.x), dz: play.formation.QB.dz },
      C: { x: flipX(play.formation.C.x), dz: play.formation.C.dz },
      X: { x: flipX(play.formation.X.x), dz: play.formation.X.dz },
      Y: { x: flipX(play.formation.Y.x), dz: play.formation.Y.dz },
      Z: { x: flipX(play.formation.Z.x), dz: play.formation.Z.dz },
    },
  };
}

/** Horizontally mirrors a DefensePlan (start X coordinates & zone horizontal intervals symmetrically flipped). */
export function mirrorDefensePlan(plan: DefensePlan): DefensePlan {
  const flipX = (x: number) => (Math.abs(x) < 1e-6 ? 0 : -x);
  const starts = {} as Record<DefenseSlot, [number, number]>;
  const assignments = {} as Record<DefenseSlot, DefenseAssignment>;
  for (const slot of DEFENSE_SLOTS) {
    const [sx, sd] = plan.starts[slot];
    starts[slot] = [flipX(sx), sd];
    const asg = plan.assignments[slot];
    if (asg.zone) {
      const x1 = flipX(asg.zone.a[0]);
      const x2 = flipX(asg.zone.b[0]);
      assignments[slot] = {
        ...asg,
        zone: {
          shape: asg.zone.shape,
          a: [Math.min(x1, x2), asg.zone.a[1]],
          b: [Math.max(x1, x2), asg.zone.b[1]],
        },
      };
    } else {
      assignments[slot] = { ...asg };
    }
  }
  return {
    ...plan,
    mirrored: !plan.mirrored,
    starts,
    assignments,
  };
}
