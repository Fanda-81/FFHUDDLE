#!/usr/bin/env node
/**
 * FF-HUDDLE HDRI / EXR Optimization Pipeline
 *
 * Scans `assets-src/hdri/` (falling back to `assets-src/` and repo root) for `.exr` panoramas,
 * decodes via Three.js `EXRLoader`, box-downsamples 4K (4096x2048) -> 2K (2048x1024),
 * and writes standard RLE-compressed Radiance RGBE `.hdr` (<= 5 MB target) to `public/hdri/`.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FloatType } from 'three';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const OUT_DIR = resolve(ROOT, 'public/hdri');
const TARGET_WIDTH = 2048;
const TARGET_HEIGHT = 1024;
const MAX_TARGET_BYTES = 4_800_000; // <= 4.8 MB (strictly under 5.0 MB decimal & MiB redline)

function findExrSource() {
  const preferred = resolve(ROOT, 'assets-src/hdri/snowy_park_01_4k.exr');
  if (existsSync(preferred)) return preferred;

  const scanDirs = [resolve(ROOT, 'assets-src/hdri'), resolve(ROOT, 'assets-src'), ROOT];
  for (const dir of scanDirs) {
    if (!existsSync(dir)) continue;
    const stack = [dir];
    while (stack.length) {
      const cur = stack.pop();
      for (const entry of readdirSync(cur, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'public') continue;
        const full = join(cur, entry.name);
        if (entry.isDirectory()) stack.push(full);
        else if (extname(entry.name).toLowerCase() === '.exr') return full;
      }
    }
  }
  throw new Error('No .exr panorama found in assets-src/hdri/, assets-src/, or root directory.');
}

/** Float32 RGB -> Radiance 4-byte RGBE */
function floatToRgbe(r, g, b, out, offset) {
  const rr = Number.isFinite(r) && r > 0 ? r : 0;
  const gg = Number.isFinite(g) && g > 0 ? g : 0;
  const bb = Number.isFinite(b) && b > 0 ? b : 0;
  const maxVal = Math.max(rr, gg, bb);
  if (maxVal < 1e-32) {
    out[offset] = 0;
    out[offset + 1] = 0;
    out[offset + 2] = 0;
    out[offset + 3] = 0;
    return;
  }
  // Extract mantissa [0.5, 1) and exponent e such that maxVal = m * 2^e
  const e = Math.floor(Math.log2(maxVal)) + 1;
  const scale = Math.pow(2, -e) * 256.0;
  out[offset] = Math.min(255, Math.max(0, Math.floor(rr * scale)));
  out[offset + 1] = Math.min(255, Math.max(0, Math.floor(gg * scale)));
  out[offset + 2] = Math.min(255, Math.max(0, Math.floor(bb * scale)));
  out[offset + 3] = Math.min(255, Math.max(0, e + 128));
}

/** Standard Radiance RLE encoder for a single channel of length `width` */
function encodeRleChannel(channel, width, chunks) {
  let i = 0;
  while (i < width) {
    // Check for run of >= 4 identical bytes
    let runLen = 1;
    while (i + runLen < width && runLen < 127 && channel[i + runLen] === channel[i]) {
      runLen++;
    }
    if (runLen >= 4) {
      chunks.push(Buffer.from([128 + runLen, channel[i]]));
      i += runLen;
      continue;
    }
    // Non-run literal sequence (up to 128 bytes, stopping before a run of >= 4)
    const start = i;
    let litLen = 0;
    while (i < width && litLen < 128) {
      if (
        i + 3 < width &&
        channel[i] === channel[i + 1] &&
        channel[i] === channel[i + 2] &&
        channel[i] === channel[i + 3]
      ) {
        break;
      }
      i++;
      litLen++;
    }
    const buf = Buffer.allocUnsafe(1 + litLen);
    buf[0] = litLen;
    for (let k = 0; k < litLen; k++) buf[1 + k] = channel[start + k];
    chunks.push(buf);
  }
}

/** Encodes a Float32 RGBA image (top-down) into RLE-compressed Radiance `.hdr` Buffer */
function encodeRadianceHdr(rgba, width, height, quantizeShift = 0) {
  const header = Buffer.from(
    `#?RADIANCE\nSOFTWARE=FF-HUDDLE HDRI Pipeline\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`,
    'ascii',
  );
  const chunks = [header];
  const rgbeRow = new Uint8Array(width * 4);
  const chBuf = new Uint8Array(width);
  const scanHeader = Buffer.from([2, 2, (width >> 8) & 0xff, width & 0xff]);
  const mask = quantizeShift > 0 ? (~((1 << quantizeShift) - 1)) & 0xff : 0xff;

  for (let y = 0; y < height; y++) {
    // EXRLoader outputs bottom-to-top rows (flipY=true in Three.js); Radiance -Y is top-to-bottom!
    const srcY = height - 1 - y;
    const rowOff = srcY * width * 4;
    for (let x = 0; x < width; x++) {
      const p = rowOff + x * 4;
      floatToRgbe(rgba[p], rgba[p + 1], rgba[p + 2], rgbeRow, x * 4);
      if (quantizeShift > 0) {
        rgbeRow[x * 4] &= mask;
        rgbeRow[x * 4 + 1] &= mask;
        rgbeRow[x * 4 + 2] &= mask;
      }
    }
    chunks.push(scanHeader);
    for (let c = 0; c < 4; c++) {
      for (let x = 0; x < width; x++) chBuf[x] = rgbeRow[x * 4 + c];
      encodeRleChannel(chBuf, width, chunks);
    }
  }
  return Buffer.concat(chunks);
}

