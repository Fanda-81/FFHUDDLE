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

export interface OotdCollageOptions {
  fullShot: HTMLCanvasElement;
  headShot: HTMLCanvasElement;
  gearShot: HTMLCanvasElement;
  shoeShot: HTMLCanvasElement;
  playerName: string;
  position: string;
  number: number;
  outfitName: string;
  shoeName: string;
  gloveName: string;
  headgearName: string;
  ballName: string;
  stadiumName: string;
}

const PROMO_PORTRAITS = [
  '/assets/tutorial/guide_1.png',
  '/assets/tutorial/guide_2.png',
  '/assets/tutorial/guide_3.png',
  '/assets/tutorial/guide_4.png',
  '/assets/tutorial/guide_5.png',
] as const;

const QR_BADGES = [
  { url: '/assets/share/qr_game.png', label: '扫码开玩', accent: '#f75e0c' },
  { url: '/assets/share/qr_xhs.png', label: '小红书', accent: '#ff2442' },
  { url: '/assets/share/qr_douyin.png', label: '抖音', accent: '#1b1230' },
] as const;

async function loadQrImages(): Promise<(HTMLImageElement | null)[]> {
  return Promise.all(QR_BADGES.map((q) => loadImageSafe(q.url)));
}

function drawQrStrip(
  ctx: CanvasRenderingContext2D,
  qrs: (HTMLImageElement | null)[],
  rightEdgeX: number,
  topY: number,
  qrSize: number,
  gap = 16,
): void {
  const count = QR_BADGES.length;
  const totalW = count * qrSize + (count - 1) * gap;
  let x = rightEdgeX - totalW;
  for (let i = 0; i < count; i++) {
    const img = qrs[i];
    const meta = QR_BADGES[i];
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#1b1230';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(x, topY, qrSize, qrSize, 14);
    ctx.fill();
    ctx.stroke();

    if (img && img.naturalWidth > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(x + 4, topY + 4, qrSize - 8, qrSize - 8, 10);
      ctx.clip();
      ctx.drawImage(img, x + 4, topY + 4, qrSize - 8, qrSize - 8);
      ctx.restore();
    }

    ctx.fillStyle = meta.accent;
    ctx.font = '900 17px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(meta.label, x + qrSize / 2, topY + qrSize + 8);
    ctx.restore();
    x += qrSize + gap;
  }
}

function loadImageSafe(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  src: HTMLCanvasElement | HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  alignY = 0.5,
): void {
  const sw = src instanceof HTMLCanvasElement ? src.width : src.naturalWidth;
  const sh = src instanceof HTMLCanvasElement ? src.height : src.naturalHeight;
  if (!sw || !sh) return;
  const scale = Math.max(dw / sw, dh / sh);
  const rw = dw / scale;
  const rh = dh / scale;
  const sx = (sw - rw) * 0.5;
  const sy = (sh - rh) * alignY;
  ctx.drawImage(src, sx, sy, rw, rh, dx, dy, dw, dh);
}

function drawWingLogo(ctx: CanvasRenderingContext2D, x: number, y: number, size: number): void {
  ctx.save();
  ctx.translate(x, y);
  const s = size / 60;
  ctx.scale(s, s);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(4, 34);
  ctx.quadraticCurveTo(14, 12, 54, 10);
  ctx.lineTo(44, 22);
  ctx.quadraticCurveTo(22, 23, 4, 34);
  ctx.fill();
  ctx.fillStyle = '#f75e0c';
  ctx.beginPath();
  ctx.moveTo(16, 44);
  ctx.quadraticCurveTo(28, 30, 52, 28);
  ctx.lineTo(42, 40);
  ctx.quadraticCurveTo(28, 40, 16, 44);
  ctx.fill();
  ctx.restore();
}

