/**
 * Hand-Drawn Route Stroke Recognizer (src/playbook/StrokeRecognizer.ts)
 *
 * Converts raw mouse/touch drag point sequences into clean, crisp football routes:
 *   1. Equidistant resampling (eliminates pointer jitter & device polling variance)
 *   2. Ramer-Douglas-Peucker (RDP) key-vertex extraction
 *   3. Corner deflection angle (>= 28°) + continuous curvature analysis:
 *      - Sharp straight-segment turns (Slant, Out, In, Post, Corner, Zig) -> crisp `polyline`
 *      - Smooth continuous arcs (Wheel, Arc Fade, Banana) -> smooth Catmull-Rom / cubic Bezier `curve`
 *      - Hybrid strokes (straight stem -> smooth wheel arc) -> `mixed` segments!
 */

import {
  PLAY_FIELD_BOUNDS,
  type CustomPlayerRoute,
  type RecognizedRouteSegment,
  type RoutePoint2D,
} from './customPlayTypes';

export interface StrokeRecognitionOptions {
  /** Uniform resampling step (yards, default 0.42) */
  resampleStep?: number;
  /** RDP simplification tolerance (yards, default 0.55) */
  rdpEpsilon?: number;
  /** Minimum sharp corner deflection angle in degrees to classify a crisp polyline cut (default 28°) */
  sharpAngleDeg?: number;
  /** Clamp points to valid play yard bounds */
  clampToField?: boolean;
}

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

function dist(a: RoutePoint2D, b: RoutePoint2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function clampFieldPoint(p: RoutePoint2D): RoutePoint2D {
  return {
    x: Math.max(PLAY_FIELD_BOUNDS.minX + 0.5, Math.min(PLAY_FIELD_BOUNDS.maxX - 0.5, p.x)),
    y: Math.max(PLAY_FIELD_BOUNDS.minY + 0.2, Math.min(PLAY_FIELD_BOUNDS.maxY - 0.3, p.y)),
  };
}

/** Total polyline arc length. */
export function pathLength(pts: readonly RoutePoint2D[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += dist(pts[i - 1], pts[i]);
  return len;
}

/** Step 1: Uniform equidistant resampling for jitter removal. */
export function resampleStroke(raw: readonly RoutePoint2D[], step = 0.42): RoutePoint2D[] {
  if (raw.length <= 1) return raw.map((p) => ({ ...p }));
  const cleaned: RoutePoint2D[] = [{ ...raw[0] }];
  for (let i = 1; i < raw.length; i++) {
    if (dist(cleaned[cleaned.length - 1], raw[i]) >= 0.04) {
      cleaned.push({ ...raw[i] });
    }
  }
  if (cleaned.length <= 1) return cleaned;

  const out: RoutePoint2D[] = [{ ...cleaned[0] }];
  let accum = 0;
  let prev = cleaned[0];
  for (let i = 1; i < cleaned.length; i++) {
    let cur = cleaned[i];
    let d = dist(prev, cur);
    while (accum + d >= step && d > 1e-6) {
      const remain = step - accum;
      const t = remain / d;
      const nx = prev.x + (cur.x - prev.x) * t;
      const ny = prev.y + (cur.y - prev.y) * t;
      const np = { x: nx, y: ny };
      out.push(np);
      prev = np;
      d = dist(prev, cur);
      accum = 0;
    }
    accum += d;
    prev = cur;
  }
  const last = cleaned[cleaned.length - 1];
  if (dist(out[out.length - 1], last) > step * 0.22) {
    out.push({ ...last });
  } else {
    out[out.length - 1] = { ...last };
  }
  return out;
}

/** Perpendicular distance from point P to segment AB. */
function pointToSegmentDist(p: RoutePoint2D, a: RoutePoint2D, b: RoutePoint2D): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1e-8) return dist(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / lenSq));
  return Math.hypot(p.x - (a.x + vx * t), p.y - (a.y + vy * t));
}

