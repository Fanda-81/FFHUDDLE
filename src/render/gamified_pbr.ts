import {
  BackSide,
  CanvasTexture,
  Color,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PMREMGenerator,
  SRGBColorSpace,
  type Texture,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export type OutlineMode = 'off' | 'subtle-ink' | 'rim-glow';

const OUTLINE_STORAGE_KEY = 'ff_huddle_scene_outline_v1';

export function loadOutlineMode(): OutlineMode {
  try {
    const v = typeof localStorage !== 'undefined' ? localStorage.getItem(OUTLINE_STORAGE_KEY) : null;
    if (v === 'off' || v === 'subtle-ink' || v === 'rim-glow') return v;
  } catch {
    // ignore storage errors
  }
  return 'subtle-ink';
}

export function saveOutlineMode(mode: OutlineMode): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(OUTLINE_STORAGE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

/**
 * Generates a lightweight single-pass IBL environment texture using PMREMGenerator + RoomEnvironment.
 * Disposes temporary generator & environment scene immediately; caller disposes the returned target on teardown.
 */
export function createLightweightIBL(renderer: WebGLRenderer): { envMap: Texture; dispose: () => void } {
  const pmrem = new PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envScene = new RoomEnvironment();
  const rt: WebGLRenderTarget = pmrem.fromScene(envScene, 0.04);
  envScene.dispose();
  pmrem.dispose();
  return {
    envMap: rt.texture,
    dispose: () => rt.dispose(),
  };
}

export interface GamifiedPbrOptions {
  color: number | string;
  map?: Texture;
  roughness?: number;
  metalness?: number;
  emissive?: number | string;
  emissiveIntensity?: number;
  rimColor?: number | string;
  envMapIntensity?: number;
  transparent?: boolean;
  opacity?: number;
}

const rimUniformsMap = new WeakMap<MeshStandardMaterial, { uRimStrength: { value: number }; uRimColor: { value: Color } }>();

/**
 * Creates a true Gamified PBR MeshStandardMaterial with zero-draw-call Fresnel rim-glow hook
 * (activated dynamically when scene outline mode is set to 'rim-glow').
 */
export function createGamifiedMaterial(opts: GamifiedPbrOptions): MeshStandardMaterial {
  const mat = new MeshStandardMaterial({
    color: opts.color,
    map: opts.map,
    roughness: opts.roughness ?? 0.72,
    metalness: opts.metalness ?? 0.06,
    emissive: opts.emissive !== undefined ? new Color(opts.emissive) : new Color(0x000000),
    emissiveIntensity: opts.emissiveIntensity ?? 0,
    envMapIntensity: opts.envMapIntensity ?? 0.75,
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1,
  });

  const uniforms = {
    uRimStrength: { value: 0 },
    uRimColor: { value: new Color(opts.rimColor ?? 0xdceeff) },
  };
  rimUniformsMap.set(mat, uniforms);

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRimStrength = uniforms.uRimStrength;
    shader.uniforms.uRimColor = uniforms.uRimColor;
    shader.fragmentShader =
      'uniform float uRimStrength;\nuniform vec3 uRimColor;\n' + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `
      if (uRimStrength > 0.01) {
        float ndv = clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0);
        float rim = pow(1.0 - ndv, 3.0) * smoothstep(0.05, 0.35, ndv);
        outgoingLight += uRimColor * rim * 0.48 * uRimStrength;
      }
      #include <opaque_fragment>
      `,
    );
  };
  mat.customProgramCacheKey = () => 'ff-gamified-pbr-rim-v1';
  return mat;
}

/** Shared thin charcoal-navy BackSide material for 'subtle-ink' hero outlines. */
function createSubtleInkMaterial(): MeshBasicMaterial {
  return new MeshBasicMaterial({
    color: 0x1a2236,
    side: BackSide,
    transparent: true,
    opacity: 0.54,
    depthWrite: false,
  });
}

/**
 * Unified 3-mode optional outline controller (Gamified PBR Skill):
 * - 'off': pure realistic PBR (forced automatically on mobile-low).
 * - 'subtle-ink': attaches/shows a thin BackSide hull (scale 1.022) ONLY on tagged midground hero meshes
 *   (mesh.userData.heroOutline === true; NEVER applied to foliage, grass, water, or particles!).
 * - 'rim-glow': zero extra draw calls; activates Fresnel rim uniform on hero PBR materials.
 */
