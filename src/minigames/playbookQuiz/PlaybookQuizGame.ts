import quizBankRaw from './playbook_quiz_bank.json';
import { renderQuizDiagramSvg } from './renderDiagramSvg';
import type { QuizBankFile, QuizQuestion } from './types';
import { leaderboardService, type LeaderboardId, type SubmitScoreResult } from '../services/leaderboardService';
import {
  QUIZ_REWARDS,
  rewardService,
  type QuizMode,
  type QuizRewardGrantResult,
} from '../services/rewardService';

const QUIZ_BANK = quizBankRaw as unknown as QuizBankFile;
export const QUESTIONS_PER_ROUND = 10;

const CATEGORY_LABELS: Record<QuizQuestion['category'], string> = {
  route_concept: '路线概念',
  situation: '局势决策',
  ifaf_rule: 'IFAF 规则',
  coverage_read: '防阵阅读',
};

const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function shuffleQuestions(pool: readonly QuizQuestion[], count: number): QuizQuestion[] {
  const copy = [...pool];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, Math.min(count, copy.length));
}

export interface PlaybookQuizOptions {
  onBack: () => void;
  onOpenLeaderboard: (boardId: LeaderboardId) => void;
  getPlayerName?: () => string;
}

interface AnswerRecord {
  question: QuizQuestion;
  chosenIndex: number;
  correct: boolean;
}

export class PlaybookQuizGame {
  private readonly host: HTMLElement;
  private readonly opts: PlaybookQuizOptions;
  private readonly root: HTMLDivElement;

  private mode: QuizMode = 'offense';
  private questions: QuizQuestion[] = [];
  private currentIdx = 0;
  private records: AnswerRecord[] = [];
  private transitioning = false;
  private advanceTimeout: number | null = null;
  private disposed = false;

  constructor(host: HTMLElement, opts: PlaybookQuizOptions) {
    this.host = host;
    this.opts = opts;
    this.root = document.createElement('div');
    this.root.className = 'mg-screen mg-quiz-screen';
    this.host.appendChild(this.root);
    this.renderModeSelect();
  }

  private clearAdvanceTimeout(): void {
    if (this.advanceTimeout !== null) {
      window.clearTimeout(this.advanceTimeout);
      this.advanceTimeout = null;
    }
  }

