/** First-time onboarding dialogue using 5 black-jersey FF-HUDDLE player portraits. */
export interface OnboardingStep {
  speaker: string;
  role: string;
  title: string;
  body: string;
  portrait: string;
}

const STORAGE_KEY = 'ff_huddle_tutorial_done_v1';

const isTouchDevice = () =>
  typeof window !== 'undefined' &&
  (window.matchMedia?.('(pointer: coarse)').matches || (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0));

const MOBILE_STEPS: readonly OnboardingStep[] = [
 {speaker:'李燕',role:'移动与开球',title:'左杆移动，右杆点按开球',body:'推动左摇杆移动；点按右摇杆开球。准备好即可跳过全部，直接开始。',portrait:'/assets/tutorial/guide_1.png'},
 {speaker:'郭铁军',role:'传球与防守',title:'点头顶传球，贴身自动拔旗',body:'持球时点击队友头顶标识传球；防守贴近持球人会自动拔旗。绿点外环收拢时点按可争球。',portrait:'/assets/tutorial/guide_2.png'},
];

const PC_STEPS: readonly OnboardingStep[] = [
 {speaker:'李燕',role:'移动与开球',title:'方向键移动，空格开球',body:'默认用方向键移动，按 1 闪避、按住 2 冲刺、按 3 打开战术簿、按 4 换镜头。按键可在设置里更改。',portrait:'/assets/tutorial/guide_1.png'},
 {speaker:'郭铁军',role:'传球与防守',title:'Q/W/E/R 传球或切防守人',body:'默认轻按 Q/W/E/R 吊高球，按住至少 0.25 秒传平快球。防守时用这四键切人，F 切冲传手，空格点绿点抄截，贴身自动拔旗。',portrait:'/assets/tutorial/guide_2.png'},
];

const getSteps = (): readonly OnboardingStep[] => (isTouchDevice() ? MOBILE_STEPS : PC_STEPS);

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
    const steps = getSteps();
    this.index = Math.max(0, Math.min(steps.length - 1, startIndex));
    this.visible = true;
    this.root.hidden = false;
    this.render();
  }

  private render(): void {
    const steps = getSteps();
    const step = steps[this.index];
    this.portraitEl.src = step.portrait;
    this.portraitEl.alt = `${step.speaker} · FF-HUDDLE 引导立绘`;
    this.portraitEl.classList.remove('pop');
    void this.portraitEl.offsetWidth;
    this.portraitEl.classList.add('pop');
    this.speakerEl.textContent = step.speaker;
    this.roleEl.textContent = step.role;
    this.counterEl.textContent = `${this.index + 1} / ${steps.length}`;
    this.titleEl.textContent = step.title;
    this.bodyEl.textContent = step.body;
    const isLast = this.index >= steps.length - 1;
    this.nextBtn.textContent = isLast ? '开始比赛 ✓' : '下一步 →';
    this.skipStepBtn.hidden = isLast;
  }

  private advance(): void {
    const steps = getSteps();
    if (this.index + 1 < steps.length) {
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
