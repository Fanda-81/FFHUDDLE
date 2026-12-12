import {loadDefenses} from './defenseStorage';
import {compileDefense} from '../defense/CustomDefenseExecutor';
import type {CustomDefensivePlay} from './customDefenseTypes';
import {paintDefense} from './defenseDiagram';
/**
 * Zero-Dependency 2x Offscreen 2D Canvas Playbook Image Exporter (src/playbook/PlaybookImageExporter.ts)
 *
 * Exports either:
 *   - 'custom': Player-created offensive and defensive cards
 *   - 'all':    All preset offense plays + all preset defense plans + all player hand-drawn plays
 * Renders FF-HUDDLE's charcoal/orange athletic header + 3-column beige graph-paper grid cards
 * with exact polylines, cubic-Bezier curves, 6/9-zone highlights, snap arrows, and mirror support.
 */

import {
  DEFENSE_PLANS,
  DEFENSE_SLOTS,
  mirrorDefensePlan,
  mirrorOffensePlay,
  OFFENSE_PLAYS,
  ROUTE_OFFSETS,
  type DefensePlan,
  type OffensePlaySpec,
  type OffenseSlot,
} from '../core/playbook';
import {
  CUSTOM_ROLE_META,
  findZoneCell,
  getZoneCells,
  mirrorPlay,
  PLAY_FIELD_BOUNDS,
  type CustomOffensivePlay,
  type RoutePoint2D,
} from './customPlayTypes';

export type PlaybookExportScope = 'custom' | 'all';

export type PlaybookExportEntry =
  | { kind: 'custom'; play: CustomOffensivePlay }
  | { kind: 'offense'; play: OffensePlaySpec }
  | { kind: 'defense'; plan: DefensePlan };

export interface PlaybookExportPlan {
  scope: PlaybookExportScope;
  mirrored: boolean;
  filename: string;
  entries: PlaybookExportEntry[];
  columns: number;
  rows: number;
  logicalWidth: number;
  logicalHeight: number;
  pixelRatio: number;
}

export interface PlaybookExportResult {
  ok: boolean;
  reason?: string;
  filename?: string;
  width?: number;
  height?: number;
  count?: number;
  dataUrl?: string;
}

export const EMPTY_CUSTOM_EXPORT_MSG = '暂无手绘战术，请先绘制并保存后再导出';

const SLOT_COLORS: Record<OffenseSlot, string> = {
  QB: '#16A34A',
  C: '#D97706',
  X: '#0284C7',
  Y: '#7C3AED',
  Z: '#E11D48',
};

const LAYOUT = {
  cardW: 360,
  cardH: 296,
  gapX: 22,
  gapY: 22,
  padX: 34,
  padBottom: 38,
  headerH: 112,
  pixelRatio: 2,
} as const;