/** Step 2: Ramer-Douglas-Peucker (RDP) polygon simplification returning original point indices. */
export function rdpSimplifyIndices(pts: readonly RoutePoint2D[], epsilon = 0.55): number[] {
  if (pts.length <= 2) return pts.map((_, i) => i);

  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;

  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    if (end - start <= 1) continue;
    let maxD = -1;
    let maxIdx = -1;
    for (let i = start + 1; i < end; i++) {
      const d = pointToSegmentDist(pts[i], pts[start], pts[end]);
      if (d > maxD) {
        maxD = d;
        maxIdx = i;
      }
    }
    if (maxD > epsilon && maxIdx > start && maxIdx < end) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }

  const indices: number[] = [];
  for (let i = 0; i < pts.length; i++) {
    if (keep[i]) indices.push(i);
  }
  return indices;
}

/** Unsigned turn deflection angle in radians at vertex B between segments AB and BC. */
function turnAngleRad(a: RoutePoint2D, b: RoutePoint2D, c: RoutePoint2D): number {
  const ax = b.x - a.x;
  const ay = b.y - a.y;
  const bx = c.x - b.x;
  const by = c.y - b.y;
  const la = Math.hypot(ax, ay);
  const lb = Math.hypot(bx, by);
  if (la < 1e-5 || lb < 1e-5) return 0;
  const cos = Math.max(-1, Math.min(1, (ax * bx + ay * by) / (la * lb)));
  return Math.acos(cos);
}

/** Signed turn angle in radians at vertex B. */
function signedTurnAngleRad(a: RoutePoint2D, b: RoutePoint2D, c: RoutePoint2D): number {
  const ax = b.x - a.x;
  const ay = b.y - a.y;
  const bx = c.x - b.x;
  const by = c.y - b.y;
  const cross = ax * by - ay * bx;
  const dot = ax * bx + ay * by;
  return Math.atan2(cross, dot);
}

/** Maximum perpendicular deviation of sub-stroke `pts[i0..i1]` from straight chord `pts[i0] -> pts[i1]`. */
function maxChordDeviation(pts: readonly RoutePoint2D[], i0: number, i1: number): number {
  let maxD = 0;
  for (let i = i0 + 1; i < i1; i++) {
    const d = pointToSegmentDist(pts[i], pts[i0], pts[i1]);
    if (d > maxD) maxD = d;
  }
  return maxD;
}

/** Fits Catmull-Rom spline through sparse anchors, emitting both smooth sampled points & cubic Bezier handles. */
function fitCatmullRomCurve(subPts: readonly RoutePoint2D[]): RecognizedRouteSegment {
  // Select clean evenly spaced anchors along subPts (4..8 control knots)
  const total = pathLength(subPts);
  const knotCount = Math.max(3, Math.min(8, Math.round(total / 2.2) + 1));
  const anchors: RoutePoint2D[] = [];
  for (let k = 0; k < knotCount; k++) {
    const idx = Math.round((k / (knotCount - 1)) * (subPts.length - 1));
    anchors.push({ ...subPts[idx] });
  }

  const sampled: RoutePoint2D[] = [];
  const bezierControls: { cp1: RoutePoint2D; cp2: RoutePoint2D; end: RoutePoint2D }[] = [];
  const tension = 1 / 6;

  for (let i = 0; i < anchors.length - 1; i++) {
    const p0 = anchors[Math.max(0, i - 1)];
    const p1 = anchors[i];
    const p2 = anchors[i + 1];
    const p3 = anchors[Math.min(anchors.length - 1, i + 2)];

    // Exact cubic Bezier conversion of uniform Catmull-Rom segment
    const cp1: RoutePoint2D = {
      x: p1.x + (p2.x - p0.x) * tension,
      y: p1.y + (p2.y - p0.y) * tension,
    };
    const cp2: RoutePoint2D = {
      x: p2.x - (p3.x - p1.x) * tension,
      y: p2.y - (p3.y - p1.y) * tension,
    };
    bezierControls.push({ cp1, cp2, end: { ...p2 } });

    const steps = 6;
    for (let s = 0; s < steps; s++) {
      if (i > 0 && s === 0) continue;
      const t = s / steps;
      const mt = 1 - t;
      const x =
        mt * mt * mt * p1.x +
        3 * mt * mt * t * cp1.x +
        3 * mt * t * t * cp2.x +
        t * t * t * p2.x;
      const y =
        mt * mt * mt * p1.y +
        3 * mt * mt * t * cp1.y +
        3 * mt * t * t * cp2.y +
        t * t * t * p2.y;
      sampled.push({ x: Number(x.toFixed(3)), y: Number(y.toFixed(3)) });
    }
  }
  const endPt = anchors[anchors.length - 1];
  sampled.push({ x: Number(endPt.x.toFixed(3)), y: Number(endPt.y.toFixed(3)) });

  return {
    kind: 'curve',
    points: sampled,
    bezierControls,
  };
}