  private renderModeSelect(): void {
    this.clearAdvanceTimeout();
    this.transitioning = false;
    const offProg = rewardService.getQuizProgress('offense');
    const defProg = rewardService.getQuizProgress('defense');
    const offCount = QUIZ_BANK.offense.length;
    const defCount = QUIZ_BANK.defense.length;

    this.root.innerHTML = `
      <header class="mg-topbar">
        <button type="button" class="mg-btn mg-btn-ghost" data-act="back">← 返回训练营</button>
        <div class="mg-topbar-title">
          <span class="mg-kicker">PLAYBOOK BRAIN · 无计时思考</span>
          <h2>战术大脑 · 攻防答题</h2>
        </div>
        <button type="button" class="mg-btn mg-btn-navy" data-act="lb">🏆 答题榜</button>
      </header>

      <div class="mg-quiz-select-body">
        <div class="mg-quiz-banner">
          <div class="mg-quiz-banner-tag">IFAF 5V5 专业题库 · 全程不限时</div>
          <p>每轮从 15 道专业战术题中随机抽取 <strong>${QUESTIONS_PER_ROUND} 题</strong>，无倒计时压力、顺滑连续作答，交卷后自动上榜并逐题公布错题正解！正确率 ≥80% / ≥90% 解锁永久限定奖励。</p>
        </div>

        <div class="mg-quiz-mode-grid">
          <article class="mg-mode-card mg-mode-offense">
            <div class="mg-mode-head">
              <span class="mg-mode-pill">OFFENSE · ${offCount} 题库</span>
              <span class="mg-mode-pb">最佳 ${offProg.bestAccuracy}% · ${offProg.bestScore} 分</span>
            </div>
            <h3>🏈 进攻专场</h3>
            <p>阅读 Cover 2/3 防守空档、Mesh / Flood / Smash 路线组合、禁跑区与第四档临场战术决策。</p>
            <div class="mg-tier-list">
              <div class="mg-tier-row ${offProg.claimed80 ? 'claimed' : ''}">
                <span>A 档 (≥80%) · ${QUIZ_REWARDS.offense.tier80.icon} ${QUIZ_REWARDS.offense.tier80.title}</span>
                ${offProg.claimed80 ? '<em class="mg-stamp">已领取</em>' : '<em class="mg-tier-pending">待解锁</em>'}
              </div>
              <div class="mg-tier-row ${offProg.claimed90 ? 'claimed' : ''}">
                <span>S 档 (≥90%) · ${QUIZ_REWARDS.offense.tier90.icon} ${QUIZ_REWARDS.offense.tier90.title}</span>
                ${offProg.claimed90 ? '<em class="mg-stamp">已领取</em>' : '<em class="mg-tier-pending">待解锁</em>'}
              </div>
            </div>
            <button type="button" class="mg-btn mg-btn-orange mg-btn-full" data-start="offense">开始进攻专场（${QUESTIONS_PER_ROUND} 题）</button>
          </article>

          <article class="mg-mode-card mg-mode-defense">
            <div class="mg-mode-head">
              <span class="mg-mode-pill">DEFENSE · ${defCount} 题库</span>
              <span class="mg-mode-pb">最佳 ${defProg.bestAccuracy}% · ${defProg.bestScore} 分</span>
            </div>
            <h3>🛡️ 防守专场</h3>
            <p>7 码冲传规则、区域交接职责、安全卫深区防长传与拔旗站位预判，拒绝丢达阵。</p>
            <div class="mg-tier-list">
              <div class="mg-tier-row ${defProg.claimed80 ? 'claimed' : ''}">
                <span>A 档 (≥80%) · ${QUIZ_REWARDS.defense.tier80.icon} ${QUIZ_REWARDS.defense.tier80.title}</span>
                ${defProg.claimed80 ? '<em class="mg-stamp">已领取</em>' : '<em class="mg-tier-pending">待解锁</em>'}
              </div>
              <div class="mg-tier-row ${defProg.claimed90 ? 'claimed' : ''}">
                <span>S 档 (≥90%) · ${QUIZ_REWARDS.defense.tier90.icon} ${QUIZ_REWARDS.defense.tier90.title}</span>
                ${defProg.claimed90 ? '<em class="mg-stamp">已领取</em>' : '<em class="mg-tier-pending">待解锁</em>'}
              </div>
            </div>
            <button type="button" class="mg-btn mg-btn-navy mg-btn-full" data-start="defense">开始防守专场（${QUESTIONS_PER_ROUND} 题）</button>
          </article>
        </div>
      </div>
    `;

    this.root.querySelector('[data-act="back"]')?.addEventListener('click', () => this.opts.onBack());
    this.root.querySelector('[data-act="lb"]')?.addEventListener('click', () => {
      this.opts.onOpenLeaderboard(this.mode === 'offense' ? 'quiz_offense' : 'quiz_defense');
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-start]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const chosen = btn.dataset.start === 'defense' ? 'defense' : 'offense';
        this.startRound(chosen);
      });
    });
  }

  private startRound(mode: QuizMode): void {
    this.clearAdvanceTimeout();
    this.mode = mode;
    const pool = mode === 'offense' ? QUIZ_BANK.offense : QUIZ_BANK.defense;
    this.questions = shuffleQuestions(pool, QUESTIONS_PER_ROUND);
    this.currentIdx = 0;
    this.records = [];
    this.transitioning = false;
    this.renderQuestion();
  }

  private renderQuestion(): void {
    if (this.disposed) return;
    const q = this.questions[this.currentIdx];
    if (!q) {
      void this.finishRound();
      return;
    }

    const total = this.questions.length;
    const progressPct = Math.round(((this.currentIdx + 1) / total) * 100);
    const stars = '★'.repeat(q.difficulty) + '☆'.repeat(3 - q.difficulty);
    const modeLabel = this.mode === 'offense' ? '进攻专场' : '防守专场';

    this.root.innerHTML = `
      <header class="mg-topbar">
        <button type="button" class="mg-btn mg-btn-ghost" data-act="quit">✕ 退出本轮</button>
        <div class="mg-quiz-progress-wrap">
          <div class="mg-quiz-progress-meta">
            <span>${modeLabel} · 第 <strong>${this.currentIdx + 1}</strong> / ${total} 题</span>
            <span class="mg-pill-calm">无计时 · 放心思考</span>
          </div>
          <div class="mg-progress-track">
            <div class="mg-progress-fill" style="width:${progressPct}%"></div>
          </div>
        </div>
        <div class="mg-quiz-score-pill">${CATEGORY_LABELS[q.category]} · ${stars}</div>
      </header>

      <div class="mg-quiz-play-body">
        <div class="mg-quiz-stage">
          <div class="mg-quiz-diagram-card">
            <div class="mg-quiz-diagram-head">
              <span>${q.id}</span>
              <span>纸质战术板示意图</span>
            </div>
            <div class="mg-quiz-svg-wrap">${renderQuizDiagramSvg(q)}</div>
          </div>

          <div class="mg-quiz-qa-card">
            <h3 class="mg-quiz-question">${escapeHtml(q.question)}</h3>
            <div class="mg-quiz-options">
              ${q.options
                .map(
                  (opt, idx) => `
                  <button type="button" class="mg-quiz-opt" data-idx="${idx}">
                    <span class="mg-opt-key">${OPTION_LETTERS[idx]}</span>
                    <span class="mg-opt-text">${escapeHtml(opt)}</span>
                  </button>`,
                )
                .join('')}
            </div>
            <div class="mg-quiz-foot-tip">点选答案后自动平滑进入下一题，全部 10 题交卷后统一复盘错题正解</div>
          </div>
        </div>
      </div>
    `;

    this.root.querySelector('[data-act="quit"]')?.addEventListener('click', () => {
      this.renderModeSelect();
    });

    this.root.querySelectorAll<HTMLButtonElement>('.mg-quiz-opt').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (this.transitioning || this.disposed) return;
        const chosenIndex = Number(btn.dataset.idx);
        this.selectAnswer(chosenIndex, btn);
      });
    });
  }

  private selectAnswer(chosenIndex: number, btn: HTMLButtonElement): void {
    const q = this.questions[this.currentIdx];
    if (!q || this.transitioning) return;
    this.transitioning = true;

    btn.classList.add('mg-opt-picked');
    this.root.querySelectorAll<HTMLButtonElement>('.mg-quiz-opt').forEach((el) => {
      el.style.pointerEvents = 'none';
    });

    this.records.push({
      question: q,
      chosenIndex,
      correct: chosenIndex === q.correctIndex,
    });

    this.advanceTimeout = window.setTimeout(() => {
      this.advanceTimeout = null;
      this.transitioning = false;
      if (this.disposed) return;
      this.currentIdx += 1;
      if (this.currentIdx >= this.questions.length) {
        void this.finishRound().catch((err) => {
          console.error('[PlaybookQuiz] finishRound error:', err);
          if (!this.disposed) this.renderModeSelect();
        });
      } else {
        this.renderQuestion();
      }
    }, 180);
  }

  private async finishRound(): Promise<void> {
    const total = Math.max(1, this.records.length);
    const correctCount = this.records.filter((r) => r.correct).length;
    const accuracy = Math.round((correctCount / total) * 100);
    const score = correctCount * 100;
    const boardId: LeaderboardId = this.mode === 'offense' ? 'quiz_offense' : 'quiz_defense';
    const playerName = this.opts.getPlayerName?.() || '你 (YOU)';

    let rewardResult: QuizRewardGrantResult;
    try {
      rewardResult = rewardService.evaluateQuizRewards(this.mode, accuracy, score);
    } catch {
      rewardResult = {
        mode: this.mode,
        accuracy,
        score,
        newlyGranted: [],
        alreadyClaimed: [],
        progress: { claimed80: false, claimed90: false, bestAccuracy: accuracy, bestScore: score },
      };
    }

    let lbResult: SubmitScoreResult;
    try {
      lbResult = await leaderboardService.submitScore(
        boardId,
        score,
        playerName,
        `${accuracy}% (${correctCount}/${total})`,
      );
    } catch {
      lbResult = { rank: 1, isNewBest: true, bestScore: score, previousRank: null, topScores: [] };
    }

    if (this.disposed) return;
    this.renderSettlement(correctCount, total, accuracy, score, boardId, rewardResult, lbResult);
  }

  private renderSettlement(
    correctCount: number,
    total: number,
    accuracy: number,
    score: number,
    boardId: LeaderboardId,
    rewardResult: QuizRewardGrantResult,
    lbResult: SubmitScoreResult,
  ): void {
    const modeLabel = this.mode === 'offense' ? '进攻专场' : '防守专场';
    const wrongRecords = this.records.filter((r) => !r.correct);
    const tierInfo = QUIZ_REWARDS[this.mode];

    let rankDeltaHtml = '';
    if (lbResult.previousRank !== null && lbResult.rank < lbResult.previousRank) {
      rankDeltaHtml = `<span class="mg-rank-up">↑ 上升 ${lbResult.previousRank - lbResult.rank} 名</span>`;
    } else if (lbResult.isNewBest) {
      rankDeltaHtml = `<span class="mg-rank-up">★ 新纪录 PB</span>`;
    }

    const newlyUnlockedHtml = rewardResult.newlyGranted.length
      ? `
        <div class="mg-reward-grant-box">
          <div class="mg-reward-grant-title">🎉 本轮新解锁奖励（已自动存入存档）</div>
          <div class="mg-reward-grant-list">
            ${rewardResult.newlyGranted
              .map(
                (item) => `
                <div class="mg-reward-chip" style="border-color:${item.accent}">
                  <span class="mg-reward-icon">${item.icon}</span>
                  <div>
                    <strong>${escapeHtml(item.title)}</strong>
                    <small>${escapeHtml(item.subtitle)}</small>
                  </div>
                </div>`,
              )
              .join('')}
          </div>
        </div>`
      : '';

    const reviewSectionHtml =
      wrongRecords.length === 0
        ? `
          <section class="mg-perfect-master-card">
            <div class="mg-perfect-badge">🏆 PERFECT 10/10</div>
            <h3>零失误！满贯战术大师</h3>
            <p>本轮 ${total} 道 ${modeLabel} 题目全部答对，你对 IFAF 规则与场上空间阅读已达到四分卫指挥官水准！</p>
          </section>`
        : `
          <section class="mg-wrong-review-section">
            <div class="mg-wrong-review-head">
              <h3>📋 错题正确答案公布区（共 ${wrongRecords.length} 题）</h3>
              <span>逐题核对战术路线与教练解析，下次必拿满贯</span>
            </div>
            <div class="mg-wrong-list">
              ${wrongRecords
                .map((rec, idx) => {
                  const q = rec.question;
                  const userText = `${OPTION_LETTERS[rec.chosenIndex]}. ${q.options[rec.chosenIndex]}`;
                  const rightText = `${OPTION_LETTERS[q.correctIndex]}. ${q.options[q.correctIndex]}`;
                  return `
                    <article class="mg-wrong-card">
                      <div class="mg-wrong-card-head">
                        <span class="mg-wrong-num">错题 #${idx + 1} · ${q.id}</span>
                        <span class="mg-wrong-cat">${CATEGORY_LABELS[q.category]}</span>
                      </div>
                      <div class="mg-wrong-grid">
                        <div class="mg-wrong-svg">${renderQuizDiagramSvg(q)}</div>
                        <div class="mg-wrong-detail">
                          <h4>${escapeHtml(q.question)}</h4>
                          <div class="mg-ans-row mg-ans-wrong">
                            <span class="mg-ans-label">你的选择</span>
                            <span>${escapeHtml(userText)}</span>
                          </div>
                          <div class="mg-ans-row mg-ans-right">
                            <span class="mg-ans-label">正确答案</span>
                            <span>${escapeHtml(rightText)}</span>
                          </div>
                          <div class="mg-coach-box">
                            <strong>🎓 教练解析：</strong>${escapeHtml(q.coachNote)}
                          </div>
                        </div>
                      </div>
                    </article>`;
                })
                .join('')}
            </div>
          </section>`;

    this.root.innerHTML = `
      <header class="mg-topbar">
        <button type="button" class="mg-btn mg-btn-ghost" data-act="modes">← 切换专场</button>
        <div class="mg-topbar-title">
          <span class="mg-kicker">SETTLEMENT · 已自动计入排行榜</span>
          <h2>${modeLabel} · 交卷复盘</h2>
        </div>
        <button type="button" class="mg-btn mg-btn-navy" data-act="lb">🏆 查看完整榜单</button>
      </header>

      <div class="mg-quiz-result-body">
        <section class="mg-result-hero">
          <div class="mg-result-stats">
            <div class="mg-stat-box">
              <span>本轮正确率</span>
              <strong class="${accuracy >= 80 ? 'accent-ok' : ''}">${accuracy}%</strong>
              <small>${correctCount} / ${total} 题</small>
            </div>
            <div class="mg-stat-box">
              <span>综合得分</span>
              <strong>${score}</strong>
              <small>历史最高 ${rewardResult.progress.bestScore}</small>
            </div>
            <div class="mg-stat-box">
              <span>当前榜单排名</span>
              <strong>第 ${lbResult.rank} 名</strong>
              <small>${rankDeltaHtml || '已自动上榜'}</small>
            </div>
          </div>

          ${newlyUnlockedHtml}

          <div class="mg-tier-status-strip">
            <div class="mg-tier-row ${rewardResult.progress.claimed80 ? 'claimed' : ''}">
              <span>A 档 (≥80%) · ${tierInfo.tier80.icon} ${tierInfo.tier80.title}</span>
              ${rewardResult.progress.claimed80 ? '<em class="mg-stamp">已领取</em>' : '<em class="mg-tier-pending">未达标</em>'}
            </div>
            <div class="mg-tier-row ${rewardResult.progress.claimed90 ? 'claimed' : ''}">
              <span>S 档 (≥90%) · ${tierInfo.tier90.icon} ${tierInfo.tier90.title}</span>
              ${rewardResult.progress.claimed90 ? '<em class="mg-stamp">已领取</em>' : '<em class="mg-tier-pending">未达标</em>'}
            </div>
          </div>

          <div class="mg-result-actions">
            <button type="button" class="mg-btn mg-btn-orange" data-act="retry">再来一轮（重抽 ${QUESTIONS_PER_ROUND} 题）</button>
            <button type="button" class="mg-btn mg-btn-navy" data-act="switch">切换${this.mode === 'offense' ? '防守' : '进攻'}专场</button>
            <button type="button" class="mg-btn mg-btn-ghost" data-act="hub">返回训练营</button>
          </div>
        </section>

        ${reviewSectionHtml}
      </div>
    `;

    this.root.querySelector('[data-act="modes"]')?.addEventListener('click', () => this.renderModeSelect());
    this.root.querySelector('[data-act="lb"]')?.addEventListener('click', () => this.opts.onOpenLeaderboard(boardId));
    this.root.querySelector('[data-act="retry"]')?.addEventListener('click', () => this.startRound(this.mode));
    this.root.querySelector('[data-act="switch"]')?.addEventListener('click', () => {
      this.startRound(this.mode === 'offense' ? 'defense' : 'offense');
    });
    this.root.querySelector('[data-act="hub"]')?.addEventListener('click', () => this.opts.onBack());
  }

  dispose(): void {
    this.disposed = true;
    this.clearAdvanceTimeout();
    this.root.remove();
  }
}
