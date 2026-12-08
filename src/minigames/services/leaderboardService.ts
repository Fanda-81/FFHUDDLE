/**
 * FF-HUDDLE Training Camp — 统一排行榜服务适配层
 *
 * 架构说明：
 * - 所有训练营小游戏与排行榜抽屉仅依赖 `LeaderboardProvider` 接口的以下两个异步方法：
 *     1. `submitScore(boardId, score, playerName?, meta?)`
 *     2. `fetchLeaderboard(boardId, limit?)`
 * - 默认实现为 `LocalWithNpcLeaderboard`：内置 15 位合理梯度分数 NPC 球星 + localStorage 本地 PB 持久化。
 * - 后续接入 CloudBase / Node.js 真实后端时，只需将底部导出的 `leaderboardService` 替换为
 *   `createRestLeaderboard('https://your-api-domain/api')` 或覆写这两个方法，无需改动任何小游戏代码。
 */

export type LeaderboardId =
  | 'footwork_shuttle'
  | 'footwork_slalom'
  | 'footwork_backpedal'
  | 'quiz_offense'
  | 'quiz_defense';

export interface LeaderboardEntry {
  rank: number;
  name: string;
  score: number;
  isPlayer: boolean;
  badge?: string;
  meta?: string;
}

export interface SubmitScoreResult {
  rank: number;
  isNewBest: boolean;
  bestScore: number;
  previousRank: number | null;
  topScores: LeaderboardEntry[];
}

export interface LeaderboardProvider {
  submitScore(
    boardId: LeaderboardId,
    score: number,
    playerName?: string,
    meta?: string,
  ): Promise<SubmitScoreResult>;
  fetchLeaderboard(boardId: LeaderboardId, limit?: number): Promise<LeaderboardEntry[]>;
  /** Alias for compatibility */
  fetchTopScores?(boardId: LeaderboardId, limit?: number): Promise<LeaderboardEntry[]>;
}

export const LEADERBOARD_LABELS: Record<LeaderboardId, string> = {
  footwork_shuttle: '5-10-5 折返',
  footwork_slalom: '花式变向',
  footwork_backpedal: '防守后退',
  quiz_offense: '进攻答题',
  quiz_defense: '防守答题',
};

const STORAGE_KEY = 'ff_huddle_training_lb_v2';

interface NpcSeed {
  name: string;
  badge: string;
  ratio: number; // 0.34 ~ 0.96 梯度比例
}

const NPC_ROSTER: readonly NpcSeed[] = [
  { name: '雷电阿杰', badge: 'MVP', ratio: 0.96 },
  { name: '街头四分卫K', badge: 'S+', ratio: 0.92 },
  { name: '霓虹外接手Mika', badge: 'S', ratio: 0.88 },
  { name: '铁血线卫老陈', badge: 'S', ratio: 0.84 },
  { name: '疾风角卫Zero', badge: 'A+', ratio: 0.80 },
  { name: '黄金手套Yuki', badge: 'A+', ratio: 0.76 },
  { name: '冲传猎手Toby', badge: 'A', ratio: 0.72 },
  { name: '战术大脑Sora', badge: 'A', ratio: 0.68 },
  { name: '赤焰跑卫Rex', badge: 'A', ratio: 0.64 },
  { name: '滑步达人Nana', badge: 'B+', ratio: 0.60 },
  { name: '天台球王Leo', badge: 'B+', ratio: 0.56 },
  { name: '闪电新秀Jay', badge: 'B', ratio: 0.51 },
  { name: '晨练达人阿豪', badge: 'B', ratio: 0.46 },
  { name: '球场萌新小宇', badge: 'C+', ratio: 0.40 },
  { name: '热身选手Kai', badge: 'C', ratio: 0.34 },
];

const BOARD_SCORE_CEILING: Record<LeaderboardId, number> = {
  footwork_shuttle: 1650,
  footwork_slalom: 1850,
  footwork_backpedal: 1700,
  quiz_offense: 1000,
  quiz_defense: 1000,
};

interface SavedPersonalBest {
  name: string;
  score: number;
  meta?: string;
}

type SavedPbMap = Partial<Record<LeaderboardId, SavedPersonalBest>>;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    // ignore private browsing / SSR restrictions
  }
  return null;
}

