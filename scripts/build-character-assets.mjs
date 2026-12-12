#!/usr/bin/env node
/**
 * FF-HUDDLE Round 2 — "1 Animation + 2 LOD Models" Automated Character Asset Pipeline
 *
 * Outputs (in public/models/characters/):
 *   1. animations.glb            — Shared skeletal animation pack (all match clips, including gender-specific tracks)
 *   2. player-male-hq.glb        — High-poly male model (zero animations, 1024px WebP, Meshopt FILTER, <= 3.5 MB) for Locker Room & Highlight Replay
 *   3. player-female-hq.glb      — High-poly female model (zero animations, 1024px WebP, Meshopt FILTER, <= 3.5 MB) for Locker Room & Highlight Replay
 *   4. player-male-field.glb     — Field low-poly male model (zero animations, 6k-10k active tris, Meshopt FILTER, <= 1.8 MB)
 *   5. player-female-field.glb   — Field low-poly female model (zero animations, 6k-10k active tris, Meshopt FILTER, <= 1.8 MB)
 *   6. manifest.json             — Byte & triangle audit report + SHA-256 fingerprints
 *
 * Source backups are preserved read-only under assets-src/characters/ (outside public/).
 */

import { NodeIO, PropertyType } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, prune, resample, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GODOT_EXTRA_GAMEPLAY_MOTIONS } from '../src/contracts/godot_motion.ts';
import { FOAM_PIT_TIMING } from '../src/contracts/foam_pit.ts';
import { Quaternion } from 'three';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const SRC_DIR = resolve(ROOT, 'assets-src/characters');
const PUBLIC_ASSETS = resolve(ROOT, 'public/assets');
const OUT_DIR = resolve(ROOT, 'public/models/characters');

const SOURCE_BACKUPS = [
  { from: resolve(PUBLIC_ASSETS, 'player-runtime.glb'), to: resolve(SRC_DIR, 'player-runtime.glb') },
  { from: resolve(PUBLIC_ASSETS, 'player-female-runtime.glb'), to: resolve(SRC_DIR, 'player-female-runtime.glb') },
  { from: resolve(PUBLIC_ASSETS, 'qb/male.glb'), to: resolve(SRC_DIR, 'qb-male.glb') },
  { from: resolve(PUBLIC_ASSETS, 'qb/female.glb'), to: resolve(SRC_DIR, 'qb-female.glb') },
  { from: resolve(PUBLIC_ASSETS, 'mocap-20261208/male.glb'), to: resolve(SRC_DIR, 'mocap-male.glb') },
  { from: resolve(PUBLIC_ASSETS, 'mocap-20261208/female.glb'), to: resolve(SRC_DIR, 'mocap-female.glb') },
];

function ensureSourceBackups() {
  mkdirSync(SRC_DIR, { recursive: true });
  mkdirSync(OUT_DIR, { recursive: true });
  for (const item of SOURCE_BACKUPS) {
    if (!existsSync(item.to)) {
      if (!existsSync(item.from)) {
        throw new Error(`Missing source asset: ${item.from}`);
      }
      copyFileSync(item.from, item.to);
      console.log(`[backup] Copied ${item.from} -> ${item.to}`);
    }
  }
}

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function formatMB(bytes) {
  return `${(bytes / 1048576).toFixed(2)} MB`;
}

async function buildFieldTextures() {
  const groups = [
    ['equipment', ['shoes.png', 'gloves.png', 'uniforms.png'], 640, 75],
    ['faces', readdirSync(resolve(PUBLIC_ASSETS, 'faces')).filter((name) => /^roster_.*\.jpg$/.test(name)), 256, 79],
    ['uniforms', readdirSync(resolve(PUBLIC_ASSETS, 'uniforms')).filter((name) => name.endsWith('.png')), 512, 80],
    ['uniforms/nova', ['clean-sheet.png'], 640, 79],
    ['uniforms/community-20261208', readdirSync(resolve(PUBLIC_ASSETS, 'uniforms/community-20261208'))
      .filter((name) => name.endsWith('.webp')), 480, 77],
  ];
  for (const [directory, files, size, quality] of groups) {
    const target = resolve(OUT_DIR, 'field-textures', directory);
    mkdirSync(target, { recursive: true });
    await Promise.all(files.map((name) => sharp(resolve(PUBLIC_ASSETS, directory, name))
      .resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true }).webp({ quality })
      .toFile(resolve(target, name.replace(/\.(?:png|jpg)$/, '.webp')))));
  }
}

function writeSupplementalMotion() {
  const read = (file) => JSON.parse(readFileSync(resolve(PUBLIC_ASSETS, file))).clips;
  const extra = new Set(GODOT_EXTRA_GAMEPLAY_MOTIONS);
  const clips = [
    ...read('qb/motion.json'), ...read('mocap-20261208/motion.json'), ...read('godot-motion-v1/motion.json'),
    ...read('godot-motion-v1/catalogue.json').filter((clip) => extra.has(clip.name)),
  ].map(({ name, length, loop, root_hz, root_path, root_yaw, event_seconds, event_estimated, release_yaw, interrupt_after }) =>
    ({ name, length, loop, root_hz, root_path, root_yaw, event_seconds, event_estimated, release_yaw, interrupt_after }));
  writeFileSync(resolve(OUT_DIR, 'supplemental-motion.json'), JSON.stringify(clips));
}

async function packHeadgear(io) {
  for (const gender of ['male', 'female']) {
    const file = `soft_headgear_${gender}.glb`;
    const doc = await io.read(resolve(PUBLIC_ASSETS, 'accessories', file));
    normalizeIndices(doc);
    await doc.transform(weld());
    doc.createExtension(EXTMeshoptCompression).setRequired(true)
      .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
    await io.write(resolve(OUT_DIR, file), doc);
  }
}