/** Builds a deterministic export layout plan (pure function, safe for Node unit tests). */
export function buildPlaybookExportPlan(
  scope: PlaybookExportScope,
  customPlays: readonly CustomOffensivePlay[],
  mirrored = false,
  drawings:readonly CustomDefensivePlay[]=[],
): PlaybookExportPlan {
  const entries: PlaybookExportEntry[] = [];
  if (scope === 'custom') {
    for (const cp of customPlays) {
      entries.push({ kind: 'custom', play: mirrored ? mirrorPlay(cp) : cp });
    }
  } else {
    for (const cp of customPlays) {
      entries.push({ kind: 'custom', play: mirrored ? mirrorPlay(cp) : cp });
    }
    for (const op of OFFENSE_PLAYS) {
      entries.push({ kind: 'offense', play: mirrored ? mirrorOffensePlay(op) : op });
    }
    for (const dp of DEFENSE_PLANS) {
      entries.push({ kind: 'defense', plan: mirrored ? mirrorDefensePlan(dp) : dp });
    }
  }

  for(const drawing of drawings)entries.push({kind:'defense',plan:compileDefense(drawing,mirrored)});
  const columns = Math.min(3, Math.max(1, entries.length));
  const rows = Math.max(1, Math.ceil(entries.length / columns));
  const gridW = columns * LAYOUT.cardW + (columns - 1) * LAYOUT.gapX;
  const gridH = rows * LAYOUT.cardH + (rows - 1) * LAYOUT.gapY;
  const logicalWidth = Math.max(760, gridW + LAYOUT.padX * 2);
  const logicalHeight = LAYOUT.headerH + 26 + gridH + LAYOUT.padBottom;
  const mirrorTag = mirrored ? '-镜像' : '';
  const filename =
    scope === 'custom'
      ? `FF-HUDDLE-手绘战术图${mirrorTag}.png`
      : `FF-HUDDLE-全部战术图${mirrorTag}.png`;

  return {
    scope,
    mirrored,
    filename,
    entries,
    columns,
    rows,
    logicalWidth,
    logicalHeight,
    pixelRatio: LAYOUT.pixelRatio,
  };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function drawArrowhead(
  ctx: CanvasRenderingContext2D,
  tipX: number,
  tipY: number,
  prevX: number,
  prevY: number,
  color: string,
  size = 8,
): void {
  const angle = Math.atan2(tipY - prevY, tipX - prevX);
  const a1 = angle + Math.PI * 0.8;
  const a2 = angle - Math.PI * 0.8;
  ctx.save();
  ctx.fillStyle = color;
  ctx.strokeStyle = '#161224';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(tipX, tipY);
  ctx.lineTo(tipX + Math.cos(a1) * size, tipY + Math.sin(a1) * size);
  ctx.lineTo(tipX + Math.cos(a2) * size, tipY + Math.sin(a2) * size);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  bg: string,
  fg: string,
): number {
  ctx.save();
  ctx.font = '800 11px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
  const tw = ctx.measureText(text).width;
  const pw = tw + 14;
  const ph = 20;
  drawRoundedRect(ctx, x, y, pw, ph, 10);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.strokeStyle = '#161224';
  ctx.lineWidth = 1.25;
  ctx.stroke();
  ctx.fillStyle = fg;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(text, x + 7, y + ph * 0.52);
  ctx.restore();
  return pw + 6;
}

function drawPaperBoardBackground(
  ctx: CanvasRenderingContext2D,
  bx: number,
  by: number,
  bw: number,
  bh: number,
): void {
  ctx.save();
  drawRoundedRect(ctx, bx, by, bw, bh, 10);
  ctx.fillStyle = '#FCF7E8';
  ctx.fill();
  ctx.clip();

  // Subtle graph-paper grid lines
  ctx.strokeStyle = 'rgba(30, 41, 59, 0.08)';
  ctx.lineWidth = 1;
  const step = 18;
  ctx.beginPath();
  for (let gx = bx + step; gx < bx + bw; gx += step) {
    ctx.moveTo(gx, by);
    ctx.lineTo(gx, by + bh);
  }
  for (let gy = by + step; gy < by + bh; gy += step) {
    ctx.moveTo(bx, gy);
    ctx.lineTo(bx + bw, gy);
  }
  ctx.stroke();
  ctx.restore();

  drawRoundedRect(ctx, bx, by, bw, bh, 10);
  ctx.strokeStyle = '#161224';
  ctx.lineWidth = 1.6;
  ctx.stroke();
}

function drawCustomPlayBoard(
  ctx: CanvasRenderingContext2D,
  play: CustomOffensivePlay,
  bx: number,
  by: number,
  bw: number,
  bh: number,
): void {
  drawPaperBoardBackground(ctx, bx, by, bw, bh);
  const padX = 16;
  const padTop = 14;
  const padBot = 14;
  const mapPt = (pt: RoutePoint2D) => {
    const nx = (pt.x - PLAY_FIELD_BOUNDS.minX) / (PLAY_FIELD_BOUNDS.maxX - PLAY_FIELD_BOUNDS.minX);
    const ny = (pt.y - PLAY_FIELD_BOUNDS.minY) / (PLAY_FIELD_BOUNDS.maxY - PLAY_FIELD_BOUNDS.minY);
    return {
      x: bx + padX + nx * (bw - padX * 2),
      y: by + bh - padBot - ny * (bh - padTop - padBot),
    };
  };

  // Highlight active 6/9-zone cells
  const cells = getZoneCells(play.zoneGridMode);
  const roamMap = new Map<string, OffenseSlot>();
  for (const pl of play.players) {
    if (pl.role === 'ZONE_ROAM' && pl.targetZoneId) roamMap.set(pl.targetZoneId, pl.slot);
  }
  if (roamMap.size > 0) {
    for (const cell of cells) {
      const ownerSlot = roamMap.get(cell.id);
      const tl = mapPt({ x: cell.minX, y: cell.maxY });
      const br = mapPt({ x: cell.maxX, y: cell.minY });
      ctx.save();
      ctx.fillStyle = ownerSlot ? 'rgba(16, 185, 129, 0.24)' : 'rgba(148, 163, 184, 0.06)';
      ctx.strokeStyle = ownerSlot ? '#059669' : 'rgba(100, 116, 139, 0.22)';
      ctx.lineWidth = ownerSlot ? 1.5 : 0.8;
      ctx.setLineDash(ownerSlot ? [] : [3, 3]);
      ctx.fillRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
      ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
      if (ownerSlot) {
        ctx.setLineDash([]);
        ctx.fillStyle = '#047857';
        ctx.font = '800 10px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${ownerSlot}·${cell.shortLabel}`, (tl.x + br.x) * 0.5, (tl.y + br.y) * 0.5);
      }
      ctx.restore();
    }
  }

  // LOS line
  const losY = mapPt({ x: 0, y: 0 }).y;
  ctx.save();
  ctx.strokeStyle = '#2563EB';
  ctx.lineWidth = 1.8;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.moveTo(bx + 8, losY);
  ctx.lineTo(bx + bw - 8, losY);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = '#2563EB';
  ctx.font = '800 9px system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('LOS', bx + bw - 10, losY - 4);
  ctx.restore();

  // Snap arrow (C -> snapTargetSlot)
  const centerCfg = play.players.find((p) => p.slot === 'C');
  const snapCfg = play.players.find((p) => p.slot === play.snapTargetSlot);
  if (centerCfg && snapCfg) {
    const p0 = mapPt(centerCfg.initialOffset);
    const p1 = mapPt(snapCfg.initialOffset);
    ctx.save();
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.stroke();
    ctx.restore();
    drawArrowhead(ctx, p1.x, p1.y, p0.x, p0.y, '#F59E0B', 6.5);
  }

  // Player routes (preserving exact polyline & cubic-Bezier curve segments)
  for (const pl of play.players) {
    const col = pl.role === 'RUN_CARRIER' ? '#EF4444' : SLOT_COLORS[pl.slot];
    if (pl.role === 'ZONE_ROAM' && pl.targetZoneId) {
      const cell = findZoneCell(play.zoneGridMode, pl.targetZoneId);
      if (cell) {
        const p0 = mapPt(pl.initialOffset);
        const p1 = mapPt({ x: (cell.minX + cell.maxX) * 0.5, y: (cell.minY + cell.maxY) * 0.5 });
        ctx.save();
        ctx.strokeStyle = '#10B981';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 3]);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
        ctx.restore();
        drawArrowhead(ctx, p1.x, p1.y, p0.x, p0.y, '#10B981', 7);
      }
      continue;
    }
    if (!pl.route || pl.route.sampledPoints.length < 2) continue;
    ctx.save();
    ctx.strokeStyle = col;
    ctx.lineWidth = pl.role === 'RUN_CARRIER' ? 2.8 : 2.3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (pl.role === 'RUN_CARRIER') ctx.setLineDash([5, 3]);
    ctx.beginPath();
    let started = false;
    for (const seg of pl.route.segments) {
      if (seg.points.length === 0) continue;
      const p0 = mapPt(seg.points[0]);
      if (!started) {
        ctx.moveTo(p0.x, p0.y);
        started = true;
      } else {
        ctx.lineTo(p0.x, p0.y);
      }
      if (seg.kind === 'curve' && seg.bezierControls && seg.bezierControls.length > 0) {
        for (const b of seg.bezierControls) {
          const c1 = mapPt(b.cp1);
          const c2 = mapPt(b.cp2);
          const end = mapPt(b.end);
          ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, end.x, end.y);
        }
      } else {
        for (let i = 1; i < seg.points.length; i++) {
          const pi = mapPt(seg.points[i]);
          ctx.lineTo(pi.x, pi.y);
        }
      }
    }
    ctx.stroke();
    ctx.restore();

    const sp = pl.route.sampledPoints;
    const tip = mapPt(sp[sp.length - 1]);
    const prev = mapPt(sp[Math.max(0, sp.length - 2)]);
    drawArrowhead(ctx, tip.x, tip.y, prev.x, prev.y, col, 7.5);
  }

  // Player tokens
  for (const pl of play.players) {
    const pos = mapPt(pl.initialOffset);
    const col = pl.slot === play.snapTargetSlot ? '#16A34A' : SLOT_COLORS[pl.slot];
    ctx.save();
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, 9.5, 0, Math.PI * 2);
    ctx.fillStyle = col;
    ctx.fill();
    ctx.strokeStyle = '#161224';
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '900 8.5px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(pl.slot, pos.x, pos.y + 0.5);
    ctx.restore();
  }
}

