import type { Vec2 } from '../contracts';

export type RouteId = 'go' | 'slant' | 'out' | 'in' | 'curl' | 'post' | 'corner' | 'drag' | 'short_out';
export type OffenseSlot = 'QB' | 'C' | 'X' | 'Y' | 'Z';
export type DefenseSlot = 'CB1' | 'CB2' | 'LB' | 'SS' | 'FS';

export const OFFENSE_SLOTS: readonly OffenseSlot[] = ['QB', 'C', 'X', 'Y', 'Z'];
export const DEFENSE_SLOTS: readonly DefenseSlot[] = ['CB1', 'CB2', 'LB', 'SS', 'FS'];
export const FIELD_YARD = 0.85;
export const BLITZ_DEPTH_YARDS = 7.35; // 7-yard rush line (scaled by FIELD_YARD)

export interface OffensePlaySpec {
  id: string;
  name: string;
  hint: string;
  kind: 'pass' | 'run';
  rbSlot?: OffenseSlot;
  formation: Record<OffenseSlot, { x: number; dz: number }>;
  routes: Record<'C' | 'X' | 'Y' | 'Z', RouteId>;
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
  zone?: DefenseZone;
}

export interface DefensePlan {
  id: string;
  name: string;
  deepShell: boolean;
  starts: Record<DefenseSlot, [number, number]>; // [lateral x, depth yards from LOS]
  assignments: Record<DefenseSlot, DefenseAssignment>;
  blitzers: DefenseSlot[];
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
export const OFFENSE_PLAYS: readonly OffensePlaySpec[] = [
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
    hint: '自动交递给 RB(Y) 中路突破',
    kind: 'run',
    rbSlot: 'Y',
    formation: {
      QB: { x: 0.0, dz: -2.6 },
      C: { x: 0.0, dz: -0.35 },
      X: { x: -10.2, dz: -0.4 },
      Y: { x: 0.8, dz: -4.4 },
      Z: { x: 10.0, dz: -0.4 },
    },
    routes: { X: 'go', Y: 'short_out', Z: 'out', C: 'short_out' },
  },
  {
    id: 'outside_run',
    name: '外侧跑球',
    hint: '自动交递给 RB(Y) 外线加速',
    kind: 'run',
    rbSlot: 'Y',
    formation: {
      QB: { x: 0.0, dz: -2.6 },
      C: { x: 0.0, dz: -0.35 },
      X: { x: -10.2, dz: -0.4 },
      Y: { x: -0.8, dz: -4.4 },
      Z: { x: 10.0, dz: -0.4 },
    },
    routes: { X: 'go', Y: 'out', Z: 'go', C: 'short_out' },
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
export const DEFENSE_PLANS: readonly DefensePlan[] = [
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

export function getOffensePlay(id: string): OffensePlaySpec {
  return OFFENSE_PLAYS.find((p) => p.id === id) ?? OFFENSE_PLAYS[0];
}

export function getDefensePlan(id: string): DefensePlan {
  return DEFENSE_PLANS.find((p) => p.id === id) ?? DEFENSE_PLANS[0];
}

/** FF 0.3.4 AI defense selection: 75% deep shells (Cover 2 62% / Cover 3 32% / Four-Deep 6%), 25% classic */
export function pickAiDefense(rand: () => number): DefensePlan {
  if (rand() < 0.75) {
    const roll = rand();
    return DEFENSE_PLANS[roll < 0.62 ? 0 : roll < 0.94 ? 1 : 2];
  }
  const classic = [3, 4, 5];
  return DEFENSE_PLANS[classic[Math.floor(rand() * classic.length) % classic.length]];
}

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
    x: clampX(start.x + ox * mirrorX * direction),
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
