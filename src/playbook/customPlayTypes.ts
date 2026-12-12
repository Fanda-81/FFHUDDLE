/**
 * Unified Custom Offensive Playbook Data Model & Storage (src/playbook/customPlayTypes.ts)
 *
 * Play-relative yard coordinate system:
 *   x: lateral yards from center (-14 .. +14, negative = offense left, positive = offense right)
 *   y: forward yards from LOS (-7 .. +24, y < 0 behind LOS, y = 0 at LOS, y > 0 downfield)
 * Automatically converts cleanly to 3D world space for ANY LOS yard line & EITHER attack direction (+1/-1).
 */

import { FIELD_YARD, OFFENSE_SLOTS, type OffenseSlot } from '../core/playbook';

export type CustomPlayerRole =
  | 'STAY_BEHIND_LOS'
  | 'RUN_CARRIER'
  | 'ZONE_ROAM'
  | 'STRICT_ROUTE';

export type ZoneGridMode = '6-zone' | '9-zone';
export type RouteSegmentKind = 'polyline' | 'curve';
export type SnapTargetSlot = Exclude<OffenseSlot, 'C'>;

export interface RoutePoint2D {
  x: number;
  y: number;
}

export interface RecognizedRouteSegment {
  kind: RouteSegmentKind;
  /** Ordered points for this segment (crisp vertices for polyline, dense smooth samples for curve) */
  points: RoutePoint2D[];
  /** Cubic Bezier control points when kind === 'curve' (for ultra-clean SVG rendering) */
  bezierControls?: { cp1: RoutePoint2D; cp2: RoutePoint2D; end: RoutePoint2D }[];
}

export interface CustomPlayerRoute {
  segments: RecognizedRouteSegment[];
  /** Flattened play-relative points used directly by 3D simulation & preview */
  sampledPoints: RoutePoint2D[];
  /** Direction angle (radians in play space: atan2(dy, dx)) of the final route arrow */
  endArrowAngle: number;
  summaryKind: 'polyline' | 'curve' | 'mixed';
}

export interface CustomPlayerConfig {
  slot: OffenseSlot;
  /** Legal pre-snap offset relative to LOS (yards) */
  initialOffset: RoutePoint2D;
  role: CustomPlayerRole;
  /** Bound zone ID when role === 'ZONE_ROAM' */
  targetZoneId?: string;
  /** Drawn route when role === 'STRICT_ROUTE', 'RUN_CARRIER', or 'STAY_BEHIND_LOS' */
  route?: CustomPlayerRoute;
}

export interface CustomOffensivePlay {
  id: string;
  name: string;
  createdAt: number;
  /** True whenever any non-snapTarget player is assigned RUN_CARRIER (triggers 5-yard No-Run Zone lock) */
  isRunPlay: boolean;
  /** Designated snap recipient behind LOS (defaults to 'QB'; any slot except 'C') */
  snapTargetSlot: SnapTargetSlot;
  zoneGridMode: ZoneGridMode;
  players: CustomPlayerConfig[];
}