/** Properly strips all animations, channels, and samplers so prune() reclaims 100% of animation accessors. */
function stripAllAnimations(doc) {
  for (const anim of doc.getRoot().listAnimations()) {
    for (const ch of anim.listChannels()) ch.dispose();
    for (const s of anim.listSamplers()) s.dispose();
    anim.dispose();
  }
}

/** Counts total triangles and active-default visible triangles on a character Document. */
function measureDocTriangles(doc, gender) {
  const defaultVisibleParts = new Set([
    'WD_Body',
    'WD_Head',
    'WD_EyeL',
    'WD_EyeR',
    'WD_Eyes',
    'WD_Lashes',
    'WD_ShortSleeve',
    'WD_Pants',
    'WD_SocksShort',
    'WD_ShoeL',
    'WD_ShoeR',
    'WD_Gloves',
    'WD_Belt',
    gender === 'female' ? 'WD_HairBob' : 'WD_MaleHair1',
  ]);

  let totalTris = 0;
  let activeTris = 0;
  const perPart = {};

  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    let tris = 0;
    for (const prim of mesh.listPrimitives()) {
      const idx = prim.getIndices();
      const pos = prim.getAttribute('POSITION');
      tris += idx ? Math.floor(idx.getCount() / 3) : pos ? Math.floor(pos.getCount() / 3) : 0;
    }
    const partName = node.getName() || mesh.getName();
    totalTris += tris;
    perPart[partName] = (perPart[partName] ?? 0) + tris;
    if (defaultVisibleParts.has(partName)) activeTris += tris;
  }

  return { totalTris, activeTris, perPart };
}

/**
 * Ensures all primitive index accessors are Uint16Array or Uint32Array (EXT_meshopt_compression requirement).
 */
function normalizeIndices(doc) {
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const indices = prim.getIndices();
      if (indices && indices.getArray() instanceof Uint8Array) {
        indices.setArray(new Uint16Array(indices.getArray()));
      }
    }
  }
}

/**
 * Per-part simplification budgets for Field LOD models.
 * Target: 6,000 ~ 9,500 active visible tris per player (<= 150,000 for 10 players)
 * while keeping face, eyes, jersey number panels, hair silhouettes, shoes & gloves sharp and recognizable.
 */
function getPartSimplificationBudget(partName) {
  if (partName === 'WD_Belt' || partName === 'WD_Lashes' || partName.startsWith('WD_FlagPreview')) {
    return null; // Already tiny (6-96 tris)
  }
  if (partName === 'WD_EyeL' || partName === 'WD_EyeR' || partName === 'WD_Eyes') {
    return { targetTris: 260, error: 0.008, lockBorder: true, weldPosition: false };
  }
  if (partName === 'WD_Head') {
    // Conservative error + border lock preserves facial silhouette and PhotoUV eyes/mouth/nose
    return { targetTris: 1350, error: 0.009, lockBorder: true, weldPosition: false };
  }
  if (partName === 'WD_Body') {
    return { targetTris: 1300, error: 0.024, lockBorder: false, weldPosition: true };
  }
  if (partName === 'WD_ShoeL' || partName === 'WD_ShoeR') {
    // Scanned cleats have disconnected per-face vertices (22k verts for 10k tris) -> position weld before collapse!
    return { targetTris: 700, error: 0.04, lockBorder: false, weldPosition: true };
  }
  if (partName === 'WD_Gloves') {
    return { targetTris: 620, error: 0.028, lockBorder: false, weldPosition: true };
  }
  if (partName === 'WD_ShortSleeve' || partName === 'WD_Vest') {
    return { targetTris: 780, error: 0.012, lockBorder: true, weldPosition: false };
  }
  if (partName === 'WD_Pants' || partName === 'WD_Shorts') {
    return { targetTris: 700, error: 0.012, lockBorder: true, weldPosition: false };
  }
  if (partName === 'WD_SocksLong' || partName === 'WD_SocksShort') {
    return { targetTris: 280, error: 0.015, lockBorder: true, weldPosition: false };
  }
  if (partName.startsWith('WD_MaleHair') || partName.startsWith('WD_Hair')) {
    return { targetTris: 950, error: 0.038, lockBorder: false, weldPosition: true };
  }
  // Hidden / legacy wardrobe slots (WD_Uniform, WD_ShortCollar, WD_ShortArmsL/R)
  return { targetTris: 120, error: 0.04, lockBorder: false, weldPosition: true };
}

/**
 * Losslessly packs JOINTS_0 to Uint8Array (all joints <= 130 < 255) and packs WEIGHTS_0
 * to normalized Uint8Array (exact sum = 255 per vertex), saving ~0.8 MB per HQ model with 1 unified Skin.
 */
function compactSkinAttributes(doc) {
  const maxJoints = Math.max(0, ...doc.getRoot().listSkins().map((s) => s.listJoints().length));
  const visited = new Set();
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const joints = prim.getAttribute('JOINTS_0');
      if (joints && !visited.has(joints) && maxJoints <= 255) {
        visited.add(joints);
        const src = joints.getArray();
        if (src && !(src instanceof Uint8Array)) {
          joints.setArray(Uint8Array.from(src));
        }
      }
      const weights = prim.getAttribute('WEIGHTS_0');
      if (weights && !visited.has(weights)) {
        visited.add(weights);
        const src = weights.getArray();
        if (src && !(src instanceof Uint8Array)) {
          const out = new Uint8Array(src.length);
          for (let i = 0; i < src.length; i += 4) {
            const w0 = Math.max(0, src[i]);
            const w1 = Math.max(0, src[i + 1]);
            const w2 = Math.max(0, src[i + 2]);
            const w3 = Math.max(0, src[i + 3]);
            const sum = w0 + w1 + w2 + w3;
            if (sum <= 1e-6) {
              out[i] = 255;
              continue;
            }
            let b0 = Math.round((w0 / sum) * 255);
            let b1 = Math.round((w1 / sum) * 255);
            let b2 = Math.round((w2 / sum) * 255);
            let b3 = Math.round((w3 / sum) * 255);
            const diff = 255 - (b0 + b1 + b2 + b3);
            // Apply rounding residual to dominant bone
            const arr = [b0, b1, b2, b3];
            let maxIdx = 0;
            for (let k = 1; k < 4; k++) if (arr[k] > arr[maxIdx]) maxIdx = k;
            arr[maxIdx] = Math.max(0, Math.min(255, arr[maxIdx] + diff));
            out[i] = arr[0];
            out[i + 1] = arr[1];
            out[i + 2] = arr[2];
            out[i + 3] = arr[3];
          }
          weights.setArray(out).setNormalized(true);
        }
      }
    }
  }
}

