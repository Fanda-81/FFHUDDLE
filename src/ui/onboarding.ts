/** First-time onboarding dialogue using 5 black-jersey FF-HUDDLE player portraits. */
export interface OnboardingStep {
  speaker: string;
  role: string;
  title: string;
  body: string;
  portrait: string;
}

const STORAGE_KEY = 'ff_huddle_tutorial_done_v1';

const STEPS: readonly OnboardingStep[] = [
  {
    speaker: '李燕',
    role: '接球手 · WR',
    title: '开球与奔跑 · 随时打断切跑',
    body: '点按右侧摇杆即可开球！推动左侧摇杆（或 WASD / 方向键）控制跑位；无论球员正在做什么动作，只要再次推动左摇杆，就会立刻切回全速奔跑。',
    portrait: '/assets/tutorial/guide_1.png',
  },
  {
    speaker: '郭铁军',
    role: '四分卫 · QB',
    title: '头顶点传 · 吊高球与平快子弹球',
    body: '开球后点击队友头顶的彩色圆标即可传球：轻点＝吊高弧线球，长按蓄力＝高速平快子弹球。圆标外圈亮起绿色光环时，代表队友已跑出大空位！',
    portrait: '/assets/tutorial/guide_2.png',
  },
  {
    speaker: '林雪儿',
    role: '跑锋 · RB',
    title: '全员 3★ 满星花式过人',
    body: '场上所有球员均为 3★ 满星，可施展全部花式！持球时滑动右摇杆：左右滑＝转髋、同向双滑＝侧跳、左右连滑＝锐切变向、下滑＝急停、下滑按住＝鸭子步躲旗。',
    portrait: '/assets/tutorial/guide_3.png',
  },
  {
    speaker: '张铭扬',
    role: '线卫 · LB',
    title: '一侧拔旗即死球 · 队友自动协防',
    body: '防守时点击任意己方防守球员可随时切人，朝持球人方向滑动右摇杆即可精准拔旗——拔掉任意一侧腰旗立刻死球！未控制的队友也会自动杀四冲传与协防拔旗。',
    portrait: '/assets/tutorial/guide_4.png',
  },
  {
    speaker: '王心依',
    role: '队长 · CAPTAIN',
    title: '战术簿、10 位置更衣室与球场设置',
    body: '开球前点上方「战术簿」挑选进攻/防守战术；右侧可进入「更衣室」独立定制 10 位攻防球员形象、贴图球衣与多色防撞头套，或在「⚙ 设置」中切换夜晚彩灯与背景音乐。',
    portrait: '/assets/tutorial/guide_5.png',
  },
];

export class OnboardingOverlay {
  private root: HTMLElement;
  private portraitEl: HTMLImageElement;
  private speakerEl: HTMLElement;
  private roleEl: HTMLElement;
  private counterEl: HTMLElement;
  private titleEl: HTMLElement;
  private bodyEl: HTMLElement;
  private nextBtn: HTMLButtonElement;
  private skipStepBtn: HTMLButtonElement;
  private index = 0;
  private visible = false;
  private abort = new AbortController();

  onComplete: () => void = () => {};

  constructor(parent: HTMLElement) {
    this.root = document.createElement('section');
    this.root.className = 'onboarding-overlay';
    this.root.hidden = true;
    this.root.setAttribute('aria-label', '新手操作讲解');
    this.root.innerHTML = `
      <div class="onboarding-stage">
        <div class="onboarding-portrait-wrap">
          <img class="onboarding-portrait" id="ob-portrait" src="" alt="球员引导立绘">
        </div>
        <div class="onboarding-card" role="dialog" aria-modal="true">
          <div class="onboarding-head">
            <div class="onboarding-speaker-pill">
              <b id="ob-speaker"></b>
              <span id="ob-role"></span>
            </div>
            <span class="onboarding-counter" id="ob-counter">1 / 5</span>
          </div>
          <h3 class="onboarding-title" id="ob-title"></h3>
          <p class="onboarding-body" id="ob-body"></p>
          <div class="onboarding-actions">
            <button type="button" class="ob-btn ob-skip-all" id="ob-skip-all">跳过全部</button>
            <button type="button" class="ob-btn ob-skip-step" id="ob-skip-step">跳过此步</button>
            <button type="button" class="ob-btn ob-next" id="ob-next">下一步 →</button>
          </div>
        </div>
      </div>
    `;
    parent.appendChild(this.root);

    const get = <T extends HTMLElement>(id: string) => this.root.querySelector<T>('#' + id)!;
    this.portraitEl = get<HTMLImageElement>('ob-portrait');
    this.speakerEl = get('ob-speaker');
    this.roleEl = get('ob-role');
    this.counterEl = get('ob-counter');
    this.titleEl = get('ob-title');
    this.bodyEl = get('ob-body');
    this.nextBtn = get<HTMLButtonElement>('ob-next');
    this.skipStepBtn = get<HTMLButtonElement>('ob-skip-step');

    const signal = this.abort.signal;
    get('ob-skip-all').addEventListener('click', () => this.finish(), { signal });
    this.skipStepBtn.addEventListener('click', () => this.advance(), { signal });
    this.nextBtn.addEventListener('click', () => this.advance(), { signal });
  }

  static shouldShowOnFirstVisit(): boolean {
    try {
      return typeof localStorage !== 'undefined' && localStorage.getItem(STORAGE_KEY) !== '1';
    } catch {
      return false;
    }
  }

  static markDone(): void {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, '1');
    } catch {
      // Ignore storage errors
    }
  }

  get isOpen(): boolean {
    return this.visible;
  }

  open(startIndex = 0): void {
    this.index = Math.max(0, Math.min(STEPS.length - 1, startIndex));
    this.visible = true;
    this.root.hidden = false;
    this.render();
  }

  private render(): void {
    const step = STEPS[this.index];
    this.portraitEl.src = step.portrait;
    this.portraitEl.alt = `${step.speaker} · FF-HUDDLE 引导立绘`;
    this.portraitEl.classList.remove('pop');
    void this.portraitEl.offsetWidth;
    this.portraitEl.classList.add('pop');
    this.speakerEl.textContent = step.speaker;
    this.roleEl.textContent = step.role;
    this.counterEl.textContent = `${this.index + 1} / ${STEPS.length}`;
    this.titleEl.textContent = step.title;
    this.bodyEl.textContent = step.body;
    const isLast = this.index >= STEPS.length - 1;
    this.nextBtn.textContent = isLast ? '开始比赛 ✓' : '下一步 →';
    this.skipStepBtn.hidden = isLast;
  }

  private advance(): void {
    if (this.index + 1 < STEPS.length) {
      this.index++;
      this.render();
    } else {
      this.finish();
    }
  }

  private finish(): void {
    if (!this.visible) return;
    this.visible = false;
    this.root.hidden = true;
    OnboardingOverlay.markDone();
    this.onComplete();
  }

  dispose(): void {
    this.abort.abort();
    this.root.remove();
  }
}