export interface ZoneCellDef {
  id: string;
  mode: ZoneGridMode;
  row: number;
  col: number;
  label: string;
  shortLabel: string;
  /** Play-relative yard bounds */
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export const PLAY_FIELD_BOUNDS = {
  minX: -14.0,
  maxX: 14.0,
  minY: -6.5,
  maxY: 23.0,
  losBackMarginY: -0.45,
} as const;

/** Pure 1:1 full-bleed canvas->field projection (zero padding gutters, pixel-exact edge-to-edge WYSIWYG). */
export function clientPointToPlayField(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
): RoutePoint2D {
  const nx = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
  const ny = Math.max(0, Math.min(1, (rect.top + rect.height - clientY) / Math.max(1, rect.height)));
  return {
    x: PLAY_FIELD_BOUNDS.minX + nx * (PLAY_FIELD_BOUNDS.maxX - PLAY_FIELD_BOUNDS.minX),
    y: PLAY_FIELD_BOUNDS.minY + ny * (PLAY_FIELD_BOUNDS.maxY - PLAY_FIELD_BOUNDS.minY),
  };
}

/** Exact inverse of clientPointToPlayField: maps play-space yard point to full-bleed canvas pixel coordinates. */
export function playFieldToCanvas(p: RoutePoint2D, w: number, h: number): { x: number; y: number } {
  const nx = (p.x - PLAY_FIELD_BOUNDS.minX) / (PLAY_FIELD_BOUNDS.maxX - PLAY_FIELD_BOUNDS.minX);
  const ny = (p.y - PLAY_FIELD_BOUNDS.minY) / (PLAY_FIELD_BOUNDS.maxY - PLAY_FIELD_BOUNDS.minY);
  return {
    x: nx * w,
    y: h - ny * h,
  };
}

export const CUSTOM_ROLE_META: Record<
  CustomPlayerRole,
  { label: string; short: string; color: string; hint: string }
> = {
  STRICT_ROUTE: {
    label: '严格按画线跑',
    short: '画线',
    color: '#2563EB',
    hint: '精准沿折线/曲线轨迹奔跑，折角处急停变向',
  },
  ZONE_ROAM: {
    label: '6/9区自由寻空',
    short: '寻空',
    color: '#10B981',
    hint: '进入指定网格区域后动态远离防守人寻找空位',
  },
  STAY_BEHIND_LOS: {
    label: '留在线后',
    short: '线后',
    color: '#F59E0B',
    hint: '保持在启球线后方接应交递或二次传球',
  },
  RUN_CARRIER: {
    label: '可跑（交递冲跑）',
    short: '可跑',
    color: '#EF4444',
    hint: '接第一接球人线后交递/横传后可合法冲过启球线',
  },
};

export const IFAF_FIRST_RECEIVER_RUN_ERR =
  'IFAF 规则：第一接球人不可直接跑出启球线，需先交递/线后传给队友';
export const NO_RUN_ZONE_LOCK_ERR = '5码禁跑区：不可跑球';

const ZONE_COLS: readonly { key: 'L' | 'M' | 'R'; label: string; minX: number; maxX: number }[] = [
  { key: 'L', label: '左', minX: -13.6, maxX: -4.5 },
  { key: 'M', label: '中', minX: -4.5, maxX: 4.5 },
  { key: 'R', label: '右', minX: 4.5, maxX: 13.6 },
];

export const SIX_ZONE_CELLS: readonly ZoneCellDef[] = [
  // Row 0 = Deep (top on board), Row 1 = Shallow (near LOS)
  ...[
    { rowKey: 'D', rowLabel: '深', row: 0, minY: 10.0, maxY: 21.5 },
    { rowKey: 'S', rowLabel: '浅', row: 1, minY: 1.0, maxY: 10.0 },
  ].flatMap((r) =>
    ZONE_COLS.map((c, col) => ({
      id: `Z6_${r.rowKey}_${c.key}`,
      mode: '6-zone' as const,
      row: r.row,
      col,
      label: `${r.rowLabel}${c.label}`,
      shortLabel: `${r.rowLabel}${c.label}`,
      minX: c.minX,
      maxX: c.maxX,
      minY: r.minY,
      maxY: r.maxY,
    })),
  ),
];

export const NINE_ZONE_CELLS: readonly ZoneCellDef[] = [
  // Row 0 = Deep, Row 1 = Mid, Row 2 = Shallow
  ...[
    { rowKey: 'D', rowLabel: '深', row: 0, minY: 14.0, maxY: 21.5 },
    { rowKey: 'M', rowLabel: '中', row: 1, minY: 7.0, maxY: 14.0 },
    { rowKey: 'S', rowLabel: '浅', row: 2, minY: 1.0, maxY: 7.0 },
  ].flatMap((r) =>
    ZONE_COLS.map((c, col) => ({
      id: `Z9_${r.rowKey}_${c.key}`,
      mode: '9-zone' as const,
      row: r.row,
      col,
      label: `${r.rowLabel}${c.label}`,
      shortLabel: `${r.rowLabel}${c.label}`,
      minX: c.minX,
      maxX: c.maxX,
      minY: r.minY,
      maxY: r.maxY,
    })),
  ),
];

export function getZoneCells(mode: ZoneGridMode): readonly ZoneCellDef[] {
  return mode === '9-zone' ? NINE_ZONE_CELLS : SIX_ZONE_CELLS;
}

export function findZoneCell(mode: ZoneGridMode, zoneId?: string): ZoneCellDef | undefined {
  if (!zoneId) return undefined;
  return (
    getZoneCells(mode).find((z) => z.id === zoneId) ??
    SIX_ZONE_CELLS.find((z) => z.id === zoneId) ??
    NINE_ZONE_CELLS.find((z) => z.id === zoneId)
  );
}

/** Converts play-relative yard coordinates into 3D world coordinates for any LOS & attack direction. */
export function playPointToWorld(
  pt: RoutePoint2D,
  losZ: number,
  direction: number,
  fieldHalfWidth: number,
  fieldHalfLength: number,
): { x: number; z: number } {
  const latSign = direction < 0 ? 1 : -1;
  const x = Math.max(-fieldHalfWidth + 0.7, Math.min(fieldHalfWidth - 0.7, pt.x * FIELD_YARD * latSign));
  const z = Math.max(
    -fieldHalfLength + 0.65,
    Math.min(fieldHalfLength - 0.65, losZ + pt.y * FIELD_YARD * direction),
  );
  return { x, z };
}

/** Converts a ZoneCellDef to 3D world-space min/max bounding box clamped safely inside the pitch. */
export function zoneCellToWorldRect(
  cell: ZoneCellDef,
  losZ: number,
  direction: number,
  fieldHalfWidth: number,
  fieldHalfLength: number,
): { minX: number; maxX: number; minZ: number; maxZ: number } {
  const a = playPointToWorld({ x: cell.minX, y: cell.minY }, losZ, direction, fieldHalfWidth, fieldHalfLength);
  const b = playPointToWorld({ x: cell.maxX, y: cell.maxY }, losZ, direction, fieldHalfWidth, fieldHalfLength);
  return {
    minX: Math.min(a.x, b.x),
    maxX: Math.max(a.x, b.x),
    minZ: Math.min(a.z, b.z),
    maxZ: Math.max(a.z, b.z),
  };
}

/** Clamps a player's pre-snap formation offset to legal IFAF boundaries (C on LOS, others behind LOS, in-bounds). */
export function clampFormationOffset(slot: OffenseSlot, offset: RoutePoint2D): RoutePoint2D {
  if (slot === 'C') {
    return {
      x: Math.max(-3.0, Math.min(3.0, Number.isFinite(offset.x) ? offset.x : 0)),
      y: -0.35,
    };
  }
  return {
    x: Math.max(PLAY_FIELD_BOUNDS.minX + 0.8, Math.min(PLAY_FIELD_BOUNDS.maxX - 0.8, Number.isFinite(offset.x) ? offset.x : 0)),
    y: Math.max(PLAY_FIELD_BOUNDS.minY + 0.3, Math.min(PLAY_FIELD_BOUNDS.losBackMarginY, Number.isFinite(offset.y) ? offset.y : -1.0)),
  };
}

/** Clamps every point of a route strictly behind the LOS (used for STAY_BEHIND_LOS). */
export function clampRouteBehindLos(route: CustomPlayerRoute): CustomPlayerRoute {
  const clampPt = (p: RoutePoint2D): RoutePoint2D => ({
    x: Math.max(PLAY_FIELD_BOUNDS.minX + 0.6, Math.min(PLAY_FIELD_BOUNDS.maxX - 0.6, p.x)),
    y: Math.max(PLAY_FIELD_BOUNDS.minY + 0.2, Math.min(-0.4, p.y)),
  });
  const segments: RecognizedRouteSegment[] = route.segments.map((seg) => ({
    kind: seg.kind,
    points: seg.points.map(clampPt),
    bezierControls: seg.bezierControls?.map((b) => ({
      cp1: clampPt(b.cp1),
      cp2: clampPt(b.cp2),
      end: clampPt(b.end),
    })),
  }));
  const sampledPoints = route.sampledPoints.map(clampPt);
  const last = sampledPoints[sampledPoints.length - 1];
  const prev = sampledPoints[sampledPoints.length - 2] ?? last;
  const endArrowAngle = last && prev ? Math.atan2(last.y - prev.y, last.x - prev.x) : 0;
  return {
    ...route,
    segments,
    sampledPoints,
    endArrowAngle,
  };
}

/** Symmetrically flips 6-zone / 9-zone column IDs (`_L` <-> `_R`, keeping `_M` center unchanged). */
export function mirrorZoneId(zoneId?: string): string | undefined {
  if (!zoneId) return zoneId;
  if (zoneId.endsWith('_L')) return `${zoneId.slice(0, -2)}_R`;
  if (zoneId.endsWith('_R')) return `${zoneId.slice(0, -2)}_L`;
  return zoneId;
}

/** Horizontally mirrors a hand-drawn route (all polyline vertices, Bezier control points, sampled points & end arrow angle). */
export function mirrorRoute(route: CustomPlayerRoute): CustomPlayerRoute {
  const flipPt = (p: RoutePoint2D): RoutePoint2D => ({
    x: Math.abs(p.x) < 1e-6 ? 0 : -p.x,
    y: p.y,
  });
  const segments: RecognizedRouteSegment[] = route.segments.map((seg) => ({
    kind: seg.kind,
    points: seg.points.map(flipPt),
    bezierControls: seg.bezierControls?.map((b) => ({
      cp1: flipPt(b.cp1),
      cp2: flipPt(b.cp2),
      end: flipPt(b.end),
    })),
  }));
  const sampledPoints = route.sampledPoints.map(flipPt);
  const last = sampledPoints[sampledPoints.length - 1];
  const prev = sampledPoints[sampledPoints.length - 2] ?? last;
  const endArrowAngle = last && prev ? Math.atan2(last.y - prev.y, last.x - prev.x) : 0;
  return {
    ...route,
    segments,
    sampledPoints,
    endArrowAngle,
  };
}

/**
 * Complete horizontal mirror of a CustomOffensivePlay:
 * - Negates horizontal formation offsets (`x = -x`) while preserving legal LOS / sideline constraints
 * - Mirrors every player's polyline vertices & cubic-Bezier curve control points + end arrow angle
 * - Flips 6-zone / 9-zone free-roam cells (`left <-> right`, center unchanged)
 */
export function mirrorPlay(play: CustomOffensivePlay): CustomOffensivePlay {
  const mirroredPlayers: CustomPlayerConfig[] = play.players.map((p) => {
    const flippedX = Math.abs(p.initialOffset.x) < 1e-6 ? 0 : -p.initialOffset.x;
    return {
      ...p,
      initialOffset: clampFormationOffset(p.slot, { x: flippedX, y: p.initialOffset.y }),
      targetZoneId: mirrorZoneId(p.targetZoneId),
      route: p.route ? mirrorRoute(p.route) : undefined,
    };
  });
  return normalizeCustomPlay({
    ...play,
    players: mirroredPlayers,
  });
}

/**
 * Authoritative IFAF validation for role assignment in PlayDrawerModal & runtime engine:
 * - First snap receiver (`snapTargetSlot`) CANNOT be assigned `RUN_CARRIER`.
 * - In a 5-yard No-Run Zone, NO player may be assigned `RUN_CARRIER`.
 */
export function validatePlayerRoleAssignment(
  play: Pick<CustomOffensivePlay, 'snapTargetSlot'>,
  slot: OffenseSlot,
  nextRole: CustomPlayerRole,
  noRunZone: boolean,
): { ok: true } | { ok: false; reason: string } {
  if (nextRole === 'RUN_CARRIER') {
    if (slot === play.snapTargetSlot) {
      return { ok: false, reason: IFAF_FIRST_RECEIVER_RUN_ERR };
    }
    if (noRunZone) {
      return { ok: false, reason: NO_RUN_ZONE_LOCK_ERR };
    }
  }
  return { ok: true };
}

/** Recomputes `isRunPlay` & enforces that `snapTargetSlot` can never hold `RUN_CARRIER`. */
export function normalizeCustomPlay(play: CustomOffensivePlay): CustomOffensivePlay {
  const players: CustomPlayerConfig[] = OFFENSE_SLOTS.map((slot) => {
    const existing = play.players.find((p) => p.slot === slot);
    const base = existing ?? defaultPlayerConfig(slot);
    let role: CustomPlayerRole = base.role;
    if (slot === play.snapTargetSlot && role === 'RUN_CARRIER') {
      role = 'STAY_BEHIND_LOS';
    }
    const initialOffset = clampFormationOffset(slot, base.initialOffset);
    let route = base.route;
    if (route && role === 'STAY_BEHIND_LOS') {
      route = clampRouteBehindLos(route);
    }
    const targetZoneId =
      role === 'ZONE_ROAM'
        ? findZoneCell(play.zoneGridMode, base.targetZoneId)?.id ??
          getZoneCells(play.zoneGridMode)[1].id
        : base.targetZoneId;
    return {
      slot,
      initialOffset,
      role,
      targetZoneId,
      route,
    };
  });

  const isRunPlay = players.some((p) => p.role === 'RUN_CARRIER' && p.slot !== play.snapTargetSlot);
  return {
    ...play,
    name: play.name.trim() || '自定义战术',
    isRunPlay,
    players,
  };
}

export function defaultPlayerConfig(slot: OffenseSlot): CustomPlayerConfig {
  switch (slot) {
    case 'QB':
      return { slot: 'QB', initialOffset: { x: 0, y: -3.2 }, role: 'STAY_BEHIND_LOS' };
    case 'C':
      return {
        slot: 'C',
        initialOffset: { x: 0, y: -0.35 },
        role: 'STRICT_ROUTE',
        route: buildPresetPolylineRoute([
          { x: 0, y: -0.35 },
          { x: 0, y: 2.8 },
          { x: 3.4, y: 4.5 },
        ]),
      };
    case 'X':
      return {
        slot: 'X',
        initialOffset: { x: -9.5, y: -0.75 },
        role: 'STRICT_ROUTE',
        route: buildPresetPolylineRoute([
          { x: -9.5, y: -0.75 },
          { x: -9.5, y: 5.5 },
          { x: -3.5, y: 11.5 },
        ]),
      };
    case 'Y':
      return {
        slot: 'Y',
        initialOffset: { x: 5.2, y: -1.1 },
        role: 'ZONE_ROAM',
        targetZoneId: 'Z9_D_M',
      };
    case 'Z':
      return {
        slot: 'Z',
        initialOffset: { x: 10.2, y: -0.85 },
        role: 'STRICT_ROUTE',
        route: buildPresetPolylineRoute([
          { x: 10.2, y: -0.85 },
          { x: 10.2, y: 8.5 },
          { x: 6.2, y: 16.5 },
        ]),
      };
  }
}

export function buildPresetPolylineRoute(pts: RoutePoint2D[]): CustomPlayerRoute {
  const last = pts[pts.length - 1] ?? { x: 0, y: 0 };
  const prev = pts[pts.length - 2] ?? last;
  return {
    segments: [{ kind: 'polyline', points: pts.map((p) => ({ ...p })) }],
    sampledPoints: pts.map((p) => ({ ...p })),
    endArrowAngle: Math.atan2(last.y - prev.y, last.x - prev.x),
    summaryKind: 'polyline',
  };
}

export function buildPresetCurveRoute(pts: RoutePoint2D[]): CustomPlayerRoute {
  const last = pts[pts.length - 1] ?? { x: 0, y: 0 };
  const prev = pts[pts.length - 2] ?? last;
  return {
    segments: [{ kind: 'curve', points: pts.map((p) => ({ ...p })) }],
    sampledPoints: pts.map((p) => ({ ...p })),
    endArrowAngle: Math.atan2(last.y - prev.y, last.x - prev.x),
    summaryKind: 'curve',
  };
}

/** 2 ready-to-play example custom plays persisted on first visit for instant showcase & testing. */
export function createDefaultCustomPlays(): CustomOffensivePlay[] {
  const wheelCurve: RoutePoint2D[] = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    const x = 6.2 + Math.sin(t * Math.PI * 0.72) * 5.2;
    const y = -0.9 + Math.pow(t, 1.35) * 18.5;
    wheelCurve.push({ x: Number(x.toFixed(2)), y: Number(y.toFixed(2)) });
  }

