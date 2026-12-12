import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import {
  BEGINNER_SLOWMO_SCALE,
  COACH_SCRIPTS,
  defaultBeginnerSettings,
  getCoachText,
  type CoachTopicId,
} from '../src/tutorial/BeginnerCoach';
import {
  analyzeOpenReceiversAtRelease,
  formatOpenReceiverCallout,
  OPEN_RECEIVER_THRESHOLD_YARDS,
  OPEN_REPLAY_FREEZE_DURATION,
  OPEN_REPLAY_TOTAL_DURATION,
} from '../src/tutorial/OpenReceiverReplay';
import { FIELD } from '../src/core/sim/match_rules';
import type { HighlightFrame } from '../src/replay/HighlightRecorder';

const here = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(here, '..');

function makeFrame(positions: Array<[number, number]>): HighlightFrame {
  return {
    time: 1.0,
    actors: positions.map(([x, z]) => ({
      x,
      z,
      yaw: 0,
      clipName: 'Run',
      clipTime: 0.4,
      timeScale: 1,
      appearanceIndex: 0,
      visible: true,
      duck: false,
      ballPose: 'NONE',
      leftFlagState: 'ATTACHED',
      rightFlagState: 'ATTACHED',
    })),
    ball: {
      mode: 'FREE',
      actorId: -1,
      pose: 'NONE',
      twoHanded: false,
      x: 0,
      y: 1.4,
      z: 0,
      qx: 0,
      qy: 0,
      qz: 0,
      qw: 1,
    },
    pulledFlag: {
      active: false,
      actorIndex: -1,
      side: 'L',
      state: 'ATTACHED',
      p0x: 0, p0y: 0, p0z: 0,
      p1x: 0, p1y: 0, p1z: 0,
      p2x: 0, p2y: 0, p2z: 0,
      p3x: 0, p3y: 0, p3z: 0,
    },
  };
}

test('Task 1: Locker Room & Playbook redundant UI elements are completely removed', () => {
  const lockerSrc = readFileSync(resolve(rootDir, 'src/ui/locker_room.ts'), 'utf8');
  assert.equal(lockerSrc.includes('locker-lod-badge'), false, 'HD badge element must be removed');
  assert.equal(lockerSrc.includes('HD 高精模型'), false, 'HD badge label must be removed');
  assert.equal(lockerSrc.includes('locker-action-preview'), false, 'Action preview control must be removed');
  assert.equal(lockerSrc.includes('动作预览'), false, 'Action preview label must be removed');
  // Background HQ model loading must still remain intact!
  assert.equal(lockerSrc.includes('loadHighPolyModel'), true, 'Silent HQ model loading must remain intact');

  const hudSrc = readFileSync(resolve(rootDir, 'src/ui/match_hud.ts'), 'utf8');
  assert.equal(hudSrc.includes('paper-guide-toggle'), false, 'Playbook footer guide toggle must be removed');
  assert.equal(hudSrc.includes('键位与双摇杆花式说明'), false, 'Playbook guide text must be removed');
});

test('Task 2: PC and Mobile coach copy are 100% isolated across all 6 contextual triggers', () => {
  const topics: CoachTopicId[] = [
    'offense_presnap',
    'offense_passing',
    'offense_yac',
    'defense_start',
    'first_sack',
    'first_pass_mistake',
  ];

  const mobileForbiddenInPc = /摇杆|圆标|轻点|滑动|点按|触屏|手指/;
  const pcForbiddenInMobile = /WASD|Space|Shift|Z\/X\/C\/V|↑|↓|←|→|方向键|空格|\[Q\]|\[\.\]|按\s*[A-Z]/;

  for (const topic of topics) {
    assert.ok(COACH_SCRIPTS[topic], `Missing script for topic ${topic}`);
    const pcText = getCoachText(topic, 'pc');
    const mobileText = getCoachText(topic, 'mobile');

    assert.equal(
      mobileForbiddenInPc.test(pcText),
      false,
      `PC copy for ${topic} leaked mobile wording: ${pcText}`,
    );
    assert.equal(
      pcForbiddenInMobile.test(mobileText),
      false,
      `Mobile copy for ${topic} leaked PC keyboard wording: ${mobileText}`,
    );
    assert.ok(pcText.length >= 10 && pcText.length <= 80, `PC copy for ${topic} should be concise`);
    assert.ok(mobileText.length >= 10 && mobileText.length <= 80, `Mobile copy for ${topic} should be concise`);
  }
});

