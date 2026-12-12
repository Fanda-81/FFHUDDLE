import {
  TRAILER_ACT_META,
  type TrailerAct,
  type TrailerFootageMode,
  type TrailerFormat,
} from './trailer/TrailerDirector';

export type DockTab = 'live' | 'trailer';

export interface OwnerTrailerActions {
  onEnterTab(): void;
  onLeaveTab(): void;
  setFormat(format: TrailerFormat): void;
  setFootageMode(mode: TrailerFootageMode): void;
  setUltraQuality(ultra: boolean): void;
  setShowCursorDemo(show: boolean): void;
  setCustomFooter(text: string): void;
  getCustomFooter(): string;
  playFull(recordWebM: boolean): void;
  playObsContinuous(): void;
  playAct(act: TrailerAct): void;
  stop(): void;
}

export interface OwnerActions {
  initialTab?: DockTab;
  initialFormat?: TrailerFormat;
  /** Panel starts completely hidden by default (`false`) unless explicitly opened (e.g. `?mode=trailer`). */
  initialOpen?: boolean;
  toggle(): boolean;
  playbook(): void;
  outfit(): void;
  defense(): void;
  demoAllNewFeatures(): void;
  demoPlayDrawer(): void;
  demoDoublePass(): void;
  demoNoRunZone(): void;
  demoZoneRoam(): void;
  demoControls(): void;
  speed(): number;
  frame(): string;
  banner(visible: boolean): void;
  tips(visible: boolean): void;
  trailer: OwnerTrailerActions;
}

