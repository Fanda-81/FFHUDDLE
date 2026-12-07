import type { SettlementRow } from '../logic';

export interface ShareSnapshotOptions {
  worldCanvas: HTMLCanvasElement;
  overlayCanvas?: HTMLCanvasElement;
  stadiumName: string;
  homeScore: number;
  awayScore: number;
  statusLine: string;
  isFinal?: boolean;
  mvp?: SettlementRow;
}

/**
 * Composes an HD offscreen Canvas combining the live WebGL pitch, 2D markers,
 * and an official FF-HUDDLE branded watermark + scoreboard banner, then shares
 * via the Web Share API or gracefully falls back to instant PNG download.
 */
export async function captureAndShareScreenshot(opts: ShareSnapshotOptions): Promise<'shared' | 'downloaded'> {
  const srcW = Math.max(640, opts.worldCanvas.width || 1280);
  const srcH = Math.max(360, opts.worldCanvas.height || 720);
  const canvas = document.createElement('canvas');
  canvas.width = srcW;
  canvas.height = srcH;
  const ctx = canvas.getContext('2d')!;

  // 1. Draw live WebGL 3D scene & optional 2D markers overlay
  ctx.fillStyle = '#120d26';
  ctx.fillRect(0, 0, srcW, srcH);
  ctx.drawImage(opts.worldCanvas, 0, 0, srcW, srcH);
  if (opts.overlayCanvas && opts.overlayCanvas.width > 0 && opts.overlayCanvas.height > 0) {
    ctx.drawImage(opts.overlayCanvas, 0, 0, srcW, srcH);
  }

  // 2. Subtle top & bottom gradient scrim for broadcast legibility
  const topGrad = ctx.createLinearGradient(0, 0, 0, srcH * 0.18);
  topGrad.addColorStop(0, 'rgba(18, 12, 34, 0.72)');
  topGrad.addColorStop(1, 'rgba(18, 12, 34, 0)');
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, srcW, srcH * 0.18);

  const botGrad = ctx.createLinearGradient(0, srcH * 0.78, 0, srcH);
  botGrad.addColorStop(0, 'rgba(18, 12, 34, 0)');
  botGrad.addColorStop(1, 'rgba(18, 12, 34, 0.88)');
  ctx.fillStyle = botGrad;
  ctx.fillRect(0, srcH * 0.78, srcW, srcH * 0.22);

  // 3. Official FF-HUDDLE Corner Watermark Badge (bottom-left)
  const scale = Math.max(0.75, Math.min(1.35, srcW / 1280));
  const pad = Math.round(24 * scale);

  ctx.save();
  ctx.translate(pad, srcH - pad - 54 * scale);
  // Dark ink badge backing
  ctx.fillStyle = 'rgba(18, 12, 34, 0.92)';
  ctx.strokeStyle = '#c4ff4d';
  ctx.lineWidth = 3 * scale;
  ctx.beginPath();
  ctx.roundRect(0, 0, 315 * scale, 54 * scale, 10 * scale);
  ctx.fill();
  ctx.stroke();

  // Stylized wing emblem
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(14 * scale, 30 * scale);
  ctx.quadraticCurveTo(22 * scale, 12 * scale, 54 * scale, 12 * scale);
  ctx.lineTo(46 * scale, 22 * scale);
  ctx.quadraticCurveTo(28 * scale, 22 * scale, 14 * scale, 30 * scale);
  ctx.fill();
  ctx.fillStyle = '#f75e0c';
  ctx.beginPath();
  ctx.moveTo(22 * scale, 38 * scale);
  ctx.quadraticCurveTo(32 * scale, 26 * scale, 52 * scale, 26 * scale);
  ctx.lineTo(44 * scale, 36 * scale);
  ctx.quadraticCurveTo(32 * scale, 36 * scale, 22 * scale, 38 * scale);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.font = `900 ${Math.round(20 * scale)}px "Arial Black", Impact, sans-serif`;
  ctx.textBaseline = 'top';
  ctx.fillText('FF-HUDDLE', 64 * scale, 9 * scale);
  ctx.fillStyle = '#c4ff4d';
  ctx.font = `800 ${Math.round(11 * scale)}px sans-serif`;
  ctx.fillText(`5V5 街头腰旗 · ${opts.stadiumName}`, 64 * scale, 33 * scale);
  ctx.restore();

  // 4. Score & Final / MVP Stamp (bottom-right)
  ctx.save();
  const boxW = Math.round((opts.isFinal && opts.mvp ? 380 : 260) * scale);
  const boxH = Math.round(54 * scale);
  ctx.translate(srcW - pad - boxW, srcH - pad - boxH);
  ctx.fillStyle = 'rgba(18, 12, 34, 0.92)';
  ctx.strokeStyle = opts.isFinal ? '#facc15' : '#38bdf8';
  ctx.lineWidth = 3 * scale;
  ctx.beginPath();
  ctx.roundRect(0, 0, boxW, boxH, 10 * scale);
  ctx.fill();
  ctx.stroke();

  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.font = `900 ${Math.round(20 * scale)}px "Arial Black", Impact, sans-serif`;
  ctx.fillText(`YOU ${opts.homeScore} : ${opts.awayScore} AI`, 16 * scale, 20 * scale);

  ctx.fillStyle = opts.isFinal ? '#facc15' : '#a5f3fc';
  ctx.font = `700 ${Math.round(11.5 * scale)}px sans-serif`;
  const subText =
    opts.isFinal && opts.mvp
      ? `FINAL · MVP #${opts.mvp.number} ${opts.mvp.name} (${opts.mvp.touchdowns}TD / ${Math.round(opts.mvp.advancementYards)}码)`
      : opts.statusLine;
  ctx.fillText(subText, 16 * scale, 40 * scale);
  ctx.restore();

  // 5. Export PNG Blob -> Web Share API (if supported with files) or direct PNG download
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('无法生成战报截图');

  const filename = `ff-huddle-${opts.isFinal ? 'final' : 'highlight'}-${Date.now()}.png`;
  const file = new File([blob], filename, { type: 'image/png' });

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    const canShareFiles = typeof navigator.canShare === 'function' ? navigator.canShare({ files: [file] }) : false;
    if (canShareFiles) {
      try {
        await navigator.share({
          files: [file],
          title: 'FF-HUDDLE · 街头腰旗战报',
          text: `FF-HUDDLE ${opts.stadiumName} — YOU ${opts.homeScore} : ${opts.awayScore} AI`,
        });
        return 'shared';
      } catch {
        // User cancelled or share failed -> fall back to download cleanly
      }
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  return 'downloaded';
}
