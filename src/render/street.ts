import {
  BackSide,
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  PointLight,
  Points,
  PointsMaterial,
  RepeatWrapping,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  TextureLoader,
  TorusGeometry,
  Vector2,
  type Texture,
} from 'three';
import type { PerformancePolicy } from '../logic';

/**
 * Exact world-space dimensions, scale band, and colors of the Christmas Foam Pit cubes
 * (`BoxGeometry(0.42, 0.42, 0.42)` under `street.root.scale = (13.35/10, 1, 29.75/16.5)`).
 * Shared directly with `FoamPitSplash` so splash cubes match the pit's original cubes 1:1.
 */
export const CHRISTMAS_FOAM_CUBE_SPEC = {
  localSize: 0.42,
  worldSize: [0.42 * (13.35 / 10), 0.42, 0.42 * (29.75 / 16.5)] as const,
  scaleMin: 0.85,
  scaleMax: 1.19,
  pitCenterZ: 17.75 * (29.75 / 16.5),
  pitFrontEdgeZ: (17.75 - 1.02) * (29.75 / 16.5),
  pitHalfWidth: 4.25 * (13.35 / 10),
  wallTopY: 0.67,     // Exact top of field-facing padded cushion + bumper stripe (0.64 + 0.03)
  foamSurfaceY: 0.44, // Resting top surface of the pit's foam cube bed
  paletteHex: [0x52e5ff, 0xffe66d, 0xff6b81, 0xc084fc, 0x4ade80, 0xf4f6f8] as const,
  desaturateAmount: 0.14,
} as const;
import type { OutlineMode } from './gamified_pbr';
import { batchStaticMeshes } from './static_batch';

export interface StreetScene {
  root: Group;
  vibeName: string;
  update(time: number): void;
  setFlipped(flipped: boolean): void;
  setAtmosphere(skyHex: string, horizonHex: string): void;
  setNightMode?(enabled: boolean): void;
  applyPerformancePolicy(policy: PerformancePolicy): void;
  setOutlineMode?(mode: OutlineMode): void;
  dentFoamPit?(endSign: -1 | 1, worldX: number, worldZ: number): void;
  resetFoamPits?(): void;
  dispose?(): void;
}

interface StreetVibe {
  id: string;
  name: string;
  primary: string;
  secondary: string;
  accent: string;
  glow: number;
  tags: [string, string];
}

const STREET_VIBES: readonly StreetVibe[] = [
  {
    id: 'golden_block',
    name: '暖金街区',
    primary: '#f59e0b',
    secondary: '#2563eb',
    accent: '#fef08a',
    glow: 0xffc86b,
    tags: ['GOLDEN', 'BLOCK 5V5'],
  },
  {
    id: 'neon_shibuya',
    name: '霓虹涩谷',
    primary: '#ec4899',
    secondary: '#06b6d4',
    accent: '#c4ff4d',
    glow: 0xff8ad4,
    tags: ['NEON', 'STREET POP'],
  },
  {
    id: 'cozy_lodge',
    name: '冬日暖炉',
    primary: '#e11d48',
    secondary: '#15803d',
    accent: '#fde047',
    glow: 0xffb36b,
    tags: ['COZY', 'XMAS JAM'],
  },
  {
    id: 'sunset_venice',
    name: '落日滑板场',
    primary: '#f97316',
    secondary: '#7c3aed',
    accent: '#38bdf8',
    glow: 0xff9e68,
    tags: ['SUNSET', 'HUDDLE'],
  },
];

/** Generates a vibrant randomized spray-paint street-art graffiti mural texture. */
function makeGraffitiMuralTexture(vibe: StreetVibe, seed: number): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  let s = seed | 1;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);

  // Warm urban concrete wall base
  ctx.fillStyle = '#241b35';
  ctx.fillRect(0, 0, 512, 256);

  // Diagonal spray-paint color blocks
  ctx.fillStyle = vibe.secondary;
  ctx.beginPath();
  ctx.moveTo(0, 256);
  ctx.lineTo(180 + rnd() * 60, 0);
  ctx.lineTo(360 + rnd() * 60, 0);
  ctx.lineTo(240, 256);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = vibe.primary;
  ctx.beginPath();
  ctx.moveTo(310, 256);
  ctx.lineTo(420, 0);
  ctx.lineTo(512, 0);
  ctx.lineTo(512, 256);
  ctx.closePath();
  ctx.fill();

  // Halftone spray-paint mist dots
  for (let i = 0; i < 160; i++) {
    ctx.fillStyle = i % 3 === 0 ? vibe.accent : i % 3 === 1 ? '#ffffff' : vibe.primary;
    ctx.globalAlpha = 0.22 + rnd() * 0.45;
    ctx.beginPath();
    ctx.arc(rnd() * 512, rnd() * 256, 2 + rnd() * 6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Street lightning bolt & star stickers
  ctx.save();
  ctx.translate(78, 74);
  ctx.rotate(-0.18 + rnd() * 0.2);
  ctx.fillStyle = vibe.accent;
  ctx.strokeStyle = '#120b22';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(10, -42);
  ctx.lineTo(-22, 6);
  ctx.lineTo(2, 6);
  ctx.lineTo(-14, 48);
  ctx.lineTo(28, -4);
  ctx.lineTo(4, -4);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // Bold wildstyle graffiti tag
  ctx.save();
  ctx.translate(268, 128);
  ctx.rotate(-0.07 + rnd() * 0.14);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.font = 'italic 900 76px "Arial Black", Impact, sans-serif';
  ctx.lineWidth = 16;
  ctx.strokeStyle = '#120b22';
  ctx.strokeText(vibe.tags[0], 0, -18);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(vibe.tags[0], 0, -18);

  ctx.font = 'italic 900 42px "Arial Black", Impact, sans-serif';
  ctx.lineWidth = 10;
  ctx.strokeStyle = '#120b22';
  ctx.strokeText(vibe.tags[1], 14, 44);
  ctx.fillStyle = vibe.accent;
  ctx.fillText(vibe.tags[1], 14, 44);
  ctx.restore();

  // Crisp comic border frame
  ctx.strokeStyle = '#120b22';
  ctx.lineWidth = 12;
  ctx.strokeRect(6, 6, 500, 244);

  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

/**
 * Stylized cel-shaded material inspired by BFCM 2026:
 * quantizes direct sunlight into crisp bands and tints cast/self shadows cool blue-violet.
 */
function createCelMaterial(
  color: number,
  options: {
    map?: Texture;
    roughness?: number;
    metalness?: number;
    emissive?: number;
    emissiveIntensity?: number;
  } = {},
): MeshStandardMaterial {
  const mat = new MeshStandardMaterial({
    color,
    map: options.map,
    roughness: options.roughness ?? 0.85,
    metalness: options.metalness ?? 0.04,
    emissive: options.emissive ?? 0x000000,
    emissiveIntensity: options.emissiveIntensity ?? 0,
  });
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `
      {
        float baseLuma = max(0.08, dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)));
        float directLuma = dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114)) / baseLuma;
        float celBand = smoothstep(0.06, 0.14, directLuma) * 0.68 + smoothstep(0.46, 0.58, directLuma) * 0.32;
        vec3 shadowCol = diffuseColor.rgb * vec3(0.62, 0.56, 0.85) + vec3(0.055, 0.036, 0.095);
        vec3 sunlitCol = diffuseColor.rgb * vec3(1.10, 1.04, 0.94) + reflectedLight.directSpecular * 0.42;
        outgoingLight = mix(shadowCol, sunlitCol, celBand) + totalEmissiveRadiance;
      }
      #include <opaque_fragment>
      `,
    );
  };
  mat.customProgramCacheKey = () => 'ff-bfcm-cel-v1';
  return mat;
}

function makeStripeTexture(bg: string, stripe: string, repeats = 6): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = stripe;
  for (let x = -64; x < 320; x += 42) {
    ctx.beginPath();
    ctx.moveTo(x, 64);
    ctx.lineTo(x + 20, 64);
    ctx.lineTo(x + 48, 0);
    ctx.lineTo(x + 28, 0);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = '#1b1330';
  ctx.fillRect(0, 0, 256, 5);
  ctx.fillRect(0, 59, 256, 5);
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.repeat.set(repeats, 1);
  return tex;
}

function makeCandyCaneTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fffdf8';
  ctx.fillRect(0, 0, 128, 256);
  ctx.fillStyle = '#e8343b';
  for (let y = -128; y < 384; y += 46) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(128, y + 64);
    ctx.lineTo(128, y + 86);
    ctx.lineTo(0, y + 22);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.repeat.set(1, 2);
  return tex;
}

function makeAwningTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#e63946' : '#fffdf5';
    ctx.fillRect(i * 32, 0, 32, 128);
  }
  ctx.fillStyle = '#1b1330';
  ctx.fillRect(0, 118, 256, 10);
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

/**
 * Draws the exact stylized FF-HUDDLE flag-wing & belt-buckle emblem (from user reference image 1)
 * inside normalized coordinates centered at (0, 0), radius ~100.
 */
