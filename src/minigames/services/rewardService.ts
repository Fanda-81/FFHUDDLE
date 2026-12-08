/**
 * Persistent Training Camp Reward & Anti-Duplicate Claim Service.
 *
 * Tracks Offense & Defense Quiz reward tiers (80% A-tier, 90% S-tier) independently:
 * - Reaching >= 80% unlocks & claims the A-tier reward once (`claimed80 = true`).
 * - Reaching >= 90% unlocks & claims the S-tier reward once (`claimed90 = true`).
 * - Reaching >= 90% directly on first try grants BOTH unclaimed 80% and 90% rewards in one pass.
 * - Already claimed tiers can never be granted twice, while `bestAccuracy` and `bestScore` keep updating.
 */

import type { StorageLike } from './leaderboardService';

export type QuizMode = 'offense' | 'defense';

export interface RewardItem {
  id: string;
  tier: 'A' | 'S';
  threshold: 80 | 90;
  mode: QuizMode;
  title: string;
  subtitle: string;
  icon: string;
  accent: string;
}

export interface QuizProgress {
  claimed80: boolean;
  claimed90: boolean;
  bestAccuracy: number; // 0..100 integer percentage
  bestScore: number;
}

export interface RewardSaveState {
  quiz: Record<QuizMode, QuizProgress>;
  unlockedItems: string[];
}

export interface QuizRewardGrantResult {
  mode: QuizMode;
  accuracy: number;
  score: number;
  newlyGranted: RewardItem[];
  alreadyClaimed: RewardItem[];
  progress: QuizProgress;
}

export const QUIZ_REWARDS: Record<QuizMode, { tier80: RewardItem; tier90: RewardItem }> = {
  offense: {
    tier80: {
      id: 'badge_offense_a_80',
      tier: 'A',
      threshold: 80,
      mode: 'offense',
      title: '战术大师徽章 · 进攻 A 级',
      subtitle: '解锁更衣室专属「红区战术袖标」',
      icon: '🏈',
      accent: '#f75e0c',
    },
    tier90: {
      id: 'badge_offense_s_90',
      tier: 'S',
      threshold: 90,
      mode: 'offense',
      title: '黄金四分卫冠冕 · 进攻 S 级',
      subtitle: '解锁限定外观「极光金战术手套涂装」',
      icon: '👑',
      accent: '#facc15',
    },
  },
  defense: {
    tier80: {
      id: 'badge_defense_a_80',
      tier: 'A',
      threshold: 80,
      mode: 'defense',
      title: '禁飞区警长徽章 · 防守 A 级',
      subtitle: '解锁更衣室专属「禁飞区护腕贴纸」',
      icon: '🛡️',
      accent: '#0ea5e9',
    },
    tier90: {
      id: 'badge_defense_s_90',
      tier: 'S',
      threshold: 90,
      mode: 'defense',
      title: '铁血拔旗宗师 · 防守 S 级',
      subtitle: '解锁限定外观「暗黑碳纤战术头带纹章」',
      icon: '⚡',
      accent: '#a855f7',
    },
  },
};

export const ALL_REWARD_ITEMS: readonly RewardItem[] = [
  QUIZ_REWARDS.offense.tier80,
  QUIZ_REWARDS.offense.tier90,
  QUIZ_REWARDS.defense.tier80,
  QUIZ_REWARDS.defense.tier90,
];

const STORAGE_KEY = 'ff_huddle_mg_rewards_v1';

function emptyProgress(): QuizProgress {
  return { claimed80: false, claimed90: false, bestAccuracy: 0, bestScore: 0 };
}

function defaultState(): RewardSaveState {
  return {
    quiz: {
      offense: emptyProgress(),
      defense: emptyProgress(),
    },
    unlockedItems: [],
  };
}

function defaultStorage(): StorageLike | undefined {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : undefined;
  } catch {
    return undefined;
  }
}

export class RewardService {
  private storage?: StorageLike;
  private state: RewardSaveState = defaultState();

  constructor(storage: StorageLike | undefined = defaultStorage()) {
    this.storage = storage;
    this.load();
  }

  private load(): void {
    try {
      const raw = this.storage?.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<RewardSaveState>;
      const base = defaultState();
      for (const mode of ['offense', 'defense'] as const) {
        const src = parsed.quiz?.[mode];
        if (src) {
          base.quiz[mode] = {
            claimed80: Boolean(src.claimed80),
            claimed90: Boolean(src.claimed90),
            bestAccuracy: Math.max(0, Math.min(100, Math.round(Number(src.bestAccuracy) || 0))),
            bestScore: Math.max(0, Math.round(Number(src.bestScore) || 0)),
          };
        }
      }
      if (Array.isArray(parsed.unlockedItems)) {
        base.unlockedItems = Array.from(new Set(parsed.unlockedItems.filter((x) => typeof x === 'string')));
      }
      this.state = base;
    } catch {
      this.state = defaultState();
    }
  }

  private save(): void {
    try {
      this.storage?.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // Ignore storage quota errors
    }
  }

  getState(): RewardSaveState {
    return {
      quiz: {
        offense: { ...this.state.quiz.offense },
        defense: { ...this.state.quiz.defense },
      },
      unlockedItems: [...this.state.unlockedItems],
    };
  }

  getQuizProgress(mode: QuizMode): QuizProgress {
    return { ...this.state.quiz[mode] };
  }

  getUnlockedRewards(): RewardItem[] {
    return ALL_REWARD_ITEMS.filter((item) => this.state.unlockedItems.includes(item.id));
  }

  /**
   * Evaluates a completed quiz run:
   * - Updates bestAccuracy & bestScore.
   * - Grants 80% A-tier and/or 90% S-tier rewards strictly once (never duplicated).
   * - Direct >= 90% run automatically grants both 80% and 90% unclaimed tiers in one call.
   */
  evaluateQuizRewards(mode: QuizMode, accuracyPct: number, score: number): QuizRewardGrantResult {
    const pct = Math.max(0, Math.min(100, Math.round(accuracyPct)));
    const cleanScore = Math.max(0, Math.round(score));
    const prog = this.state.quiz[mode];
    const rewards = QUIZ_REWARDS[mode];

    prog.bestAccuracy = Math.max(prog.bestAccuracy, pct);
    prog.bestScore = Math.max(prog.bestScore, cleanScore);

    const newlyGranted: RewardItem[] = [];
    const alreadyClaimed: RewardItem[] = [];

    if (pct >= 80) {
      if (!prog.claimed80) {
        prog.claimed80 = true;
        newlyGranted.push(rewards.tier80);
        if (!this.state.unlockedItems.includes(rewards.tier80.id)) {
          this.state.unlockedItems.push(rewards.tier80.id);
        }
      } else {
        alreadyClaimed.push(rewards.tier80);
      }
    }

    if (pct >= 90) {
      if (!prog.claimed90) {
        prog.claimed90 = true;
        newlyGranted.push(rewards.tier90);
        if (!this.state.unlockedItems.includes(rewards.tier90.id)) {
          this.state.unlockedItems.push(rewards.tier90.id);
        }
      } else {
        alreadyClaimed.push(rewards.tier90);
      }
    }

    this.save();
    return {
      mode,
      accuracy: pct,
      score: cleanScore,
      newlyGranted,
      alreadyClaimed,
      progress: { ...prog },
    };
  }

  resetAll(): void {
    this.state = defaultState();
    this.save();
  }
}

export function createRewardService(storage?: StorageLike): RewardService {
  return new RewardService(storage);
}

export const rewardService = new RewardService();