  return [
    normalizeCustomPlay({
      id: 'custom_double_pass',
      name: '双传突袭 Double Pass',
      createdAt: 1700000001000,
      isRunPlay: true,
      snapTargetSlot: 'QB',
      zoneGridMode: '9-zone',
      players: [
        { slot: 'QB', initialOffset: { x: -0.6, y: -3.2 }, role: 'STAY_BEHIND_LOS' },
        {
          slot: 'C',
          initialOffset: { x: 0, y: -0.35 },
          role: 'STRICT_ROUTE',
          route: buildPresetPolylineRoute([
            { x: 0, y: -0.35 },
            { x: 0, y: 3.0 },
            { x: -4.2, y: 5.5 },
          ]),
        },
        {
          slot: 'X',
          initialOffset: { x: -10.2, y: -0.8 },
          role: 'STRICT_ROUTE',
          route: buildPresetPolylineRoute([
            { x: -10.2, y: -0.8 },
            { x: -10.2, y: 6.2 },
            { x: -2.5, y: 13.5 },
          ]),
        },
        {
          slot: 'Y',
          initialOffset: { x: -3.8, y: -3.5 },
          role: 'RUN_CARRIER',
          route: buildPresetPolylineRoute([
            { x: -3.8, y: -3.5 },
            { x: -0.2, y: -3.2 },
            { x: 6.4, y: -1.4 },
            { x: 9.2, y: 8.5 },
          ]),
        },
        {
          slot: 'Z',
          initialOffset: { x: 6.2, y: -0.9 },
          role: 'STRICT_ROUTE',
          route: buildPresetCurveRoute(wheelCurve),
        },
      ],
    }),
    normalizeCustomPlay({
      id: 'custom_9zone_roam',
      name: '9区自由找空',
      createdAt: 1700000002000,
      isRunPlay: false,
      snapTargetSlot: 'QB',
      zoneGridMode: '9-zone',
      players: [
        { slot: 'QB', initialOffset: { x: 0, y: -3.3 }, role: 'STAY_BEHIND_LOS' },
        {
          slot: 'C',
          initialOffset: { x: 0, y: -0.35 },
          role: 'ZONE_ROAM',
          targetZoneId: 'Z9_S_L',
        },
        {
          slot: 'X',
          initialOffset: { x: -10.0, y: -0.75 },
          role: 'STRICT_ROUTE',
          route: buildPresetPolylineRoute([
            { x: -10.0, y: -0.75 },
            { x: -10.0, y: 8.5 },
            { x: -3.2, y: 17.2 },
          ]),
        },
        {
          slot: 'Y',
          initialOffset: { x: 4.2, y: -1.1 },
          role: 'ZONE_ROAM',
          targetZoneId: 'Z9_D_M',
        },
        {
          slot: 'Z',
          initialOffset: { x: 10.0, y: -0.85 },
          role: 'ZONE_ROAM',
          targetZoneId: 'Z9_M_R',
        },
      ],
    }),
  ];
}