async function exportAndShareCanvas(
  canvas: HTMLCanvasElement,
  filename: string,
  title: string,
  text: string,
): Promise<'shared' | 'downloaded'> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('无法生成分享图片');

  const file = new File([blob], filename, { type: 'image/png' });
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    const canShareFiles = typeof navigator.canShare === 'function' ? navigator.canShare({ files: [file] }) : false;
    if (canShareFiles) {
      try {
        await navigator.share({ files: [file], title, text });
        return 'shared';
      } catch {
        // User cancelled or share unavailable -> fall back to download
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

/**
 * Main-game Xiaohongshu / INS style 3:4 promotional poster (1080×1440):
 * combines the live 3D stadium backdrop + a random black-jersey FF-HUDDLE player portrait
 * + editorial score/slogan/hashtag framing.
 */
export async function captureAndShareScreenshot(opts: ShareSnapshotOptions): Promise<'shared' | 'downloaded'> {
  const W = 1080;
  const H = 1440;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  const portraitUrl = PROMO_PORTRAITS[Math.floor(Math.random() * PROMO_PORTRAITS.length)];
  const [portrait, qrImages] = await Promise.all([loadImageSafe(portraitUrl), loadQrImages()]);

  // 1. Warm editorial cream paper frame (Xiaohongshu / INS magazine aesthetic)
  ctx.fillStyle = '#f8f4ec';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(27, 18, 48, 0.045)';
  for (let y = 24; y < H; y += 36) {
    for (let x = 24; x < W; x += 36) {
      ctx.beginPath();
      ctx.arc(x, y, 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 2. Main hero card with live 3D stadium backdrop
  const fx = 42;
  const fy = 42;
  const fw = W - 84;
  const fh = 1140;

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(fx, fy, fw, fh, 28);
  ctx.clip();

  ctx.fillStyle = '#120d26';
  ctx.fillRect(fx, fy, fw, fh);
  drawCover(ctx, opts.worldCanvas, fx, fy, fw, fh, 0.48);

  // Subtle magazine gradient scrim top & bottom
  const topGrad = ctx.createLinearGradient(0, fy, 0, fy + 260);
  topGrad.addColorStop(0, 'rgba(14, 10, 30, 0.78)');
  topGrad.addColorStop(1, 'rgba(14, 10, 30, 0)');
  ctx.fillStyle = topGrad;
  ctx.fillRect(fx, fy, fw, 260);

  const botGrad = ctx.createLinearGradient(0, fy + fh - 460, 0, fy + fh);
  botGrad.addColorStop(0, 'rgba(14, 10, 30, 0)');
  botGrad.addColorStop(0.55, 'rgba(14, 10, 30, 0.62)');
  botGrad.addColorStop(1, 'rgba(14, 10, 30, 0.94)');
  ctx.fillStyle = botGrad;
  ctx.fillRect(fx, fy + fh - 460, fw, 460);

  // 3. Random FF-HUDDLE black-jersey player portrait standing heroically on right foreground
  if (portrait && portrait.naturalWidth > 0) {
    const pH = 820;
    const pW = (portrait.naturalWidth / portrait.naturalHeight) * pH;
    const px = fx + fw - pW + 38;
    const py = fy + fh - pH + 34;
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 32;
    ctx.shadowOffsetX = -10;
    ctx.shadowOffsetY = 12;
    ctx.drawImage(portrait, px, py, pW, pH);
    ctx.restore();
  }

  // 4. Top-left Brand Header Pill
  ctx.save();
  ctx.fillStyle = 'rgba(18, 12, 34, 0.9)';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(fx + 30, fy + 30, 336, 74, 18);
  ctx.fill();
  ctx.stroke();
  drawWingLogo(ctx, fx + 44, fy + 38, 56);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 30px "Arial Black", Impact, sans-serif';
  ctx.textBaseline = 'top';
  ctx.fillText('FF-HUDDLE', fx + 112, fy + 40);
  ctx.fillStyle = '#ff9c42';
  ctx.font = '800 15px sans-serif';
  ctx.fillText(`5V5 街头腰旗 · ${opts.stadiumName}`, fx + 112, fy + 74);
  ctx.restore();

  // Top-right Issue Pill
  ctx.save();
  ctx.fillStyle = '#f75e0c';
  ctx.strokeStyle = '#1b1230';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(fx + fw - 230, fy + 38, 198, 48, 999);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 18px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('★ STREET FLAG ★', fx + fw - 131, fy + 62);
  ctx.restore();

  // 5. Bottom-left Editorial Promo & Live Score Block
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#c4ff4d';
  ctx.font = '900 22px sans-serif';
  ctx.fillText('FLAG FOOTBALL · 街头腰旗开战', fx + 36, fy + fh - 266);

  ctx.fillStyle = '#ffffff';
  ctx.font = '900 64px "Arial Black", Impact, sans-serif';
  ctx.fillText('FF-HUDDLE', fx + 34, fy + fh - 192);

  // Score capsule
  ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
  ctx.strokeStyle = '#1b1230';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(fx + 36, fy + fh - 166, 370, 72, 16);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#1b1230';
  ctx.font = '900 34px "Arial Black", Impact, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(`YOU  ${opts.homeScore}  :  ${opts.awayScore}  AI`, fx + 60, fy + fh - 130);

  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.font = '800 20px sans-serif';
  const sub =
    opts.isFinal && opts.mvp
      ? `MVP #${opts.mvp.number} ${opts.mvp.name} · ${opts.mvp.touchdowns}TD / ${Math.round(opts.mvp.advancementYards)}码`
      : '单旗即决胜 · 全员 3★ 花式过人 · 10 位置自由穿搭';
  ctx.fillText(sub, fx + 36, fy + fh - 56);
  ctx.restore();

  ctx.restore(); // end inner clip

  // Outer comic border around hero card
  ctx.strokeStyle = '#1b1230';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.roundRect(fx, fy, fw, fh, 28);
  ctx.stroke();

  // 6. Editorial Xiaohongshu / INS Footer Strip with Game + XHS + Douyin QR codes
  const footY = fy + fh + 28;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#1b1230';
  ctx.font = '900 25px sans-serif';
  ctx.textBaseline = 'top';
  ctx.fillText('🔥 快来街头球场，组队 5V5 腰旗对决！', fx + 6, footY + 8);

  ctx.fillStyle = '#f75e0c';
  ctx.font = '800 21px sans-serif';
  ctx.fillText(`#FFHUDDLE  #腰旗橄榄球  #${opts.stadiumName}`, fx + 6, footY + 52);

  ctx.fillStyle = '#64748b';
  ctx.font = '700 17px sans-serif';
  ctx.fillText('扫码即玩网页版 · 关注官方小红书 / 抖音', fx + 6, footY + 96);

  drawQrStrip(ctx, qrImages, W - fx, footY, 126, 16);

  return exportAndShareCanvas(
    canvas,
    `ff-huddle-promo-${Date.now()}.png`,
    'FF-HUDDLE · 街头腰旗橄榄球',
    `FF-HUDDLE ${opts.stadiumName} — YOU ${opts.homeScore} : ${opts.awayScore} AI #FFHUDDLE #腰旗橄榄球`,
  );
}

/**
 * Locker Room Xiaohongshu / INS style 3:4 OOTD Lookbook Collage (1080×1440):
 * Full-body shot on left + 3 stacked close-ups on right (Face/Headshot, Jersey & Gloves, Cleats/Shoes)
 * + itemized outfit tag card at bottom.
 */
export async function shareOotdCollage(opts: OotdCollageOptions): Promise<'shared' | 'downloaded'> {
  const W = 1080;
  const H = 1440;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const qrImages = await loadQrImages();

  // 1. Editorial warm cream paper backdrop + subtle dot grid
  ctx.fillStyle = '#f9f5ee';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(27, 18, 48, 0.045)';
  for (let y = 20; y < H; y += 34) {
    for (let x = 20; x < W; x += 34) {
      ctx.beginPath();
      ctx.arc(x, y, 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const pad = 42;

  // 2. Editorial Magazine Masthead
  ctx.fillStyle = '#1b1230';
  ctx.beginPath();
  ctx.roundRect(pad, 36, 260, 56, 14);
  ctx.fill();
  drawWingLogo(ctx, pad + 12, 42, 42);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 24px "Arial Black", Impact, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText('FF-HUDDLE', pad + 64, 65);

  ctx.fillStyle = '#1b1230';
  ctx.font = '900 32px sans-serif';
  ctx.fillText('OOTD · 球场穿搭志', pad + 282, 65);

  // Player badge top-right
  const badgeText = `#${opts.number} ${opts.playerName} · ${opts.position}`;
  ctx.font = '900 20px sans-serif';
  const bw = Math.min(320, Math.max(190, ctx.measureText(badgeText).width + 38));
  ctx.fillStyle = '#f75e0c';
  ctx.strokeStyle = '#1b1230';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(W - pad - bw, 42, bw, 46, 999);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.fillText(badgeText, W - pad - bw / 2, 66);
  ctx.textAlign = 'left';

  // Helper to draw a framed polaroid/INS card with caption tag
  const drawCard = (
    src: HTMLCanvasElement,
    x: number,
    y: number,
    w: number,
    h: number,
    tag: string,
    accentHex: string,
    alignY = 0.5,
  ) => {
    // Hard comic drop shadow
    ctx.fillStyle = 'rgba(27, 18, 48, 0.16)';
    ctx.beginPath();
    ctx.roundRect(x + 6, y + 7, w, h, 22);
    ctx.fill();

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 22);
    ctx.clip();
    const bg = ctx.createLinearGradient(x, y, x, y + h);
    bg.addColorStop(0, '#dcd2f8');
    bg.addColorStop(1, '#ede7fb');
    ctx.fillStyle = bg;
    ctx.fillRect(x, y, w, h);
    drawCover(ctx, src, x, y, w, h, alignY);

    // Bottom caption pill inside card
    ctx.fillStyle = 'rgba(27, 18, 48, 0.88)';
    ctx.beginPath();
    ctx.roundRect(x + 14, y + h - 48, Math.min(w - 28, ctx.measureText(tag).width + 44), 34, 999);
    ctx.fill();
    ctx.fillStyle = accentHex;
    ctx.beginPath();
    ctx.arc(x + 30, y + h - 31, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 15px sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, x + 44, y + h - 30);
    ctx.restore();

    ctx.strokeStyle = '#1b1230';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 22);
    ctx.stroke();
  };

  // 3. Collage Grid (Left: Full Body 580×970 | Right: 3 Stacked Close-Ups 396×310 each)
  const gridY = 116;
  const leftW = 580;
  const leftH = 970;
  const gap = 20;
  const rightX = pad + leftW + gap;
  const rightW = W - pad - rightX;
  const cellH = Math.floor((leftH - gap * 2) / 3);

  drawCard(opts.fullShot, pad, gridY, leftW, leftH, 'FULL LOOK · 全身穿搭', '#c4ff4d', 0.48);
  drawCard(opts.headShot, rightX, gridY, rightW, cellH, 'FACE · 大头照特写', '#38bdf8', 0.45);
  drawCard(opts.gearShot, rightX, gridY + cellH + gap, rightW, cellH, 'GEAR · 球衣 & 手套', '#f75e0c', 0.5);
  drawCard(opts.shoeShot, rightX, gridY + (cellH + gap) * 2, rightW, leftH - (cellH + gap) * 2, 'KICKS · 球鞋特写', '#facc15', 0.5);

  // 4. Bottom OOTD Item Tag Card + 3-QR Dock (Game / XHS / Douyin)
  const cardY = gridY + leftH + 24;
  const cardH = H - cardY - 32;
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#1b1230';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(pad, cardY, W - pad * 2, cardH, 22);
  ctx.fill();
  ctx.stroke();

  const items = [
    ['球衣', opts.outfitName],
    ['球鞋', opts.shoeName],
    ['手套', opts.gloveName],
    ['头套', opts.headgearName],
    ['用球', opts.ballName],
  ] as const;

  const qrSize = 114;
  const qrGap = 14;
  const qrBlockW = qrSize * 3 + qrGap * 2;
  const tagMaxRight = W - pad - 24 - qrBlockW - 20;

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  let tx = pad + 24;
  let ty = cardY + 46;
  for (const [k, v] of items) {
    const label = `${k} · ${v}`;
    ctx.font = '900 18px sans-serif';
    const tw = ctx.measureText(label).width + 26;
    if (tx + tw > tagMaxRight && tx > pad + 24) {
      tx = pad + 24;
      ty += 48;
    }
    ctx.fillStyle = '#f3edff';
    ctx.strokeStyle = '#1b1230';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.roundRect(tx, ty - 19, tw, 38, 10);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#1b1230';
    ctx.fillText(label, tx + 13, ty + 1);
    tx += tw + 10;
  }

  // Footer hashtags on left bottom
  ctx.fillStyle = '#f75e0c';
  ctx.font = '900 19px sans-serif';
  ctx.fillText(`#FFHUDDLE  #球场OOTD  #${opts.stadiumName}`, pad + 24, cardY + cardH - 34);

  // 3 QR codes on right side of OOTD card
  drawQrStrip(ctx, qrImages, W - pad - 22, cardY + 26, qrSize, qrGap);

  return exportAndShareCanvas(
    canvas,
    `ff-huddle-ootd-${opts.number}-${Date.now()}.png`,
    `FF-HUDDLE OOTD · #${opts.number} ${opts.playerName}`,
    `我的 FF-HUDDLE 球场 OOTD：${opts.outfitName} + ${opts.shoeName} + ${opts.gloveName} #FFHUDDLE #球场OOTD`,
  );
}