/**
 * Classifies a continuous sub-stroke (with no interior sharp corners) as straight `polyline` vs smooth `curve`.
 */
function classifySubStroke(subPts: readonly RoutePoint2D[]): RecognizedRouteSegment {
  if (subPts.length <= 2) {
    return {
      kind: 'polyline',
      points: subPts.map((p) => ({ x: Number(p.x.toFixed(3)), y: Number(p.y.toFixed(3)) })),
    };
  }
  const start = subPts[0];
  const end = subPts[subPts.length - 1];
  const chord = dist(start, end);
  const arc = pathLength(subPts);
  const maxDev = maxChordDeviation(subPts, 0, subPts.length - 1);

  // Compute net turning angle across sub-stroke
  let signedSum = 0;
  let absSum = 0;
  for (let i = 1; i < subPts.length - 1; i++) {
    const a = signedTurnAngleRad(subPts[i - 1], subPts[i], subPts[i + 1]);
    signedSum += a;
    absSum += Math.abs(a);
  }
  const netTurnDeg = Math.abs(signedSum) * RAD_TO_DEG;
  const bendRatio = chord > 0.2 ? maxDev / chord : 0;
  const arcRatio = chord > 0.2 ? arc / chord : 1;

  // Straight line if low lateral deviation and small cumulative bend
  const isStraight = (bendRatio < 0.085 && netTurnDeg < 22) || arc < 1.2 || (maxDev < 0.35 && arcRatio < 1.03);
  if (isStraight) {
    return {
      kind: 'polyline',
      points: [
        { x: Number(start.x.toFixed(3)), y: Number(start.y.toFixed(3)) },
        { x: Number(end.x.toFixed(3)), y: Number(end.y.toFixed(3)) },
      ],
    };
  }

  // Smooth curve: monotonic / smooth bending across multiple resampled steps
  if (absSum > 0 && Math.abs(signedSum) / absSum >= 0.45 && subPts.length >= 4) {
    return fitCatmullRomCurve(subPts);
  }

  // Fallback: smooth Catmull-Rom if bending noticeably without sharp internal vertex
  return fitCatmullRomCurve(subPts);
}

/**
 * Primary Entry: Recognizes raw mouse/touch stroke into structured `polyline` / `curve` / `mixed` route.
 */