export function createBlankCustomPlay(name = '新战术', zoneGridMode: ZoneGridMode = '9-zone'): CustomOffensivePlay {
  return normalizeCustomPlay({
    id: `custom_${Date.now().toString(36)}_${Math.floor(Math.random() * 1000)}`,
    name,
    createdAt: Date.now(),
    isRunPlay: false,
    snapTargetSlot: 'QB',
    zoneGridMode,
    players: OFFENSE_SLOTS.map(defaultPlayerConfig),
  });
}

const STORAGE_KEY = 'ff-huddle-custom-plays-v2';

function hasLocalStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function';
  } catch {
    return false;
  }
}

export function loadCustomPlays(): CustomOffensivePlay[] {
  if (!hasLocalStorage()) return createDefaultCustomPlays();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const defaults = createDefaultCustomPlays();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(defaults));
      return defaults;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      const defaults = createDefaultCustomPlays();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(defaults));
      return defaults;
    }
    return parsed.map((p) => normalizeCustomPlay(p as CustomOffensivePlay));
  } catch {
    return createDefaultCustomPlays();
  }
}

export function saveCustomPlaysList(list: CustomOffensivePlay[]): void {
  if (!hasLocalStorage()) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list.map(normalizeCustomPlay)));
  } catch {
    // ignore storage quota errors
  }
}

export function upsertCustomPlay(play: CustomOffensivePlay): CustomOffensivePlay[] {
  const clean = normalizeCustomPlay(play);
  const existing = loadCustomPlays();
  const idx = existing.findIndex((p) => p.id === clean.id);
  const next = idx >= 0 ? existing.map((p, i) => (i === idx ? clean : p)) : [clean, ...existing];
  saveCustomPlaysList(next);
  return next;
}

export function deleteCustomPlay(id: string): CustomOffensivePlay[] {
  const next = loadCustomPlays().filter((p) => p.id !== id);
  const safe = next.length > 0 ? next : createDefaultCustomPlays();
  saveCustomPlaysList(safe);
  return safe;
}

export function getCustomPlayById(id: string): CustomOffensivePlay | undefined {
  return loadCustomPlays().find((p) => p.id === id);
}
