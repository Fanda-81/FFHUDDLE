import { DEFAULT_KEYS, keyLabel, type KeyBindings } from '../controllers/pc_controls';
/**
 * Dual-Platform Contextual Beginner Coach & Settings Store (src/tutorial/BeginnerCoach.tsx)
 *
 * Guarantees:
 * - Strict PC vs Mobile copy isolation (PC never mentions joystick/tap circles; Mobile never mentions keyboard letters).
 * - Renders translucent glass card beneath top-right utility icons (unobtrusive, compact on mobile landscape).
 * - Closing with `×` triggers a 3.0s bouncing arrow pointing at the top-right `?` reopen button.
 * - Persists `tipsEnabled`, `openReplayEnabled`, `slowMoEnabled`, `seenTopics`, and `autoOpenReplayConsumed` in localStorage.
 * - Automatically hides during Auto-Play, Live Studio (`embedded`), or Online 1v1.
 */

export const BEGINNER_SLOWMO_SCALE = 0.65;

export type CoachPlatform = 'pc' | 'mobile';

export type CoachTopicId =
  | 'offense_presnap'
  | 'offense_passing'
  | 'offense_yac'
  | 'defense_start'
  | 'first_sack'
  | 'first_pass_mistake';

export interface CoachTopicScript {
  readonly id: CoachTopicId;
  readonly title: string;
  readonly pcText: string;
  readonly mobileText: string;
}

/**
 * Strictly isolated PC vs Mobile contextual scripts (<= 2 short lines each).
 * PC copy uses ONLY the live keyboard bindings.
 * Mobile copy uses ONLY touch / joystick / badge gestures (zero keyboard letters).
 */
export const COACH_SCRIPTS: Readonly<Record<CoachTopicId, CoachTopicScript>> = {
  offense_presnap: {
    id: 'offense_presnap',
    title: '教练提示 · 开球与战术',
    pcText: '按 [空格] 开球，按 [3] 打开战术簿自由切换进攻路线。',
    mobileText: '轻点右下开球键发球，点上方「战术簿」可随时切换进攻路线。',
  },
  offense_passing: {
    id: 'offense_passing',
    title: '教练提示 · 传球读防',
    pcText: '用 [↑↓←→] 躲冲传；短按 [Q/W/E/R] 吊高球、长按平快子弹球。',
    mobileText: '左摇杆走位躲避冲传，轻点队友头顶圆标吊高球、长按传平快球。',
  },
  offense_yac: {
    id: 'offense_yac',
    title: '教练提示 · 寻空推进',
    pcText: '用 [↑↓←→] 往人少处冲刺，反方向急停或 [1] 花式甩开拔旗！',
    mobileText: '左摇杆往空旷处冲刺，反拉急停或滑动右摇杆做花式甩开拔旗！',
  },
  defense_start: {
    id: 'defense_start',
    title: '教练提示 · 防守与拔旗',
    pcText: '过线传球才自动换人；[Q/W/E/R] 切防，[F] 冲传手，[空格] 点绿点抄截，贴身自动拔旗。',
    mobileText: '点队友圆标手动换人，贴近持球人自动拔旗。绿点亮起时，等外环收拢再点。',
  },
  first_sack: {
    id: 'first_sack',
    title: '教练提示 · 躲避擒杀',
    pcText: '开球后立刻按 [↑↓←→] 可直接打断后退步，提前横向摆脱冲传手！',
    mobileText: '开球后立刻推动左摇杆可打断后退步，提前横向摆脱冲传手！',
  },
  first_pass_mistake: {
    id: 'first_pass_mistake',
    title: '教练提示 · 寻找空位',
    pcText: '刚才传球受到紧逼干扰！优先按 [Q/W/E/R] 传给绿色高亮空位队友。',
    mobileText: '刚才传球受到紧逼干扰！优先轻点绿色高亮空位队友圆标传球。',
  },
};