function drawOffensePresetBoard(
  ctx: CanvasRenderingContext2D,
  play: OffensePlaySpec,
  bx: number,
  by: number,
  bw: number,
  bh: number,
): void {
  drawPaperBoardBackground(ctx, bx, by, bw, bh);
  const losY = by + bh * 0.74;
  const sx = (x: number) => bx + bw * 0.5 + (x / 13.5) * (bw * 0.42);
  const sy = (depthYards: number) => Math.max(by + 12, Math.min(by + bh - 12, losY - depthYards * (bh * 0.026)));
  const mirrorMul = play.mirrored ? -1 : 1;

  // LOS dashed line
  ctx.save();
  ctx.strokeStyle = '#2563EB';
  ctx.lineWidth = 1.8;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.moveTo(bx + 8, losY);
  ctx.lineTo(bx + bw - 8, losY);
  ctx.stroke();
  ctx.restore();

  // Handoff arc for run plays
  if (play.kind === 'run' && play.rbSlot) {
    const qb = play.formation.QB;
    const rb = play.formation[play.rbSlot];
    const qx = sx(qb.x), qy = losY - qb.dz * (bh * 0.027);
    const rx = sx(rb.x), ry = losY - rb.dz * (bh * 0.027);
    ctx.save();
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(qx, qy);
    ctx.quadraticCurveTo((qx + rx) * 0.5 + 12 * mirrorMul, (qy + ry) * 0.5 + 6, rx, ry);
    ctx.stroke();
    ctx.restore();
  }

  for (const slot of ['C', 'X', 'Y', 'Z'] as const) {
    const start = play.formation[slot];
    const p0x = sx(start.x);
    const p0y = losY - start.dz * (bh * 0.027);
    const offsets = ROUTE_OFFSETS[play.routes[slot]] ?? ROUTE_OFFSETS.go;
    const pts: [number, number][] = [[p0x, p0y]];
    for (const [ox, oy] of offsets) {
      pts.push([
        Math.max(bx + 12, Math.min(bx + bw - 12, sx(start.x + ox * mirrorMul))),
        sy(oy),
      ]);
    }
    const isRb = play.kind === 'run' && play.rbSlot === slot;
    const col = isRb ? '#DC2626' : SLOT_COLORS[slot];
    ctx.save();
    ctx.strokeStyle = col;
    ctx.lineWidth = isRb ? 2.8 : 2.3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (isRb) ctx.setLineDash([5, 3]);
    ctx.beginPath();
    pts.forEach(([x, y], idx) => (idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.stroke();
    ctx.restore();
    const last = pts[pts.length - 1];
    const prev = pts[pts.length - 2] ?? pts[0];
    drawArrowhead(ctx, last[0], last[1], prev[0], prev[1], col, 7.5);
  }

  for (const slot of ['QB', 'C', 'X', 'Y', 'Z'] as const) {
    const f = play.formation[slot];
    const cx = sx(f.x);
    const cy = losY - f.dz * (bh * 0.027);
    const col = slot === 'QB' ? '#1E293B' : SLOT_COLORS[slot];
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, 9, 0, Math.PI * 2);
    ctx.fillStyle = col;
    ctx.fill();
    ctx.strokeStyle = '#161224';
    ctx.lineWidth = 1.7;
    ctx.stroke();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '900 8.5px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(slot, cx, cy + 0.5);
    ctx.restore();
  }
}

function drawDefensePresetBoard(
  ctx: CanvasRenderingContext2D,
  plan: DefensePlan,
  bx: number,
  by: number,
  bw: number,
  bh: number,
): void {
  drawPaperBoardBackground(ctx, bx, by, bw, bh);
  const losY = by + bh * 0.80;
  const sx = (x: number) => bx + bw * 0.5 + (x / 13.5) * (bw * 0.42);
  const sy = (d: number) => Math.max(by + 14, Math.min(by + bh - 12, losY - d * (bh * 0.023)));

  if (plan.isRedZonePlay) {
    ctx.save();
    ctx.fillStyle = 'rgba(239, 68, 68, 0.08)';
    ctx.fillRect(bx + 4, by + 4, bw - 8, bh * 0.42);
    ctx.fillStyle = '#DC2626';
    ctx.font = '900 9px system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('RED ZONE', bx + bw - 10, by + 16);
    ctx.restore();
  }

  // LOS line
  ctx.save();
  ctx.strokeStyle = '#DC2626';
  ctx.lineWidth = 1.8;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.moveTo(bx + 8, losY);
  ctx.lineTo(bx + bw - 8, losY);
  ctx.stroke();
  ctx.restore();

  for (const slot of DEFENSE_SLOTS) {
    const [x, d] = plan.starts[slot];
    const px = sx(x);
    const py = sy(d);
    const asg = plan.assignments[slot];
    const isBlitz = plan.blitzers.includes(slot);
    if (asg.zone) {
      const x1 = sx(Math.min(asg.zone.a[0], asg.zone.b[0]));
      const x2 = sx(Math.max(asg.zone.a[0], asg.zone.b[0]));
      const yTop = sy(Math.min(26, Math.max(asg.zone.a[1], asg.zone.b[1])));
      const yBot = sy(Math.min(asg.zone.a[1], asg.zone.b[1]));
      const cx = (x1 + x2) * 0.5;
      const cy = (yTop + yBot) * 0.5;
      const rx = Math.max(18, (x2 - x1) * 0.45);
      const ry = Math.max(12, Math.abs(yBot - yTop) * 0.44);
      const isRobber = !asg.deep && Math.abs((asg.zone.a[0] + asg.zone.b[0]) * 0.5) < 1.5;
      const fill = asg.deep ? 'rgba(37, 99, 235, 0.22)' : isRobber ? 'rgba(245, 158, 11, 0.24)' : 'rgba(16, 185, 129, 0.22)';
      const stroke = asg.deep ? '#1D4ED8' : isRobber ? '#D97706' : '#059669';
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.restore();
      if (Math.hypot(cx - px, cy - py) > 6) {
        ctx.save();
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(cx, cy);
        ctx.stroke();
        ctx.restore();
        drawArrowhead(ctx, cx, cy, px, py, stroke, 6);
      }
    } else if (isBlitz) {
      const tx = bx + bw * 0.5;
      const ty = losY + 12;
      ctx.save();
      ctx.strokeStyle = '#DC2626';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      ctx.restore();
      drawArrowhead(ctx, tx, ty, px, py, '#DC2626', 7);
    } else {
      ctx.save();
      ctx.strokeStyle = '#9333EA';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px, losY - 5);
      ctx.stroke();
      ctx.restore();
    }

    // Defender X mark
    const col = isBlitz ? '#DC2626' : asg.deep ? '#1D4ED8' : '#1E293B';
    ctx.save();
    ctx.strokeStyle = col;
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(px - 6, py - 6);
    ctx.lineTo(px + 6, py + 6);
    ctx.moveTo(px + 6, py - 6);
    ctx.lineTo(px - 6, py + 6);
    ctx.stroke();
    ctx.restore();
  }
}