test('Task 3: Open-Receiver analysis finds widest-open teammate (>= 2.2 yds) and formats PC vs Mobile tags', () => {
  const yard = FIELD.yard;
  // Offense indices 0..4 (QB, C, X, Y, Z), Defense indices 5..9
  const frameOpen = makeFrame([
    [0, 5],              // 0: QB (passer - excluded)
    [0, 2],              // 1: C  (def at 1.2 yd)
    [-8, -4],            // 2: X  (def at 1.5 yd)
    [4, -8],             // 3: Y  (WIDE OPEN: nearest def is 4.5 yd away!)
    [9, -2],             // 4: Z  (def at 1.1 yd)
    [0, 3.2 * yard],     // 5: LB
    [0, 2 - 1.2 * yard], // 6: covers C
    [-8, -4 - 1.5 * yard], // 7: covers X
    [4 + 4.5 * yard, -8],  // 8: far from Y (4.5 yds)
    [9, -2 - 1.1 * yard],  // 9: covers Z
  ]);

  const openResult = analyzeOpenReceiversAtRelease(frameOpen, 0, 5, 0, yard);
  assert.equal(openResult.hasOpenReceiver, true);
  assert.equal(openResult.bestActorIndex, 3);
  assert.equal(openResult.bestSlot, 3);
  assert.ok(openResult.separationYards >= OPEN_RECEIVER_THRESHOLD_YARDS);
  assert.equal(openResult.mobileBadge, 'Y');
  assert.equal(openResult.pcKeyLabel, 'C'); // Z=X, X=C, C=Y, V=Z

  const pcCallout = formatOpenReceiverCallout(openResult, true);
  const mobileCallout = formatOpenReceiverCallout(openResult, false);
  assert.equal(pcCallout, '大空位！刚才按 [C] 传这里');
  assert.equal(mobileCallout, '大空位！刚才点 [Y] 传这里');

  // Tightly blanketed coverage: every receiver has a defender within 1.2 yards
  const frameCovered = makeFrame([
    [0, 5],
    [0, 2],
    [-8, -4],
    [4, -8],
    [9, -2],
    [0, 4],
    [0, 2 - 0.8 * yard],
    [-8, -4 - 1.1 * yard],
    [4, -8 - 1.2 * yard],
    [9, -2 - 0.9 * yard],
  ]);

  const coveredResult = analyzeOpenReceiversAtRelease(frameCovered, 0, 5, 0, yard);
  assert.equal(coveredResult.hasOpenReceiver, false);
  assert.equal(
    formatOpenReceiverCallout(coveredResult, true),
    '对方全盯死！刚才可自己带球跑或稍等变向出空位',
  );
  assert.equal(
    formatOpenReceiverCallout(coveredResult, false),
    '对方全盯死！刚才可自己带球跑或稍等变向出空位',
  );
});

test('Task 4: Slow-mo defaults to 0.65x for new users and replay timing stays exact (2.8s)', () => {
  assert.equal(BEGINNER_SLOWMO_SCALE, 0.65);
  assert.equal(OPEN_REPLAY_FREEZE_DURATION, 1.4);
  assert.ok(Math.abs(OPEN_REPLAY_TOTAL_DURATION - 2.8) < 1e-6);

  const defaults = defaultBeginnerSettings();
  assert.equal(defaults.tipsEnabled, true);
  assert.equal(defaults.openReplayEnabled, true);
  assert.equal(defaults.slowMoEnabled, true);
  assert.equal(defaults.autoOpenReplayConsumed, false);
  assert.deepEqual(defaults.seenTopics, []);
});