export function ownerControlDock(actions: OwnerActions) {
  const root = document.createElement('aside');
  root.className = 'studio-dock';
  root.dataset.ownerDock = '';
  root.setAttribute('aria-label', '场边控制面板');
  // Task 1: Default completely hidden (`isDockOpen = false`) with ZERO floating toggle button left on screen!
  let isDockOpen = Boolean(actions.initialOpen);
  root.hidden = !isDockOpen;

  // Header row with desensitized title + prominent "隐藏面板 (H)" button
  const header = document.createElement('div');
  header.className = 'studio-dock-header';
  const title = document.createElement('h2');
  title.textContent = '场边控制面板';
  const hideTopBtn = document.createElement('button');
  hideTopBtn.type = 'button';
  hideTopBtn.id = 'dock-hide-btn';
  hideTopBtn.className = 'studio-dock-hide-btn';
  hideTopBtn.textContent = '隐藏面板 (H)';
  hideTopBtn.onclick = () => setOpen(false);
  header.append(title, hideTopBtn);
  root.append(header);

  // Top 2-tab switcher (desensitized neutral sports labels)
  const tabs = document.createElement('div');
  tabs.className = 'studio-dock-tabs';
  const liveTabBtn = document.createElement('button');
  liveTabBtn.type = 'button';
  liveTabBtn.className = 'studio-dock-tab';
  liveTabBtn.textContent = '🏈 巡回模式';
  const trailerTabBtn = document.createElement('button');
  trailerTabBtn.type = 'button';
  trailerTabBtn.className = 'studio-dock-tab';
  trailerTabBtn.textContent = '🎬 画面录制';
  tabs.append(liveTabBtn, trailerTabBtn);
  root.append(tabs);

  // === Tab 1: Patrol / Tour Controls ===
  const livePanel = document.createElement('div');
  livePanel.className = 'studio-dock-panel';
  const makeBtn = (parent: HTMLElement, label: string, act: (button: HTMLButtonElement) => void, cls?: string) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.textContent = label;
    if (cls) el.className = cls;
    el.onclick = () => act(el);
    parent.append(el);
    return el;
  };
  const power = makeBtn(livePanel, '▶ 开启巡回模式', (el) => setRunning(actions.toggle(), el));

  // Neutral quick-scene triggers
  const newSec = document.createElement('div');
  newSec.className = 'studio-dock-section';
  newSec.textContent = '快捷场景切换';
  livePanel.append(newSec);

  const tourBtn = makeBtn(
    livePanel,
    '✨ 完整巡回体验',
    () => actions.demoAllNewFeatures(),
    'studio-dock-primary',
  );
  tourBtn.id = 'live-demo-all-new-btn';
  const drawerBtn = makeBtn(livePanel, '✏ 手绘路线板', () => actions.demoPlayDrawer());
  drawerBtn.id = 'live-demo-drawer-btn';
  const dpBtn = makeBtn(livePanel, '⚡ 双传战术演练', () => actions.demoDoublePass());
  dpBtn.id = 'live-demo-doublepass-btn';
  const nrBtn = makeBtn(livePanel, '🔒 红区规则演练', () => actions.demoNoRunZone());
  nrBtn.id = 'live-demo-norun-btn';
  const zrBtn = makeBtn(livePanel, '🎯 9区跑位演练', () => actions.demoZoneRoam());
  zrBtn.id = 'live-demo-zoneroam-btn';
  const ctrlBtn = makeBtn(livePanel, '⌨ 按键设置面板', () => actions.demoControls());
  ctrlBtn.id = 'live-demo-controls-btn';

  const classicSec = document.createElement('div');
  classicSec.className = 'studio-dock-section';
  classicSec.textContent = '节奏与画幅设置';
  livePanel.append(classicSec);

  makeBtn(livePanel, '📋 战术簿选择', () => actions.playbook());
  makeBtn(livePanel, '👕 更衣室穿搭', () => actions.outfit());
  makeBtn(livePanel, '🛡 防守视点', () => actions.defense());
  makeBtn(livePanel, '🐢 0.75x 节奏', (el) => {
    el.textContent = actions.speed() === 0.75 ? '⚡ 1.0x 正常节奏' : '🐢 0.75x 节奏';
  });
  const liveFrameBtn = makeBtn(
    livePanel,
    actions.initialFormat === 'portrait' ? '📐 切 16:9 横屏画框' : '📐 切 9:16 竖屏画框',
    (el) => {
      const next = actions.frame();
      el.textContent = next === 'portrait' ? '📐 切 16:9 横屏画框' : '📐 切 9:16 竖屏画框';
    },
  );
  // Both subtle status bar & pointer tips default OFF for 100% clean player screen
  for (const [text, act] of [
    ['底部状态栏', actions.banner],
    ['指针气泡', actions.tips],
  ] as const) {
    const label = document.createElement('label');
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = false;
    check.onchange = () => act(check.checked);
    label.append(check, text);
    livePanel.append(label);
  }

  // === Tab 2: Trailer Studio Controls ===
  const trailerPanel = document.createElement('div');
  trailerPanel.className = 'studio-dock-panel';

  const statusBox = document.createElement('div');
  statusBox.className = 'studio-dock-status';
  statusBox.id = 'trailer-dock-status';
  statusBox.textContent = '画面录制模式就绪';
  trailerPanel.append(statusBox);

  let currentFormat: TrailerFormat = actions.initialFormat ?? 'landscape';
  const formatBtn = makeBtn(
    trailerPanel,
    currentFormat === 'portrait' ? '📐 9:16 竖屏画幅 (切 16:9)' : '📐 16:9 横屏画幅 (切 9:16)',
    (el) => {
      currentFormat = currentFormat === 'landscape' ? 'portrait' : 'landscape';
      actions.trailer.setFormat(currentFormat);
      el.textContent =
        currentFormat === 'portrait' ? '📐 9:16 竖屏画幅 (切 16:9)' : '📐 16:9 横屏画幅 (切 9:16)';
      liveFrameBtn.textContent = currentFormat === 'portrait' ? '📐 切 16:9 横屏画框' : '📐 切 9:16 竖屏画框';
    },
  );
  formatBtn.id = 'trailer-format-btn';

  let footageMode: TrailerFootageMode = 'clean';
  const modeBtn = makeBtn(trailerPanel, '🎞 纯净画面模式 (切带字模式)', (el) => {
    footageMode = footageMode === 'clean' ? 'captioned' : 'clean';
    actions.trailer.setFootageMode(footageMode);
    el.textContent = footageMode === 'clean' ? '🎞 纯净画面模式 (切带字模式)' : '✨ 带字模式 (切纯净画面)';
  });
  modeBtn.id = 'trailer-footage-btn';

  const addCheck = (text: string, initial: boolean, id: string, onChange: (checked: boolean) => void) => {
    const label = document.createElement('label');
    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.id = id;
    chk.checked = initial;
    chk.onchange = () => onChange(chk.checked);
    label.append(chk, text);
    trailerPanel.append(label);
  };
  addCheck('极清画质 (DPR 2 + 高精光影)', true, 'trailer-ultra-chk', (v) =>
    actions.trailer.setUltraQuality(v),
  );
  addCheck('显示操作光标', false, 'trailer-cursor-chk', (v) =>
    actions.trailer.setShowCursorDemo(v),
  );

  const obsBtn = makeBtn(
    trailerPanel,
    '🎥 60fps 全屏纯净播放',
    () => actions.trailer.playObsContinuous(),
    'studio-dock-primary',
  );
  obsBtn.id = 'trailer-obs-play-btn';

  const playBtn = makeBtn(trailerPanel, '▶ 3 秒倒计时播放 (35s)', () => actions.trailer.playFull(false));
  playBtn.id = 'trailer-play-full-btn';

  const recBtn = makeBtn(
    trailerPanel,
    '⏺ 网页导出 60fps WebM',
    () => actions.trailer.playFull(true),
    'studio-dock-rec',
  );
  recBtn.id = 'trailer-record-webm-btn';

  const stopBtn = makeBtn(trailerPanel, '⏹ 停止 / 恢复', () => actions.trailer.stop());
  stopBtn.id = 'trailer-stop-btn';

  const actSec = document.createElement('div');
  actSec.className = 'studio-dock-section';
  actSec.textContent = '分幕快捷入口';
  trailerPanel.append(actSec);

  const actList = document.createElement('div');
  actList.className = 'studio-dock-acts';
  for (const meta of TRAILER_ACT_META) {
    const b = makeBtn(actList, `${meta.label} (${meta.span})`, () => actions.trailer.playAct(meta.act));
    b.dataset.trailerAct = String(meta.act);
  }
  trailerPanel.append(actList);

  const footerLabel = document.createElement('div');
  footerLabel.className = 'studio-dock-section';
  footerLabel.textContent = '结尾自定义文案';
  const footerInput = document.createElement('input');
  footerInput.type = 'text';
  footerInput.id = 'trailer-footer-input';
  footerInput.placeholder = '输入结尾文字…';
  footerInput.value = actions.trailer.getCustomFooter();
  footerInput.addEventListener('input', () => actions.trailer.setCustomFooter(footerInput.value));
  trailerPanel.append(footerLabel, footerInput);

  root.append(livePanel, trailerPanel);

  // Subtle hotkey reminder at bottom of dock
  const hintFoot = document.createElement('div');
  hintFoot.className = 'studio-dock-hint';
  hintFoot.textContent = '按 H / F9 或双击左上角 Logo 呼出/隐藏';
  root.append(hintFoot);

  let activeTab: DockTab = actions.initialTab ?? 'live';
  const applyTab = (tab: DockTab, notify = true) => {
    activeTab = tab;
    liveTabBtn.classList.toggle('active', tab === 'live');
    trailerTabBtn.classList.toggle('active', tab === 'trailer');
    livePanel.hidden = tab !== 'live';
    trailerPanel.hidden = tab !== 'trailer';
    if (notify) {
      if (tab === 'trailer') actions.trailer.onEnterTab();
      else actions.trailer.onLeaveTab();
    }
  };
  liveTabBtn.onclick = () => applyTab('live');
  trailerTabBtn.onclick = () => applyTab('trailer');
  applyTab(activeTab, false);

  function setOpen(open: boolean) {
    isDockOpen = open;
    root.hidden = !open;
  }

  const key = (event: KeyboardEvent) => {
    const tag = (event.target as HTMLElement | null)?.tagName;
    const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    if (event.code === 'F9' || (event.code === 'KeyH' && !isTyping && !event.ctrlKey && !event.altKey && !event.metaKey)) {
      event.preventDefault();
      if (!event.repeat) setOpen(!isDockOpen);
    }
  };
  window.addEventListener('keydown', key, { capture: true });
  document.body.append(root);

  function setRunning(on: boolean, el = power) {
    el.textContent = on ? '⏸ 暂停巡回模式' : '▶ 开启巡回模式';
  }

  function setTrailerStatus(msg: string, _playing: boolean, recording: boolean) {
    statusBox.textContent = msg;
    recBtn.classList.toggle('recording', recording);
    recBtn.textContent = recording ? '⏺ 正在导出 60fps WebM…' : '⏺ 网页导出 60fps WebM';
  }

  return {
    setRunning,
    setTrailerStatus,
    selectTab: (tab: DockTab) => applyTab(tab, true),
    isOpen: () => isDockOpen,
    toggle: () => setOpen(!isDockOpen),
    hide: () => setOpen(false),
    show: () => setOpen(true),
    dispose() {
      window.removeEventListener('keydown', key, { capture: true });
      root.remove();
    },
  };
}
