import test from 'node:test';
import assert from 'node:assert/strict';
import quizBankRaw from '../src/minigames/playbookQuiz/playbook_quiz_bank.json';
import { QUESTIONS_PER_ROUND } from '../src/minigames/playbookQuiz/PlaybookQuizGame';
import { renderQuizDiagramSvg } from '../src/minigames/playbookQuiz/renderDiagramSvg';
import type { QuizBankFile } from '../src/minigames/playbookQuiz/types';
import { DRILL_DEFINITIONS, pointToSegmentDist } from '../src/minigames/footworkDrill/drills';
import {
  LocalWithNpcLeaderboard,
  type StorageLike,
} from '../src/minigames/services/leaderboardService';
import { createRewardService } from '../src/minigames/services/rewardService';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

test('playbookQuiz bank has >=15 offense & >=15 defense questions, 10 per round, valid SVG diagrams', () => {
  const bank = quizBankRaw as unknown as QuizBankFile;
  assert.equal(QUESTIONS_PER_ROUND, 10);
  assert.ok(bank.offense.length >= 15, `expected >=15 offense questions, got ${bank.offense.length}`);
  assert.ok(bank.defense.length >= 15, `expected >=15 defense questions, got ${bank.defense.length}`);

  for (const q of [...bank.offense, ...bank.defense]) {
    assert.equal(q.options.length, 4);
    assert.ok(q.correctIndex >= 0 && q.correctIndex <= 3);
    assert.ok(q.coachNote.trim().length > 0);
    const svg = renderQuizDiagramSvg(q);
    assert.ok(svg.startsWith('<svg') && svg.includes('viewBox="0 0 320 200"'));
  }
});

test('footworkDrill defines 3 NFL Combine drills with valid cones, catch zones, and segment distance math', () => {
  assert.equal(DRILL_DEFINITIONS.length, 3);
  const ids = DRILL_DEFINITIONS.map((d) => d.id);
  assert.deepEqual(ids, ['shuttle', 'slalom', 'backpedal']);
  for (const d of DRILL_DEFINITIONS) {
    assert.ok(d.cones.length >= 2);
    assert.ok(d.flightDurationSec >= 1.1 && d.flightDurationSec <= 1.4);
    assert.ok(d.catchZone.radius > 1.0);
  }
  assert.equal(pointToSegmentDist(0, 3, 0, 0, 0, 6), 0);
  assert.equal(pointToSegmentDist(2, 3, 0, 0, 0, 6), 2);
});

test('rewardService enforces 80%/90% tiers, direct 90% dual grant, and anti-duplicate claims', () => {
  const svc = createRewardService(createMemoryStorage());

  const r60 = svc.evaluateQuizRewards('offense', 60, 600);
  assert.equal(r60.newlyGranted.length, 0);
  assert.equal(r60.progress.claimed80, false);
  assert.equal(r60.progress.claimed90, false);

  const r80 = svc.evaluateQuizRewards('offense', 80, 800);
  assert.equal(r80.newlyGranted.length, 1);
  assert.equal(r80.newlyGranted[0].tier, 'A');
  assert.equal(r80.progress.claimed80, true);
  assert.equal(r80.progress.claimed90, false);

  const r80Again = svc.evaluateQuizRewards('offense', 80, 800);
  assert.equal(r80Again.newlyGranted.length, 0);

  const r100 = svc.evaluateQuizRewards('offense', 100, 1000);
  assert.equal(r100.newlyGranted.length, 1);
  assert.equal(r100.newlyGranted[0].tier, 'S');
  assert.equal(r100.progress.claimed90, true);

  // Defense: direct 90%+ grants BOTH 80% and 90% in one pass
  const d90 = svc.evaluateQuizRewards('defense', 90, 900);
  assert.equal(d90.newlyGranted.length, 2);
  assert.equal(d90.progress.claimed80, true);
  assert.equal(d90.progress.claimed90, true);

  // Repeat 100% updates PB but grants 0 duplicates
  const d100 = svc.evaluateQuizRewards('defense', 100, 1000);
  assert.equal(d100.newlyGranted.length, 0);
  assert.equal(d100.progress.bestAccuracy, 100);
});

test('LocalWithNpcLeaderboard provides 15 NPCs, fetchLeaderboard, and persists local PB', async () => {
  const lb = new LocalWithNpcLeaderboard(createMemoryStorage());
  const initial = await lb.fetchLeaderboard('footwork_shuttle', 20);
  assert.equal(initial.length, 15);
  assert.ok(initial.every((e) => !e.isPlayer));

  const res = await lb.submitScore('footwork_shuttle', 1500, '测试球员', '5.80s · 完美接球');
  assert.equal(res.isNewBest, true);
  assert.equal(res.bestScore, 1500);
  assert.ok(res.rank >= 1 && res.rank <= 16);

  const after = await lb.fetchLeaderboard('footwork_shuttle', 20);
  assert.equal(after.length, 16);
  assert.ok(after.some((e) => e.isPlayer && e.score === 1500));
});