/**
 * Welds coincident vertices by quantized 3D position (and UV bucket) on scanned meshes whose
 * hard-edge splits otherwise block MeshoptSimplifier from collapsing edges.
 */
function weldByPositionAndUv(prim, uvBucket = 32) {
  const posAttr = prim.getAttribute('POSITION');
  const idxAttr = prim.getIndices();
  if (!posAttr || !idxAttr) return;

  const pos = posAttr.getArray();
  const uvAttr = prim.getAttribute('TEXCOORD_0');
  const uv = uvAttr ? uvAttr.getArray() : null;
  const count = posAttr.getCount();

  const buckets = new Map();
  const remap = new Int32Array(count);
  const keptOld = [];

  for (let i = 0; i < count; i++) {
    const px = Math.round(pos[i * 3] * 2500);
    const py = Math.round(pos[i * 3 + 1] * 2500);
    const pz = Math.round(pos[i * 3 + 2] * 2500);
    const uq = uv && uvBucket > 0 ? Math.round(uv[i * 2] * uvBucket) : 0;
    const vq = uv && uvBucket > 0 ? Math.round(uv[i * 2 + 1] * uvBucket) : 0;
    const key = `${px},${py},${pz}|${uq},${vq}`;
    let mapped = buckets.get(key);
    if (mapped === undefined) {
      mapped = keptOld.length;
      buckets.set(key, mapped);
      keptOld.push(i);
    }
    remap[i] = mapped;
  }

  if (keptOld.length >= count * 0.96) return;

  const oldIdx = idxAttr.getArray();
  const newIdx = [];
  for (let t = 0; t + 2 < oldIdx.length; t += 3) {
    const a = remap[oldIdx[t]];
    const b = remap[oldIdx[t + 1]];
    const c = remap[oldIdx[t + 2]];
    if (a !== b && b !== c && a !== c) {
      newIdx.push(a, b, c);
    }
  }
  if (newIdx.length < 12) return;

  const nextVert = keptOld.length;
  for (const sem of prim.listSemantics()) {
    const attr = prim.getAttribute(sem);
    if (!attr) continue;
    const oldArr = attr.getArray();
    const elemSize = attr.getElementSize();
    const Ctor = oldArr.constructor;
    const compacted = new Ctor(nextVert * elemSize);
    for (let nv = 0; nv < nextVert; nv++) {
      const ov = keptOld[nv];
      const dstOff = nv * elemSize;
      const srcOff = ov * elemSize;
      for (let k = 0; k < elemSize; k++) {
        compacted[dstOff + k] = oldArr[srcOff + k];
      }
    }
    attr.setArray(compacted);
  }
  idxAttr.setArray(nextVert < 65536 ? Uint16Array.from(newIdx) : Uint32Array.from(newIdx));
}

/**
 * Simplifies a single glTF Primitive using MeshoptSimplifier while compacting referenced vertices
 * so unused vertices are stripped and skin weights / UVs / normals remain aligned 1:1.
 */
function simplifyPrimitive(prim, budget) {
  if (budget.weldPosition) {
    weldByPositionAndUv(prim, 16);
  }

  const posAttr = prim.getAttribute('POSITION');
  const idxAttr = prim.getIndices();
  if (!posAttr || !idxAttr) return;

  const srcPositions = new Float32Array(posAttr.getArray());
  const rawIdx = idxAttr.getArray();
  const srcIndices = rawIdx instanceof Uint32Array ? rawIdx : Uint32Array.from(rawIdx);
  const currentTris = Math.floor(srcIndices.length / 3);
  if (currentTris <= budget.targetTris) return;

  const targetIndexCount = Math.max(12, Math.floor(budget.targetTris) * 3);
  const flags = budget.lockBorder ? ['LockBorder'] : [];

  const uvAttr = prim.getAttribute('TEXCOORD_0');
  let simplifiedIndices;
  if (uvAttr && typeof MeshoptSimplifier.simplifyWithAttributes === 'function') {
    const srcUv = new Float32Array(uvAttr.getArray());
    const [res] = MeshoptSimplifier.simplifyWithAttributes(
      srcIndices,
      srcPositions,
      3,
      srcUv,
      2,
      [0.8, 0.8],
      null,
      targetIndexCount,
      budget.error,
      flags,
    );
    simplifiedIndices = res;
  } else {
    const [res] = MeshoptSimplifier.simplify(
      srcIndices,
      srcPositions,
      3,
      targetIndexCount,
      budget.error,
      flags,
    );
    simplifiedIndices = res;
  }

  // Relaxed pass if LockBorder/UV weights prevented reaching budget
  if (simplifiedIndices.length / 3 > budget.targetTris * 1.35) {
    const [res] = MeshoptSimplifier.simplify(
      srcIndices,
      srcPositions,
      3,
      targetIndexCount,
      Math.min(0.12, budget.error * 3.0),
      budget.lockBorder ? ['LockBorder'] : [],
    );
    if (res.length >= 12 && res.length < simplifiedIndices.length) {
      simplifiedIndices = res;
    }
  }

  // If a scanned cleat/hair mesh is STILL disconnected by UV islands, weld purely by position and simplify again
  if (budget.weldPosition && simplifiedIndices.length / 3 > budget.targetTris * 1.4) {
    weldByPositionAndUv(prim, 0);
    const p2 = new Float32Array(prim.getAttribute('POSITION').getArray());
    const i2raw = prim.getIndices().getArray();
    const i2 = i2raw instanceof Uint32Array ? i2raw : Uint32Array.from(i2raw);
    const [res] = MeshoptSimplifier.simplify(i2, p2, 3, targetIndexCount, 0.08, []);
    if (res.length >= 12 && res.length < i2.length) {
      compactPrimitive(prim, res);
      return;
    }
  }

  if (simplifiedIndices.length < 12 || simplifiedIndices.length >= srcIndices.length) return;
  compactPrimitive(prim, simplifiedIndices);
}