/** Renders the complete high-res tactical manual onto any 2D canvas context. */
export function renderPlaybookToContext(
  ctx: CanvasRenderingContext2D,
  plan: PlaybookExportPlan,
): void {
  const { logicalWidth: W, logicalHeight: H, entries, columns } = plan;

  // 1. Warm athletic blueprint backdrop
  ctx.fillStyle = '#F2EFE6';
  ctx.fillRect(0, 0, W, H);

  // Subtle background grid
  ctx.save();
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.045)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x < W; x += 28) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
  }
  for (let y = 0; y < H; y += 28) {
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
  }
  ctx.stroke();
  ctx.restore();

  // 2. Charcoal + Blazing Orange Athletic Header Banner
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, 0, W, LAYOUT.headerH);
  ctx.fillStyle = '#FF5E1A';
  ctx.fillRect(0, LAYOUT.headerH - 6, W, 6);

  // Diagonal orange sport stripe
  ctx.save();
  ctx.fillStyle = 'rgba(255, 94, 26, 0.16)';
  ctx.beginPath();
  ctx.moveTo(W - 220, 0);
  ctx.lineTo(W, 0);
  ctx.lineTo(W, LAYOUT.headerH - 6);
  ctx.lineTo(W - 270, LAYOUT.headerH - 6);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.fillStyle = '#FF5E1A';
  ctx.font = '900 13px system-ui, sans-serif';
  ctx.textBaseline = 'top';
  ctx.fillText('FF-HUDDLE // OFFICIAL COACH PLAYBOOK', LAYOUT.padX, 20);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '900 30px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
  ctx.fillText('FF-HUDDLE · 战术手册', LAYOUT.padX, 42);
  ctx.restore();

  // Right header scope pill & count
  const scopeText = plan.scope === 'custom' ? '手绘战术' : '全部战术';
  const countText = `共 ${entries.length} 套战术${plan.mirrored ? ' · 镜像视角' : ''}`;
  ctx.save();
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#FF5E1A';
  ctx.font = '900 16px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(scopeText, W - LAYOUT.padX, 30);
  ctx.fillStyle = '#CBD5E1';
  ctx.font = '700 13px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(countText, W - LAYOUT.padX, 56);
  ctx.restore();

  // 3. Multi-column centered grid of tactical cards
  const gridW = columns * LAYOUT.cardW + (columns - 1) * LAYOUT.gapX;
  const startX = (W - gridW) * 0.5;
  const startY = LAYOUT.headerH + 26;

  entries.forEach((entry, idx) => {
    const row = Math.floor(idx / columns);
    const col = idx % columns;
    const cx = startX + col * (LAYOUT.cardW + LAYOUT.gapX);
    const cy = startY + row * (LAYOUT.cardH + LAYOUT.gapY);

    // Comic drop shadow
    ctx.save();
    drawRoundedRect(ctx, cx + 5, cy + 5, LAYOUT.cardW, LAYOUT.cardH, 14);
    ctx.fillStyle = '#161224';
    ctx.fill();
    ctx.restore();

    // Card frame
    ctx.save();
    drawRoundedRect(ctx, cx, cy, LAYOUT.cardW, LAYOUT.cardH, 14);
    ctx.fillStyle = '#FFFDF7';
    ctx.fill();
    ctx.strokeStyle = '#161224';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.restore();

    // Card top row: index + title
    const title =
      entry.kind === 'custom'
        ? entry.play.name
        : entry.kind === 'offense'
          ? entry.play.name
          : entry.plan.name;
    const idxLabel = String(idx + 1).padStart(2, '0');

    ctx.save();
    drawRoundedRect(ctx, cx + 14, cy + 12, 30, 22, 6);
    ctx.fillStyle = '#161224';
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '900 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(idxLabel, cx + 29, cy + 23.5);

    ctx.fillStyle = '#161224';
    ctx.font = '900 16px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(title.slice(0, 16), cx + 52, cy + 23.5);
    ctx.restore();

    // Board diagram
    const bx = cx + 14;
    const by = cy + 44;
    const bw = LAYOUT.cardW - 28;
    const bh = 204;
    if (entry.kind === 'custom') {
      drawCustomPlayBoard(ctx, entry.play, bx, by, bw, bh);
    } else if (entry.kind === 'offense') {
      drawOffensePresetBoard(ctx, entry.play, bx, by, bw, bh);
    } else {
      if(entry.plan.custom){
        ctx.save();ctx.translate(bx,by);ctx.beginPath();ctx.rect(0,0,bw,bh);ctx.clip();
        paintDefense(ctx,entry.plan.custom,bw,bh);ctx.restore();
      }else drawDefensePresetBoard(ctx, entry.plan, bx, by, bw, bh);
    }

    // Bottom badges
    let tagX = cx + 14;
    const tagY = cy + LAYOUT.cardH - 34;
    if (entry.kind === 'custom') {
      tagX += drawPill(ctx, tagX, tagY, '手绘战术', '#FF5E1A', '#FFFFFF');
      tagX += drawPill(ctx, tagX, tagY, `开球→${entry.play.snapTargetSlot}`, '#FEF3C7', '#92400E');
      if (entry.play.isRunPlay) {
        tagX += drawPill(ctx, tagX, tagY, '含跑球·禁跑区限', '#FEE2E2', '#B91C1C');
      } else {
        const roam = entry.play.players.filter((p) => p.role === 'ZONE_ROAM').length;
        if (roam > 0) {
          tagX += drawPill(ctx, tagX, tagY, `${entry.play.zoneGridMode === '9-zone' ? '9区' : '6区'}寻空×${roam}`, '#D1FAE5', '#065F46');
        } else {
          const strictCount = entry.play.players.filter((p) => p.role === 'STRICT_ROUTE').length;
          tagX += drawPill(ctx, tagX, tagY, `${CUSTOM_ROLE_META.STRICT_ROUTE.short}×${strictCount}`, '#DBEAFE', '#1E40AF');
        }
      }
    } else if (entry.kind === 'offense') {
      tagX += drawPill(ctx, tagX, tagY, entry.play.kind === 'run' ? '预设跑球' : '预设进攻', '#1E293B', '#FFFFFF');
      if (entry.play.kind === 'run') {
        tagX += drawPill(ctx, tagX, tagY, '5码禁跑区限', '#FEE2E2', '#B91C1C');
      }
      if (entry.play.mirrored) {
        tagX += drawPill(ctx, tagX, tagY, '⇄ 镜像', '#E0E7FF', '#3730A3');
      }
    } else {
      tagX += drawPill(ctx, tagX, tagY, entry.plan.custom?'手绘防守':entry.plan.isRedZonePlay ? '红区防守' : '预设防守', '#1D4ED8', '#FFFFFF');
      if (entry.plan.mirrored) {
        tagX += drawPill(ctx, tagX, tagY, '⇄ 镜像', '#E0E7FF', '#3730A3');
      }
    }
  });
}

