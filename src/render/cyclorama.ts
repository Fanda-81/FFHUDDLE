import {
  BackSide,
  CanvasTexture,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  SRGBColorSpace,
  TextureLoader,
  type Texture,
} from 'three';

export type CityBackdropTheme = 'hangzhou' | 'sydney' | 'oregon';

export interface CycloramaConfig {
  theme: CityBackdropTheme;
  fogHex: string;
  skyTopHex: string;
  skyMidHex: string;
  horizonHex: string;
  outerRadius?: number;
  outerHeight?: number;
  innerRadius?: number;
  innerHeight?: number;
}

export interface HorizonCyclorama {
  root: Group;
  dispose(): void;
}

/**
 * Draws a high-resolution (2048x512) procedural fallback panoramic sky + far skyline
 * with smooth bottom fog-fade blending into FogExp2.
 */
function makeOuterCycloramaTexture(cfg: CycloramaConfig): CanvasTexture {
  const W = 2048;
  const H = 512;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;

  // 1. Sky vertical gradient
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, cfg.skyTopHex);
  sky.addColorStop(0.54, cfg.skyMidHex);
  sky.addColorStop(0.84, cfg.horizonHex);
  sky.addColorStop(1, cfg.fogHex);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  let s = cfg.theme === 'hangzhou' ? 101 : cfg.theme === 'sydney' ? 202 : 303;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);

  if (cfg.theme === 'hangzhou') {
    // Soft overcast winter clouds
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    for (let i = 0; i < 24; i++) {
      ctx.beginPath();
      ctx.ellipse(rnd() * W, 70 + rnd() * 140, 90 + rnd() * 130, 18 + rnd() * 24, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // Far Qianjiang New City skyline towers (muted winter atmospheric blue-grey)
    const baseY = H * 0.78;
    for (let x = 0; x < W; x += 28) {
      const bw = 18 + rnd() * 26;
      const bh = 38 + rnd() * 115;
      ctx.fillStyle = rnd() > 0.5 ? '#8ca0b5' : '#9bb0c4';
      ctx.fillRect(x, baseY - bh, bw, bh);
      // Subtle glass floor bands
      ctx.fillStyle = 'rgba(220, 236, 250, 0.25)';
      for (let wy = baseY - bh + 8; wy < baseY - 10; wy += 12) {
        ctx.fillRect(x + 3, wy, bw - 6, 3);
      }
    }
    // Iconic "Big Lotus" Olympic Sports Center silhouette right in the north center!
    const lx = W * 0.52;
    const ly = baseY - 8;
    ctx.save();
    ctx.fillStyle = '#dde6f0';
    ctx.strokeStyle = '#7e93a8';
    ctx.lineWidth = 3;
    for (let p = -5; p <= 5; p++) {
      ctx.beginPath();
      ctx.ellipse(lx + p * 16, ly - 24, 18, 38, p * 0.08, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
    // Shimmering Qiantang River horizon band
    const riverG = ctx.createLinearGradient(0, baseY - 4, 0, H);
    riverG.addColorStop(0, '#9cb5c9');
    riverG.addColorStop(0.5, '#b8cad9');
    riverG.addColorStop(1, cfg.fogHex);
    ctx.fillStyle = riverG;
    ctx.fillRect(0, baseY - 4, W, H - baseY + 4);
  } else if (cfg.theme === 'sydney') {
    // Crisp puffy white summer cumulus clouds
    for (let i = 0; i < 28; i++) {
      const cx = rnd() * W;
      const cy = 55 + rnd() * 135;
      const rx = 55 + rnd() * 95;
      ctx.fillStyle = 'rgba(255,255,255,0.88)';
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, 20 + rnd() * 20, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(cx - rx * 0.35, cy - 12, rx * 0.5, 18 + rnd() * 14, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // Deep sapphire ocean / bay horizon band
    const bayY = H * 0.72;
    const bayG = ctx.createLinearGradient(0, bayY, 0, H);
    bayG.addColorStop(0, '#146cb8');
    bayG.addColorStop(0.55, '#3b96db');
    bayG.addColorStop(1, cfg.fogHex);
    ctx.fillStyle = bayG;
    ctx.fillRect(0, bayY, W, H - bayY);

    // Coastal apartments & modern glass high-rises along right/north bayfront
    for (let i = 0; i < 42; i++) {
      const bx = rnd() * W;
      const bw = 24 + rnd() * 44;
      const bh = 32 + rnd() * 108;
      ctx.fillStyle = i % 3 === 0 ? '#5c7c99' : i % 3 === 1 ? '#dce6f0' : '#4a657d';
      ctx.fillRect(bx, bayY - bh + 18, bw, bh);
      ctx.fillStyle = 'rgba(180, 224, 255, 0.45)';
      for (let wy = bayY - bh + 24; wy < bayY + 10; wy += 10) {
        ctx.fillRect(bx + 4, wy, bw - 8, 4);
      }
    }
  } else {
    // Oregon: misty Pacific Northwest distant mountains & towering snow-dusted fir ridge
    const ridgeY = H * 0.76;
    ctx.fillStyle = '#9db2c6';
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += 64) {
      ctx.lineTo(x, ridgeY - 35 - Math.sin(x * 0.008) * 32 - rnd() * 22);
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fill();

    // Dense silhouetted Douglas fir treeline
    for (let x = 0; x < W; x += 14) {
      const th = 42 + rnd() * 78;
      const tw = 14 + rnd() * 14;
      ctx.fillStyle = rnd() > 0.4 ? '#354b46' : '#455e58';
      ctx.beginPath();
      ctx.moveTo(x, ridgeY - th);
      ctx.lineTo(x - tw * 0.5, ridgeY + 24);
      ctx.lineTo(x + tw * 0.5, ridgeY + 24);
      ctx.closePath();
      ctx.fill();
      // Snow cap on tree tip
      ctx.fillStyle = 'rgba(238, 245, 252, 0.78)';
      ctx.beginPath();
      ctx.moveTo(x, ridgeY - th);
      ctx.lineTo(x - tw * 0.22, ridgeY - th * 0.62);
      ctx.lineTo(x + tw * 0.22, ridgeY - th * 0.62);
      ctx.closePath();
      ctx.fill();
    }
  }

  // 2. Smooth bottom horizon mist blend so cyclorama meets ground & FogExp2 with ZERO seam!
  const botFade = ctx.createLinearGradient(0, H * 0.82, 0, H);
  botFade.addColorStop(0, 'rgba(255,255,255,0)');
  botFade.addColorStop(1, cfg.fogHex);
  ctx.fillStyle = botFade;
  ctx.fillRect(0, H * 0.82, W, H * 0.18);

  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

/**
 * Draws the transparent inner 2.5D silhouette ring (trees, embankments, suburban houses)
 * for subtle parallax depth between midground 3D landmarks and the outer skyline.
 */
function makeInnerCycloramaTexture(cfg: CycloramaConfig): CanvasTexture {
  const W = 2048;
  const H = 512;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, W, H);

  let s = cfg.theme === 'hangzhou' ? 501 : cfg.theme === 'sydney' ? 602 : 703;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const baseY = H * 0.88;

  if (cfg.theme === 'hangzhou') {
    // Autumn-winter dawn redwoods (水杉), weeping willows & riverside embankments
    for (let x = 0; x < W; x += 24) {
      const h = 48 + rnd() * 92;
      const isRedwood = x > W * 0.35 && x < W * 0.65 && rnd() > 0.35;
      ctx.fillStyle = isRedwood ? 'rgba(148, 76, 46, 0.88)' : rnd() > 0.5 ? 'rgba(138, 134, 72, 0.82)' : 'rgba(66, 86, 62, 0.84)';
      ctx.beginPath();
      ctx.ellipse(x, baseY - h * 0.5, 16 + rnd() * 14, h * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (cfg.theme === 'sydney') {
    // Lush sunlit eucalyptus canopies & coastal palms
    for (let x = 0; x < W; x += 26) {
      const h = 52 + rnd() * 88;
      ctx.fillStyle = rnd() > 0.45 ? 'rgba(72, 128, 52, 0.88)' : 'rgba(98, 148, 60, 0.85)';
      ctx.beginPath();
      ctx.ellipse(x, baseY - h * 0.55, 22 + rnd() * 18, h * 0.48, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // Oregon: misty snow-covered fir treeline + distant snow-roofed American suburban gable houses
    for (let x = 0; x < W; x += 22) {
      const th = 72 + rnd() * 110;
      ctx.fillStyle = 'rgba(42, 62, 54, 0.9)';
      ctx.beginPath();
      ctx.moveTo(x, baseY - th);
      ctx.lineTo(x - 18, baseY);
      ctx.lineTo(x + 18, baseY);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(240, 247, 255, 0.82)';
      ctx.beginPath();
      ctx.moveTo(x, baseY - th);
      ctx.lineTo(x - 9, baseY - th * 0.58);
      ctx.lineTo(x + 9, baseY - th * 0.58);
      ctx.closePath();
      ctx.fill();
    }
    // Snow-roofed suburban American houses peeking through the pines
    for (let i = 0; i < 10; i++) {
      const hx = 140 + i * 195 + rnd() * 40;
      const hw = 54 + rnd() * 24;
      const hh = 34 + rnd() * 12;
      ctx.fillStyle = '#c8bfb2';
      ctx.fillRect(hx, baseY - hh, hw, hh);
      // Warm glowing house windows
      ctx.fillStyle = '#ffe599';
      ctx.fillRect(hx + 10, baseY - hh + 10, 10, 10);
      ctx.fillRect(hx + hw - 20, baseY - hh + 10, 10, 10);
      // Thick snow-covered gable roof
      ctx.fillStyle = '#f2f7fc';
      ctx.beginPath();
      ctx.moveTo(hx - 6, baseY - hh);
      ctx.lineTo(hx + hw * 0.5, baseY - hh - 22);
      ctx.lineTo(hx + hw + 6, baseY - hh);
      ctx.closePath();
      ctx.fill();
    }
  }

  // Soft bottom alpha feathering into ground fog
  ctx.globalCompositeOperation = 'destination-out';
  const fade = ctx.createLinearGradient(0, H * 0.86, 0, H);
  fade.addColorStop(0, 'rgba(0,0,0,0)');
  fade.addColorStop(1, 'rgba(0,0,0,1)');
  ctx.fillStyle = fade;
  ctx.fillRect(0, H * 0.86, W, H * 0.14);

  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

/**
 * Builds the dual-layer 2.5D curved horizon cyclorama (Horizon Cyclorama Builder Skill).
 * Automatically upgrades to external realistic panoramas if placed at:
 *   public/assets/stadiums/{theme}/cyclorama_outer.png
 *   public/assets/stadiums/{theme}/cyclorama_inner.png
 */
export function buildHorizonCyclorama(cfg: CycloramaConfig): HorizonCyclorama {
  const root = new Group();
  root.name = `cyclorama_${cfg.theme}`;

  const outerR = cfg.outerRadius ?? 132;
  const outerH = cfg.outerHeight ?? 64;
  const innerR = cfg.innerRadius ?? 88;
  const innerH = cfg.innerHeight ?? 34;

  const outerTex = makeOuterCycloramaTexture(cfg);
  const innerTex = makeInnerCycloramaTexture(cfg);
  const ownedTextures: Texture[] = [outerTex, innerTex];

  const outerGeo = new CylinderGeometry(outerR, outerR, outerH, 48, 1, true);
  const outerMat = new MeshBasicMaterial({
    map: outerTex,
    side: BackSide,
    fog: true,
    depthWrite: false,
  });
  const outerMesh = new Mesh(outerGeo, outerMat);
  outerMesh.position.y = outerH * 0.38;
  outerMesh.renderOrder = -2;
  root.add(outerMesh);

  const innerGeo = new CylinderGeometry(innerR, innerR, innerH, 48, 1, true);
  const innerMat = new MeshBasicMaterial({
    map: innerTex,
    side: BackSide,
    transparent: true,
    fog: true,
    depthWrite: false,
  });
  const innerMesh = new Mesh(innerGeo, innerMat);
  innerMesh.position.y = innerH * 0.36;
  innerMesh.renderOrder = -1;
  root.add(innerMesh);

  // Attempt seamless hot-swap if user drops external realistic panoramas into public/assets/stadiums/{theme}/
  let disposed = false;
  if (typeof window !== 'undefined' && typeof Image !== 'undefined') {
    const loader = new TextureLoader();
    const trySwap = (url: string, targetMat: MeshBasicMaterial) => {
      loader.load(
        url,
        (loaded) => {
          if (disposed) {
            loaded.dispose();
            return;
          }
          loaded.colorSpace = SRGBColorSpace;
          ownedTextures.push(loaded);
          targetMat.map = loaded;
          targetMat.needsUpdate = true;
        },
        undefined,
        () => {
          // External file not present yet -> keep procedural fallback cleanly
        },
      );
    };
    trySwap(`/assets/stadiums/${cfg.theme}/cyclorama_outer.png`, outerMat);
    trySwap(`/assets/stadiums/${cfg.theme}/cyclorama_inner.png`, innerMat);
  }

  return {
    root,
    dispose() {
      disposed = true;
      outerGeo.dispose();
      innerGeo.dispose();
      outerMat.dispose();
      innerMat.dispose();
      for (const t of ownedTextures) t.dispose();
    },
  };
}
