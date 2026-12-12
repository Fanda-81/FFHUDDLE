/**
 * Interactive Hand-Drawn Tactical Playbook Modal (src/playbook/PlayDrawerModal.tsx)
 *
 * Supports PC mouse drag + Mobile single-finger touch drawing on FF-HUDDLE's beige grid paper board:
 *   - Automatic Polyline vs Smooth Cubic-Bezier Curve recognition (`StrokeRecognizer.ts`)
 *   - Draggable legal formation positioning + one-click Snap Target (`设为开球目标`) with Center->Target snap arrow
 *   - 4 Core Responsibilities: STRICT_ROUTE / ZONE_ROAM (6-zone & 9-zone clickable grid) / STAY_BEHIND_LOS / RUN_CARRIER
 *   - Real-time IFAF validation: blocks RUN_CARRIER on Snap Target & blocks RUN_CARRIER inside 5-yard No-Run Zone
 *   - Also exports `drawCustomPlaySvg(play)` for Playbook card previews!
 */

import './play_drawer.css';
import { OFFENSE_SLOTS, type OffenseSlot } from '../core/playbook';
import {
  clampFormationOffset,
  clampRouteBehindLos,
  clientPointToPlayField,
  createBlankCustomPlay,
  CUSTOM_ROLE_META,
  deleteCustomPlay,
  findZoneCell,
  getZoneCells,
  mirrorPlay,
  NO_RUN_ZONE_LOCK_ERR,
  normalizeCustomPlay,
  PLAY_FIELD_BOUNDS,
  playFieldToCanvas,
  upsertCustomPlay,
  validatePlayerRoleAssignment,
  type CustomOffensivePlay,
  type CustomPlayerConfig,
  type CustomPlayerRole,
  type CustomPlayerRoute,
  type RoutePoint2D,
  type SnapTargetSlot,
} from './customPlayTypes';
export { clientPointToPlayField, playFieldToCanvas };
import { recognizeRouteStroke, routeKindBadgeText } from './StrokeRecognizer';

const SVG_W = 420;
const SVG_H = 380;
const PAD_X = 24;
const PAD_TOP = 34;
const PAD_BOTTOM = 18;

const SLOT_COLORS: Record<OffenseSlot, string> = {
  QB: '#16A34A',
  C: '#D97706',
  X: '#0284C7',
  Y: '#7C3AED',
  Z: '#E11D48',
};

function playToSvg(p: RoutePoint2D, w = SVG_W, h = SVG_H, padX = PAD_X, padTop = PAD_TOP, padBot = PAD_BOTTOM): { x: number; y: number } {
  const usableW = w - padX * 2;
  const usableH = h - padTop - padBot;
  const nx = (p.x - PLAY_FIELD_BOUNDS.minX) / (PLAY_FIELD_BOUNDS.maxX - PLAY_FIELD_BOUNDS.minX);
  const ny = (p.y - PLAY_FIELD_BOUNDS.minY) / (PLAY_FIELD_BOUNDS.maxY - PLAY_FIELD_BOUNDS.minY);
  return {
    x: padX + nx * usableW,
    y: h - padBot - ny * usableH,
  };
}

/** Builds clean SVG path `d` string preserving crisp polylines & smooth cubic Bezier curves. */
function buildRouteSvgPath(
  route: CustomPlayerRoute,
  mapPt: (p: RoutePoint2D) => { x: number; y: number },
): string {
  const parts: string[] = [];
  let started = false;
  for (const seg of route.segments) {
    if (seg.points.length === 0) continue;
    const p0 = mapPt(seg.points[0]);
    if (!started) {
      parts.push(`M ${p0.x.toFixed(1)} ${p0.y.toFixed(1)}`);
      started = true;
    } else {
      parts.push(`L ${p0.x.toFixed(1)} ${p0.y.toFixed(1)}`);
    }
    if (seg.kind === 'curve' && seg.bezierControls && seg.bezierControls.length > 0) {
      for (const b of seg.bezierControls) {
        const c1 = mapPt(b.cp1);
        const c2 = mapPt(b.cp2);
        const end = mapPt(b.end);
        parts.push(
          `C ${c1.x.toFixed(1)} ${c1.y.toFixed(1)}, ${c2.x.toFixed(1)} ${c2.y.toFixed(1)}, ${end.x.toFixed(1)} ${end.y.toFixed(1)}`,
        );
      }
    } else {
      for (let i = 1; i < seg.points.length; i++) {
        const pi = mapPt(seg.points[i]);
        parts.push(`L ${pi.x.toFixed(1)} ${pi.y.toFixed(1)}`);
      }
    }
  }
  return parts.join(' ');
}

function buildArrowheadSvg(
  tip: { x: number; y: number },
  prev: { x: number; y: number },
  color: string,
  size = 9,
): string {
  const angle = Math.atan2(tip.y - prev.y, tip.x - prev.x);
  const a1 = angle + Math.PI * 0.8;
  const a2 = angle - Math.PI * 0.8;
  const x1 = tip.x + Math.cos(a1) * size;
  const y1 = tip.y + Math.sin(a1) * size;
  const x2 = tip.x + Math.cos(a2) * size;
  const y2 = tip.y + Math.sin(a2) * size;
  return `<polygon points="${tip.x.toFixed(1)},${tip.y.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}" fill="${color}" stroke="#161224" stroke-width="1" stroke-linejoin="round"/>`;
}

/**
 * Renders a crisp compact SVG preview thumbnail of any `CustomOffensivePlay` for the Playbook card grid!
 */