/** Renders the requested playbook scope to a 2x PNG and triggers instant browser download. */
export async function exportPlaybookAsPng(
  scope: PlaybookExportScope,
  customPlays: readonly CustomOffensivePlay[],
  mirrored = false,
): Promise<PlaybookExportResult> {
  const drawings=loadDefenses();
  if (scope === 'custom' && customPlays.length === 0 && !drawings.length) {
    return { ok: false, reason: EMPTY_CUSTOM_EXPORT_MSG };
  }
  const plan = buildPlaybookExportPlan(scope, customPlays, mirrored,drawings);
  if (typeof document === 'undefined') {
    return { ok: false, reason: '当前环境不支持 Canvas 渲染' };
  }

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(plan.logicalWidth * plan.pixelRatio);
  canvas.height = Math.round(plan.logicalHeight * plan.pixelRatio);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { ok: false, reason: '无法初始化 2D 画布上下文' };
  }
  ctx.scale(plan.pixelRatio, plan.pixelRatio);
  renderPlaybookToContext(ctx, plan);

  const triggerDownload = (href: string, revokeAfter: boolean) => {
    const link = document.createElement('a');
    link.download = plan.filename;
    link.href = href;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
    if (revokeAfter) {
      window.setTimeout(() => URL.revokeObjectURL(href), 4000);
    }
  };

  if (typeof canvas.toBlob === 'function') {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
    if (blob) {
      const url = URL.createObjectURL(blob);
      triggerDownload(url, true);
      return {
        ok: true,
        filename: plan.filename,
        width: canvas.width,
        height: canvas.height,
        count: plan.entries.length,
      };
    }
  }

  const dataUrl = canvas.toDataURL('image/png');
  triggerDownload(dataUrl, false);
  return {
    ok: true,
    filename: plan.filename,
    width: canvas.width,
    height: canvas.height,
    count: plan.entries.length,
    dataUrl,
  };
}