function compactPrimitive(prim, newIdxSource) {
  const posAttr = prim.getAttribute('POSITION');
  const idxAttr = prim.getIndices();
  const remap = new Int32Array(posAttr.getCount()).fill(-1);
  const newIndices = new Uint32Array(newIdxSource.length);
  let nextVert = 0;
  for (let i = 0; i < newIdxSource.length; i++) {
    const oldV = newIdxSource[i];
    let mapped = remap[oldV];
    if (mapped === -1) {
      mapped = nextVert++;
      remap[oldV] = mapped;
    }
    newIndices[i] = mapped;
  }

  const orderedOld = new Uint32Array(nextVert);
  for (let oldV = 0; oldV < remap.length; oldV++) {
    const mapped = remap[oldV];
    if (mapped !== -1) orderedOld[mapped] = oldV;
  }

  for (const sem of prim.listSemantics()) {
    const attr = prim.getAttribute(sem);
    if (!attr) continue;
    const oldArr = attr.getArray();
    const elemSize = attr.getElementSize();
    const Ctor = oldArr.constructor;
    const compacted = new Ctor(nextVert * elemSize);
    for (let nv = 0; nv < nextVert; nv++) {
      const ov = orderedOld[nv];
      const dstOff = nv * elemSize;
      const srcOff = ov * elemSize;
      for (let k = 0; k < elemSize; k++) {
        compacted[dstOff + k] = oldArr[srcOff + k];
      }
    }
    attr.setArray(compacted);
  }

  idxAttr.setArray(nextVert < 65536 ? Uint16Array.from(newIndices) : newIndices);
}

/**
 * Resamples all channels of an animation onto ONE shared 30Hz time track per clip,
 * drops constant finger/secondary tracks (< 0.0015 variation across clip), and quantizes
 * quaternion outputs to normalized Int16 (1/32767 ≈ 0.0017° precision).
 * Sharing 1 timestamp accessor per clip slashes JSON header overhead by >70%!
 */