function drawFFHuddleEmblem(ctx: CanvasRenderingContext2D, size: number): void {
  const s = size / 200;
  ctx.save();
  ctx.scale(s, s);
  ctx.translate(-100, -100);

  // Upper sweeping white wing blade
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(32, 104);
  ctx.bezierCurveTo(36, 62, 62, 42, 110, 38);
  ctx.bezierCurveTo(140, 36, 166, 32, 184, 24);
  ctx.bezierCurveTo(175, 44, 167, 58, 154, 62);
  ctx.bezierCurveTo(136, 66, 104, 66, 76, 75);
  ctx.bezierCurveTo(56, 81, 42, 92, 32, 104);
  ctx.closePath();
  ctx.fill();

  // Lower sweeping vibrant blaze-orange flag blade
  ctx.fillStyle = '#f75e0c';
  ctx.beginPath();
  ctx.moveTo(79, 118);
  ctx.bezierCurveTo(84, 93, 94, 82, 116, 80);
  ctx.bezierCurveTo(138, 78, 158, 74, 173, 66);
  ctx.bezierCurveTo(165, 86, 158, 101, 143, 105);
  ctx.bezierCurveTo(124, 109, 100, 108, 79, 118);
  ctx.closePath();
  ctx.fill();

  // Left angled white flag-belt stem
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(78, 88);
  ctx.bezierCurveTo(56, 92, 42, 102, 36, 118);
  ctx.lineTo(28, 176);
  ctx.lineTo(66, 148);
  ctx.lineTo(74, 112);
  ctx.closePath();
  ctx.fill();

  // Iconic bold dark flag-belt buckle cutout in the stem
  ctx.save();
  ctx.translate(53, 125);
  ctx.rotate(-0.14);
  ctx.fillStyle = '#120c20';
  ctx.beginPath();
  ctx.roundRect(-16, -12, 32, 23, 5);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.roundRect(-9, -6, 18, 11, 2);
  ctx.fill();
  ctx.restore();

  ctx.restore();
}

function desaturateHex(hex: string, amount = 0.13): string {
  const c = new Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  c.setHSL(hsl.h, Math.max(0, hsl.s * (1 - amount)), hsl.l);
  return '#' + c.getHexString();
}

function desaturateNum(hex: number, amount = 0.13): number {
  const c = new Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  c.setHSL(hsl.h, Math.max(0, hsl.s * (1 - amount)), hsl.l);
  return c.getHex();
}

interface FieldPalette {
  stripeA: string;
  stripeB: string;
  endzone: string;
  endText: string;
  outline: string;
  shadow: string;
}

export function makeFieldTexture(flipped = false, palette?: FieldPalette, width = 1024): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = width * 1.5;
  const ctx = canvas.getContext('2d')!;
  if (width !== 1024) ctx.scale(width / 1024, width / 1024);

  // Exact 1/7 endzone ratio matching FIELD.goal=21.25 / halfLength=29.75 (full 10-yard end zones both ends!)
  const endH = 1536 / 7; // 219.43px = full 10 yards (8.5m)
  const playH = 1536 - endH * 2; // 50 yards (42.5m)

  // Lush natural emerald turf with ~13% desaturated tones for crisp foreground player separation
  const turfA = desaturateHex(palette?.stripeA ?? '#337d21', 0.13);
  const turfB = desaturateHex(palette?.stripeB ?? '#41912b', 0.13);
  for (let i = 0; i < 10; i++) {
    ctx.fillStyle = i % 2 === 0 ? turfA : turfB;
    ctx.fillRect(0, endH + i * (playH / 10), 1024, playH / 10 + 1);
  }
  // Subtle organic grass grain speckles across the playing surface
  let gSeed = 4099;
  const gRnd = () => ((gSeed = (gSeed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 4200; i++) {
    const gx = gRnd() * 1024;
    const gy = endH + gRnd() * playH;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(24, 62, 18, 0.12)' : 'rgba(130, 198, 86, 0.10)';
    ctx.fillRect(gx, gy, 2.5 + gRnd() * 3.5, 2.5 + gRnd() * 3.5);
  }

  // North End Zone (Full 10 Yards) — Cobalt Blue muted ~13% so player jerseys pop clearly
  ctx.fillStyle = desaturateHex(palette?.endzone ?? '#2d5ce0', 0.13);
  ctx.fillRect(0, 0, 1024, endH);
  ctx.fillStyle = palette ? 'rgba(176, 220, 253, 0.11)' : 'rgba(130, 198, 255, 0.20)';
  for (let x = -240; x < 1260; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, endH);
    ctx.lineTo(x + 26, endH);
    ctx.lineTo(x + 110, 0);
    ctx.lineTo(x + 84, 0);
    ctx.closePath();
    ctx.fill();
  }

  // South End Zone (Full 10 Yards) — Coral-Orange muted ~13% so player jerseys pop clearly
  ctx.fillStyle = desaturateHex(palette?.endzone ?? '#eb593c', 0.13);
  ctx.fillRect(0, 1536 - endH, 1024, endH);
  ctx.fillStyle = palette ? 'rgba(176, 220, 253, 0.11)' : 'rgba(255, 224, 138, 0.20)';
  for (let x = -240; x < 1260; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 1536);
    ctx.lineTo(x + 26, 1536);
    ctx.lineTo(x + 110, 1536 - endH);
    ctx.lineTo(x + 84, 1536 - endH);
    ctx.closePath();
    ctx.fill();
  }

  // Bold end-zone stencil lettering centered cleanly in both full 10-yard end zones (flips 180° when camera reverses!)
  const drawEndText = (text: string, y: number, fill: string, shadow: string) => {
    ctx.save();
    ctx.translate(512, y);
    if (flipped) ctx.rotate(Math.PI);
    ctx.font = '900 italic 66px "Arial Black", Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = shadow;
    ctx.fillText(text, 5, 6);
    ctx.strokeStyle = palette?.outline ?? '#1b1230';
    ctx.lineWidth = 8;
    ctx.lineJoin = 'round';
    ctx.strokeText(text, 0, 0);
    ctx.fillStyle = fill;
    ctx.fillText(text, 0, 0);
    ctx.restore();
  };
  drawEndText(palette?.endText ?? 'FF-HUDDLE NORTH', endH * 0.5, '#fff9e6', palette?.shadow ?? '#162872');
  drawEndText(palette?.endText ?? 'XMAS EDITION', 1536 - endH * 0.5, '#fff9e6', palette?.shadow ?? '#7d2018');

  // Crisp perimeter & goal lines
  ctx.strokeStyle = '#f8f6ec';
  ctx.lineWidth = 10;
  ctx.strokeRect(10, 10, 1004, 1516);
  ctx.lineWidth = 11;
  ctx.beginPath();
  ctx.moveTo(10, endH);
  ctx.lineTo(1014, endH);
  ctx.moveTo(10, 1536 - endH);
  ctx.lineTo(1014, 1536 - endH);
  ctx.stroke();

  // 5-yard lines & midfield (exact 50-yard grid: segment 5 = Midfield z=0)
  for (let i = 1; i < 10; i++) {
    const y = endH + (playH * i) / 10;
    const isMid = i === 5;
    const isTen = i % 2 === 0;
    ctx.strokeStyle = isMid ? '#fff6a6' : isTen ? 'rgba(250,248,238,0.88)' : 'rgba(250,248,238,0.36)';
    ctx.lineWidth = isMid ? 8 : isTen ? 5 : 2.5;
    ctx.beginPath();
    ctx.moveTo(14, y);
    ctx.lineTo(1010, y);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255,253,245,0.78)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(32, y);
    ctx.lineTo(54, y);
    ctx.moveTo(970, y);
    ctx.lineTo(992, y);
    ctx.stroke();

    if (isTen || isMid) {
      const label = isMid ? 'MID' : String(Math.min(i, 10 - i) * 5);
      const yOffset = flipped ? 20 : -20;
      for (const lx of [92, 932]) {
        ctx.save();
        ctx.translate(lx, y + yOffset);
        if (flipped) ctx.rotate(Math.PI);
        ctx.font = '900 28px "Arial Black", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = isMid ? '#fff59c' : 'rgba(250, 248, 238, 0.86)';
        ctx.fillText(label, 0, 0);
        ctx.restore();
      }
    }
  }

  // Center Field Crest: Soft translucent projected decal blended naturally into the grass grain!
  ctx.save();
  ctx.translate(512, 768);
  if (flipped) ctx.rotate(Math.PI);
  ctx.scale(1.38, 0.94);

  // Subtle soft light projection halo (blends gently onto grass without blocking turf texture)
  const halo = ctx.createRadialGradient(0, 0, 18, 0, 0, 118);
  halo.addColorStop(0, 'rgba(255, 252, 230, 0.22)');
  halo.addColorStop(0.65, 'rgba(255, 248, 210, 0.10)');
  halo.addColorStop(1, 'rgba(255, 248, 210, 0.0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, 118, 0, Math.PI * 2);
  ctx.fill();

  // Faint projected ring & FF-HUDDLE crest (soft translucent projection so turf & midfield line show through)
  ctx.globalAlpha = 0.30;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(0, 0, 96, 0, Math.PI * 2);
  ctx.stroke();

  drawFFHuddleEmblem(ctx, 136);

  ctx.globalAlpha = 0.26;
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 15px "Arial Black", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('FF-HUDDLE', 0, 76);
  ctx.restore();

  const fieldTexture = new CanvasTexture(canvas);
  fieldTexture.colorSpace = SRGBColorSpace;
  fieldTexture.anisotropy = 4;
  return fieldTexture;
}

