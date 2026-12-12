import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { test } from 'node:test';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { HalfFloatType } from 'three';

import { CITY_ZONES, cityClock } from '../src/lobby/city_clock';
import { TOUR_CITIES } from '../src/lobby/TourGlobe3D';
import { MONTREAL_SKY_CONFIG } from '../src/render/montreal_snow';
import { getStadiumMeta, WORLD_STADIUMS } from '../src/ui/stadiums';

const HDRI_DIR = new URL('../public/hdri/', import.meta.url);

test('Montreal Task 1: Optimized 2K HDRI exists <= 5MB, parses with RGBELoader, and no raw 4K EXR leaked into public/hdri', () => {
  const files = readdirSync(HDRI_DIR);
  assert.ok(!files.some((f) => f.toLowerCase().endsWith('.exr')), 'Raw 4K .exr must NEVER be copied into public/hdri/');

  const hdrUrl = new URL('montreal-snowy-park.hdr', HDRI_DIR);
  const bytes = statSync(hdrUrl).size;
  assert.ok(bytes > 500_000 && bytes <= 5_000_000, `montreal-snowy-park.hdr size ${bytes} B must be <= 5 MB`);

  const raw = readFileSync(hdrUrl);
  const parsed = new RGBELoader().setDataType(HalfFloatType).parse(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  assert.equal(parsed.width, 2048, 'Compressed HDRI width must be 2048');
  assert.equal(parsed.height, 1024, 'Compressed HDRI height must be 1024');
  assert.ok(parsed.data.length === 2048 * 1024 * 4, 'Parsed HalfFloat RGBA buffer must have exact length');

  const manifest = JSON.parse(readFileSync(new URL('manifest.json', HDRI_DIR), 'utf8'));
  assert.equal(manifest.output.bytes, bytes);
  assert.equal(manifest.output.width, 2048);
  assert.equal(manifest.output.height, 1024);
});

test('Montreal Task 2: Unlocked on World Tour globe, city list, America/Toronto DST clock, and anti-glare exposure config', () => {
  const meta = getStadiumMeta('montreal');
  assert.equal(meta.id, 'montreal');
  assert.equal(meta.locked, false, 'Montreal must be unlocked');
  assert.equal(meta.name.zh, '蒙特利尔');
  assert.equal(meta.name.en, 'MONTREAL');
  assert.ok(WORLD_STADIUMS.some((s) => s.id === 'montreal'));

  const pin = TOUR_CITIES.find((c) => c.id === 'montreal');
  assert.ok(pin, 'Montreal must be pinned on 3D TourGlobe');
  assert.ok(Math.abs(pin!.lat - 45.5) < 0.2 && Math.abs(pin!.lon - -73.57) < 0.2, 'Montreal lat/lon must match Canada coordinates');

  assert.equal(CITY_ZONES.montreal, 'America/Toronto');
  const clock = cityClock('montreal', 'zh');
  const winter = clock(new Date('2026-01-15T17:00:00Z')); // 12:00 EST (UTC-5)
  const summer = clock(new Date('2026-07-15T17:00:00Z')); // 13:00 EDT (UTC-4)
  assert.ok(winter.zone.includes('EST') && winter.zone.includes('UTC-5'), `Expected EST/UTC-5, got ${winter.zone}`);
  assert.ok(summer.zone.includes('EDT') && summer.zone.includes('UTC-4'), `Expected EDT/UTC-4, got ${summer.zone}`);
  assert.equal(winter.time.startsWith('12:00'), true);
  assert.equal(summer.time.startsWith('13:00'), true);

  assert.ok(MONTREAL_SKY_CONFIG.exposure >= 0.82 && MONTREAL_SKY_CONFIG.exposure <= 0.90, 'Snow exposure must be in 0.82..0.90');
  assert.ok(
    MONTREAL_SKY_CONFIG.snowFlakeCountMobile >= 600 && MONTREAL_SKY_CONFIG.snowFlakeCountDesktop <= 900,
    'Snowfall particle count must be 600..900',
  );
});