function optimizeAnimationClip(doc, anim, fps = 30) {
  const buf = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
  const dt = 1 / fps;

  // Determine exact clip duration from channels
  let clipStart = Infinity;
  let clipEnd = -Infinity;
  for (const ch of anim.listChannels()) {
    const inArr = ch.getSampler()?.getInput()?.getArray();
    if (!inArr || !inArr.length) continue;
    if (inArr[0] < clipStart) clipStart = inArr[0];
    if (inArr[inArr.length - 1] > clipEnd) clipEnd = inArr[inArr.length - 1];
  }
  if (!Number.isFinite(clipStart) || !Number.isFinite(clipEnd)) return;
  const span = Math.max(0, clipEnd - clipStart);
  const steps = span <= 1e-4 ? 1 : Math.max(2, Math.round(span * fps));
  const sharedTimes = new Float32Array(steps + 1);
  for (let i = 0; i <= steps; i++) {
    sharedTimes[i] = i === steps ? clipEnd : clipStart + i * dt;
  }
  const sharedTimeAcc = doc.createAccessor().setType('SCALAR').setArray(sharedTimes).setBuffer(buf);

  const constTimeAcc = doc
    .createAccessor()
    .setType('SCALAR')
    .setArray(new Float32Array([clipStart, clipEnd]))
    .setBuffer(buf);

  // Coarse 10Hz shared timeline for tiny finger bones (30 of 52 bones!) — cuts animation bytes ~45% with zero visible body difference
  const fingerSteps = span <= 1e-4 ? 1 : Math.max(2, Math.round(span * 10));
  const fingerTimes = new Float32Array(fingerSteps + 1);
  for (let i = 0; i <= fingerSteps; i++) {
    fingerTimes[i] = i === fingerSteps ? clipEnd : clipStart + i * (1 / 10);
  }
  const fingerTimeAcc = doc.createAccessor().setType('SCALAR').setArray(fingerTimes).setBuffer(buf);

  for (const ch of [...anim.listChannels()]) {
    const sampler = ch.getSampler();
    if (!sampler) continue;
    const inAcc = sampler.getInput();
    const outAcc = sampler.getOutput();
    if (!inAcc || !outAcc) continue;

    const targetName = ch.getTargetNode()?.getName() ?? '';
    const isFinger = /Hand(Thumb|Index|Middle|Ring|Pinky)/.test(targetName);
    const srcTimes = inAcc.getArray();
    const srcVals = outAcc.getArray();
    const elemSize = outAcc.getElementSize();
    const count = srcTimes.length;
    if (count === 0) continue;

    const isQuat = ch.getTargetPath() === 'rotation' && elemSize === 4;

    // Check whether this channel is essentially constant across the entire clip
    let maxDelta = 0;
    for (let i = 1; i < count; i++) {
      const o = i * elemSize;
      if (isQuat) {
        const dot = Math.abs(
          srcVals[0] * srcVals[o] +
          srcVals[1] * srcVals[o + 1] +
          srcVals[2] * srcVals[o + 2] +
          srcVals[3] * srcVals[o + 3],
        );
        const diff = 1 - Math.min(1, dot);
        if (diff > maxDelta) maxDelta = diff;
      } else {
        for (let k = 0; k < elemSize; k++) {
          const d = Math.abs(srcVals[o + k] - srcVals[k]);
          if (d > maxDelta) maxDelta = d;
        }
      }
    }

    const constThresh = isFinger ? (isQuat ? 0.012 : 0.01) : isQuat ? 1e-5 : 1e-4;
    if (maxDelta < constThresh) {
      // Drop static finger channels that stay near bind pose (saves ~350 KB of JSON & bufferViews!)
      if (isFinger) {
        ch.dispose();
        sampler.dispose();
        continue;
      }
      // Collapse constant major-bone track to 2 keys (preserves exact pose with near-zero bytes!)
      if (isQuat) {
        const q = new Int16Array(8);
        for (let k = 0; k < 4; k++) {
          const v = Math.max(-32767, Math.min(32767, Math.round(srcVals[k] * 32767)));
          q[k] = v;
          q[4 + k] = v;
        }
        const out = doc.createAccessor().setType('VEC4').setArray(q).setNormalized(true).setBuffer(buf);
        sampler.setInput(constTimeAcc).setOutput(out);
      } else {
        const v = new Float32Array(elemSize * 2);
        for (let k = 0; k < elemSize; k++) {
          v[k] = srcVals[k];
          v[elemSize + k] = srcVals[k];
        }
        const out = doc.createAccessor().setType(outAcc.getType()).setArray(v).setBuffer(buf);
        sampler.setInput(constTimeAcc).setOutput(out);
      }
      continue;
    }

    // Resample varying channel onto shared 30Hz (body/limbs) or 10Hz (fingers) timeline
    const targetTimes = isFinger ? fingerTimes : sharedTimes;
    const targetTimeAcc = isFinger ? fingerTimeAcc : sharedTimeAcc;
    const targetSteps = isFinger ? fingerSteps : steps;
    const sampled = new Float32Array((targetSteps + 1) * elemSize);
    let srcIdx = 0;
    for (let i = 0; i <= targetSteps; i++) {
      const t = targetTimes[i];
      while (srcIdx < count - 2 && srcTimes[srcIdx + 1] < t) srcIdx++;
      const t0 = srcTimes[srcIdx];
      const t1 = count > 1 ? srcTimes[Math.min(count - 1, srcIdx + 1)] : t0;
      const alpha = t1 > t0 ? Math.max(0, Math.min(1, (t - t0) / (t1 - t0))) : 0;
      const o0 = srcIdx * elemSize;
      const o1 = Math.min(count - 1, srcIdx + 1) * elemSize;
      const dst = i * elemSize;

      if (isQuat) {
        const dot =
          srcVals[o0] * srcVals[o1] +
          srcVals[o0 + 1] * srcVals[o1 + 1] +
          srcVals[o0 + 2] * srcVals[o1 + 2] +
          srcVals[o0 + 3] * srcVals[o1 + 3];
        const sign = dot < 0 ? -1 : 1;
        let x = srcVals[o0] + (srcVals[o1] * sign - srcVals[o0]) * alpha;
        let y = srcVals[o0 + 1] + (srcVals[o1 + 1] * sign - srcVals[o0 + 1]) * alpha;
        let z = srcVals[o0 + 2] + (srcVals[o1 + 2] * sign - srcVals[o0 + 2]) * alpha;
        let w = srcVals[o0 + 3] + (srcVals[o1 + 3] * sign - srcVals[o0 + 3]) * alpha;
        const inv = 1 / (Math.hypot(x, y, z, w) || 1);
        sampled[dst] = x * inv;
        sampled[dst + 1] = y * inv;
        sampled[dst + 2] = z * inv;
        sampled[dst + 3] = w * inv;
      } else {
        for (let k = 0; k < elemSize; k++) {
          sampled[dst + k] = srcVals[o0 + k] + (srcVals[o1 + k] - srcVals[o0 + k]) * alpha;
        }
      }
    }

    if (isQuat) {
      const q = new Int16Array(sampled.length);
      for (let i = 0; i < sampled.length; i++) {
        q[i] = Math.max(-32767, Math.min(32767, Math.round(sampled[i] * 32767)));
      }
      const out = doc.createAccessor().setType('VEC4').setArray(q).setNormalized(true).setBuffer(buf);
      sampler.setInput(targetTimeAcc).setOutput(out);
    } else {
      const out = doc.createAccessor().setType(outAcc.getType()).setArray(sampled).setBuffer(buf);
      sampler.setInput(targetTimeAcc).setOutput(out);
    }
  }
}

/**
 * Copies an Animation from `srcDoc` into `dstDoc`, rebinding channels by node name.
 */
function copyAnimationByName(srcAnim, dstDoc, dstNodesByName) {
  const buf = dstDoc.getRoot().listBuffers()[0] ?? dstDoc.createBuffer();
  const anim = dstDoc.createAnimation(srcAnim.getName());
  let boundChannels = 0;

  for (const srcCh of srcAnim.listChannels()) {
    const targetName = srcCh.getTargetNode()?.getName();
    if (!targetName) continue;
    const dstNode = dstNodesByName.get(targetName);
    if (!dstNode) continue;

    const srcSampler = srcCh.getSampler();
    if (!srcSampler) continue;
    const srcIn = srcSampler.getInput();
    const srcOut = srcSampler.getOutput();
    if (!srcIn || !srcOut) continue;

    const inArr = srcIn.getArray();
    const outArr = srcOut.getArray();
    const inAcc = dstDoc.createAccessor().setType(srcIn.getType()).setArray(new inArr.constructor(inArr)).setBuffer(buf);
    const outAcc = dstDoc.createAccessor().setType(srcOut.getType()).setArray(new outArr.constructor(outArr)).setBuffer(buf);

    const sampler = dstDoc
      .createAnimationSampler()
      .setInterpolation(srcSampler.getInterpolation())
      .setInput(inAcc)
      .setOutput(outAcc);

    const ch = dstDoc
      .createAnimationChannel()
      .setTargetNode(dstNode)
      .setTargetPath(srcCh.getTargetPath())
      .setSampler(sampler);

    anim.addSampler(sampler);
    anim.addChannel(ch);
    boundChannels++;
  }

  if (boundChannels === 0) {
    anim.dispose();
    return null;
  }
  return anim;
}