export function getCoachText(topic: CoachTopicId, platform: CoachPlatform, keys: KeyBindings = DEFAULT_KEYS): string {
  const s = COACH_SCRIPTS[topic];
  if (platform === 'mobile') return s.mobileText;
  const replacements: Record<string, string> = {
    '↑↓←→': [keys.up,keys.down,keys.left,keys.right].map(keyLabel).join(''),
    'Q/W/E/R': [keys.first,keys.second,keys.third,keys.fourth].map(keyLabel).join('/'),
    '空格': keyLabel(keys.action), '1': keyLabel(keys.evade), '3': keyLabel(keys.playbook), 'F': keyLabel(keys.rusher),
  };
  return s.pcText.replace(/\[([^\]]+)\]/g, (_, label: string) => '[' + (replacements[label] ?? label) + ']');
}

export interface BeginnerCoachSettings {
  tipsEnabled: boolean;
  openReplayEnabled: boolean;
  slowMoEnabled: boolean;
  seenTopics: CoachTopicId[];
  autoOpenReplayConsumed: boolean;
}

const STORAGE_KEY = 'ff-beginner-coach-v1';

export function defaultBeginnerSettings(): BeginnerCoachSettings {
  return {
    tipsEnabled: true,
    openReplayEnabled: true,
    slowMoEnabled: true,
    seenTopics: [],
    autoOpenReplayConsumed: false,
  };
}

export function loadBeginnerSettings(): BeginnerCoachSettings {
  const def = defaultBeginnerSettings();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return def;
    const parsed = JSON.parse(raw) as Partial<BeginnerCoachSettings>;
    return {
      tipsEnabled: typeof parsed.tipsEnabled === 'boolean' ? parsed.tipsEnabled : def.tipsEnabled,
      openReplayEnabled: typeof parsed.openReplayEnabled === 'boolean' ? parsed.openReplayEnabled : def.openReplayEnabled,
      slowMoEnabled: typeof parsed.slowMoEnabled === 'boolean' ? parsed.slowMoEnabled : def.slowMoEnabled,
      seenTopics: Array.isArray(parsed.seenTopics) ? (parsed.seenTopics as CoachTopicId[]) : [],
      autoOpenReplayConsumed: Boolean(parsed.autoOpenReplayConsumed),
    };
  } catch {
    return def;
  }
}

export function saveBeginnerSettings(settings: BeginnerCoachSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors in private / headless contexts
  }
}

export interface BeginnerCoachHost {
  container: HTMLElement;
  getHelpButton: () => HTMLElement | null;
  isPcMode: () => boolean;
  getControlKeys?: () => KeyBindings | undefined;
  onSettingsChange: (settings: BeginnerCoachSettings) => void;
  onRequestOpenReplay: () => void;
}

export class BeginnerCoachUI {
  private settings: BeginnerCoachSettings = loadBeginnerSettings();
  private readonly card: HTMLDivElement;
  private readonly titleEl: HTMLSpanElement;
  private readonly bodyEl: HTMLParagraphElement;
  private readonly replayBtn: HTMLButtonElement;
  private readonly optOutInput: HTMLInputElement;
  private readonly slowMoBtn: HTMLButtonElement;
  private readonly reopenHint: HTMLDivElement;
  private readonly slowMoHudPill: HTMLButtonElement;
  private readonly abort = new AbortController();

  private currentTopic: CoachTopicId = 'offense_presnap';
  private cardOpen = false;
  private suppressed = false; // Auto-Play / Live Studio / Online 1v1
  private hasReplayAvailable = false;
  private reopenTimer?: number;

