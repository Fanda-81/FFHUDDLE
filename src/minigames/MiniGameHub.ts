import './minigames.css';
import type { ActorAsset } from '../render/actors';
import type { PlayerLook } from '../render/wardrobe';
import { FootworkDrillGame } from './footworkDrill/FootworkDrillGame';
import { PlaybookQuizGame } from './playbookQuiz/PlaybookQuizGame';
import {
  LEADERBOARD_LABELS,
  leaderboardService,
  type LeaderboardEntry,
  type LeaderboardId,
} from './services/leaderboardService';
import { ALL_REWARD_ITEMS, rewardService } from './services/rewardService';

export interface MiniGameHubOptions {
  onClose?: () => void;
  getActorAsset?: () => ActorAsset | undefined;
  getPlayerLook?: () => PlayerLook;
  getQbLook?: () => PlayerLook;
  getPlayerName?: () => string;
}

type ActiveGameHandle = { dispose(): void } | null;

const BOARD_ORDER: readonly LeaderboardId[] = [
  'footwork_shuttle',
  'footwork_slalom',
  'footwork_backpedal',
  'quiz_offense',
  'quiz_defense',
];

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class MiniGameHub {
  private readonly host: HTMLElement;
  private readonly opts: MiniGameHubOptions;
  private readonly overlay: HTMLDivElement;
  private readonly contentHost: HTMLDivElement;
  private readonly drawerHost: HTMLDivElement;

  private activeGame: ActiveGameHandle = null;
  private isOpen = false;
  private currentBoard: LeaderboardId = 'footwork_shuttle';
  private drawerOpen = false;

  constructor(host: HTMLElement, opts: MiniGameHubOptions = {}) {
    this.host = host;
    this.opts = opts;

    this.overlay = document.createElement('div');
    this.overlay.className = 'mg-overlay';
    this.overlay.hidden = true;
    this.overlay.innerHTML = `
      <div class="mg-content-host"></div>
      <div class="mg-drawer-backdrop" hidden></div>
      <aside class="mg-drawer" aria-label="训练营排行榜" hidden></aside>
    `;

    this.contentHost = this.overlay.querySelector('.mg-content-host') as HTMLDivElement;
    this.drawerHost = this.overlay.querySelector('.mg-drawer') as HTMLDivElement;
    const backdrop = this.overlay.querySelector('.mg-drawer-backdrop') as HTMLDivElement;
    backdrop.addEventListener('click', () => this.closeLeaderboard());

    // Isolate all Training Camp pointer/click events from underlying MatchHud / MatchInput
    this.overlay.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.overlay.addEventListener('click', (e) => e.stopPropagation());

    this.host.appendChild(this.overlay);
  }

// @studio-start
  setDemoDriver(driver?:Parameters<FootworkDrillGame['setDemoDriver']>[0]){
    if(this.activeGame instanceof FootworkDrillGame)this.activeGame.setDemoDriver(driver);
  }
// @studio-end

  open(): void {
    if (this.isOpen) return;
    this.isOpen = true;
    this.overlay.hidden = false;
    this.showHub();
  }

// @studio-start
  /** Trailer Studio helper: opens directly into the 3D Footwork Drill stage without stopping at the Hub menu. */
  openFootworkDrillDirect(): void {
    this.isOpen = true;
    this.overlay.hidden = false;
    this.closeLeaderboard();
    this.launchFootworkDrill();
  }

// @studio-end
  close(): void {
    if (!this.isOpen) return;
    this.destroyActiveGame();
    this.closeLeaderboard();
    this.isOpen = false;
    this.overlay.hidden = true;
    this.opts.onClose?.();
  }

  private destroyActiveGame(): void {
    if (this.activeGame) {
      this.activeGame.dispose();
      this.activeGame = null;
    }
    this.contentHost.innerHTML = '';
  }

  private showHub(): void {
    this.destroyActiveGame();

    const state = rewardService.getState();
    const unlockedSet = new Set(state.unlockedItems);
    const unlockedCount = unlockedSet.size;
    const totalRewards = ALL_REWARD_ITEMS.length;

    const hub = document.createElement('div');
    hub.className = 'mg-screen mg-hub-screen';
    hub.innerHTML = `
      <header class="mg-topbar">
        <button type="button" class="mg-btn mg-btn-ghost" data-act="close">← 返回球场</button>
        <div class="mg-topbar-title">
          <span class="mg-kicker">FF-HUDDLE · TRAINING CAMP</span>
          <h2>街头训练营</h2>
        </div>
        <button type="button" class="mg-btn mg-btn-navy" data-act="lb">🏆 排行榜</button>
      </header>

      <div class="mg-hub-body">
        <div class="mg-hub-grid mg-hub-grid-two">
          <article class="mg-hub-card mg-card-drill">
            <div class="mg-hub-card-top">
              <span class="mg-hub-tag">NFL COMBINE · 3D 实景</span>
              <span class="mg-hub-badge">3 大实战科目</span>
            </div>
            <div class="mg-hub-emoji">🏃‍♂️🏈</div>
            <h3>3D 脚步与接球实战</h3>
            <p>直接穿戴你的更衣室角色上场！挑战 <strong>5-10-5 标志桶折返</strong>、<strong>花式左晃右突</strong>、<strong>防守后退转加速</strong>，跑完过末桶接住四分卫抛物线传球完成闭环。</p>
            <ul class="mg-hub-bullets">
              <li>复用真实 3D 球员、换装、四分卫与橄榄球</li>
              <li>踩桶触发 PERFECT CUT 加速与草皮粒子</li>
              <li>用时 / 精准度 / 接球评价自动上榜</li>
            </ul>
            <button type="button" class="mg-btn mg-btn-orange mg-btn-full" data-launch="footworkDrill">进入 3D 训练场</button>
          </article>

          <article class="mg-hub-card mg-card-quiz">
            <div class="mg-hub-card-top">
              <span class="mg-hub-tag">PLAYBOOK BRAIN · 无计时</span>
              <span class="mg-hub-badge">30 题专业题库</span>
            </div>
            <div class="mg-hub-emoji">📋🧠</div>
            <h3>战术大脑 · 攻防答题</h3>
            <p>进攻 / 防守双专场，每轮随机抽 <strong>10 题</strong>，全程不限时安心读图思考！交卷后自动上榜、发放 80%/90% 永久奖励，并在下方逐题公布错题正解与教练解析。</p>
            <ul class="mg-hub-bullets">
              <li>纸质战术板 SVG 路线图直观读阵</li>
              <li>交卷后专属「错题正确答案公布区」</li>
              <li>80% A 档 / 90% S 档永久不重复领取</li>
            </ul>
            <button type="button" class="mg-btn mg-btn-navy mg-btn-full" data-launch="playbookQuiz">进入攻防答题</button>
          </article>
        </div>

        <section class="mg-rewards-strip">
          <div class="mg-rewards-strip-head">
            <strong>🏅 训练营荣誉与外观解锁</strong>
            <span>已解锁 ${unlockedCount} / ${totalRewards}</span>
          </div>
          <div class="mg-rewards-pills">
            ${ALL_REWARD_ITEMS.map((item) => {
              const owned = unlockedSet.has(item.id);
              return `
                <div class="mg-reward-pill ${owned ? 'owned' : 'locked'}">
                  <span>${item.icon}</span>
                  <div>
                    <strong>${escapeHtml(item.title)}</strong>
                    <small>${owned ? '已领取 · 永久解锁' : `${item.mode === 'offense' ? '进攻' : '防守'}答题 ≥${item.threshold}% 解锁`}</small>
                  </div>
                </div>`;
            }).join('')}
          </div>
        </section>
      </div>
    `;

    hub.querySelector('[data-act="close"]')?.addEventListener('click', () => this.close());
    hub.querySelector('[data-act="lb"]')?.addEventListener('click', () => {
      void this.openLeaderboard(this.currentBoard);
    });
    hub.querySelector('[data-launch="footworkDrill"]')?.addEventListener('click', () => {
      this.launchFootworkDrill();
    });
    hub.querySelector('[data-launch="playbookQuiz"]')?.addEventListener('click', () => {
      this.launchPlaybookQuiz();
    });

    this.contentHost.appendChild(hub);
  }

  private launchFootworkDrill(): void {
    this.destroyActiveGame();
    this.activeGame = new FootworkDrillGame(this.contentHost, {
      onBack: () => this.showHub(),
      onOpenLeaderboard: (boardId) => void this.openLeaderboard(boardId),
      getActorAsset: this.opts.getActorAsset,
      getPlayerLook: this.opts.getPlayerLook,
      getQbLook: this.opts.getQbLook,
      getPlayerName: this.opts.getPlayerName,
    });
  }

  private launchPlaybookQuiz(): void {
    this.destroyActiveGame();
    this.activeGame = new PlaybookQuizGame(this.contentHost, {
      onBack: () => this.showHub(),
      onOpenLeaderboard: (boardId) => void this.openLeaderboard(boardId),
      getPlayerName: this.opts.getPlayerName,
    });
  }

  async openLeaderboard(boardId: LeaderboardId): Promise<void> {
    this.currentBoard = boardId;
    this.drawerOpen = true;
    const backdrop = this.overlay.querySelector('.mg-drawer-backdrop') as HTMLDivElement;
    backdrop.hidden = false;
    this.drawerHost.hidden = false;
    await this.renderLeaderboardDrawer(boardId);
  }

  closeLeaderboard(): void {
    this.drawerOpen = false;
    const backdrop = this.overlay.querySelector('.mg-drawer-backdrop') as HTMLDivElement;
    if (backdrop) backdrop.hidden = true;
    this.drawerHost.hidden = true;
  }

  private async renderLeaderboardDrawer(boardId: LeaderboardId): Promise<void> {
    const entries: LeaderboardEntry[] = await leaderboardService.fetchLeaderboard(boardId, 16);
    if (!this.drawerOpen) return;

    this.drawerHost.innerHTML = `
      <div class="mg-drawer-head">
        <div>
          <span class="mg-kicker">LEADERBOARD · 15 NPC + LOCAL PB</span>
          <h3>🏆 训练营排行榜</h3>
        </div>
        <button type="button" class="mg-btn mg-btn-ghost mg-btn-sm" data-act="close-lb">✕</button>
      </div>

      <div class="mg-drawer-tabs">
        ${BOARD_ORDER.map(
          (id) => `
          <button type="button" class="mg-lb-tab ${id === boardId ? 'active' : ''}" data-board="${id}">
            ${LEADERBOARD_LABELS[id]}
          </button>`,
        ).join('')}
      </div>

      <div class="mg-lb-list">
        ${entries
          .map(
            (row) => `
            <div class="mg-lb-row ${row.isPlayer ? 'is-player' : ''} ${row.rank <= 3 ? `rank-${row.rank}` : ''}">
              <span class="mg-lb-rank">#${row.rank}</span>
              <div class="mg-lb-name">
                <strong>${escapeHtml(row.name)}</strong>
                ${row.meta ? `<small>${escapeHtml(row.meta)}</small>` : ''}
              </div>
              <span class="mg-lb-badge">${escapeHtml(row.badge || '')}</span>
              <strong class="mg-lb-score">${row.score}</strong>
            </div>`,
          )
          .join('')}
      </div>
    `;

    this.drawerHost.querySelector('[data-act="close-lb"]')?.addEventListener('click', () => {
      this.closeLeaderboard();
    });
    this.drawerHost.querySelectorAll<HTMLButtonElement>('[data-board]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextId = btn.dataset.board as LeaderboardId;
        this.currentBoard = nextId;
        void this.renderLeaderboardDrawer(nextId);
      });
    });
  }

  dispose(): void {
    this.destroyActiveGame();
    this.overlay.remove();
  }
}