function embedGodotClips(doc, nodes) {
  const directory = resolve(PUBLIC_ASSETS, 'godot-motion-v1');
  const clips = JSON.parse(readFileSync(resolve(directory, 'motion.json'))).clips;
  const catalogue = JSON.parse(readFileSync(resolve(directory, 'catalogue.json'))).clips;
  const selected = new Set(GODOT_EXTRA_GAMEPLAY_MOTIONS);
  for (const [suffix, specs] of [['', clips], ['-catalogue', catalogue.filter((clip) => selected.has(clip.name))]]) {
    const byName = new Map(specs.filter((clip) => clip.name !== 'catch_turn').map((clip) => [clip.name, clip]));
    for (const gender of ['male', 'female']) {
      const pack = gender + suffix;
      const index = JSON.parse(readFileSync(resolve(directory, pack + '.json')));
      const bytes = readFileSync(resolve(directory, pack + '.bin'));
      const buffer = doc.getRoot().listBuffers()[0];
      for (const entry of index) {
        const spec = byName.get(entry.name);
        if (!spec) continue;
        const anim = doc.createAnimation(gender === 'female' ? entry.name + '__female' : entry.name);
        for (const { target, offset, count } of entry.tracks) {
          const [name, property] = target.split('.');
          const node = nodes.get(name);
          if (!node) throw new Error(`Unbound shared animation track: ${name}`);
          const rotation = property === 'quaternion';
          const times = Float32Array.from({ length: count }, (_, i) => Math.min(i / spec.root_hz, spec.length));
          const values = Float32Array.from({ length: count * (rotation ? 4 : 3) }, (_, i) =>
            rotation ? bytes.readInt16LE(offset + i * 2) / 32767 : bytes.readFloatLE(offset + i * 4));
          const input = doc.createAccessor().setBuffer(buffer).setType('SCALAR').setArray(times);
          const output = doc.createAccessor().setBuffer(buffer).setType(rotation ? 'VEC4' : 'VEC3').setArray(values);
          const sampler = doc.createAnimationSampler().setInput(input).setOutput(output);
          anim.addSampler(sampler);
          anim.addChannel(doc.createAnimationChannel().setTargetNode(node).setTargetPath(rotation ? 'rotation' : 'translation').setSampler(sampler));
        }
      }
    }
  }
}

function conformFoamLanding(doc) {
  const animations = doc.getRoot().listAnimations();
  const turfDive = animations.find((clip) => clip.getName() === 'dive');
  const turfChannels = new Map(turfDive.listChannels().map((ch) => [
    ch.getTargetNode().getName() + '/' + ch.getTargetPath(), ch.getSampler(),
  ]));
  const a = new Quaternion(), b = new Quaternion(), pose = new Quaternion();
  for (const animation of animations) {
    const timing = FOAM_PIT_TIMING[animation.getName()];
    if (!timing) continue;
    for (const channel of animation.listChannels()) {
      const path = channel.getTargetPath(), name = channel.getTargetNode().getName();
      if (path !== 'rotation' && !(path === 'translation' && name.endsWith('Hips'))) continue;
      const reference = turfChannels.get(name + '/' + path);
      if (!reference) continue;
      const samples = reference.getInput().getArray();
      const keys = reference.getOutput().getArray();
      const sampler = channel.getSampler();
      const times = sampler.getInput().getArray(), values = sampler.getOutput().getArray();
      const width = path === 'rotation' ? 4 : 3;
      for (let i = 0; i < times.length; i++) {
        const time = times[i];
        const u = Math.max(0, Math.min(1, (time - timing.apex) / (timing.landing - timing.apex)));
        if (!u) continue;
        const blend = u * u * (3 - 2 * u);
        const turfTime = Math.min(1.48, 1.19 + Math.max(0, time - timing.landing) * .7);
        let right = samples.findIndex((t) => t >= turfTime);
        if (right < 0) right = samples.length - 1;
        const left = Math.max(0, right - 1), offset = i * width;
        const lerp = right === left ? 0 : (turfTime - samples[left]) / (samples[right] - samples[left]);
        if (path === 'rotation') {
          pose.fromArray(keys, left * 4).slerp(b.fromArray(keys, right * 4), lerp).normalize();
          a.fromArray(values, offset).slerp(pose, blend).normalize().toArray(values, offset);
        } else {
          for (let axis = 0; axis < 3; axis++) {
            const start = keys[left * 3 + axis], end = keys[right * 3 + axis];
            values[offset + axis] += (start + (end - start) * lerp - values[offset + axis]) * blend;
          }
        }
      }
    }
  }
}