  constructor(private readonly host: BeginnerCoachHost) {
    const card = document.createElement('div');
    card.className = 'coach-card';
    card.id = 'beginner-coach-card';
    card.hidden = true;
    card.setAttribute('role', 'region');
    card.setAttribute('aria-label', '新手教练情境提示');
    card.innerHTML = `
      <div class="coach-bar-inner">
        <span class="coach-title"><i class="coach-title-dot" aria-hidden="true"></i><span id="coach-title-text">教练</span></span>
        <p class="coach-body" id="coach-body-text"></p>
        <div class="coach-bar-actions">
          <button type="button" class="coach-replay-btn" id="coach-replay-btn" hidden>▶ 复盘</button>
          <button type="button" class="coach-slowmo-pill" id="coach-slowmo-btn" aria-pressed="true">0.65x</button>
          <label class="coach-optout"><input type="checkbox" id="coach-optout-chk" />不再</label>
          <button type="button" class="coach-close" id="coach-close-btn" aria-label="关闭提示" title="关闭提示">×</button>
        </div>
      </div>
    `;

    const reopenHint = document.createElement('div');
    reopenHint.className = 'coach-reopen-hint';
    reopenHint.id = 'coach-reopen-hint';
    reopenHint.hidden = true;
    reopenHint.innerHTML = `<span>点这里可随时重新开启提示</span><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 5l7 7-7 7"/></svg>`;

    const slowMoHudPill = document.createElement('button');
    slowMoHudPill.type = 'button';
    slowMoHudPill.className = 'slowmo-hud-pill';
    slowMoHudPill.id = 'slowmo-hud-pill';
    slowMoHudPill.title = '点击关闭新手慢速模式，恢复 1.0x 原速';
    slowMoHudPill.textContent = '⏱ 慢速辅助 0.65x ×';
    slowMoHudPill.hidden = true;

    host.container.append(card, reopenHint, slowMoHudPill);
    this.card = card;
    this.titleEl = card.querySelector<HTMLSpanElement>('#coach-title-text')!;
    this.bodyEl = card.querySelector<HTMLParagraphElement>('#coach-body-text')!;
    this.replayBtn = card.querySelector<HTMLButtonElement>('#coach-replay-btn')!;
    this.optOutInput = card.querySelector<HTMLInputElement>('#coach-optout-chk')!;
    this.slowMoBtn = card.querySelector<HTMLButtonElement>('#coach-slowmo-btn')!;
    this.reopenHint = reopenHint;
    this.slowMoHudPill = slowMoHudPill;

    const signal = this.abort.signal;
    card.querySelector('#coach-close-btn')!.addEventListener(
      'click',
      () => {
        this.dismissWithReopenArrow();
      },
      { signal },
    );
    this.optOutInput.addEventListener(
      'change',
      () => {
        const disabled = this.optOutInput.checked;
        this.updateSettings({ tipsEnabled: !disabled });
        if (disabled) {
          this.dismissWithReopenArrow();
        }
      },
      { signal },
    );
    this.slowMoBtn.addEventListener(
      'click',
      () => {
        this.updateSettings({ slowMoEnabled: !this.settings.slowMoEnabled });
      },
      { signal },
    );
    this.slowMoHudPill.addEventListener(
      'click',
      () => {
        this.updateSettings({ slowMoEnabled: false });
      },
      { signal },
    );
    this.replayBtn.addEventListener(
      'click',
      () => {
        this.host.onRequestOpenReplay();
      },
      { signal },
    );

    this.syncVisuals();
  }

  get currentSettings(): Readonly<BeginnerCoachSettings> {
    return this.settings;
  }

  /** Effective gameplay simulation speed multiplier (0.65 when slow-mo active & NOT suppressed; 1.0 otherwise). */
  get effectiveGameplayTimeScale(): number {
    return this.settings.slowMoEnabled && !this.suppressed ? 0.65 : 1.0;
  }

  /** Automatically hides coach UI & forces 1.0x speed during Auto-Play, Live Studio, or Online 1v1. */
  setSuppressed(suppressed: boolean): void {
    if (this.suppressed === suppressed) return;
    this.suppressed = suppressed;
    if (suppressed) {
      this.hideReopenArrow();
    }
    this.syncVisuals();
  }

  /** Updates platform mode live if user switches between mouse/keyboard and touch. */
  refreshPlatformCopy(): void {
    if (!this.cardOpen) return;
    this.renderCurrentTopic();
  }

  setHasReplayAvailable(available: boolean): void {
    this.hasReplayAvailable = available;
    this.replayBtn.hidden = !(available && this.settings.openReplayEnabled);
  }

  /** Updates persisted settings from either the coach card or Settings panel. */
  updateSettings(patch: Partial<BeginnerCoachSettings>): void {
    this.settings = { ...this.settings, ...patch };
    saveBeginnerSettings(this.settings);
    if (!this.settings.tipsEnabled) {
      this.cardOpen = false;
    }
    this.syncVisuals();
    this.host.onSettingsChange(this.settings);
  }

  /** Resets all milestone flags and re-enables beginner tips cleanly. */
  resetTutorialProgress(): void {
    this.updateSettings({
      tipsEnabled: true,
      seenTopics: [],
      autoOpenReplayConsumed: false,
    });
    this.cardOpen = true;
    this.currentTopic = 'offense_presnap';
    this.renderCurrentTopic();
    this.syncVisuals();
  }