function makeBillboardTexture(
  eyebrow: string,
  title: string,
  sub: string,
  accent: string,
  frameStripe: string,
  width = 1024,
  height = 240,
): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#f8f6ee';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = frameStripe;
  for (let x = -height; x < width + height; x += 36) {
    ctx.beginPath();
    ctx.moveTo(x, height);
    ctx.lineTo(x + 16, height);
    ctx.lineTo(x + 16 + height * 0.4, 0);
    ctx.lineTo(x + height * 0.4, 0);
    ctx.closePath();
    ctx.fill();
  }
  const compact = height <= 260;
  const pad = compact ? 15 : 22;
  ctx.fillStyle = '#1b1330';
  ctx.fillRect(pad - 4, pad - 4, width - (pad - 4) * 2, height - (pad - 4) * 2);
  ctx.fillStyle = '#f8f6ee';
  ctx.fillRect(pad, pad, width - pad * 2, height - pad * 2);

  ctx.fillStyle = '#1b1330';
  const badgeH = compact ? 30 : 38;
  const badgeW = Math.min(width - 100, Math.max(240, eyebrow.length * 18 + 44));
  ctx.fillRect(width / 2 - badgeW / 2, pad + (compact ? 11 : 20), badgeW, badgeH);
  ctx.fillStyle = '#f6ff8f';
  ctx.font = `900 ${compact ? 18 : 22}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(eyebrow, width / 2, pad + (compact ? 11 : 20) + badgeH / 2 + 1);

  ctx.fillStyle = accent;
  ctx.font = `900 italic ${compact ? 62 : 76}px "Arial Black", Impact, sans-serif`;
  ctx.fillText(title, width / 2, height * 0.57);

  ctx.fillStyle = '#1b1330';
  ctx.font = `800 ${compact ? 20 : 24}px sans-serif`;
  ctx.fillText(sub, width / 2, height - pad - (compact ? 20 : 32));

  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

function makeMarqueeTapeTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#d9323a';
  ctx.fillRect(0, 0, 1024, 128);
  ctx.fillStyle = '#1c1230';
  ctx.fillRect(0, 0, 1024, 10);
  ctx.fillRect(0, 118, 1024, 10);
  ctx.fillStyle = '#fff9d6';
  ctx.font = '900 italic 54px "Arial Black", Impact, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('FF-HUDDLE  ★  XMAS EDITION  ★  ', 512, 66);
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.wrapS = RepeatWrapping;
  tex.repeat.set(2, 1);
  return tex;
}

function makeCocoaSignTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 160;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#1b1330';
  ctx.fillRect(0, 0, 512, 160);
  ctx.strokeStyle = '#f6e27a';
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, 496, 144);
  ctx.fillStyle = '#f6ff8f';
  ctx.font = '900 36px "Arial Black", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('HOT COCOA ★ XMAS', 256, 60);
  ctx.fillStyle = '#ff8566';
  ctx.font = '800 24px sans-serif';
  ctx.fillText('FF-HUDDLE STREET CAFE', 256, 114);
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

/** Creates an in-world vertical poster texture that loads the real FF-HUDDLE sunset poster (Image 2) */
function makePosterTexture(titleTag: string): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 768;
  const ctx = c.getContext('2d')!;

  const drawFrame = (img?: HTMLImageElement) => {
    // Festive stripe outer frame
    ctx.fillStyle = '#f8f6ee';
    ctx.fillRect(0, 0, 512, 768);
    ctx.fillStyle = '#f55736';
    for (let x = -768; x < 1280; x += 38) {
      ctx.beginPath();
      ctx.moveTo(x, 768);
      ctx.lineTo(x + 17, 768);
      ctx.lineTo(x + 260, 0);
      ctx.lineTo(x + 243, 0);
      ctx.closePath();
      ctx.fill();
    }
    const pad = 18;
    ctx.fillStyle = '#1b1330';
    ctx.fillRect(pad - 4, pad - 4, 512 - (pad - 4) * 2, 768 - (pad - 4) * 2);

    if (img) {
      ctx.drawImage(img, pad, pad, 512 - pad * 2, 620);
    } else {
      const grad = ctx.createLinearGradient(0, pad, 0, 620);
      grad.addColorStop(0, '#2a1d66');
      grad.addColorStop(0.55, '#8a2f7e');
      grad.addColorStop(0.82, '#ff6818');
      grad.addColorStop(1, '#1e5c2c');
      ctx.fillStyle = grad;
      ctx.fillRect(pad, pad, 512 - pad * 2, 620);
      ctx.save();
      ctx.translate(256, 360);
      drawFFHuddleEmblem(ctx, 220);
      ctx.restore();
    }

    // Bottom FF-HUDDLE promo footer bar
    ctx.fillStyle = '#1b1330';
    ctx.fillRect(pad, 626, 512 - pad * 2, 768 - pad - 626);
    ctx.fillStyle = '#f6ff8f';
    ctx.font = '900 italic 42px "Arial Black", Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('FF-HUDDLE', 256, 668);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 20px sans-serif';
    ctx.fillText(titleTag, 256, 716);
  };

  drawFrame();
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;

  // Load the real Image 2 poster asynchronously in browser environments
  if (typeof Image !== 'undefined') {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      drawFrame(img);
      tex.needsUpdate = true;
    };
    img.src = '/assets/ff-huddle-poster.jpg';
  }
  return tex;
}

export function buildStreet(vibeSeed?: number): StreetScene {
  const root = new Group();
  const seedNum = vibeSeed ?? (typeof window !== 'undefined' ? Math.floor(Math.random() * 100000) : 2026);
  const vibe = STREET_VIBES[Math.abs(seedNum) % STREET_VIBES.length];
  let vibeRandState = (seedNum * 1664525 + 1013904223) >>> 0;
  const vibeRand = () => ((vibeRandState = (vibeRandState * 1664525 + 1013904223) >>> 0) / 4294967296);

  // Cozy Golden-Hour Gradient Sky Dome (1 draw call, zero shadow overhead, adapts to stadium theme!)
  const skyUniforms = {
    topColor: { value: new Color('#3b5bdb') },
    midColor: { value: new Color('#9bd6fa') },
    horizonColor: { value: new Color('#ffd6a5') },
    sunColor: { value: new Color('#fff3c4') },
  };
  const skyDome = new Mesh(
    new SphereGeometry(175, 24, 14),
    new ShaderMaterial({
      uniforms: skyUniforms,
      side: BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 midColor;
        uniform vec3 horizonColor;
        uniform vec3 sunColor;
        varying vec3 vWorldDir;
        void main() {
          float h = clamp(vWorldDir.y, 0.0, 1.0);
          vec3 col = mix(horizonColor, midColor, smoothstep(0.0, 0.28, h));
          col = mix(col, topColor, smoothstep(0.24, 0.85, h));
          vec3 sunDir = normalize(vec3(-0.42, 0.24, -0.88));
          float sunDot = max(0.0, dot(vWorldDir, sunDir));
          col += sunColor * (pow(sunDot, 22.0) * 0.45 + pow(sunDot, 5.0) * 0.14);
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }
      `,
    }),
  );
  root.add(skyDome);

  // Realistic PBR texture set (stone plaza pavers, poured stadium concrete, grass micro-relief, architectural facades)
  const texLoader = new TextureLoader();
  const loadPbr = (url: string, repX: number, repY: number, isColor = false) => {
    const t = texLoader.load(url);
    t.wrapS = RepeatWrapping;
    t.wrapT = RepeatWrapping;
    t.repeat.set(repX, repY);
    if (isColor) t.colorSpace = SRGBColorSpace;
    return t;
  };
  const plazaDiff = loadPbr('/assets/street_pbr/plaza_diff.jpg', 22, 22, true);
  const plazaNor = loadPbr('/assets/street_pbr/plaza_nor.jpg', 22, 22, false);
  const plazaRough = loadPbr('/assets/street_pbr/plaza_rough.jpg', 22, 22, false);

  const concreteDiff = loadPbr('/assets/street_pbr/concrete_diff.jpg', 3, 2, true);
  const concreteNor = loadPbr('/assets/street_pbr/concrete_nor.jpg', 3, 2, false);
  const concreteRough = loadPbr('/assets/street_pbr/concrete_rough.jpg', 3, 2, false);

  const grassNor = loadPbr('/assets/stadiums/sydney_grass_nor.jpg', 10, 16, false);
  const grassRough = loadPbr('/assets/stadiums/sydney_grass_rough.jpg', 10, 16, false);

  const brickDiff = loadPbr('/assets/street_pbr/facade_brick_diff.jpg', 1.4, 1.0, true);
  const brickNor = loadPbr('/assets/street_pbr/facade_brick_nor.jpg', 1.4, 1.0, false);

  const modernDiff = loadPbr('/assets/street_pbr/facade_modern_diff.jpg', 1.4, 1.0, true);
  const modernNor = loadPbr('/assets/street_pbr/facade_modern_nor.jpg', 1.4, 1.0, false);

  const glassFacadeDiff = loadPbr('/assets/street_pbr/facade_glass_diff.jpg', 2, 1, true);
  const glassFacadeRough = loadPbr('/assets/street_pbr/facade_glass_rough.jpg', 2, 1, false);

  const stripeBlueTex = makeStripeTexture('#f4f2ec', desaturateHex('#3b64e8', 0.14), 6);
  const stripeRedTex = makeStripeTexture('#f4f2ec', desaturateHex('#e63946', 0.14), 6);
  const candyTex = makeCandyCaneTexture();
  const awningTex = makeAwningTexture();

  const plaza = new MeshStandardMaterial({
    color: 0xffffff,
    map: plazaDiff,
    normalMap: plazaNor,
    normalScale: new Vector2(0.55, 0.55),
    roughnessMap: plazaRough,
    roughness: 0.92,
    metalness: 0.02,
  });
  const concrete = new MeshStandardMaterial({
    color: 0xf7f3eb,
    map: concreteDiff,
    normalMap: concreteNor,
    normalScale: new Vector2(0.48, 0.48),
    roughnessMap: concreteRough,
    roughness: 0.9,
    metalness: 0.03,
  });
  const concreteWarm = new MeshStandardMaterial({
    color: 0xe6d2b8,
    map: concreteDiff,
    normalMap: concreteNor,
    normalScale: new Vector2(0.45, 0.45),
    roughnessMap: concreteRough,
    roughness: 0.92,
    metalness: 0.02,
  });
  const facadeBrick = new MeshStandardMaterial({
    color: 0xffffff,
    map: brickDiff,
    normalMap: brickNor,
    normalScale: new Vector2(0.75, 0.75),
    roughness: 0.84,
    metalness: 0.04,
  });
  const facadeModern = new MeshStandardMaterial({
    color: 0xffffff,
    map: modernDiff,
    normalMap: modernNor,
    normalScale: new Vector2(0.65, 0.65),
    roughness: 0.78,
    metalness: 0.08,
  });
  const facadeModernWarm = new MeshStandardMaterial({
    color: 0xffe4d6,
    map: modernDiff,
    normalMap: modernNor,
    normalScale: new Vector2(0.65, 0.65),
    roughness: 0.8,
    metalness: 0.06,
  });
  const facadeModernBlue = new MeshStandardMaterial({
    color: 0xdce8ff,
    map: modernDiff,
    normalMap: modernNor,
    normalScale: new Vector2(0.65, 0.65),
    roughness: 0.76,
    metalness: 0.1,
  });
  const ink = createCelMaterial(0x1e1536, { roughness: 0.85 });
  const cobalt = createCelMaterial(desaturateNum(0x325ee8, 0.14), { roughness: 0.72 });
  const skyBlue = createCelMaterial(desaturateNum(0x34a8ff, 0.14), { roughness: 0.65 });
  const coral = createCelMaterial(desaturateNum(0xf55b3c, 0.14), { roughness: 0.72 });
  const xmasRed = createCelMaterial(desaturateNum(0xe0323c, 0.14), { roughness: 0.68 });
  const lilac = createCelMaterial(desaturateNum(0xc288f7, 0.14), { roughness: 0.75 });
  const pine = createCelMaterial(desaturateNum(0x1ea068, 0.13), { roughness: 0.85 });
  const pineDark = createCelMaterial(desaturateNum(0x126045, 0.13), { roughness: 0.88 });
  const gold = createCelMaterial(desaturateNum(0xf9df64, 0.13), { roughness: 0.58 });
  const snow = createCelMaterial(0xffffff, { roughness: 0.82 });
  const glass = new MeshStandardMaterial({
    color: 0xffffff,
    map: glassFacadeDiff,
    roughnessMap: glassFacadeRough,
    roughness: 0.88,
    metalness: 0.24,
  });
  const stripeBlue = createCelMaterial(0xffffff, { map: stripeBlueTex, roughness: 0.8 });
  const stripeRed = createCelMaterial(0xffffff, { map: stripeRedTex, roughness: 0.8 });
  const candy = createCelMaterial(0xffffff, { map: candyTex, roughness: 0.6 });
  const awning = createCelMaterial(0xffffff, { map: awningTex, roughness: 0.82 });

  const cube = new BoxGeometry(1, 1, 1);
  const decorGroup = new Group();
  decorGroup.name = 'street_surroundings';
  let activeParent: Object3D = root;
  const box = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    mat: MeshStandardMaterial | MeshBasicMaterial,
    castShadow = true,
    receiveShadow = true,
  ) => {
    const m = new Mesh(cube, mat);
    m.position.set(x, y, z);
    m.scale.set(w, h, d);
    m.castShadow = castShadow;
    m.receiveShadow = receiveShadow;
    activeParent.add(m);
    return m;
  };

  // 1. Warm Sand-Terrazzo Snow-Dusted Plaza Floor + Full-Court Frame
  box(0, -0.56, 0, 145, 0.5, 145, plaza, false, true);
  box(0, -0.22, 0, 21.4, 0.38, 34.4, ink, false, true);
  box(0, -0.09, 0, 21.0, 0.16, 34.0, concrete, false, true);
  box(0, -0.06, 0, 20.35, 0.14, 33.35, ink, false, true);

  // Main Playing Field (exact 20x33 local contract, y=0.045; dual cached textures + grass micro-blade PBR!)
  const fieldTexNormal = makeFieldTexture(false);
  const fieldTexFlipped = makeFieldTexture(true);
  const fieldMat = new MeshStandardMaterial({
    color: 0xffffff,
    map: fieldTexNormal,
    normalMap: grassNor,
    normalScale: new Vector2(0.45, 0.45),
    roughnessMap: grassRough,
    roughness: 0.9,
    metalness: 0.0,
  });
  const field = new Mesh(new PlaneGeometry(20, 33), fieldMat);
  field.rotation.x = -Math.PI / 2;
  field.position.y = 0.045;
  field.receiveShadow = true;
  root.add(field);
  let fieldFlipped = false;

  // Clean Flush Sideline Apron (sideline fences removed for open street-court visibility!)
  for (const side of [-1, 1]) {
    box(side * 11.4, 0.04, 0, 0.9, 0.16, 34.4, concreteWarm, false, true);
    box(side * 10.95, 0.14, 0, 0.16, 0.05, 34.4, side < 0 ? stripeBlue : stripeRed, false, true);
  }

  // Batch core field + apron first (ALWAYS kept at highest quality on every performance tier!)
  batchStaticMeshes(root);

  // Build cushioned Foam Pits right outside North (z = -17.65) and South (z = +17.65) endzones (kept across tiers)
  root.add(decorGroup);
  activeParent = decorGroup;

  // Helper: Cheerful Street Snowman Mascot (grounded!)
  function addSnowman(x: number, z: number, scale: number, scarfMat: MeshStandardMaterial, rotY = 0) {
    const g = new Group();
    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    g.scale.set(scale, scale, scale * 0.74);

    const b1 = new Mesh(new SphereGeometry(0.75, 10, 8), snow);
    b1.position.y = 0.62;
    b1.castShadow = true;
    g.add(b1);

    const b2 = new Mesh(new SphereGeometry(0.54, 10, 8), snow);
    b2.position.y = 1.52;
    b2.castShadow = true;
    g.add(b2);

    const head = new Mesh(new SphereGeometry(0.38, 10, 8), snow);
    head.position.y = 2.22;
    head.castShadow = true;
    g.add(head);

    // Scarf & tail
    const scarf = new Mesh(new CylinderGeometry(0.42, 0.44, 0.16, 12), scarfMat);
    scarf.position.y = 1.88;
    g.add(scarf);
    const tail = new Mesh(new BoxGeometry(0.18, 0.52, 0.14), scarfMat);
    tail.position.set(0.3, 1.66, 0.28);
    tail.rotation.z = -0.25;
    g.add(tail);

    // Top hat with gold band
    const brim = new Mesh(new CylinderGeometry(0.46, 0.46, 0.08, 12), ink);
    brim.position.y = 2.54;
    g.add(brim);
    const crown = new Mesh(new CylinderGeometry(0.3, 0.34, 0.46, 12), ink);
    crown.position.y = 2.78;
    g.add(crown);
    const band = new Mesh(new CylinderGeometry(0.33, 0.34, 0.1, 12), gold);
    band.position.y = 2.62;
    g.add(band);

    // Carrot nose & coal eyes/buttons
    const nose = new Mesh(new ConeGeometry(0.08, 0.36, 6), coral);
    nose.rotation.x = Math.PI / 2;
    nose.position.set(0, 2.22, 0.42);
    g.add(nose);
    for (const ex of [-0.14, 0.14]) {
      const eye = new Mesh(new SphereGeometry(0.05, 6, 5), ink);
      eye.position.set(ex, 2.32, 0.34);
      g.add(eye);
    }
    for (const by of [1.35, 1.62]) {
      const btn = new Mesh(new SphereGeometry(0.06, 6, 5), ink);
      btn.position.set(0, by, 0.52);
      g.add(btn);
    }
    decorGroup.add(g);
  }

  // Helper: Candy-Cane Holiday Street Lamp (festive striped pole + warm lantern orb)
  function addCandyLamp(x: number, z: number, faceX: number) {
    const pole = new Mesh(new CylinderGeometry(0.11, 0.14, 3.8, 10), candy);
    pole.position.set(x, 1.9, z);
    pole.castShadow = true;
    decorGroup.add(pole);
    // Curved hook arm
    box(x + faceX * 0.42, 3.82, z, 0.86, 0.16, 0.16, candy, true, false);
    box(x + faceX * 0.82, 3.62, z, 0.16, 0.42, 0.16, ink, false, false);
    const globe = new Mesh(new SphereGeometry(0.28, 8, 6), gold);
    globe.position.set(x + faceX * 0.82, 3.3, z);
    decorGroup.add(globe);
    const base = new Mesh(new CylinderGeometry(0.28, 0.36, 0.36, 8), ink);
    base.position.set(x, 0.18, z);
    decorGroup.add(base);
  }

  // Helper: Stylized Snow-Dusted Christmas Tree with Festive Baubles & Gift Clusters
  function addChristmasTree(x: number, z: number, scale: number, withOrnaments = true) {
    const base = new Mesh(new CylinderGeometry(1.18 * scale, 1.32 * scale, 0.82, 8), concrete);
    base.position.set(x, 0.08, z);
    base.castShadow = true;
    base.receiveShadow = true;
    decorGroup.add(base);
    const rim = new Mesh(new CylinderGeometry(1.25 * scale, 1.25 * scale, 0.1, 8), ink);
    rim.position.set(x, 0.5, z);
    decorGroup.add(rim);

    box(x, 0.85 * scale, z, 0.34 * scale, 1.2 * scale, 0.34 * scale, ink, true, false);
    for (let i = 0; i < 3; i++) {
      const r = (1.62 - i * 0.36) * scale;
      const h = 2.15 * scale;
      const y = (1.85 + i * 1.18) * scale;
      const cone = new Mesh(new ConeGeometry(r, h, 8), i % 2 === 0 ? pine : pineDark);
      cone.position.set(x, y, z);
      cone.castShadow = true;
      cone.receiveShadow = true;
      decorGroup.add(cone);

      const cap = new Mesh(new ConeGeometry(r * 0.62, h * 0.34, 8), snow);
      cap.position.set(x, y + h * 0.35, z);
      cap.receiveShadow = true;
      decorGroup.add(cap);

      if (withOrnaments) {
        const ornMats = [xmasRed, gold, skyBlue, lilac];
        for (let k = 0; k < 4; k++) {
          const a = k * (Math.PI / 2) + i * 0.7;
          const orb = new Mesh(new SphereGeometry(0.15 * scale, 6, 5), ornMats[(i + k) % ornMats.length]);
          orb.position.set(x + Math.cos(a) * r * 0.88, y - h * 0.25, z + Math.sin(a) * r * 0.88);
          decorGroup.add(orb);
        }
      }
    }
    const star = new Mesh(new SphereGeometry(0.3 * scale, 8, 6), gold);
    star.position.set(x, 5.25 * scale, z);
    decorGroup.add(star);

    const giftMats = [xmasRed, cobalt, gold, pine];
    for (let i = 0; i < 4; i++) {
      const angle = i * 1.55 + 0.4;
      const gr = 1.48 * scale;
      const gx = x + Math.cos(angle) * gr;
      const gz = z + Math.sin(angle) * gr;
      const gw = 0.58 + (i % 2) * 0.18;
      const gh = 0.46 + (i % 3) * 0.14;
      box(gx, gh / 2, gz, gw, gh, gw, giftMats[i % giftMats.length], true, true);
      box(gx, gh + 0.03, gz, gw + 0.05, 0.06, 0.12, snow, false, false);
    }
  }

  // 2. Stepped Skatepark-Style Side Bleachers + Festive Street-Snow Planters (Both Sides!)
  for (const side of [-1, 1]) {
    box(side * 15.8, -0.18, 0, 7.6, 0.38, 26, concreteWarm, false, true);
    box(side * 15.8, 0.03, 0, 7.8, 0.06, 26.2, ink, false, true);
    for (let tier = 0; tier < 3; tier++) {
      const tx = side * (13.6 + tier * 1.35);
      const th = 0.65 + tier * 0.68;
      const mat = tier === 0 ? concrete : tier === 1 ? (side < 0 ? cobalt : xmasRed) : concrete;
      box(tx, th / 2, -0.5, 1.32, th, 20.4, mat, true, true);
      box(tx - side * 0.62, th + 0.04, -0.5, 0.12, 0.1, 20.5, ink, false, true);
      if (tier === 2) {
        box(tx + side * 0.64, th + 0.45, -0.5, 0.14, 0.9, 20.5, ink, true, true);
        box(tx + side * 0.54, th + 0.88, -0.5, 0.22, 0.12, 20.6, side < 0 ? stripeBlue : stripeRed, false, true);
      }
    }
    // Grounded snow-frosted evergreen planters at north & south ends of bleachers
    for (const endZ of [-12.2, 11.2]) {
      box(side * 15.5, 0.42, endZ, 3.8, 0.84, 2.2, concrete, true, true);
      box(side * 15.5, 0.86, endZ, 3.96, 0.1, 2.36, ink, false, true);
      for (let b = -1; b <= 1; b++) {
        const bush = new Mesh(new SphereGeometry(0.68 + (b === 0 ? 0.18 : 0), 8, 6), b === 0 ? pine : pineDark);
        bush.position.set(side * 15.5 + b * 0.95, 1.15, endZ);
        bush.scale.set(1.1, 0.85, 0.9);
        bush.castShadow = true;
        bush.receiveShadow = true;
        root.add(bush);
        const frost = new Mesh(new SphereGeometry(0.42, 7, 5), snow);
        frost.position.set(side * 15.5 + b * 0.95, 1.56, endZ);
        frost.scale.set(1.1, 0.35, 0.9);
        root.add(frost);
      }
    }
    // Festive Candy-Cane Street Lamps along both sides!
    addCandyLamp(side * 17.8, -10.2, -side);
    addCandyLamp(side * 17.8, 9.6, -side);
  }

  // 3. North End Terrace + Celebratory Foam Pits Outside Both Endzones!
  box(0, -0.08, -25.2, 66, 0.52, 12.4, concreteWarm, false, true);

  // Build cushioned Foam Pits right outside North (z = -17.65) and South (z = +17.65) endzones
  // Use a single interactive InstancedMesh for all 144 foam cubes (72 per pit) so divers visibly dent & ripple the pit!
  const foamCubeRecords: {
    endSign: -1 | 1;
    cx: number; cy: number; cz: number;
    rx: number; ry: number; rz: number;
    scale: number;
    dx: number; dy: number; dz: number;
    drx: number; drz: number;
  }[] = [];
  const foamCubeGeo = new BoxGeometry(0.42, 0.42, 0.42);
  const foamCubeMat = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.86, metalness: 0.02 });
  const foamCubesInstanced = new InstancedMesh(foamCubeGeo, foamCubeMat, 144);
  foamCubesInstanced.castShadow = false;
  foamCubesInstanced.receiveShadow = true;
  foamCubesInstanced.frustumCulled = false;
  const foamDummy = new Object3D();
  const foamTmpCol = new Color();
  const foamPaletteHex = CHRISTMAS_FOAM_CUBE_SPEC.paletteHex;

  const pitPadBlue = createCelMaterial(desaturateNum(0x2856d6, 0.14), { roughness: 0.72 });
  const pitPadCoral = createCelMaterial(desaturateNum(0xef4444, 0.14), { roughness: 0.72 });
  const pitBed = createCelMaterial(0x161029, { roughness: 0.95 });

  const writeFoamCubeMatrix = (idx: number) => {
    const r = foamCubeRecords[idx];
    foamDummy.position.set(r.cx + r.dx, Math.max(0.14, r.cy + r.dy), r.cz + r.dz);
    foamDummy.rotation.set(r.rx + r.drx, r.ry, r.rz + r.drz);
    foamDummy.scale.setScalar(r.scale);
    foamDummy.updateMatrix();
    foamCubesInstanced.setMatrixAt(idx, foamDummy.matrix);
  };

  const buildFoamPit = (endSign: -1 | 1) => {
    const pz = endSign * 17.75;
    const padMat = endSign < 0 ? pitPadBlue : pitPadCoral;
    // Recessed pit bed + padded perimeter cushions (width 9.6, depth 2.1)
    box(0, 0.04, pz, 9.2, 0.08, 1.9, pitBed, false, true);
    box(0, 0.34, pz - endSign * 1.02, 9.8, 0.56, 0.24, padMat, true, true); // field-facing pad
    box(0, 0.38, pz + endSign * 1.02, 9.8, 0.64, 0.26, padMat, true, true); // back pad
    box(-4.82, 0.36, pz, 0.26, 0.6, 2.28, ink, true, true);
    box(4.82, 0.36, pz, 0.26, 0.6, 2.28, ink, true, true);
    // Soft top bumper stripes
    box(0, 0.64, pz - endSign * 1.02, 9.86, 0.06, 0.26, snow, false, false);
    box(0, 0.72, pz + endSign * 1.02, 9.86, 0.06, 0.28, gold, false, false);

    // Fill pit with 72 squishy colorful tilted foam cubes (interactive InstancedMesh!)
    let pSeed = endSign < 0 ? 731 : 947;
    const pRand = () => ((pSeed = (pSeed * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < 72; i++) {
      const idx = foamCubeRecords.length;
      const col = i % 18;
      const row = Math.floor(i / 18);
      const cx = -4.25 + col * 0.5 + (pRand() - 0.5) * 0.2;
      const cz = pz - 0.68 + row * 0.44 + (pRand() - 0.5) * 0.16;
      const cy = 0.28 + (row % 2) * 0.1 + pRand() * 0.16;
      const rx = (pRand() - 0.5) * 0.85;
      const ry = pRand() * Math.PI;
      const rz = (pRand() - 0.5) * 0.85;
      const scale = 0.85 + pRand() * 0.34;
      foamCubeRecords.push({ endSign, cx, cy, cz, rx, ry, rz, scale, dx: 0, dy: 0, dz: 0, drx: 0, drz: 0 });
      const hex = foamPaletteHex[i % foamPaletteHex.length];
      foamTmpCol.setHex(hex === 0xf4f6f8 ? hex : desaturateNum(hex, CHRISTMAS_FOAM_CUBE_SPEC.desaturateAmount));
      foamCubesInstanced.setColorAt(idx, foamTmpCol);
      writeFoamCubeMatrix(idx);
    }
  };
  buildFoamPit(-1);
  buildFoamPit(1);
  foamCubesInstanced.instanceMatrix.needsUpdate = true;
  if (foamCubesInstanced.instanceColor) foamCubesInstanced.instanceColor.needsUpdate = true;
  root.add(foamCubesInstanced);

  // Main Center Glass Stadium Pavilion (two-story sunlit concrete + diagonal-striped glass)
  box(0, 2.6, -28.6, 22, 5.2, 5.4, concrete, true, true);
  box(0, 2.6, -25.82, 20.6, 3.9, 0.22, glass, false, true);
  box(0, 5.35, -28.3, 23.2, 0.48, 6.2, snow, true, true);
  box(0, 5.64, -25.3, 23.2, 0.18, 0.3, stripeRed, false, true);
  box(0, 7.6, -29.4, 14.5, 4.1, 4.2, concrete, true, true);
  box(0, 7.6, -27.22, 13.2, 2.8, 0.22, glass, false, true);
  box(0, 9.85, -29.2, 15.4, 0.45, 4.8, ink, true, true);
  for (const ax of [-8.5, -2.8, 2.8, 8.5]) {
    box(ax, 6.8, -26.0, 0.52, 6.8, 0.65, xmasRed, true, true);
    box(ax, 10.2, -27.8, 0.6, 0.45, 4.2, xmasRed, true, true);
  }

  // Flanking Realistic Architectural Street Blocks (textured brick & modern concrete facades + snow roofs!)
  const sideBuildings: [number, number, number, number, MeshStandardMaterial, boolean][] = [
    [-19.5, -28.2, 10.5, 8.2, facadeModernBlue, false],
    [-29.5, -26.8, 9.2, 6.4, facadeBrick, false],
    [19.5, -28.2, 10.5, 8.6, facadeModern, false],
    [29.5, -26.8, 9.2, 6.8, facadeBrick, false],
    [-27.5, -14.5, 6.6, 6.8, facadeModernWarm, false],
    [27.5, -14.5, 6.6, 6.4, facadeBrick, false],
    [27.5, 1.5, 6.4, 5.8, facadeModern, false],
    [27.5, 14.5, 7.2, 5.0, facadeModernWarm, false],
    [-27.5, 14.5, 7.2, 5.2, facadeBrick, false],
  ];
  for (const [bx, bz, bw, bh, mat] of sideBuildings) {
    box(bx, bh / 2 - 0.1, bz, bw, bh, 5.2, mat, true, true);
    box(bx, bh + 0.08, bz, bw + 0.45, 0.38, 5.6, snow, true, true);
    box(bx, bh - 0.16, bz, bw + 0.5, 0.14, 5.65, ink, false, true);
  }

  // 4. Low South Terrace Perimeter (cleanly behind South Foam Pit!)
  box(0, -0.1, 24.6, 58, 0.5, 10.2, concreteWarm, false, true);
  for (const sx of [-19, 19]) {
    box(sx, 2.3, 27.2, 10, 5.1, 4.5, sx < 0 ? facadeBrick : facadeModernBlue, true, true);
    box(sx, 4.95, 27.2, 10.4, 0.34, 4.8, snow, true, true);
  }

  // 5. Christmas Trees + Street Snowman Mascots Around All Four Corners
  addChristmasTree(-15.0, -20.2, 1.45, true);
  addChristmasTree(15.0, -20.2, 1.38, true);
  addChristmasTree(-15.2, 19.4, 1.12, true);
  addChristmasTree(15.2, 19.4, 1.15, true);

  // Cheerful Courtside Snowmen!
  addSnowman(-14.2, 14.0, 1.05, xmasRed, 0.55);
  addSnowman(14.2, 14.0, 1.0, cobalt, -0.55);
  addSnowman(21.4, 6.2, 1.18, xmasRed, -0.75);
  addSnowman(19.6, 7.6, 0.85, pine, -0.45);

  // 6. Left Plaza Rich Holiday Attractions:
  //    (A) Giant Rotating Snow Globe (mounted in exact unit-world-meter container so base & dome are 100% CIRCULAR!)
  const globeX = -21.2;
  const globeZ = -4.2;
  const globeUnitScaleX = 10 / 13.35; // Exact inverse of MatchGame's street.root.scale.x
  const globeUnitScaleZ = 16.5 / 29.75; // Exact inverse of MatchGame's street.root.scale.z
  const globePedestalGroup = new Group();
  globePedestalGroup.position.set(globeX, 0, globeZ);
  globePedestalGroup.scale.set(globeUnitScaleX, 1, globeUnitScaleZ);

  const pedestalStep = new Mesh(new CylinderGeometry(4.05, 4.35, 0.65, 36), snow);
  pedestalStep.position.y = 0.02;
  pedestalStep.receiveShadow = true;
  globePedestalGroup.add(pedestalStep);

  const globeBase = new Mesh(new CylinderGeometry(3.45, 3.8, 2.25, 36), xmasRed);
  globeBase.position.y = 1.45;
  globeBase.castShadow = true;
  globeBase.receiveShadow = true;
  globePedestalGroup.add(globeBase);

  const globeGoldRim = new Mesh(new TorusGeometry(3.46, 0.16, 10, 44), gold);
  globeGoldRim.position.y = 2.55;
  globeGoldRim.rotation.x = Math.PI / 2;
  globePedestalGroup.add(globeGoldRim);
  root.add(globePedestalGroup);

  //    (B) Left Street Holiday Hot Cocoa & Merch Booth (z = +5.6)
  const boothX = -21.8;
  const boothZ = 5.4;
  box(boothX, 0.04, boothZ, 5.2, 0.62, 4.6, concrete, false, true);
  box(boothX, 1.2, boothZ, 4.2, 2.0, 3.4, concrete, true, true);
  box(boothX, 2.15, boothZ, 4.45, 0.22, 3.65, ink, true, true);
  // Corner posts + striped red/white festive awning
  for (const px of [-1.95, 1.95])
    for (const pz of [-1.5, 1.5]) box(boothX + px, 2.95, boothZ + pz, 0.18, 1.65, 0.18, ink, true, false);
  const awningRoof = new Mesh(new BoxGeometry(4.9, 0.28, 4.2), awning);
  awningRoof.position.set(boothX, 3.95, boothZ);
  awningRoof.rotation.z = -0.14;
  awningRoof.castShadow = true;
  root.add(awningRoof);
  // Snow drift on booth awning + cozy glowing cocoa sign
  const cocoaSignTex = makeCocoaSignTexture();
  const cocoaSign = new Mesh(new PlaneGeometry(3.8, 1.15), new MeshBasicMaterial({ map: cocoaSignTex, side: DoubleSide }));
  cocoaSign.position.set(boothX + 2.28, 3.05, boothZ);
  cocoaSign.rotation.y = Math.PI / 2;
  root.add(cocoaSign);
  // Wrapped gifts stacked beside cocoa stand
  box(boothX + 1.8, 0.6, boothZ + 2.3, 0.9, 0.9, 0.9, cobalt, true, true);
  box(boothX + 1.8, 1.07, boothZ + 2.3, 0.96, 0.08, 0.2, gold, false, false);
  box(boothX + 0.7, 0.45, boothZ + 2.5, 0.75, 0.65, 0.75, xmasRed, true, true);

  // 7. Right Plaza Rich Holiday Attractions:
  //    (A) Grand Ornamented Holiday Feature Tree & Giant Striped Gift Tower (z = -4.2)
  const rightHubX = 21.4;
  const rightHubZ = -4.2;
  const rightDais = new Mesh(new CylinderGeometry(4.2, 4.5, 0.65, 8), snow);
  rightDais.position.set(rightHubX, 0.02, rightHubZ);
  rightDais.scale.set(1, 1, 0.74);
  rightDais.receiveShadow = true;
  root.add(rightDais);
  const rightDaisInk = new Mesh(new CylinderGeometry(4.32, 4.32, 0.12, 8), ink);
  rightDaisInk.position.set(rightHubX, 0.36, rightHubZ);
  rightDaisInk.scale.set(1, 1, 0.74);
  root.add(rightDaisInk);
  addChristmasTree(rightHubX, rightHubZ, 1.68, true);

  // Giant Hero Holiday Gift Cubes flanking the right hub
  box(21.8, 1.4, 1.2, 2.7, 2.4, 2.4, xmasRed, true, true);
  box(21.8, 1.4, 1.2, 2.82, 0.42, 2.52, gold, false, true);
  box(21.8, 1.4, 1.2, 0.42, 2.5, 2.52, gold, false, true);
  box(21.8, 2.66, 1.2, 2.86, 0.22, 2.56, ink, true, true);
  box(20.0, 0.95, 2.9, 1.6, 1.6, 1.6, cobalt, true, true);
  box(20.0, 0.95, 2.9, 1.7, 0.26, 1.7, snow, false, true);

  //    (B) Festive Candy-Cane Welcome Arch behind right snowmen (z = +5.8)
  for (const az of [4.2, 7.8]) {
    const p = new Mesh(new CylinderGeometry(0.24, 0.28, 3.8, 10), candy);
    p.position.set(22.4, 1.9, az);
    p.castShadow = true;
    root.add(p);
  }
  const archBar = new Mesh(new BoxGeometry(0.42, 0.45, 4.1), candy);
  archBar.position.set(22.4, 3.85, 6.0);
  archBar.castShadow = true;
  root.add(archBar);
  const archWreath = new Mesh(new TorusGeometry(0.65, 0.18, 8, 18), pine);
  archWreath.position.set(22.1, 3.85, 6.0);
  archWreath.rotation.y = Math.PI / 2;
  root.add(archWreath);

  // 8. FF-HUDDLE 圣诞特别版 Low Endzone Fascia + Real Image 2 Sunset Poster Totems!
  const mainSignTex = makeBillboardTexture(
    'FF-HUDDLE · 5V5',
    'FF-HUDDLE',
    '5V5 STREET FLAG FOOTBALL · 2026',
    '#2d5ce0',
    '#e63946',
    1024,
    220,
  );
  const mainSign = new Mesh(new PlaneGeometry(13.8, 1.65), new MeshBasicMaterial({ map: mainSignTex, side: DoubleSide }));
  mainSign.position.set(0, 1.18, -19.8);
  root.add(mainSign);
  box(0, 1.18, -19.94, 14.1, 1.92, 0.22, ink, true, true);

  // Flanking Vertical Stadium Poster Totems showcasing the user's real FF-HUDDLE sunset poster (Image 2)!
  const leftPosterTex = makePosterTexture('FF-HUDDLE · 立即开战');
  const rightPosterTex = makePosterTexture('5V5 街头腰旗橄榄球');
  const addPosterTotem = (x: number, z: number, tex: CanvasTexture, rotY: number) => {
    const g = new Group();
    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    const body = new Mesh(new BoxGeometry(3.1, 4.65, 0.36), ink);
    body.position.y = 2.75;
    body.castShadow = true;
    g.add(body);
    const face = new Mesh(new PlaneGeometry(2.85, 4.3), new MeshBasicMaterial({ map: tex, side: DoubleSide }));
    face.position.set(0, 2.75, 0.2);
    g.add(face);
    const leg = new Mesh(new BoxGeometry(0.48, 0.9, 0.48), concrete);
    leg.position.y = 0.45;
    g.add(leg);
    root.add(g);
  };
  addPosterTotem(-10.8, -19.6, leftPosterTex, 0.22);
  addPosterTotem(10.8, -19.6, rightPosterTex, -0.22);

  // 9. Cozy Sideline Festoon String Lights (removed the 3 north poles & billboard-front string lights per user request!)
  const bulbMat = new MeshBasicMaterial({ color: 0xffffff });
  const bulbs = new InstancedMesh(new SphereGeometry(0.14, 7, 5), bulbMat, 64);
  const temp = new Object3D();
  const warmDayBulb = new Color(0xffe9a6);
  let bulbIdx = 0;
  // East & West sideline warm glowing overhead festoon canopies only
  for (const side of [-1, 1]) {
    for (let i = 0; i < 32; i++) {
      const t = i / 31;
      const z = -10.2 + t * 19.8;
      const sag = Math.sin(t * Math.PI * 3) * 0.42;
      temp.position.set(side * 16.9, 4.35 - Math.abs(sag), z);
      temp.scale.setScalar(0.95 + (i % 2) * 0.18);
      temp.updateMatrix();
      bulbs.setMatrixAt(bulbIdx, temp.matrix);
      bulbs.setColorAt(bulbIdx, warmDayBulb);
      bulbIdx++;
    }
  }
  if (bulbs.instanceColor) bulbs.instanceColor.needsUpdate = true;
  decorGroup.add(bulbs);

  // 9B. Randomized Street-Art Murals, Cozy Fire-Pit Warmers, Retro Boombox & Pennant Garlands (batched in decorGroup!)
  const vibePrimaryMat = createCelMaterial(new Color(vibe.primary).getHex());
  const vibeSecondaryMat = createCelMaterial(new Color(vibe.secondary).getHex());
  const vibeAccentMat = createCelMaterial(new Color(vibe.accent).getHex(), { emissive: vibe.glow, emissiveIntensity: 0.22 });
  const muralTexL = makeGraffitiMuralTexture(vibe, seedNum + 17);
  const muralTexR = makeGraffitiMuralTexture(vibe, seedNum + 91);

  for (const side of [-1, 1]) {
    // Courtside Street-Art Graffiti Mural Boards behind bleachers
    const muralFrame = new Mesh(new BoxGeometry(0.32, 3.3, 6.8), ink);
    muralFrame.position.set(side * 19.1, 1.85, -13.6);
    muralFrame.castShadow = true;
    decorGroup.add(muralFrame);
    const muralFace = new Mesh(
      new PlaneGeometry(6.3, 2.9),
      new MeshBasicMaterial({ map: side < 0 ? muralTexL : muralTexR, side: DoubleSide }),
    );
    muralFace.position.set(side * 18.9, 1.85, -13.6);
    muralFace.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2;
    decorGroup.add(muralFace);

    // Cozy Glowing Winter Street Fire-Pit Braziers at bleacher corners!
    for (const fz of [-14.2, 13.4]) {
      const bowl = new Mesh(new CylinderGeometry(0.68, 0.42, 0.55, 10), ink);
      bowl.position.set(side * 13.8, 0.32, fz);
      bowl.castShadow = true;
      decorGroup.add(bowl);
      const ember = new Mesh(
        new SphereGeometry(0.46, 8, 6),
        new MeshBasicMaterial({ color: 0xff9f38 }),
      );
      ember.position.set(side * 13.8, 0.56, fz);
      ember.scale.set(1.0, 0.55, 1.0);
      decorGroup.add(ember);
    }

    // Festive Randomized Street Pennants along sideline light cables (alternating vibe colors)
    for (let p = 0; p < 10; p++) {
      const pz = -9.4 + p * 2.02;
      const flag = new Mesh(
        new ConeGeometry(0.24, 0.52, 3),
        p % 3 === 0 ? vibePrimaryMat : p % 3 === 1 ? vibeSecondaryMat : vibeAccentMat,
      );
      flag.position.set(side * 16.9, 3.92, pz);
      flag.rotation.x = Math.PI;
      decorGroup.add(flag);
    }
  }

  // Trendy Retro Street Boombox Stack + Leaning Skateboard Decks (randomized side!)
  const boomSide = vibeRand() > 0.5 ? 1 : -1;
  const bx = boomSide * 14.3;
  const bz = -16.8 + (vibeRand() - 0.5) * 1.4;
  box(bx, 0.65, bz, 2.1, 1.15, 0.85, ink, true, true);
  box(bx, 0.65, bz + 0.04, 1.9, 0.95, 0.82, vibeSecondaryMat, false, true);
  for (const wx of [-0.55, 0.55]) {
    const woofer = new Mesh(new CylinderGeometry(0.34, 0.34, 0.14, 14), vibeAccentMat);
    woofer.rotation.x = Math.PI / 2;
    woofer.position.set(bx + wx, 0.65, bz + 0.44);
    decorGroup.add(woofer);
  }
  // Leaning colorful street skateboards next to bleachers
  for (let sk = 0; sk < 3; sk++) {
    const deck = new Mesh(
      new BoxGeometry(0.26, 0.92, 0.06),
      sk % 2 === 0 ? vibePrimaryMat : vibeAccentMat,
    );
    deck.position.set(-boomSide * 13.1, 0.48, -11.4 + sk * 0.72);
    deck.rotation.set(0.18, boomSide * 0.4, (sk - 1) * 0.14);
    decorGroup.add(deck);
  }

  // Batch surroundings geometry independently so mobile tiers can cull surroundings while preserving core field!
  batchStaticMeshes(decorGroup);

  // 10. Animated Left Rotating 3D Snow Globe (100% TRUE SPHERE & CIRCULAR BASE in world meters!)
  const globeAnimGroup = new Group();
  globeAnimGroup.position.set(globeX, 0, globeZ);
  globeAnimGroup.scale.set(globeUnitScaleX, 1, globeUnitScaleZ);
  root.add(globeAnimGroup);

  const tapeTex = makeMarqueeTapeTexture();
  const marqueeBand = new Mesh(
    new CylinderGeometry(3.58, 3.58, 0.92, 48, 1, true),
    new MeshBasicMaterial({ map: tapeTex, side: DoubleSide }),
  );
  marqueeBand.position.y = 1.48;
  globeAnimGroup.add(marqueeBand);

  // Rotating Diorama Group inside the Snow Globe
  const snowGlobeRotor = new Group();
  snowGlobeRotor.position.y = 2.58;

  // Snow-mound floor inside globe
  const mound = new Mesh(new CylinderGeometry(3.15, 3.28, 0.35, 32), snow);
  mound.position.y = 0.12;
  snowGlobeRotor.add(mound);

  // Mini Christmas Tree inside globe
  const miniTrunk = new Mesh(new CylinderGeometry(0.18, 0.22, 0.7, 8), ink);
  miniTrunk.position.set(-0.55, 0.55, -0.2);
  snowGlobeRotor.add(miniTrunk);
  for (let i = 0; i < 3; i++) {
    const cone = new Mesh(new ConeGeometry(1.12 - i * 0.27, 1.32, 8), i % 2 === 0 ? pine : pineDark);
    cone.position.set(-0.55, 1.32 + i * 0.74, -0.2);
    snowGlobeRotor.add(cone);
    const tip = new Mesh(new ConeGeometry((1.12 - i * 0.27) * 0.58, 0.44, 8), snow);
    tip.position.set(-0.55, 1.78 + i * 0.74, -0.2);
    snowGlobeRotor.add(tip);
  }
  const miniStar = new Mesh(new SphereGeometry(0.24, 8, 6), gold);
  miniStar.position.set(-0.55, 3.56, -0.2);
  snowGlobeRotor.add(miniStar);

  // Cute Mini Snowman inside globe
  const ms1 = new Mesh(new SphereGeometry(0.54, 10, 8), snow);
  ms1.position.set(1.02, 0.65, 0.45);
  snowGlobeRotor.add(ms1);
  const ms2 = new Mesh(new SphereGeometry(0.37, 10, 8), snow);
  ms2.position.set(1.02, 1.34, 0.45);
  snowGlobeRotor.add(ms2);
  const msHat = new Mesh(new CylinderGeometry(0.26, 0.32, 0.36, 10), ink);
  msHat.position.set(1.02, 1.76, 0.45);
  snowGlobeRotor.add(msHat);
  const msScarf = new Mesh(new CylinderGeometry(0.35, 0.37, 0.12, 10), xmasRed);
  msScarf.position.set(1.02, 1.04, 0.45);
  snowGlobeRotor.add(msScarf);

  // Mini Wrapped Holiday Gifts inside globe
  const mg1 = new Mesh(new BoxGeometry(0.62, 0.52, 0.62), cobalt);
  mg1.position.set(0.3, 0.5, -1.0);
  snowGlobeRotor.add(mg1);
  const mg2 = new Mesh(new BoxGeometry(0.52, 0.44, 0.52), xmasRed);
  mg2.position.set(-1.3, 0.46, 0.8);
  snowGlobeRotor.add(mg2);
  const mg3 = new Mesh(new BoxGeometry(0.48, 0.48, 0.48), gold);
  mg3.position.set(0.05, 0.48, 1.1);
  snowGlobeRotor.add(mg3);

  // Swirling Snow Particles INSIDE the Snow Globe
  let gSeed = 2026;
  const gRand = () => ((gSeed = (gSeed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const innerCount = 95;
  const innerPos = new Float32Array(innerCount * 3);
  for (let i = 0; i < innerCount; i++) {
    const theta = gRand() * Math.PI * 2;
    const rad = Math.sqrt(gRand()) * 2.75;
    const y = 0.5 + gRand() * 3.5;
    const maxR = Math.sqrt(Math.max(0.1, 3.0 * 3.0 - (y - 1.9) * (y - 1.9)));
    const r = Math.min(rad, maxR * 0.92);
    innerPos[i * 3] = Math.cos(theta) * r;
    innerPos[i * 3 + 1] = y;
    innerPos[i * 3 + 2] = Math.sin(theta) * r;
  }
  const innerGeo = new BufferGeometry();
  innerGeo.setAttribute('position', new Float32BufferAttribute(innerPos, 3));
  const innerSnow = new Points(
    innerGeo,
    new PointsMaterial({ size: 0.16, color: 0xffffff, transparent: true, opacity: 0.95, depthWrite: false }),
  );
  // Local subtree only: whole rotor still animates, tree/gifts/snowman do not independently animate.
  batchStaticMeshes(snowGlobeRotor);
  snowGlobeRotor.add(innerSnow);
  globeAnimGroup.add(snowGlobeRotor);

  // True Spherical Glass Snow-Globe Dome + Crisp Specular Rim + Golden Crown
  const dome = new Mesh(
    new SphereGeometry(3.4, 30, 22),
    new MeshStandardMaterial({
      color: 0xc2ecff,
      transparent: true,
      opacity: 0.24,
      roughness: 0.08,
      metalness: 0.18,
      depthWrite: false,
    }),
  );
  dome.position.y = 4.65;
  globeAnimGroup.add(dome);

  const glassRim = new Mesh(
    new TorusGeometry(3.4, 0.075, 8, 48),
    new MeshBasicMaterial({ color: 0xe6f9ff, transparent: true, opacity: 0.72 }),
  );
  glassRim.position.y = 4.65;
  glassRim.rotation.y = 0.42;
  globeAnimGroup.add(glassRim);

  const crownHalo = new Mesh(new TorusGeometry(1.65, 0.1, 8, 40), gold);
  crownHalo.position.y = 8.12;
  crownHalo.rotation.x = Math.PI / 2 - 0.12;
  globeAnimGroup.add(crownHalo);

  // 11. Bounded Festive Confetti & Snow-Sparkle Particles (420 points, zero per-frame rebuild)
  let seed = 42;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const count = 420;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const shades = ['#ffffff', '#ffe97a', '#ff525e', '#6be4ff', '#4ce08a'];
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (rand() - 0.5) * 68;
    positions[i * 3 + 1] = rand() * 17;
    positions[i * 3 + 2] = (rand() - 0.5) * 68;
    const c = new Color(shades[i % shades.length]);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  const particleGeo = new BufferGeometry();
  particleGeo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  particleGeo.setAttribute('color', new Float32BufferAttribute(colors, 3));
  const particles = new Points(
    particleGeo,
    new PointsMaterial({ size: 0.14, vertexColors: true, transparent: true, opacity: 0.88, depthWrite: false }),
  );
  root.add(particles);

  // Night-mode dedicated overhead stadium floodlights focused tightly on the playing turf + subtle festive fluorescent accents
  const nightLightsGroup = new Group();
  nightLightsGroup.visible = false;
  const floodNorth = new PointLight(0xf2f7ff, 210, 32, 1.8);
  floodNorth.position.set(0, 14.0, -7.0);
  const floodSouth = new PointLight(0xf2f7ff, 210, 32, 1.8);
  floodSouth.position.set(0, 14.0, 7.0);
  nightLightsGroup.add(floodNorth, floodSouth);
  const nightAccentSpecs: [number, number, number, number][] = [
    [-15.2, 5.2, -18.5, 0x5ef2ff],
    [15.2, 5.2, -18.5, 0xff7eb6],
    [-16.8, 4.4, 2.0, 0xffe57f],
    [16.8, 4.4, 2.0, 0x69f0ae],
  ];
  const nightAccents: PointLight[] = nightAccentSpecs.map(([lx, ly, lz, hex]) => {
    const pl = new PointLight(hex, 36, 17, 1.6);
    pl.position.set(lx, ly, lz);
    nightLightsGroup.add(pl);
    return pl;
  });
  root.add(nightLightsGroup);

  // Store daytime colors of surround materials so Night Mode shifts the surrounding city/plaza into rich twilight while the pitch stays brightly floodlit!
  const nightTintMats: { mat: MeshStandardMaterial; day: Color; night: Color }[] = [
    { mat: plaza, day: plaza.color.clone(), night: new Color(0x3a4870) },
    { mat: concrete, day: concrete.color.clone(), night: new Color(0x465580) },
    { mat: concreteWarm, day: concreteWarm.color.clone(), night: new Color(0x424d72) },
    { mat: facadeBrick, day: facadeBrick.color.clone(), night: new Color(0x4d5b82) },
    { mat: facadeModern, day: facadeModern.color.clone(), night: new Color(0x4a5984) },
    { mat: facadeModernWarm, day: facadeModernWarm.color.clone(), night: new Color(0x525d86) },
    { mat: facadeModernBlue, day: facadeModernBlue.color.clone(), night: new Color(0x465888) },
    { mat: snow, day: snow.color.clone(), night: new Color(0x566898) },
    { mat: pine, day: pine.color.clone(), night: new Color(0x104c38) },
    { mat: pineDark, day: pineDark.color.clone(), night: new Color(0x0a3228) },
  ];

  let isNightMode = false;
  let lastDaySkyHex = '#9bd6fa';
  let lastDayHorizonHex = '#e8f4ff';
  const nightNeonPalette = [
    new Color('#5ef2ff'), // soft fluorescent cyan
    new Color('#ffe57f'), // warm golden glow
    new Color('#ff7eb6'), // pastel coral-pink
    new Color('#69f0ae'), // mint fluorescent emerald
  ];
  const twinkleCol = new Color();

  const applySkyPalette = () => {
    if (isNightMode) {
      skyUniforms.topColor.value.set('#070d1f');
      skyUniforms.midColor.value.set('#101d3b');
      skyUniforms.horizonColor.value.set('#1e2f54');
    } else {
      const top = new Color(lastDaySkyHex).multiplyScalar(0.72);
      const mid = new Color(lastDaySkyHex).lerp(new Color('#ffb88c'), 0.22);
      const hor = new Color(lastDayHorizonHex).lerp(new Color('#ffd9a8'), 0.42);
      skyUniforms.topColor.value.copy(top);
      skyUniforms.midColor.value.copy(mid);
      skyUniforms.horizonColor.value.copy(hor);
    }
  };

  return {
    root,
    vibeName: vibe.name,
    setFlipped(flipped: boolean) {
      if (flipped === fieldFlipped) return;
      fieldFlipped = flipped;
      fieldMat.map = flipped ? fieldTexFlipped : fieldTexNormal;
      fieldMat.needsUpdate = true;
    },
    setAtmosphere(skyHex: string, horizonHex: string) {
      lastDaySkyHex = skyHex;
      lastDayHorizonHex = horizonHex;
      applySkyPalette();
    },
    setNightMode(enabled: boolean) {
      isNightMode = enabled;
      nightLightsGroup.visible = enabled;
      applySkyPalette();
      for (const entry of nightTintMats) {
        entry.mat.color.copy(enabled ? entry.night : entry.day);
        entry.mat.needsUpdate = true;
      }
      if (!enabled) {
        for (let i = 0; i < 64; i++) bulbs.setColorAt(i, warmDayBulb);
        if (bulbs.instanceColor) bulbs.instanceColor.needsUpdate = true;
      }
    },
    applyPerformancePolicy(_policy: PerformancePolicy) {
      // Keep ALL stadium bleachers, buildings, trees, snowmen & snow globes visible on iPad/mobile & desktop!
      decorGroup.visible = true;
      globeAnimGroup.visible = true;
      particles.visible = true;
      decorGroup.traverse((o) => {
        if (o instanceof Mesh) o.castShadow = true;
      });
      globeAnimGroup.traverse((o) => {
        if (o instanceof Mesh) o.castShadow = true;
      });
    },
    dentFoamPit(endSign: -1 | 1, worldX: number, worldZ: number) {
      const lx = worldX / Math.max(0.01, root.scale.x);
      const lz = worldZ / Math.max(0.01, root.scale.z);
      let dirty = false;
      for (let i = 0; i < foamCubeRecords.length; i++) {
        const r = foamCubeRecords[i];
        if (r.endSign !== endSign) continue;
        const dx = r.cx - lx;
        const dz = r.cz - lz;
        const dist = Math.hypot(dx, dz);
        if (dist < 1.85) {
          const w = 1 - dist / 1.85;
          const ease = w * w;
          // Center depresses downward; rim pushes slightly outward & tilts like displaced soft foam!
          r.dy = Math.max(-0.20, r.dy - 0.16 * ease);
          if (dist > 0.05) {
            const push = 0.22 * w * (1 - w * 0.35);
            r.dx = Math.max(-0.35, Math.min(0.35, r.dx + (dx / dist) * push));
            r.dz = Math.max(-0.28, Math.min(0.28, r.dz + (dz / dist) * push));
            r.drx += (dz / dist) * 0.32 * w;
            r.drz -= (dx / dist) * 0.32 * w;
          }
          writeFoamCubeMatrix(i);
          dirty = true;
        }
      }
      if (dirty) foamCubesInstanced.instanceMatrix.needsUpdate = true;
    },
    resetFoamPits() {
      for (let i = 0; i < foamCubeRecords.length; i++) {
        const r = foamCubeRecords[i];
        r.dx = r.dy = r.dz = r.drx = r.drz = 0;
        writeFoamCubeMatrix(i);
      }
      foamCubesInstanced.instanceMatrix.needsUpdate = true;
    },
    update(time: number) {
      tapeTex.offset.x = time * 0.065;
      if (isNightMode) {
        // Gentle, non-distracting multi-color fluorescent twinkle on festive lights at night
        for (let i = 0; i < 64; i++) {
          const base = nightNeonPalette[(i + Math.floor(time * 0.45 + i * 0.15)) % nightNeonPalette.length];
          const pulse = 0.62 + 0.38 * (0.5 + 0.5 * Math.sin(time * 2.4 + i * 0.85));
          twinkleCol.copy(base).multiplyScalar(pulse);
          bulbs.setColorAt(i, twinkleCol);
        }
        if (bulbs.instanceColor) bulbs.instanceColor.needsUpdate = true;
        bulbMat.color.setHex(0xffffff);
        nightAccents.forEach((pl, idx) => {
          const c = nightNeonPalette[(idx + Math.floor(time * 0.35)) % nightNeonPalette.length];
          pl.color.copy(c);
          pl.intensity = 22 + 12 * (0.5 + 0.5 * Math.sin(time * 1.9 + idx * 1.4));
        });
      } else {
        bulbMat.color.setHSL(0.11, 0.85, 0.78 + Math.sin(time * 2.6) * 0.06);
      }
      if (globeAnimGroup.visible) {
        snowGlobeRotor.rotation.y = time * 0.52;
        innerSnow.rotation.y = -time * 0.85;
        innerSnow.position.y = Math.sin(time * 1.8) * 0.22;
        crownHalo.rotation.z = time * 0.6;
      }
      if (particles.visible) {
        particles.position.y = -((time * 0.42) % 14);
        particles.rotation.y = Math.sin(time * 0.05) * 0.12;
      }
    },
  };
}
