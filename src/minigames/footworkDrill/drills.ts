import type { LeaderboardId } from '../services/leaderboardService';

export type DrillId = 'shuttle' | 'slalom' | 'backpedal';

export interface DrillPoint {
  x: number;
  z: number;
  label?: string;
  backpedalSegment?: boolean;
}

export interface DrillDefinition {
  id: DrillId;
  boardId: LeaderboardId;
  name: string;
  englishName: string;
  badge: string;
  summary: string;
  tip: string;
  parTimeSec: number;
  flightDurationSec: number;
  start: { x: number; z: number; yaw: number };
  qbPos: { x: number; z: number };
  cones: DrillPoint[];
  catchZone: { x: number; z: number; radius: number };
  startsWithBackpedal: boolean;
}

/**
 * 坐标系约定（与俯视角训练场相机完全一致）：
 * - 屏幕上方（W / ↑）为 -Z，屏幕下方（S / ↓）为 +Z
 * - 屏幕左侧（A / ←）为 -X，屏幕右侧（D / →）为 +X
 * - 陪练四分卫位于屏幕上方（-Z 端），全程清晰可见并面向玩家传球
 */
export const DRILL_DEFINITIONS: readonly DrillDefinition[] = [
  {
    id: 'shuttle',
    boardId: 'footwork_shuttle',
    name: '5-10-5 标志桶折返',
    englishName: 'PRO SHUTTLE',
    badge: '爆发折返',
    summary: '起步冲向左桶 → 踩圈急停 180° 折返冲向右桶 → 再次急停冲向终点接球区，接住四分卫传球！',
    tip: '踩入橙桶光圈时按空格 / 右下键触发「完美急停」，瞬间反转提速！',
    parTimeSec: 6.0,
    flightDurationSec: 1.25,
    start: { x: 0, z: 2.2, yaw: -Math.PI / 2 },
    qbPos: { x: 0, z: -8.6 },
    cones: [
      { x: -5.0, z: 2.2, label: '左桶 5yd' },
      { x: 5.0, z: 2.2, label: '右桶 10yd' },
    ],
    catchZone: { x: -0.4, z: -1.6, radius: 1.85 },
    startsWithBackpedal: false,
  },
  {
    id: 'slalom',
    boardId: 'footwork_slalom',
    name: '花式左晃右突',
    englishName: 'JUKE SLALOM',
    badge: '蛇形变向',
    summary: '高速穿越 5 个蛇形错位标志桶，连续左晃右突压弯变向，过末桶斜插边线接球区！',
    tip: '贴近每个标志桶光圈触发花式变向爆发，保持高路线精准度拿满加分！',
    parTimeSec: 7.4,
    flightDurationSec: 1.28,
    start: { x: 0, z: 6.4, yaw: Math.PI },
    qbPos: { x: -0.6, z: -9.6 },
    cones: [
      { x: -2.5, z: 4.0, label: '桶 1' },
      { x: 2.5, z: 1.8, label: '桶 2' },
      { x: -2.5, z: -0.4, label: '桶 3' },
      { x: 2.5, z: -2.6, label: '桶 4' },
      { x: -1.6, z: -4.6, label: '末桶' },
    ],
    catchZone: { x: 4.0, z: -6.0, radius: 1.95 },
    startsWithBackpedal: false,
  },
  {
    id: 'backpedal',
    boardId: 'footwork_backpedal',
    name: '防守后退转加速',
    englishName: 'DB BACKPEDAL & BREAK',
    badge: '角卫抄截',
    summary: '面向四分卫稳定倒退至深区标志桶，听哨急停转身全速冲向落球光圈完成抄截！',
    tip: '前半段向下（S / ↓）保持后退步锁定四分卫，踩中深区桶响哨后立刻向前冲刺抢点！',
    parTimeSec: 5.6,
    flightDurationSec: 1.32,
    start: { x: 0, z: -2.6, yaw: Math.PI },
    qbPos: { x: 0, z: -9.4 },
    cones: [
      { x: 0, z: 1.4, label: '后退中点', backpedalSegment: true },
      { x: 0, z: 5.4, label: '深区折返', backpedalSegment: true },
    ],
    catchZone: { x: 4.2, z: -0.2, radius: 1.95 },
    startsWithBackpedal: true,
  },
];

export function getDrillById(id: DrillId): DrillDefinition {
  return DRILL_DEFINITIONS.find((d) => d.id === id) ?? DRILL_DEFINITIONS[0];
}

export function pointToSegmentDist(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const vx = bx - ax;
  const vz = bz - az;
  const lenSq = vx * vx + vz * vz;
  if (lenSq < 1e-6) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / lenSq));
  const cx = ax + vx * t;
  const cz = az + vz * t;
  return Math.hypot(px - cx, pz - cz);
}