/** Area-average box downsample (Float32 RGBA) from (srcW, srcH) to (dstW, dstH) */
function downsampleFloatRgba(srcData, srcW, srcH, dstW, dstH) {
  const dst = new Float32Array(dstW * dstH * 4);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;
  for (let y = 0; y < dstH; y++) {
    const y0 = Math.floor(y * scaleY);
    const y1 = Math.max(y0 + 1, Math.min(srcH, Math.ceil((y + 1) * scaleY)));
    for (let x = 0; x < dstW; x++) {
      const x0 = Math.floor(x * scaleX);
      const x1 = Math.max(x0 + 1, Math.min(srcW, Math.ceil((x + 1) * scaleX)));
      let r = 0, g = 0, b = 0, count = 0;
      for (let sy = y0; sy < y1; sy++) {
        const row = sy * srcW * 4;
        for (let sx = x0; sx < x1; sx++) {
          const i = row + sx * 4;
          r += srcData[i];
          g += srcData[i + 1];
          b += srcData[i + 2];
          count++;
        }
      }
      const inv = 1 / Math.max(1, count);
      const o = (y * dstW + x) * 4;
      dst[o] = r * inv;
      dst[o + 1] = g * inv;
      dst[o + 2] = b * inv;
      dst[o + 3] = 1;
    }
  }
  return dst;
}

function main() {
  const srcPath = findExrSource();
  const srcBytes = statSync(srcPath).size;
  console.log(`[HDRI] Reading source EXR: ${srcPath} (${(srcBytes / 1048576).toFixed(2)} MiB)`);

  const raw = readFileSync(srcPath);
  const arrayBuf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
  const loader = new EXRLoader().setDataType(FloatType);
  const parsed = loader.parse(arrayBuf);
  console.log(`[HDRI] Decoded ${parsed.width}x${parsed.height} Float32 EXR`);

  const dstW = Math.min(TARGET_WIDTH, parsed.width);
  const dstH = Math.min(TARGET_HEIGHT, parsed.height);
  const downsampled =
    parsed.width === dstW && parsed.height === dstH
      ? parsed.data
      : downsampleFloatRgba(parsed.data, parsed.width, parsed.height, dstW, dstH);

  // Try lossless RGBE RLE first; if > 5 MB, apply minimal 1-2 LSB mantissa rounding to boost RLE ratio cleanly
  let hdrBuf = encodeRadianceHdr(downsampled, dstW, dstH, 0);
  let quantizeBits = 0;
  for (let shift = 1; shift <= 3 && hdrBuf.length > MAX_TARGET_BYTES; shift++) {
    hdrBuf = encodeRadianceHdr(downsampled, dstW, dstH, shift);
    quantizeBits = shift;
  }

  mkdirSync(OUT_DIR, { recursive: true });
  const outPath = resolve(OUT_DIR, 'montreal-snowy-park.hdr');
  writeFileSync(outPath, hdrBuf);

  const sha256 = createHash('sha256').update(hdrBuf).digest('hex');
  const manifest = {
    generatedAt: new Date().toISOString(),
    source: {
      file: 'assets-src/hdri/snowy_park_01_4k.exr',
      width: parsed.width,
      height: parsed.height,
      bytes: srcBytes,
    },
    output: {
      file: 'public/hdri/montreal-snowy-park.hdr',
      format: 'Radiance 32-bit RLE RGBE (.hdr)',
      width: dstW,
      height: dstH,
      bytes: hdrBuf.length,
      quantizeBits,
      sha256,
    },
  };
  writeFileSync(resolve(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));

  const pct = ((1 - hdrBuf.length / srcBytes) * 100).toFixed(1);
  console.log(
    `[HDRI] Wrote ${outPath}: ${dstW}x${dstH}, ${(hdrBuf.length / 1048576).toFixed(2)} MiB (${hdrBuf.length} B, -${pct}%, qBits=${quantizeBits})`,
  );
  if (hdrBuf.length > MAX_TARGET_BYTES) {
    throw new Error(`Output HDRI ${hdrBuf.length} B exceeds 5 MiB budget!`);
  }
}

main();