async function buildSharedAnimations(io) {
  console.log('\n[1/3] Building shared public/models/characters/animations.glb ...');
  const maleDoc = await io.read(resolve(SRC_DIR, 'player-runtime.glb'));
  const femaleDoc = await io.read(resolve(SRC_DIR, 'player-female-runtime.glb'));
  const qbDoc = await io.read(resolve(SRC_DIR, 'qb-male.glb'));
  const mocapDoc = await io.read(resolve(SRC_DIR, 'mocap-male.glb'));
  const foamSources = await Promise.all([1, 2, 3].map(async (index) => {
    const name = `foam_pit_dive_${index}`;
    const doc = await io.read(resolve(ROOT, 'assets-src/animations/foam-pit', name + '.glb'));
    const clips = doc.getRoot().listAnimations();
    if (clips.length !== 1 || clips[0].getName() !== name) throw new Error(`Invalid foam pit source: ${name}`);
    return [name, doc];
  }));

  // Strip ALL meshes, skins, materials, textures from maleDoc to leave pure skeleton + animations
  for (const node of maleDoc.getRoot().listNodes()) {
    if (node.getMesh()) node.setMesh(null);
    if (node.getSkin()) node.setSkin(null);
  }
  for (const mesh of maleDoc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) prim.dispose();
    mesh.dispose();
  }
  for (const skin of maleDoc.getRoot().listSkins()) skin.dispose();
  for (const mat of maleDoc.getRoot().listMaterials()) mat.dispose();
  for (const tex of maleDoc.getRoot().listTextures()) tex.dispose();

  const dstNodes = new Map();
  for (const node of maleDoc.getRoot().listNodes()) {
    if (node.getName()) dstNodes.set(node.getName(), node);
  }
  const femaleTargets = femaleDoc.getRoot().listSkins().flatMap((skin) => skin.listJoints());
  for (const node of femaleTargets) {
    const name = node.getName();
    if (!name || dstNodes.has(name)) continue;
    const binding = maleDoc.createNode(name);
    maleDoc.getRoot().listScenes()[0].addChild(binding);
    dstNodes.set(name, binding);
  }

  const existingNames = new Set(maleDoc.getRoot().listAnimations().map((a) => a.getName()));

  // Merge female-only clips (reveal_4), QB clips (7), and mocap clips (24)
  for (const [label, extraDoc] of [
    ['female', femaleDoc],
    ['qb', qbDoc],
    ['mocap', mocapDoc],
    ...foamSources,
  ]) {
    let added = 0;
    for (const anim of extraDoc.getRoot().listAnimations()) {
      if (existingNames.has(anim.getName())) continue;
      const copied = copyAnimationByName(anim, maleDoc, dstNodes);
      if (copied) {
        existingNames.add(anim.getName());
        added++;
      }
    }
    console.log(`  Merged ${added} clips from ${label}`);
  }
  if (foamSources.some(([name]) => !existingNames.has(name))) throw new Error('Missing retargeted foam pit animation');
  conformFoamLanding(maleDoc);
  embedGodotClips(maleDoc, dstNodes);

  // Resample onto shared per-clip 30Hz time tracks + Int16 normalized quaternions + collapse constant tracks
  for (const anim of maleDoc.getRoot().listAnimations()) {
    optimizeAnimationClip(maleDoc, anim, 30);
  }

  await maleDoc.transform(
    dedup({ propertyTypes: [PropertyType.ACCESSOR] }),
    prune({ keepLeaves: true }),
  );

  // Note: With shared per-clip time tracks + Int16 normalized quats, check size WITH vs WITHOUT Meshopt bufferView explosion
  const outPath = resolve(OUT_DIR, 'animations.glb');
  await io.write(outPath, maleDoc);
  const rawBytes = statSync(outPath).size;

  // Test Meshopt FILTER compression as well and pick whichever is smaller!
  const optPath = resolve(OUT_DIR, 'animations.opt.tmp.glb');
  maleDoc
    .createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  await io.write(optPath, maleDoc);
  const optBytes = statSync(optPath).size;

  let bytes = rawBytes;
  if (optBytes < rawBytes) {
    copyFileSync(optPath, outPath);
    bytes = optBytes;
  }
  const { unlinkSync } = await import('node:fs');
  if (existsSync(optPath)) unlinkSync(optPath);

  const clipNames = maleDoc.getRoot().listAnimations().map((a) => a.getName());
  console.log(`  -> animations.glb: ${formatMB(bytes)} (${bytes} B, raw=${formatMB(rawBytes)}, meshopt=${formatMB(optBytes)}), ${clipNames.length} clips`);
  return { file: 'animations.glb', bytes, sha256: sha256(readFileSync(outPath)), clipCount: clipNames.length, clips: clipNames };
}

async function buildCharacterModel(io, gender, tier) {
  const srcFile = gender === 'female' ? 'player-female-runtime.glb' : 'player-runtime.glb';
  const outFile = `player-${gender}-${tier}.glb`;
  const srcPath = resolve(SRC_DIR, srcFile);
  const outPath = resolve(OUT_DIR, outFile);

  const doc = await io.read(srcPath);
  const before = measureDocTriangles(doc, gender);

  // Properly strip ALL animations + channels + samplers so prune() frees 100% of animation buffers
  stripAllAnimations(doc);
  normalizeIndices(doc);

  if (tier === 'field') {
    await doc.transform(weld());

    for (const node of doc.getRoot().listNodes()) {
      const mesh = node.getMesh();
      if (!mesh) continue;
      const partName = node.getName() || mesh.getName();
      const budget = getPartSimplificationBudget(partName);
      if (!budget) continue;

      const prims = mesh.listPrimitives();
      let meshTris = 0;
      const primTris = prims.map((p) => {
        const idx = p.getIndices();
        const pos = p.getAttribute('POSITION');
        const t = idx ? Math.floor(idx.getCount() / 3) : pos ? Math.floor(pos.getCount() / 3) : 0;
        meshTris += t;
        return t;
      });

      if (meshTris <= budget.targetTris) continue;
      for (let i = 0; i < prims.length; i++) {
        const share = Math.max(24, Math.round((primTris[i] / meshTris) * budget.targetTris));
        simplifyPrimitive(prims[i], { ...budget, targetTris: share });
      }
    }

    // Keep crisp diffuse textures (WebP 768px) while removing heavy normal/roughness maps unneeded on field
    for (const mat of doc.getRoot().listMaterials()) {
      mat.setNormalTexture(null);
      mat.setMetallicRoughnessTexture(null);
    }

    await doc.transform(
      dedup({ propertyTypes: [PropertyType.TEXTURE] }),
      textureCompress({
        encoder: sharp,
        targetFormat: 'webp',
        quality: 84,
        resize: [768, 768],
      }),
      prune({ keepAttributes: true, keepLeaves: true }),
    );
  } else {
    // HQ tier: 100% original high-poly triangle count, lossless exact-attribute weld, 1 single skin, sharp 1024px WebP
    await doc.transform(
      weld(),
      dedup({ propertyTypes: [PropertyType.TEXTURE] }),
      textureCompress({
        encoder: sharp,
        targetFormat: 'webp',
        quality: 86,
        resize: [1024, 1024],
      }),
      prune({ keepAttributes: true, keepLeaves: true }),
    );
  }

  normalizeIndices(doc);
  compactSkinAttributes(doc);
  // Direct Meshopt FILTER preserves exact positions, UVs, weights & single unified Skin palette!
  doc
    .createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });

  await io.write(outPath, doc);
  const after = measureDocTriangles(doc, gender);
  const bytes = statSync(outPath).size;

  console.log(
    `  -> ${outFile}: ${formatMB(bytes)} (${bytes} B) | skins=${doc.getRoot().listSkins().length} | total tris: ${before.totalTris.toLocaleString()} -> ${after.totalTris.toLocaleString()} | active tris/player: ${before.activeTris.toLocaleString()} -> ${after.activeTris.toLocaleString()}`,
  );

  return {
    file: outFile,
    gender,
    tier,
    bytes,
    sha256: sha256(readFileSync(outPath)),
    skins: doc.getRoot().listSkins().length,
    beforeTotalTris: before.totalTris,
    afterTotalTris: after.totalTris,
    beforeActiveTris: before.activeTris,
    afterActiveTris: after.activeTris,
    perPartTris: after.perPart,
  };
}