export function drawCustomPlaySvg(play: CustomOffensivePlay): string {
  const W = 200;
  const H = 124;
  const mapPt = (p: RoutePoint2D) => playToSvg(p, W, H, 12, 14, 10);
  const losY = mapPt({ x: 0, y: 0 }).y;
  const endzoneY = mapPt({ x: 0, y: 20.5 }).y;

  const zonesHtml: string[] = [];
  const routesHtml: string[] = [];
  const playersHtml: string[] = [];

  const cCfg = play.players.find((p) => p.slot === 'C');
  const snapCfg = play.players.find((p) => p.slot === play.snapTargetSlot);
  if (cCfg && snapCfg) {
    const sc = mapPt(cCfg.initialOffset);
    const st = mapPt(snapCfg.initialOffset);
    routesHtml.push(
      `<line x1="${sc.x.toFixed(1)}" y1="${sc.y.toFixed(1)}" x2="${st.x.toFixed(1)}" y2="${st.y.toFixed(1)}" stroke="#D97706" stroke-width="1.8" stroke-dasharray="3 2.5"/>`,
    );
  }

  for (const cfg of play.players) {
    const color = SLOT_COLORS[cfg.slot];
    const sp = mapPt(cfg.initialOffset);
    if (cfg.role === 'ZONE_ROAM') {
      const cell = findZoneCell(play.zoneGridMode, cfg.targetZoneId);
      if (cell) {
        const tl = mapPt({ x: cell.minX, y: cell.maxY });
        const br = mapPt({ x: cell.maxX, y: cell.minY });
        const cx = (tl.x + br.x) * 0.5;
        const cy = (tl.y + br.y) * 0.5;
        zonesHtml.push(
          `<rect x="${tl.x.toFixed(1)}" y="${tl.y.toFixed(1)}" width="${(br.x - tl.x).toFixed(1)}" height="${(br.y - tl.y).toFixed(1)}" rx="4" fill="rgba(16,185,129,0.22)" stroke="#059669" stroke-width="1.4" stroke-dasharray="3 2"/>`,
          `<text x="${cx.toFixed(1)}" y="${(cy + 3).toFixed(1)}" text-anchor="middle" font-size="8" font-weight="900" fill="#065F46">${cell.shortLabel}</text>`,
          `<line x1="${sp.x.toFixed(1)}" y1="${sp.y.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${cy.toFixed(1)}" stroke="#10B981" stroke-width="1.6" stroke-dasharray="3 2"/>`,
        );
      }
    } else if (cfg.route && cfg.route.sampledPoints.length >= 2) {
      const dStr = buildRouteSvgPath(cfg.route, mapPt);
      const pts = cfg.route.sampledPoints;
      const tip = mapPt(pts[pts.length - 1]);
      const prev = mapPt(pts[pts.length - 2]);
      const stroke = cfg.role === 'RUN_CARRIER' ? '#EF4444' : color;
      routesHtml.push(
        `<path d="${dStr}" fill="none" stroke="${stroke}" stroke-width="${cfg.role === 'RUN_CARRIER' ? 2.6 : 2.1}" stroke-linecap="round" stroke-linejoin="round" ${cfg.role === 'STAY_BEHIND_LOS' ? 'stroke-dasharray="4 3"' : ''}/>`,
        buildArrowheadSvg(tip, prev, stroke, 6.2),
      );
    }

    if (cfg.role === 'RUN_CARRIER' && snapCfg) {
      const st = mapPt(snapCfg.initialOffset);
      const midX = (st.x + sp.x) * 0.5;
      const midY = (st.y + sp.y) * 0.5;
      routesHtml.push(
        `<line x1="${st.x.toFixed(1)}" y1="${st.y.toFixed(1)}" x2="${sp.x.toFixed(1)}" y2="${sp.y.toFixed(1)}" stroke="#EF4444" stroke-width="1.7" stroke-dasharray="2.5 2"/>`,
        `<circle cx="${midX.toFixed(1)}" cy="${midY.toFixed(1)}" r="3.2" fill="#FDE047" stroke="#DC2626" stroke-width="1.2"/>`,
      );
    }

    const isSnap = cfg.slot === play.snapTargetSlot;
    playersHtml.push(
      `<circle cx="${sp.x.toFixed(1)}" cy="${sp.y.toFixed(1)}" r="${isSnap ? 7.2 : 6}" fill="${color}" stroke="${isSnap ? '#FDE047' : '#161224'}" stroke-width="${isSnap ? 2 : 1.4}"/>`,
      `<text x="${sp.x.toFixed(1)}" y="${(sp.y + 2.6).toFixed(1)}" text-anchor="middle" font-size="6.8" font-weight="900" fill="#fff">${cfg.slot}</text>`,
    );
  }

  return `<svg class="paper-svg" viewBox="0 0 ${W} ${H}" aria-hidden="true">
    <rect x="0" y="0" width="${W}" height="${endzoneY.toFixed(1)}" fill="rgba(255,94,26,0.14)"/>
    <line x1="8" y1="${losY.toFixed(1)}" x2="${W - 8}" y2="${losY.toFixed(1)}" stroke="#2563EB" stroke-width="2" stroke-dasharray="5 3"/>
    ${zonesHtml.join('')}
    ${routesHtml.join('')}
    ${playersHtml.join('')}
  </svg>`;
}

export interface PlayDrawerModalOptions {
  /** Existing custom play to edit, or undefined to create a new blank play */
  initialPlay?: CustomOffensivePlay;
  /** True when match LOS is currently inside a 5-yard No-Run Zone */
  noRunZone: boolean;
  /** Called when user saves & applies a custom play */
  onSaveAndApply: (play: CustomOffensivePlay) => void;
  /** Called when modal closes back to Playbook */
  onClose: () => void;
  /** Called if user deletes the custom play */
  onDelete?: (playId: string) => void;
}