export function applyOptionalOutline(root: Object3D, mode: OutlineMode): void {
  let sharedInkMat: MeshBasicMaterial | undefined;
  root.traverse((obj) => {
    if (!(obj instanceof Mesh) || !obj.userData?.heroOutline) return;

    // 1. Update zero-cost Fresnel rim uniform if present
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (m instanceof MeshStandardMaterial) {
        const u = rimUniformsMap.get(m);
        if (u) u.uRimStrength.value = mode === 'rim-glow' ? 1.0 : 0.0;
      }
    }

    // 2. Manage thin BackSide subtle-ink hull child
    let hull = obj.children.find((c) => c.name === '__hero_subtle_ink') as Mesh | undefined;
    if (mode === 'subtle-ink') {
      if (!hull) {
        if (!sharedInkMat) sharedInkMat = createSubtleInkMaterial();
        hull = new Mesh(obj.geometry, sharedInkMat);
        hull.name = '__hero_subtle_ink';
        hull.scale.setScalar(1.022);
        hull.castShadow = false;
        hull.receiveShadow = false;
        hull.userData.isOutlineHull = true;
        obj.add(hull);
      }
      hull.visible = true;
    } else if (hull) {
      hull.visible = false;
    }
  });
}

export interface TurfTextureConfig {
  stripeA: string;
  stripeB: string;
  endzoneNorth: string;
  endzoneSouth: string;
  northText: string;
  southText: string;
  /** 0..1 frosted snow drift accumulation around edges & sidelines (Oregon snow season). */
  snowBlend: number;
  logoColor?: string;
}

/**
 * Generates a high-res realistic Gamified PBR football turf texture with mowed stripes,
 * fine turf grain, crisp white yardage/NO RUN ZONE/MIDFIELD markings, and optional snowBlend edges.
 */