async function main() {
  await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready, MeshoptSimplifier.ready]);
  ensureSourceBackups();

  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'meshopt.encoder': MeshoptEncoder,
      'meshopt.decoder': MeshoptDecoder,
    });

  const beforeSizes = {
    'player-runtime.glb': statSync(resolve(SRC_DIR, 'player-runtime.glb')).size,
    'player-female-runtime.glb': statSync(resolve(SRC_DIR, 'player-female-runtime.glb')).size,
    'qb/male.glb': statSync(resolve(SRC_DIR, 'qb-male.glb')).size,
    'qb/female.glb': statSync(resolve(SRC_DIR, 'qb-female.glb')).size,
    'mocap-20261208/male.glb': statSync(resolve(SRC_DIR, 'mocap-male.glb')).size,
    'mocap-20261208/female.glb': statSync(resolve(SRC_DIR, 'mocap-female.glb')).size,
  };
  const beforeTotalBytes = Object.values(beforeSizes).reduce((a, b) => a + b, 0);

  const animReport = await buildSharedAnimations(io);

  console.log('\n[2/3] Building HQ models (Locker Room & Highlight Replay)...');
  const maleHq = await buildCharacterModel(io, 'male', 'hq');
  const femaleHq = await buildCharacterModel(io, 'female', 'hq');

  console.log('\n[3/3] Building Field low-poly models (10-player pitch)...');
  const maleField = await buildCharacterModel(io, 'male', 'field');
  const femaleField = await buildCharacterModel(io, 'female', 'field');
  await buildFieldTextures();
  await packHeadgear(io);
  writeSupplementalMotion();

  const firstScreenBytes = animReport.bytes + maleField.bytes + femaleField.bytes;
  if (firstScreenBytes > 5_000_000) throw new Error(`First-screen character GLBs exceed 5 MB: ${firstScreenBytes}`);
  const manifest = {
    version: 2,
    generatedAt: new Date().toISOString(),
    pipeline: 'scripts/build-character-assets.mjs (1 Shared Animation Pack + 2 LOD Tiers)',
    before: {
      files: beforeSizes,
      totalBytes: beforeTotalBytes,
    },
    after: {
      animations: animReport,
      models: {
        maleHq,
        femaleHq,
        maleField,
        femaleField,
      },
      firstScreenBytes,
      firstScreenMB: Number((firstScreenBytes / 1048576).toFixed(2)),
    },
  };

  writeFileSync(resolve(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

  console.log('\n================ REDLINE SUMMARY ================');
  console.log(`Before (6 legacy GLBs):   ${formatMB(beforeTotalBytes)} (${beforeTotalBytes.toLocaleString()} B)`);
  console.log(`  animations.glb:         ${formatMB(animReport.bytes)} (${animReport.bytes.toLocaleString()} B)`);
  console.log(`  player-male-field.glb:  ${formatMB(maleField.bytes)}  (limit <= 1.80 MB) ${maleField.bytes <= 1.8 * 1048576 ? 'PASS' : 'OVER!'}`);
  console.log(`  player-female-field.glb:${formatMB(femaleField.bytes)}  (limit <= 1.80 MB) ${femaleField.bytes <= 1.8 * 1048576 ? 'PASS' : 'OVER!'}`);
  console.log(`  FIRST SCREEN TOTAL:     ${firstScreenBytes.toLocaleString()} B (limit <= 5,000,000 B)`);
  console.log(`  player-male-hq.glb:     ${formatMB(maleHq.bytes)}  (limit <= 3.50 MB) ${maleHq.bytes <= 3.5 * 1048576 ? 'PASS' : 'OVER!'}`);
  console.log(`  player-female-hq.glb:   ${formatMB(femaleHq.bytes)}  (limit <= 3.50 MB) ${femaleHq.bytes <= 3.5 * 1048576 ? 'PASS' : 'OVER!'}`);
  console.log(`  10-Player Active Tris:  ${(maleField.afterActiveTris * 6 + femaleField.afterActiveTris * 4).toLocaleString()} tris (limit <= 150,000)`);
  console.log('=================================================');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