  /**
   * Fires a contextual milestone ONCE (in natural encounter order).
   * Returns true if newly triggered and displayed.
   */
  triggerTopicOnce(topic: CoachTopicId, forceShowIfEnabled = false): boolean {
    if (this.suppressed || !this.settings.tipsEnabled) return false;
    const alreadySeen = this.settings.seenTopics.includes(topic);
    if (alreadySeen && !forceShowIfEnabled) return false;
    if (!alreadySeen) {
      this.settings = {
        ...this.settings,
        seenTopics: [...this.settings.seenTopics, topic],
      };
      saveBeginnerSettings(this.settings);
    }
    this.currentTopic = topic;
    this.cardOpen = true;
    this.hideReopenArrow();
    this.renderCurrentTopic();
    this.syncVisuals();
    return true;
  }

  /** Consumes the one-time auto-play permission for Open-Receiver Tactical Replay. */
  consumeAutoOpenReplay(): boolean {
    if (this.suppressed || !this.settings.openReplayEnabled || this.settings.autoOpenReplayConsumed) {
      return false;
    }
    this.settings = { ...this.settings, autoOpenReplayConsumed: true };
    saveBeginnerSettings(this.settings);
    return true;
  }

  /** Toolbar `?` button toggle: re-opens (and re-enables if opted out) or closes the coach card. */
  toggleFromToolbar(): void {
    if (this.suppressed) return;
    if (this.cardOpen) {
      this.cardOpen = false;
      this.syncVisuals();
      return;
    }
    if (!this.settings.tipsEnabled) {
      this.updateSettings({ tipsEnabled: true });
    }
    this.cardOpen = true;
    this.hideReopenArrow();
    this.renderCurrentTopic();
    this.syncVisuals();
  }

  private dismissWithReopenArrow(): void {
    this.cardOpen = false;
    this.syncVisuals();
    this.showReopenArrow();
  }

  private showReopenArrow(): void {
    if (this.suppressed) return;
    const btn = this.host.getHelpButton();
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.reopenHint.hidden = false;
    const hintTop = Math.max(8, rect.top + rect.height * 0.5 - 16);
    const hintRight = Math.max(8, window.innerWidth - rect.left + 10);
    this.reopenHint.style.top = `${Math.round(hintTop)}px`;
    this.reopenHint.style.right = `${Math.round(hintRight)}px`;
    if (this.reopenTimer !== undefined) clearTimeout(this.reopenTimer);
    this.reopenTimer = window.setTimeout(() => {
      this.hideReopenArrow();
    }, 3000);
  }

  private hideReopenArrow(): void {
    if (this.reopenTimer !== undefined) {
      clearTimeout(this.reopenTimer);
      this.reopenTimer = undefined;
    }
    this.reopenHint.hidden = true;
  }

  refreshControlText(): void { if (!this.card.hidden) this.renderCurrentTopic(); }

  private renderCurrentTopic(): void {
    const platform: CoachPlatform = this.host.isPcMode() ? 'pc' : 'mobile';
    const script = COACH_SCRIPTS[this.currentTopic];
    this.titleEl.textContent = script.title;
    this.bodyEl.textContent = getCoachText(this.currentTopic, platform, this.host.getControlKeys?.());
    this.card.dataset.platform = platform;
    this.card.dataset.topic = this.currentTopic;
  }

  private syncVisuals(): void {
    const showCard = this.cardOpen && !this.suppressed && this.settings.tipsEnabled;
    this.card.hidden = !showCard;
    if (showCard) this.renderCurrentTopic();
    this.optOutInput.checked = !this.settings.tipsEnabled;
    this.slowMoBtn.setAttribute('aria-pressed', String(this.settings.slowMoEnabled));
    this.slowMoBtn.textContent = this.settings.slowMoEnabled ? '慢动作 0.65x · 开' : '慢动作 0.65x · 关';
    this.replayBtn.hidden = !(this.hasReplayAvailable && this.settings.openReplayEnabled);
    this.slowMoHudPill.hidden = !(this.settings.slowMoEnabled && !this.suppressed);
  }

  dispose(): void {
    this.hideReopenArrow();
    this.abort.abort();
    this.card.remove();
    this.reopenHint.remove();
    this.slowMoHudPill.remove();
  }
}