export function createGamifiedTurfTexture(cfg: TurfTextureConfig, flipped = false): CanvasTexture {
  const w = 1024;
  const h = 2048;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  const ezH = Math.round((h * 7) / 70);
  const playH = h - ezH * 2;

  // 1. Alternating realistic mowed grass stripes
  const stripes = 14;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? cfg.stripeA : cfg.stripeB;
    const y0 = Math.floor((i * h) / stripes);
    const y1 = Math.ceil(((i + 1) * h) / stripes);
    ctx.fillRect(0, y0, w, y1 - y0);
  }

  // 2. Subtle organic turf grain & wear micro-variation (prevents plastic look)
  let s = 4091;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 4200; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.045)' : 'rgba(18,28,12,0.065)';
    ctx.fillRect(rnd() * w, rnd() * h, 2 + rnd() * 3, 4 + rnd() * 8);
  }

  // 3. Subtle tinted endzones (natural painted turf look, not neon plastic)
  ctx.save();
  ctx.globalAlpha = 0.32;
  ctx.fillStyle = cfg.endzoneNorth;
  ctx.fillRect(0, 0, w, ezH);
  ctx.fillStyle = cfg.endzoneSouth;
  ctx.fillRect(0, h - ezH, w, ezH);
  ctx.restore();

  // 4. Optional frosted edge snow drift accumulation (Oregon snowBlend > 0)
  if (cfg.snowBlend > 0.01) {
    const sb = Math.max(0, Math.min(1, cfg.snowBlend));
    const drawEdgeSnow = (grad: CanvasGradient, x: number, y: number, rw: number, rh: number) => {
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, rw, rh);
    };
    const leftG = ctx.createLinearGradient(0, 0, w * 0.24, 0);
    leftG.addColorStop(0, `rgba(240, 247, 255, ${(0.88 * sb).toFixed(2)})`);
    leftG.addColorStop(0.55, `rgba(235, 244, 255, ${(0.36 * sb).toFixed(2)})`);
    leftG.addColorStop(1, 'rgba(235, 244, 255, 0)');
    drawEdgeSnow(leftG, 0, 0, w * 0.24, h);

    const rightG = ctx.createLinearGradient(w, 0, w * 0.76, 0);
    rightG.addColorStop(0, `rgba(240, 247, 255, ${(0.88 * sb).toFixed(2)})`);
    rightG.addColorStop(0.55, `rgba(235, 244, 255, ${(0.36 * sb).toFixed(2)})`);
    rightG.addColorStop(1, 'rgba(235, 244, 255, 0)');
    drawEdgeSnow(rightG, w * 0.76, 0, w * 0.24, h);

    const topG = ctx.createLinearGradient(0, 0, 0, ezH * 1.6);
    topG.addColorStop(0, `rgba(242, 248, 255, ${(0.82 * sb).toFixed(2)})`);
    topG.addColorStop(1, 'rgba(242, 248, 255, 0)');
    drawEdgeSnow(topG, 0, 0, w, ezH * 1.6);

    const botG = ctx.createLinearGradient(0, h, 0, h - ezH * 1.6);
    botG.addColorStop(0, `rgba(242, 248, 255, ${(0.82 * sb).toFixed(2)})`);
    botG.addColorStop(1, 'rgba(242, 248, 255, 0)');
    drawEdgeSnow(botG, 0, h - ezH * 1.6, w, ezH * 1.6);

    // Scattered frost patches on turf
    for (let i = 0; i < Math.round(950 * sb); i++) {
      const px = rnd() * w;
      const py = rnd() * h;
      const edgeWeight = Math.min(1, Math.max(Math.abs(px / w - 0.5) * 2.1, Math.abs(py / h - 0.5) * 1.9));
      ctx.fillStyle = `rgba(244, 249, 255, ${(0.08 + edgeWeight * 0.38 * sb).toFixed(2)})`;
      ctx.beginPath();
      ctx.ellipse(px, py, 6 + rnd() * 24, 4 + rnd() * 14, rnd() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 5. Crisp painted white boundary, goal lines, 5-yard lines, and hash ticks
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.lineWidth = 14;
  ctx.strokeRect(14, 14, w - 28, h - 28);

  const line = (y: number, lw = 7, alpha = 0.88) => {
    ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
    ctx.fillRect(14, Math.round(y - lw / 2), w - 28, lw);
  };
  line(ezH, 12, 0.95);
  line(h - ezH, 12, 0.95);

  const yards = 50;
  for (let yd = 5; yd < yards; yd += 5) {
    const y = ezH + (playH * yd) / yards;
    const isMid = yd === 25;
    line(y, isMid ? 11 : 6, isMid ? 0.95 : 0.82);
  }
  // Hash marks every yard
  ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
  for (let yd = 1; yd < yards; yd++) {
    if (yd % 5 === 0) continue;
    const y = ezH + (playH * yd) / yards;
    ctx.fillRect(w * 0.34, y - 2, 22, 4);
    ctx.fillRect(w * 0.66 - 22, y - 2, 22, 4);
  }

  // 6. Soft projected midfield FF-HUDDLE watermark emblem
  ctx.save();
  ctx.translate(w / 2, h / 2);
  if (flipped) ctx.rotate(Math.PI);
  ctx.globalAlpha = 0.22;
  ctx.strokeStyle = cfg.logoColor ?? '#ffffff';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(0, 0, 128, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = cfg.logoColor ?? '#ffffff';
  ctx.font = 'italic 900 54px "Arial Black", Impact, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('FF-HUDDLE', 0, 0);
  ctx.restore();

  // 7. Crisp yard numbers, NO RUN ZONE, MIDFIELD LINE & Endzone labels (flip-aware!)
  const drawText = (txt: string, x: number, y: number, size: number, alpha = 0.88) => {
    ctx.save();
    ctx.translate(x, y);
    if (flipped) ctx.rotate(Math.PI);
    ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
    ctx.font = `900 ${size}px "Arial Black", Impact, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(txt, 0, 0);
    ctx.restore();
  };

  drawText(cfg.northText, w / 2, ezH * 0.52, 58, 0.9);
  drawText(cfg.southText, w / 2, h - ezH * 0.52, 58, 0.9);
  drawText('NO RUN ZONE', w / 2, ezH + playH * 0.1, 30, 0.72);
  drawText('NO RUN ZONE', w / 2, h - ezH - playH * 0.1, 30, 0.72);
  drawText('MIDFIELD', w / 2, h / 2 - 42, 28, 0.7);

  for (const [yd, label] of [
    [10, '10'],
    [20, '20'],
    [25, 'MID'],
    [30, '20'],
    [40, '10'],
  ] as const) {
    const y = ezH + (playH * yd) / yards;
    drawText(label, 122, y - 24, yd === 25 ? 36 : 42, 0.85);
    drawText(label, w - 122, y - 24, yd === 25 ? 36 : 42, 0.85);
  }

  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}
