import assert from 'node:assert/strict';
import { test } from 'node:test';

import { detectIpadPwaEnvironment } from '../src/app/viewport';
import {
  computeScoreboardContrast,
  getUniformScoreboardPrimary,
} from '../src/logic/uniform_colors';
import {
  clientPointToPlayField,
  PLAY_FIELD_BOUNDS,
  playFieldToCanvas,
} from '../src/playbook/customPlayTypes';
import { OUTFIT_PRESETS } from '../src/render/wardrobe';

test('Task 1.3: Dynamic scoreboard jersey colors & YIQ auto-contrast across all OUTFIT_PRESETS', () => {
  // Light jerseys -> dark charcoal #111827 text
  for (const id of ['orig_flames', 'chengdu_nova', 'green_zebra', 'mania_yellow']) {
    const preset = OUTFIT_PRESETS.find((o) => o.id === id)!;
    assert.ok(preset, `Preset ${id} must exist`);
    const primary = getUniformScoreboardPrimary(preset);
    const contrast = computeScoreboardContrast(primary);
    assert.equal(contrast.isLight, true, `${id} (${primary}) should be detected as light jersey`);
    assert.equal(contrast.text, '#111827', `${id} must use crisp dark charcoal #111827 text`);
  }

  // Dark / deep jerseys -> pure white #ffffff text
  for (const id of ['orig_lug', 'vienna_wolves', 'shanghai_need', 'lions_blue']) {
    const preset = OUTFIT_PRESETS.find((o) => o.id === id)!;
    assert.ok(preset, `Preset ${id} must exist`);
    const primary = getUniformScoreboardPrimary(preset);
    const contrast = computeScoreboardContrast(primary);
    assert.equal(contrast.isLight, false, `${id} (${primary}) should be detected as dark jersey`);
    assert.equal(contrast.text, '#ffffff', `${id} must use pure white #ffffff text`);
  }
});

test('Task 3.2: PlayDrawerModal 1:1 full-bleed canvas coordinate mapping has zero edge offset across any rect size', () => {
  const rects = [
    { left: 40, top: 60, width: 520, height: 390 },
    { left: 12, top: 44, width: 410, height: 240 },
    { left: 100, top: 80, width: 640, height: 480 },
  ];
  const samples = [
    [0, 0],     // top-left extreme corner
    [1, 0],     // top-right extreme corner
    [0, 1],     // bottom-left extreme corner
    [1, 1],     // bottom-right extreme corner
    [0.5, 0.5], // dead center
    [0.02, 0.72],
    [0.98, 0.25],
  ] as const;

  for (const rect of rects) {
    for (const [fx, fy] of samples) {
      const clientX = rect.left + fx * rect.width;
      const clientY = rect.top + fy * rect.height;
      const fieldPt = clientPointToPlayField(clientX, clientY, rect);
      const back = playFieldToCanvas(fieldPt, rect.width, rect.height);
      const expectedLocalX = fx * rect.width;
      const expectedLocalY = fy * rect.height;
      assert.ok(
        Math.abs(back.x - expectedLocalX) < 1e-6 && Math.abs(back.y - expectedLocalY) < 1e-6,
        `Exact 1:1 WYSIWYG mismatch at (${fx},${fy}) in ${rect.width}x${rect.height}: got (${back.x},${back.y}) vs (${expectedLocalX},${expectedLocalY})`,
      );
      // Extreme edges map to exact PLAY_FIELD_BOUNDS
      if (fx === 0) assert.equal(fieldPt.x, PLAY_FIELD_BOUNDS.minX);
      if (fx === 1) assert.equal(fieldPt.x, PLAY_FIELD_BOUNDS.maxX);
      if (fy === 0) assert.equal(fieldPt.y, PLAY_FIELD_BOUNDS.maxY);
      if (fy === 1) assert.equal(fieldPt.y, PLAY_FIELD_BOUNDS.minY);
    }
  }
});

test('Task 4.2: detectIpadPwaEnvironment detects iPad/iPadOS/PWA standalone & ?ipad_pwa=1 without false positives on desktop or iPhone', () => {
  // Real iPadOS Safari reports Macintosh UA + maxTouchPoints = 5
  assert.equal(
    detectIpadPwaEnvironment('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', 5, true, ''),
    true,
  );
  // Legacy iPad UA
  assert.equal(
    detectIpadPwaEnvironment('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)', 5, false, ''),
    true,
  );
  // Desktop QA override ?ipad_pwa=1
  assert.equal(
    detectIpadPwaEnvironment('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0', 0, false, '?ipad_pwa=1'),
    true,
  );
  // Desktop browser (0 touch points) -> false
  assert.equal(
    detectIpadPwaEnvironment('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0', 0, false, ''),
    false,
  );
  // iPhone standalone -> false (iPad-specific bar)
  assert.equal(
    detectIpadPwaEnvironment('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', 5, true, ''),
    false,
  );
});