function buildNpcEntries(boardId: LeaderboardId): Omit<LeaderboardEntry, 'rank'>[] {
  const ceiling = BOARD_SCORE_CEILING[boardId];
  const boardHash = boardId.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  return NPC_ROSTER.map((npc, idx) => {
    const jitter = (((boardHash * (idx + 3)) % 19) - 9) * 0.0025;
    const raw = Math.round((ceiling * Math.max(0.25, Math.min(0.98, npc.ratio + jitter))) / 5) * 5;
    const score = boardId.startsWith('quiz_') ? Math.min(1000, Math.round(raw / 10) * 10) : raw;
    return {
      name: npc.name,
      score,
      isPlayer: false,
      badge: npc.badge,
    };
  });
}

export class LocalWithNpcLeaderboard implements LeaderboardProvider {
  private readonly storage: StorageLike | null;
  private memoryStore: SavedPbMap = {};

  constructor(storage: StorageLike | null = getDefaultStorage()) {
    this.storage = storage;
    this.memoryStore = this.readStore();
  }

  private readStore(): SavedPbMap {
    if (!this.storage) return { ...this.memoryStore };
    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as SavedPbMap;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  private writeStore(data: SavedPbMap): void {
    this.memoryStore = { ...data };
    if (!this.storage) return;
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // ignore quota errors
    }
  }

  private composeBoard(boardId: LeaderboardId, limit: number): LeaderboardEntry[] {
    const store = this.readStore();
    const pb = store[boardId];
    const items: Omit<LeaderboardEntry, 'rank'>[] = buildNpcEntries(boardId);
    if (pb && pb.score > 0) {
      items.push({
        name: pb.name || '你 (YOU)',
        score: pb.score,
        isPlayer: true,
        badge: 'YOU',
        meta: pb.meta,
      });
    }
    items.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.isPlayer ? -1 : b.isPlayer ? 1 : 0;
    });
    return items.slice(0, limit).map((item, idx) => ({
      ...item,
      rank: idx + 1,
    }));
  }

  async submitScore(
    boardId: LeaderboardId,
    score: number,
    playerName = '你 (YOU)',
    meta?: string,
  ): Promise<SubmitScoreResult> {
    const safeScore = Math.max(0, Math.round(score));
    const store = this.readStore();
    const prev = store[boardId];
    const prevBoard = this.composeBoard(boardId, 50);
    const previousRank = prev ? (prevBoard.find((e) => e.isPlayer)?.rank ?? null) : null;

    const isNewBest = !prev || safeScore > prev.score;
    const bestScore = isNewBest ? safeScore : prev.score;
    store[boardId] = {
      name: playerName.trim() || '你 (YOU)',
      score: bestScore,
      meta: isNewBest ? meta : prev?.meta,
    };
    this.writeStore(store);

    const fullBoard = this.composeBoard(boardId, 50);
    const playerRow = fullBoard.find((e) => e.isPlayer);
    const rank = playerRow ? playerRow.rank : fullBoard.length + 1;
    return {
      rank,
      isNewBest,
      bestScore,
      previousRank,
      topScores: fullBoard.slice(0, 16),
    };
  }

  async fetchLeaderboard(boardId: LeaderboardId, limit = 16): Promise<LeaderboardEntry[]> {
    return this.composeBoard(boardId, limit);
  }

  async fetchTopScores(boardId: LeaderboardId, limit = 16): Promise<LeaderboardEntry[]> {
    return this.fetchLeaderboard(boardId, limit);
  }
}

/**
 * 预留云端 REST 实现（CloudBase / Node.js 后端一键切换）
 * 接入时将下方 `leaderboardService` 改为 `createRestLeaderboard('https://your-api-domain/api')` 即可。
 */
export function createRestLeaderboard(baseUrl: string): LeaderboardProvider {
  const cleanBase = baseUrl.replace(/\/$/, '');
  const fetchLeaderboard = async (boardId: LeaderboardId, limit = 16): Promise<LeaderboardEntry[]> => {
    const res = await fetch(`${cleanBase}/leaderboards/${encodeURIComponent(boardId)}?limit=${limit}`);
    if (!res.ok) throw new Error(`fetchLeaderboard failed: ${res.status}`);
    return (await res.json()) as LeaderboardEntry[];
  };
  return {
    async submitScore(boardId, score, playerName = 'YOU', meta) {
      const res = await fetch(`${cleanBase}/leaderboards/${encodeURIComponent(boardId)}/scores`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ score, playerName, meta }),
      });
      if (!res.ok) throw new Error(`submitScore failed: ${res.status}`);
      return (await res.json()) as SubmitScoreResult;
    },
    fetchLeaderboard,
    fetchTopScores: fetchLeaderboard,
  };
}

export const leaderboardService: LeaderboardProvider = new LocalWithNpcLeaderboard();