export class PlayDrawerModal {
  private readonly host: HTMLElement;
  private readonly backdrop: HTMLDivElement;
  private readonly abort = new AbortController();
  private play: CustomOffensivePlay;
  private readonly isNew: boolean;
  private readonly noRunZone: boolean;
  private readonly options: PlayDrawerModalOptions;

  private selectedSlot: OffenseSlot = 'X';
  private toolMode: 'draw' | 'move' = 'draw';
  private undoStack: CustomOffensivePlay[] = [];
  private activeStroke: RoutePoint2D[] = [];
  private draggingType: 'none' | 'draw' | 'move' = 'none';
  private activePointerId = -1;
  private inlineError = '';
  private recogBadgeTimer?: number;

  private svgHost!: HTMLDivElement;
  private sidebarEl!: HTMLDivElement;
  private nameInput!: HTMLInputElement;
  private recogBadge!: HTMLDivElement;
  private stageW = 480;
  private stageH = 360;
  private resizeObs?: ResizeObserver;

  constructor(host: HTMLElement, options: PlayDrawerModalOptions) {
    this.host = host;
    this.options = options;
    this.noRunZone = options.noRunZone;
    this.isNew = !options.initialPlay;
    this.play = normalizeCustomPlay(
      options.initialPlay
        ? JSON.parse(JSON.stringify(options.initialPlay))
        : createBlankCustomPlay('我的手绘战术'),
    );

    this.backdrop = document.createElement('div');
    this.backdrop.className = 'pd-backdrop';
    this.backdrop.dataset.playDrawerModal = '1';
    this.mount();
    this.host.append(this.backdrop);
    this.syncStageMetrics();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObs = new ResizeObserver(() => {
        if (this.syncStageMetrics()) this.renderCanvas();
      });
      this.resizeObs.observe(this.svgHost);
    }
    requestAnimationFrame(() => {
      if (this.syncStageMetrics()) this.renderCanvas();
    });
  }

  private syncStageMetrics(): boolean {
    if (!this.svgHost) return false;
    const rect = this.svgHost.getBoundingClientRect();
    const w = Math.max(180, Math.round(rect.width));
    const h = Math.max(140, Math.round(rect.height));
    if (Math.abs(w - this.stageW) < 1 && Math.abs(h - this.stageH) < 1) return false;
    this.stageW = w;
    this.stageH = h;
    return true;
  }

  private pushUndo(): void {
    this.undoStack.push(JSON.parse(JSON.stringify(this.play)));
    if (this.undoStack.length > 24) this.undoStack.shift();
  }

  private getSelectedPlayer(): CustomPlayerConfig {
    return this.play.players.find((p) => p.slot === this.selectedSlot)!;
  }

  private showRecognitionBadge(text: string): void {
    this.recogBadge.textContent = text;
    this.recogBadge.hidden = false;
    if (this.recogBadgeTimer) window.clearTimeout(this.recogBadgeTimer);
    this.recogBadgeTimer = window.setTimeout(() => {
      this.recogBadge.hidden = true;
    }, 1850);
  }

  private mount(): void {
    const signal = this.abort.signal;
    this.backdrop.innerHTML = `
      <div class="pd-sheet" role="dialog" aria-modal="true" aria-label="可手绘进攻战术板">
        <div class="pd-header">
          <div class="pd-title-group">
            <span class="pd-stamp">PLAY DRAWER</span>
            <input type="text" class="pd-name-input" id="pd-name-input" maxlength="20" placeholder="输入战术名称..." />
            <div class="pd-zone-toggle" role="group" aria-label="网格分区模式">
              <button type="button" data-zmode="6-zone">6区</button>
              <button type="button" data-zmode="9-zone">9区</button>
            </div>
          </div>
          <div class="pd-header-actions">
            ${!this.isNew ? '<button type="button" class="pd-btn danger" id="pd-delete-btn">删除</button>' : ''}
            <button type="button" class="pd-btn" id="pd-back-btn">← 返回战术簿</button>
            <button type="button" class="pd-btn primary" id="pd-save-btn">✓ 保存并应用</button>
          </div>
        </div>
        <div class="pd-body">
          <div class="pd-canvas-wrap">
            <div class="pd-toolbar">
              <div class="pd-mode-group">
                <button type="button" class="pd-mode-btn active" data-tool="draw">✏ 画线</button>
                <button type="button" class="pd-mode-btn" data-tool="move">✥ 站位</button>
              </div>
              <div class="pd-mode-group">
                <button type="button" class="pd-btn" id="pd-mirror-btn" data-live-target="drawer-mirror-btn" title="将整套战术左右水平镜像翻转">⇄ 水平镜像</button>
                <button type="button" class="pd-btn" id="pd-undo-btn">↩ 撤回</button>
                <button type="button" class="pd-btn" id="pd-clear-cur-btn">清除</button>
                <button type="button" class="pd-btn" id="pd-clear-all-btn">清空</button>
              </div>
            </div>
            <div class="pd-svg-stage" id="pd-svg-stage">
              <div class="pd-recog-badge" id="pd-recog-badge" hidden></div>
              ${this.noRunZone ? `<div class="pd-norun-banner">⚠ ${NO_RUN_ZONE_LOCK_ERR}</div>` : ''}
            </div>
          </div>
          <div class="pd-sidebar" id="pd-sidebar"></div>
        </div>
      </div>
    `;

    this.svgHost = this.backdrop.querySelector('#pd-svg-stage')!;
    this.sidebarEl = this.backdrop.querySelector('#pd-sidebar')!;
    this.nameInput = this.backdrop.querySelector('#pd-name-input')!;
    this.recogBadge = this.backdrop.querySelector('#pd-recog-badge')!;
    this.nameInput.value = this.play.name;

    this.nameInput.addEventListener(
      'input',
      () => {
        this.play.name = this.nameInput.value;
      },
      { signal },
    );

    this.backdrop.querySelectorAll<HTMLButtonElement>('[data-zmode]').forEach((btn) =>
      btn.addEventListener(
        'click',
        () => {
          const nextMode = btn.dataset.zmode as '6-zone' | '9-zone';
          if (this.play.zoneGridMode === nextMode) return;
          this.pushUndo();
          this.play.zoneGridMode = nextMode;
          // Remap any existing ZONE_ROAM players cleanly to equivalent row/col cell in the new grid
          const cells = getZoneCells(nextMode);
          for (const p of this.play.players) {
            if (p.role === 'ZONE_ROAM') {
              const oldCell = findZoneCell(nextMode === '9-zone' ? '6-zone' : '9-zone', p.targetZoneId);
              const col = oldCell?.col ?? 1;
              const mapped = cells.find((c) => c.col === col && c.row === (oldCell?.row === 0 ? 0 : cells.length / 3 - 1)) ?? cells[1];
              p.targetZoneId = mapped.id;
            }
          }
          this.renderAll();
        },
        { signal },
      ),
    );

    this.backdrop.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((btn) =>
      btn.addEventListener(
        'click',
        () => {
          this.toolMode = btn.dataset.tool as 'draw' | 'move';
          this.renderToolbar();
        },
        { signal },
      ),
    );

    this.backdrop.querySelector('#pd-mirror-btn')!.addEventListener(
      'click',
      () => {
        this.pushUndo();
        this.play = mirrorPlay(this.play);
        this.inlineError = '';
        this.showRecognitionBadge('⇄ 已水平镜像整套战术');
        this.renderAll();
      },
      { signal },
    );

    this.backdrop.querySelector('#pd-undo-btn')!.addEventListener(
      'click',
      () => {
        const prev = this.undoStack.pop();
        if (!prev) return;
        this.play = prev;
        this.nameInput.value = this.play.name;
        this.inlineError = '';
        this.renderAll();
      },
      { signal },
    );

    this.backdrop.querySelector('#pd-clear-cur-btn')!.addEventListener(
      'click',
      () => {
        this.pushUndo();
        const cur = this.getSelectedPlayer();
        cur.route = undefined;
        this.inlineError = '';
        this.renderAll();
      },
      { signal },
    );

    this.backdrop.querySelector('#pd-clear-all-btn')!.addEventListener(
      'click',
      () => {
        this.pushUndo();
        for (const p of this.play.players) {
          p.route = undefined;
          if (p.role === 'STRICT_ROUTE') p.role = 'STAY_BEHIND_LOS';
        }
        this.play = normalizeCustomPlay(this.play);
        this.inlineError = '';
        this.renderAll();
      },
      { signal },
    );

    this.backdrop.querySelector('#pd-back-btn')!.addEventListener(
      'click',
      () => {
        this.dispose();
        this.options.onClose();
      },
      { signal },
    );

    this.backdrop.querySelector('#pd-delete-btn')?.addEventListener(
      'click',
      () => {
        const id = this.play.id;
        deleteCustomPlay(id);
        this.dispose();
        this.options.onDelete?.(id);
        this.options.onClose();
      },
      { signal },
    );

    this.backdrop.querySelector('#pd-save-btn')!.addEventListener(
      'click',
      () => {
        const normalized = normalizeCustomPlay({
          ...this.play,
          name: this.nameInput.value.trim() || '我的手绘战术',
        });
        if (this.noRunZone && normalized.isRunPlay) {
          this.inlineError = `${NO_RUN_ZONE_LOCK_ERR}：请取消「可跑」职责后再保存用于本档`;
          this.renderSidebar();
          return;
        }
        upsertCustomPlay(normalized);
        this.dispose();
        this.options.onSaveAndApply(normalized);
      },
      { signal },
    );

    this.bindStagePointerEvents();
    this.renderAll();
  }

  private clientToPlay(e: PointerEvent): RoutePoint2D {
    const rect = this.svgHost.getBoundingClientRect();
    return clientPointToPlayField(e.clientX, e.clientY, rect);
  }

  private bindStagePointerEvents(): void {
    const signal = this.abort.signal;

    this.svgHost.addEventListener(
      'pointerdown',
      (e) => {
        if (this.activePointerId !== -1) return;
        const target = e.target as Element | null;

        // 1. Clicking a Zone cell when selected player is ZONE_ROAM binds that zone immediately!
        const zoneCellId = target?.closest?.('[data-zone-cell]')?.getAttribute('data-zone-cell');
        if (zoneCellId && this.getSelectedPlayer().role === 'ZONE_ROAM') {
          this.pushUndo();
          this.getSelectedPlayer().targetZoneId = zoneCellId;
          this.inlineError = '';
          this.showRecognitionBadge(`已绑定寻空区：${findZoneCell(this.play.zoneGridMode, zoneCellId)?.label ?? zoneCellId}`);
          this.renderAll();
          return;
        }

        // 2. Hit-testing a player token selects it
        const clickedSlot = target?.closest?.('[data-player-slot]')?.getAttribute('data-player-slot') as
          | OffenseSlot
          | null;
        if (clickedSlot) {
          this.selectedSlot = clickedSlot;
          this.inlineError = '';
        }

        const cur = this.getSelectedPlayer();
        const pt = this.clientToPlay(e);
        this.activePointerId = e.pointerId;
        try {
          this.svgHost.setPointerCapture?.(e.pointerId);
        } catch {
          // Synthetic PointerEvents from Live Studio virtual cursor don't hold an OS pointer id
        }

        if (this.toolMode === 'move') {
          this.pushUndo();
          this.draggingType = 'move';
          cur.initialOffset = clampFormationOffset(cur.slot, pt);
          this.renderAll();
          return;
        }

        // Draw mode: start a hand-drawn stroke anchored cleanly at the selected player's position
        this.draggingType = 'draw';
        this.activeStroke = [{ ...cur.initialOffset }];
        if (Math.hypot(pt.x - cur.initialOffset.x, pt.y - cur.initialOffset.y) > 0.35) {
          this.activeStroke.push(pt);
        }
        this.renderCanvas();
        this.renderSidebar();
      },
      { signal },
    );

    this.svgHost.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerId !== this.activePointerId || this.draggingType === 'none') return;
        const pt = this.clientToPlay(e);
        if (this.draggingType === 'move') {
          const cur = this.getSelectedPlayer();
          const prev = cur.initialOffset;
          cur.initialOffset = clampFormationOffset(cur.slot, pt);
          // Translate player's existing route along with their formation shift so route stays anchored!
          if (cur.route && cur.route.sampledPoints.length > 0) {
            const dx = cur.initialOffset.x - prev.x;
            const dy = cur.initialOffset.y - prev.y;
            const shift = (p: RoutePoint2D): RoutePoint2D => ({
              x: Math.max(PLAY_FIELD_BOUNDS.minX + 0.5, Math.min(PLAY_FIELD_BOUNDS.maxX - 0.5, p.x + dx)),
              y: Math.max(PLAY_FIELD_BOUNDS.minY + 0.2, Math.min(PLAY_FIELD_BOUNDS.maxY - 0.3, p.y + dy)),
            });
            cur.route = {
              ...cur.route,
              segments: cur.route.segments.map((s) => ({
                kind: s.kind,
                points: s.points.map(shift),
                bezierControls: s.bezierControls?.map((b) => ({
                  cp1: shift(b.cp1),
                  cp2: shift(b.cp2),
                  end: shift(b.end),
                })),
              })),
              sampledPoints: cur.route.sampledPoints.map(shift),
            };
          }
          this.renderCanvas();
          return;
        }
        if (this.draggingType === 'draw') {
          const last = this.activeStroke[this.activeStroke.length - 1];
          if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 0.28) {
            this.activeStroke.push(pt);
            this.renderCanvas();
          }
        }
      },
      { signal },
    );

    const finishPointer = (e: PointerEvent) => {
      if (e.pointerId !== this.activePointerId) return;
      try {
        this.svgHost.releasePointerCapture?.(e.pointerId);
      } catch {
        // Ignore for synthetic live demo pointers
      }
      const mode = this.draggingType;
      this.activePointerId = -1;
      this.draggingType = 'none';

      if (mode === 'draw') {
        const stroke = this.activeStroke;
        this.activeStroke = [];
        const recognized = recognizeRouteStroke(stroke);
        if (recognized) {
          this.pushUndo();
          const cur = this.getSelectedPlayer();
          if (cur.role === 'ZONE_ROAM') {
            cur.role = 'STRICT_ROUTE';
          }
          if (cur.role === 'STAY_BEHIND_LOS') {
            cur.route = clampRouteBehindLos(recognized);
            this.showRecognitionBadge(`${routeKindBadgeText(cur.route.summaryKind)}（已限在线后）`);
          } else {
            cur.route = recognized;
            this.showRecognitionBadge(routeKindBadgeText(recognized.summaryKind));
          }
          this.play = normalizeCustomPlay(this.play);
        }
        this.renderAll();
      } else if (mode === 'move') {
        this.play = normalizeCustomPlay(this.play);
        this.renderAll();
      }
    };

    this.svgHost.addEventListener('pointerup', finishPointer, { signal });
    this.svgHost.addEventListener('pointercancel', finishPointer, { signal });
  }

  private renderAll(): void {
    this.renderToolbar();
    this.renderCanvas();
    this.renderSidebar();
  }

  private renderToolbar(): void {
    this.backdrop.querySelectorAll<HTMLButtonElement>('[data-zmode]').forEach((b) =>
      b.classList.toggle('active', b.dataset.zmode === this.play.zoneGridMode),
    );
    this.backdrop.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b) =>
      b.classList.toggle('active', b.dataset.tool === this.toolMode),
    );
    const undoBtn = this.backdrop.querySelector<HTMLButtonElement>('#pd-undo-btn');
    if (undoBtn) undoBtn.disabled = this.undoStack.length === 0;
  }

  private renderCanvas(): void {
    const W = this.stageW;
    const H = this.stageH;
    const mapPt = (p: RoutePoint2D) => playFieldToCanvas(p, W, H);
    const losY = mapPt({ x: 0, y: 0 }).y;
    const endzoneY = mapPt({ x: 0, y: 20.5 }).y;
    const curPlayer = this.getSelectedPlayer();
    const showZoneGrid = curPlayer.role === 'ZONE_ROAM';
    const cells = getZoneCells(this.play.zoneGridMode);

    // Yard lines every 5 yards spanning 100% width (zero blank left/right gutters!)
    const yardLines: string[] = [];
    for (const yd of [-5, 5, 10, 15, 20]) {
      const py = mapPt({ x: 0, y: yd }).y;
      yardLines.push(
        `<line x1="0" y1="${py.toFixed(1)}" x2="${W}" y2="${py.toFixed(1)}" stroke="rgba(22,18,36,0.16)" stroke-width="1.2" stroke-dasharray="${yd < 0 ? '3 3' : '6 4'}"/>`,
        `<text x="5" y="${(py - 3).toFixed(1)}" text-anchor="start" font-size="9.5" font-weight="800" fill="#645C75">${yd > 0 ? `+${yd}` : yd}</text>`,
      );
    }

    // 6-Zone / 9-Zone clickable overlay when ZONE_ROAM active (plus passive highlights for other ZONE_ROAM players)
    const zoneOverlay: string[] = [];
    if (showZoneGrid) {
      for (const cell of cells) {
        const tl = mapPt({ x: cell.minX, y: cell.maxY });
        const br = mapPt({ x: cell.maxX, y: cell.minY });
        const selected = curPlayer.targetZoneId === cell.id;
        const cx = (tl.x + br.x) * 0.5;
        const cy = (tl.y + br.y) * 0.5;
        zoneOverlay.push(
          `<g data-zone-cell="${cell.id}" style="cursor:pointer">
            <rect x="${(tl.x + 2).toFixed(1)}" y="${(tl.y + 2).toFixed(1)}" width="${(br.x - tl.x - 4).toFixed(1)}" height="${(br.y - tl.y - 4).toFixed(1)}" rx="8"
              fill="${selected ? 'rgba(16,185,129,0.34)' : 'rgba(16,185,129,0.09)'}"
              stroke="${selected ? '#047857' : 'rgba(5,150,105,0.55)'}"
              stroke-width="${selected ? 2.8 : 1.4}" stroke-dasharray="${selected ? '' : '5 3'}"/>
            <text x="${cx.toFixed(1)}" y="${(cy + 4).toFixed(1)}" text-anchor="middle" font-size="13" font-weight="900" fill="${selected ? '#064E3B' : '#047857'}">${cell.label}</text>
          </g>`,
        );
      }
    } else {
      for (const cfg of this.play.players) {
        if (cfg.role !== 'ZONE_ROAM') continue;
        const cell = findZoneCell(this.play.zoneGridMode, cfg.targetZoneId);
        if (!cell) continue;
        const tl = mapPt({ x: cell.minX, y: cell.maxY });
        const br = mapPt({ x: cell.maxX, y: cell.minY });
        const cx = (tl.x + br.x) * 0.5;
        const cy = (tl.y + br.y) * 0.5;
        zoneOverlay.push(
          `<rect x="${(tl.x + 2).toFixed(1)}" y="${(tl.y + 2).toFixed(1)}" width="${(br.x - tl.x - 4).toFixed(1)}" height="${(br.y - tl.y - 4).toFixed(1)}" rx="8"
            fill="rgba(16,185,129,0.16)" stroke="#059669" stroke-width="1.8" stroke-dasharray="4 3"/>
          <text x="${cx.toFixed(1)}" y="${(cy + 4).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="900" fill="#065F46">${cfg.slot} · ${cell.label}</text>`,
        );
      }
    }

    // Snap arrow from Center (C) to snapTargetSlot
    const snapSvg: string[] = [];
    const cCfg = this.play.players.find((p) => p.slot === 'C')!;
    const snapCfg = this.play.players.find((p) => p.slot === this.play.snapTargetSlot)!;
    if (cCfg && snapCfg) {
      const sc = mapPt(cCfg.initialOffset);
      const st = mapPt(snapCfg.initialOffset);
      snapSvg.push(
        `<line x1="${sc.x.toFixed(1)}" y1="${sc.y.toFixed(1)}" x2="${st.x.toFixed(1)}" y2="${st.y.toFixed(1)}" stroke="#D97706" stroke-width="2.6" stroke-dasharray="6 4"/>`,
        buildArrowheadSvg(
          { x: st.x - (st.x - sc.x) * 0.18, y: st.y - (st.y - sc.y) * 0.18 },
          sc,
          '#F59E0B',
          8,
        ),
      );
    }

    // Routes & handoff connectors
    const routesSvg: string[] = [];
    for (const cfg of this.play.players) {
      const sp = mapPt(cfg.initialOffset);
      const color = cfg.role === 'RUN_CARRIER' ? '#EF4444' : SLOT_COLORS[cfg.slot];
      const isSelected = cfg.slot === this.selectedSlot;

      if (cfg.role === 'RUN_CARRIER' && snapCfg) {
        const st = mapPt(snapCfg.initialOffset);
        const mx = (st.x + sp.x) * 0.5;
        const my = (st.y + sp.y) * 0.5;
        routesSvg.push(
          `<line x1="${st.x.toFixed(1)}" y1="${st.y.toFixed(1)}" x2="${sp.x.toFixed(1)}" y2="${sp.y.toFixed(1)}" stroke="#EF4444" stroke-width="2.4" stroke-dasharray="4 3"/>`,
          `<circle cx="${mx.toFixed(1)}" cy="${my.toFixed(1)}" r="5.5" fill="#FDE047" stroke="#DC2626" stroke-width="2"/>`,
          `<text x="${mx.toFixed(1)}" y="${(my - 9).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="900" fill="#B91C1C">交递点</text>`,
        );
      }

      if (cfg.role === 'ZONE_ROAM') {
        const cell = findZoneCell(this.play.zoneGridMode, cfg.targetZoneId);
        if (cell) {
          const target = mapPt({ x: (cell.minX + cell.maxX) * 0.5, y: (cell.minY + cell.maxY) * 0.5 });
          routesSvg.push(
            `<line x1="${sp.x.toFixed(1)}" y1="${sp.y.toFixed(1)}" x2="${target.x.toFixed(1)}" y2="${target.y.toFixed(1)}" stroke="#10B981" stroke-width="${isSelected ? 3.2 : 2.2}" stroke-dasharray="6 4"/>`,
            buildArrowheadSvg(target, sp, '#10B981', 8.5),
          );
        }
      } else if (cfg.route && cfg.route.sampledPoints.length >= 2) {
        const dStr = buildRouteSvgPath(cfg.route, mapPt);
        const pts = cfg.route.sampledPoints;
        const tip = mapPt(pts[pts.length - 1]);
        const prev = mapPt(pts[pts.length - 2]);
        routesSvg.push(
          isSelected
            ? `<path d="${dStr}" fill="none" stroke="rgba(255,94,26,0.34)" stroke-width="8.5" stroke-linecap="round" stroke-linejoin="round"/>`
            : '',
          `<path d="${dStr}" fill="none" stroke="${color}" stroke-width="${isSelected ? 4 : 3}" stroke-linecap="round" stroke-linejoin="round" ${cfg.role === 'STAY_BEHIND_LOS' ? 'stroke-dasharray="7 4"' : ''}/>`,
          buildArrowheadSvg(tip, prev, color, isSelected ? 11 : 9),
        );
        // Subtle vertex dots for polyline corners
        for (const seg of cfg.route.segments) {
          if (seg.kind === 'polyline') {
            for (let i = 1; i < seg.points.length - 1; i++) {
              const vp = mapPt(seg.points[i]);
              routesSvg.push(
                `<circle cx="${vp.x.toFixed(1)}" cy="${vp.y.toFixed(1)}" r="3.4" fill="#FFFFFF" stroke="${color}" stroke-width="2"/>`,
              );
            }
          }
        }
      }
    }

    // Active raw finger/mouse stroke preview
    let activeInkSvg = '';
    if (this.activeStroke.length >= 2) {
      const mapped = this.activeStroke.map(mapPt);
      const d = mapped
        .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
        .join(' ');
      activeInkSvg = `<path d="${d}" fill="none" stroke="#FF5E1A" stroke-width="3.6" stroke-dasharray="5 4" stroke-linecap="round" stroke-linejoin="round" opacity="0.88"/>`;
    }

    // 5 Player Tokens
    const playersSvg = this.play.players
      .map((cfg) => {
        const sp = mapPt(cfg.initialOffset);
        const color = SLOT_COLORS[cfg.slot];
        const isSelected = cfg.slot === this.selectedSlot;
        const isSnap = cfg.slot === this.play.snapTargetSlot;
        const roleShort = CUSTOM_ROLE_META[cfg.role].short;
        return `<g data-player-slot="${cfg.slot}" style="cursor:${this.toolMode === 'move' ? 'grab' : 'crosshair'}">
          ${isSelected ? `<circle cx="${sp.x.toFixed(1)}" cy="${sp.y.toFixed(1)}" r="19" fill="rgba(255,94,26,0.22)" stroke="#FF5E1A" stroke-width="2.4" stroke-dasharray="4 3"/>` : ''}
          <circle cx="${sp.x.toFixed(1)}" cy="${sp.y.toFixed(1)}" r="13.5" fill="${color}" stroke="${isSelected ? '#FDE047' : '#161224'}" stroke-width="${isSelected ? 3.2 : 2.2}"/>
          <text x="${sp.x.toFixed(1)}" y="${(sp.y + 4).toFixed(1)}" text-anchor="middle" font-size="11.5" font-weight="900" fill="#FFFFFF">${cfg.slot}</text>
          ${isSnap ? `<text x="${(sp.x + 13).toFixed(1)}" y="${(sp.y - 9).toFixed(1)}" font-size="13">🏈</text>` : ''}
          <text x="${sp.x.toFixed(1)}" y="${(sp.y + 24).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="900" fill="#161224">${roleShort}</text>
        </g>`;
      })
      .join('');

    const oldSvg = this.svgHost.querySelector('svg');
    if (oldSvg) oldSvg.remove();
    const wrapper = document.createElement('div');
    wrapper.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
      <rect x="0" y="0" width="${W}" height="${endzoneY.toFixed(1)}" fill="rgba(255,94,26,0.16)"/>
      <line x1="0" y1="${endzoneY.toFixed(1)}" x2="${W}" y2="${endzoneY.toFixed(1)}" stroke="#FF5E1A" stroke-width="1.6"/>
      <text x="${(W / 2).toFixed(1)}" y="${Math.max(13, endzoneY * 0.58).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="900" letter-spacing="3" fill="#C2410C">ENDZONE · 达阵区</text>
      <rect x="0" y="${losY.toFixed(1)}" width="${W}" height="${Math.max(0, H - losY).toFixed(1)}" fill="rgba(245,158,11,0.09)"/>
      ${yardLines.join('')}
      <line x1="0" y1="${losY.toFixed(1)}" x2="${W}" y2="${losY.toFixed(1)}" stroke="#2563EB" stroke-width="3" stroke-dasharray="8 4"/>
      <text x="${(W - 6).toFixed(1)}" y="${(losY - 5).toFixed(1)}" text-anchor="end" font-size="9.5" font-weight="900" fill="#1D4ED8">LOS 启球线</text>
      ${zoneOverlay.join('')}
      <g pointer-events="none">
        ${snapSvg.join('')}
        ${routesSvg.join('')}
        ${activeInkSvg}
      </g>
      ${playersSvg}
    </svg>`;
    this.svgHost.append(wrapper.firstElementChild!);
  }

  private renderSidebar(): void {
    const cur = this.getSelectedPlayer();
    const isSnapTarget = cur.slot === this.play.snapTargetSlot;
    const canBeSnapTarget = cur.slot !== 'C';

    const slotBtns = OFFENSE_SLOTS.map((slot) => {
      const cfg = this.play.players.find((p) => p.slot === slot)!;
      const active = slot === this.selectedSlot;
      const snapCls = slot === this.play.snapTargetSlot ? ' snap-target' : '';
      return `<button type="button" class="pd-slot-btn${active ? ' active' : ''}${snapCls}" data-select-slot="${slot}">
        <span>${slot}</span>
        <small>${CUSTOM_ROLE_META[cfg.role].short}</small>
      </button>`;
    }).join('');

    const roles: CustomPlayerRole[] = ['STRICT_ROUTE', 'ZONE_ROAM', 'STAY_BEHIND_LOS', 'RUN_CARRIER'];
    const roleBtns = roles
      .map((role) => {
        const meta = CUSTOM_ROLE_META[role];
        const check = validatePlayerRoleAssignment(this.play, cur.slot, role, this.noRunZone);
        const lockedCls = !check.ok ? ' locked' : '';
        const activeCls = cur.role === role ? ' active' : '';
        return `<button type="button" class="pd-role-btn${activeCls}${lockedCls}" data-assign-role="${role}">
          <b>${meta.label}${!check.ok ? ' 🔒' : ''}</b>
          <small>${meta.hint}</small>
        </button>`;
      })
      .join('');

    const zoneSummary =
      cur.role === 'ZONE_ROAM'
        ? `<div class="pd-zone-summary">🎯 当前自由寻空区：<b>${findZoneCell(this.play.zoneGridMode, cur.targetZoneId)?.label ?? '未选'}</b>（点击左侧画布网格可随时更换）</div>`
        : '';

    const routeStatus =
      cur.route && cur.role !== 'ZONE_ROAM'
        ? `<div class="pd-zone-summary" style="background:#EFF6FF;border-color:#2563EB;color:#1E3A8A;">✏ ${routeKindBadgeText(cur.route.summaryKind)}（${cur.route.sampledPoints.length} 个采样点）</div>`
        : '';

    this.sidebarEl.innerHTML = `
      <div class="pd-section-label">1. 选择进攻球员（点击画布或下方槽位）</div>
      <div class="pd-slot-bar">${slotBtns}</div>

      <div class="pd-snap-row">
        <span>🏈 当前开球给：<b>${this.play.snapTargetSlot}</b></span>
        ${
          canBeSnapTarget
            ? `<button type="button" class="pd-btn ${isSnapTarget ? 'accent' : ''}" id="pd-set-snap-btn" ${isSnapTarget ? 'disabled' : ''}>${isSnapTarget ? '已是开球目标' : `设为开球目标 (${cur.slot})`}</button>`
            : '<span style="font-size:11px;color:#78716c;">中锋负责发球</span>'
        }
      </div>

      <div class="pd-section-label">2. 切换 ${cur.slot} 职责</div>
      <div class="pd-role-list">${roleBtns}</div>

      <div class="pd-alert" id="pd-alert" ${this.inlineError ? '' : 'hidden'}>${this.inlineError}</div>
      ${zoneSummary}
      ${routeStatus}

      <div class="pd-tip-box">
        <b>手绘技巧：</b>在「画线模式」下直接从球员拖出线条即可自动识别<b>锐利折线</b>（如 Slant/Post）或<b>平滑曲线</b>（如 Wheel）；切到「调站位」可拖动球员初始阵型。
      </div>
    `;

    this.sidebarEl.querySelectorAll<HTMLButtonElement>('[data-select-slot]').forEach((btn) =>
      btn.addEventListener('click', () => {
        this.selectedSlot = btn.dataset.selectSlot as OffenseSlot;
        this.inlineError = '';
        this.renderAll();
      }),
    );

    this.sidebarEl.querySelector('#pd-set-snap-btn')?.addEventListener('click', () => {
      if (cur.slot === 'C') return;
      this.pushUndo();
      this.play.snapTargetSlot = cur.slot as SnapTargetSlot;
      if (cur.role === 'RUN_CARRIER') {
        cur.role = 'STAY_BEHIND_LOS';
        this.inlineError = '已切换开球目标：第一接球人已自动调整为「留在线后」（IFAF 规则不可直接冲跑）';
      } else {
        this.inlineError = '';
      }
      this.play = normalizeCustomPlay(this.play);
      this.renderAll();
    });

    this.sidebarEl.querySelectorAll<HTMLButtonElement>('[data-assign-role]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const nextRole = btn.dataset.assignRole as CustomPlayerRole;
        const validation = validatePlayerRoleAssignment(this.play, cur.slot, nextRole, this.noRunZone);
        if (!validation.ok) {
          this.inlineError = validation.reason;
          this.renderSidebar();
          return;
        }
        this.pushUndo();
        cur.role = nextRole;
        if (nextRole === 'ZONE_ROAM') {
          cur.targetZoneId =
            findZoneCell(this.play.zoneGridMode, cur.targetZoneId)?.id ??
            getZoneCells(this.play.zoneGridMode)[1].id;
        } else if (nextRole === 'STAY_BEHIND_LOS' && cur.route) {
          cur.route = clampRouteBehindLos(cur.route);
        }
        this.play = normalizeCustomPlay(this.play);
        this.inlineError = '';
        this.renderAll();
      }),
    );
  }

  dispose(): void {
    this.resizeObs?.disconnect();
    this.resizeObs = undefined;
    if (this.recogBadgeTimer) window.clearTimeout(this.recogBadgeTimer);
    this.abort.abort();
    this.backdrop.remove();
  }
}