export function recognizeRouteStroke(
  rawPoints: readonly RoutePoint2D[],
  options: StrokeRecognitionOptions = {},
): CustomPlayerRoute | null {
  const step = options.resampleStep ?? 0.42;
  const rdpEpsilon = options.rdpEpsilon ?? 0.52;
  const sharpAngleRad = (options.sharpAngleDeg ?? 28) * DEG_TO_RAD;
  const shouldClamp = options.clampToField ?? true;

  if (rawPoints.length < 2) return null;
  const src = shouldClamp ? rawPoints.map(clampFieldPoint) : rawPoints.map((p) => ({ ...p }));
  if (pathLength(src) < 0.9) return null;

  const pts = resampleStroke(src, step);
  if (pts.length < 2) return null;

  // Step 2: RDP structural keypoints
  const rdpIdx = rdpSimplifyIndices(pts, rdpEpsilon);

  // Step 3: Identify true sharp corners (deflection >= 28° AND local sharpness higher than smooth arc curvature!)
  // Compare narrow local turn (arm ~ 2 steps) vs wider arm (arm ~ 4 steps) AND check straightness of incoming/outgoing legs.
  const sharpSplits: number[] = [0];
  for (let k = 1; k < rdpIdx.length - 1; k++) {
    const prevIdx = rdpIdx[k - 1];
    const curIdx = rdpIdx[k];
    const nextIdx = rdpIdx[k + 1];

    const legInLen = dist(pts[prevIdx], pts[curIdx]);
    const legOutLen = dist(pts[curIdx], pts[nextIdx]);
    if (legInLen < 0.85 || legOutLen < 0.85) continue;

    // Measure local angle right around curIdx (narrow arm) to distinguish a crisp corner from a wide smooth arc!
    const armIn = Math.max(prevIdx, curIdx - 2);
    const armOut = Math.min(nextIdx, curIdx + 2);
    const localAngle = turnAngleRad(pts[armIn], pts[curIdx], pts[armOut]);
    const macroAngle = turnAngleRad(pts[prevIdx], pts[curIdx], pts[nextIdx]);

    const devIn = maxChordDeviation(pts, prevIdx, curIdx) / Math.max(0.5, legInLen);
    const devOut = maxChordDeviation(pts, curIdx, nextIdx) / Math.max(0.5, legOutLen);

    // Smooth circular arcs have small localAngle (~10°-18° over 0.8yd) even if macroAngle is 55°;
    // Crisp football cuts (Slant/Out/In/Post/Corner/Zig) concentrate turn right at the corner vertex!
    const isSharpLocalVertex = localAngle >= sharpAngleRad * 0.88 && macroAngle >= sharpAngleRad;
    const legsAreStraight = devIn < 0.095 && devOut < 0.095;
    const isHardKink = localAngle >= 38 * DEG_TO_RAD;

    if (isHardKink || (isSharpLocalVertex && legsAreStraight)) {
      sharpSplits.push(curIdx);
    }
  }
  sharpSplits.push(pts.length - 1);

  // Step 4: Classify each sub-run between verified sharp corners, and merge adjacent polyline runs
  const rawSegments: RecognizedRouteSegment[] = [];
  for (let s = 0; s < sharpSplits.length - 1; s++) {
    const i0 = sharpSplits[s];
    const i1 = sharpSplits[s + 1];
    if (i1 <= i0) continue;
    const sub = pts.slice(i0, i1 + 1);
    const seg = classifySubStroke(sub);
    const prevSeg = rawSegments[rawSegments.length - 1];
    if (prevSeg && prevSeg.kind === 'polyline' && seg.kind === 'polyline') {
      // Merge consecutive straight polyline legs into one crisp multi-vertex polyline!
      prevSeg.points.push(...seg.points.slice(1));
    } else {
      rawSegments.push(seg);
    }
  }

  if (rawSegments.length === 0) return null;

  // Step 5: Flatten sampledPoints & compute arrow angle + summaryKind
  const sampledPoints: RoutePoint2D[] = [];
  for (const seg of rawSegments) {
    for (const p of seg.points) {
      const clamped = shouldClamp ? clampFieldPoint(p) : p;
      const last = sampledPoints[sampledPoints.length - 1];
      if (!last || dist(last, clamped) >= 0.05) {
        sampledPoints.push({ x: Number(clamped.x.toFixed(3)), y: Number(clamped.y.toFixed(3)) });
      }
    }
  }
  if (sampledPoints.length < 2) return null;

  const last = sampledPoints[sampledPoints.length - 1];
  const prev = sampledPoints[sampledPoints.length - 2];
  const endArrowAngle = Math.atan2(last.y - prev.y, last.x - prev.x);

  const hasPoly = rawSegments.some((s) => s.kind === 'polyline');
  const hasCurve = rawSegments.some((s) => s.kind === 'curve');
  const summaryKind = hasPoly && hasCurve ? 'mixed' : hasCurve ? 'curve' : 'polyline';

  return {
    segments: rawSegments,
    sampledPoints,
    endArrowAngle,
    summaryKind,
  };
}

/** Human-friendly Chinese badge label for the recognized route kind. */
export function routeKindBadgeText(kind: CustomPlayerRoute['summaryKind']): string {
  if (kind === 'polyline') return '已识别：折线';
  if (kind === 'curve') return '已识别：曲线';
  return '已识别：混合（折线+曲线）';
}
