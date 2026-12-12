/**
 * Cross-platform "下载 APP / 添加到桌面" helper for FF-HUDDLE.
 * Supports:
 * 1. Android / Desktop Chrome, Edge, Samsung Internet via `beforeinstallprompt` native PWA install.
 * 2. iOS Safari (iPhone / iPad) via guided "分享 → 添加到主屏幕".
 * 3. WeChat / Douyin / QQ / Xiaohongshu in-app browsers via guided "右上角在默认浏览器中打开" + one-tap copy URL.
 */

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installedFlag = false;
let listenerInstalled = false;
const statusListeners = new Set<() => void>();

function notifyListeners(): void {
  for (const fn of statusListeners) fn();
}

export function initAppInstallListener(): void {
  if (listenerInstalled || typeof window === 'undefined') return;
  listenerInstalled = true;

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    notifyListeners();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    installedFlag = true;
    notifyListeners();
  });
}

export function isStandaloneApp(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    installedFlag ||
    window.matchMedia?.('(display-mode: standalone)').matches ||
    Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone)
  );
}

export function hasNativeInstallPrompt(): boolean {
  return deferredPrompt !== null;
}

export function subscribeAppInstall(fn: () => void): () => void {
  statusListeners.add(fn);
  return () => statusListeners.delete(fn);
}

function detectEnv() {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isIOS =
    /iPhone|iPad|iPod/i.test(ua) ||
    (typeof navigator !== 'undefined' && navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const inWeChat = /MicroMessenger/i.test(ua);
  const inDouyin = /Aweme|BytedanceWebview|musical_ly|TikTok/i.test(ua);
  const inQQ = /QQ\/|MQQBrowser/i.test(ua) && !/Chrome/i.test(ua);
  const inXHS = /xhs|discover/i.test(ua);
  const isInAppWebView = inWeChat || inDouyin || inQQ || inXHS;
  const appLabel = inWeChat ? '微信' : inDouyin ? '抖音' : inQQ ? 'QQ' : inXHS ? '小红书' : '当前内置浏览器';
  return { isIOS, isAndroid, isInAppWebView, appLabel };
}

export async function triggerNativeInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (!deferredPrompt) return 'unavailable';
  const promptEvent = deferredPrompt;
  deferredPrompt = null;
  notifyListeners();
  await promptEvent.prompt();
  const choice = await promptEvent.userChoice;
  if (choice.outcome === 'accepted') {
    installedFlag = true;
    notifyListeners();
  }
  return choice.outcome;
}

export function openInstallAppDialog(lang: 'zh' | 'en' = 'zh'): void {
  if (typeof document === 'undefined') return;
  initAppInstallListener();

  document.getElementById('ff-install-dialog')?.remove();

  const dialog = document.createElement('dialog');
  dialog.id = 'ff-install-dialog';
  dialog.className = 'ff-install-dialog';
  dialog.setAttribute('aria-label', lang === 'zh' ? '下载 FF-HUDDLE 桌面版 APP' : 'Install FF-HUDDLE App');

  const env = detectEnv();
  const standalone = isStandaloneApp();
  const nativeReady = hasNativeInstallPrompt();
  const pageUrl = typeof location !== 'undefined' ? location.href.split('#')[0] : '';

  let bodyHtml = '';
  if (standalone) {
    bodyHtml = `
      <div class="ff-inst-status ok">
        <span>✅</span>
        <div>
          <b>${lang === 'zh' ? '当前已通过桌面 APP 模式运行！' : 'Running as Installed App!'}</b>
          <small>${lang === 'zh' ? '你已将 FF-HUDDLE 添加至桌面，享受无边框全屏体验。' : 'Enjoy full-screen standalone play.'}</small>
        </div>
      </div>
      <div class="ff-inst-actions">
        <a class="ff-inst-btn secondary" href="./recover.html">${lang === 'zh' ? '🛠 遇加载卡顿？点此清理缓存' : 'Repair Offline Cache'}</a>
      </div>`;
  } else if (env.isInAppWebView) {
    bodyHtml = `
      <div class="ff-inst-status warn">
        <span>⚠️</span>
        <div>
          <b>检测到你正在「${env.appLabel}」内置浏览器中打开</b>
          <small>微信 / 抖音等内置浏览器屏蔽了安装权限，需先跳转至手机自带浏览器：</small>
        </div>
      </div>
      <ol class="ff-inst-steps">
        <li>点击屏幕右上角 <b>···</b> 菜单按钮</li>
        <li>选择 <b>「在浏览器打开」</b>${env.isIOS ? '（或 <b>在 Safari 中打开</b>）' : '（推荐使用 Chrome / 系统浏览器）'}</li>
        <li>在新打开的浏览器中再次点击 <b>「📲 下载APP」</b> 即可一键添加到手机桌面！</li>
      </ol>
      <div class="ff-inst-actions">
        <button type="button" class="ff-inst-btn primary" id="ff-inst-copy">📋 复制游戏网址（去浏览器粘贴打开）</button>
      </div>`;
  } else if (nativeReady) {
    bodyHtml = `
      <div class="ff-inst-status ready">
        <span>📲</span>
        <div>
          <b>支持一键安装至${env.isAndroid ? '安卓手机桌面' : '电脑/设备桌面'}！</b>
          <small>无需跳转应用商店 · 约几秒即可生成 FF-HUDDLE 独立桌面图标。</small>
        </div>
      </div>
      <div class="ff-inst-actions">
        <button type="button" class="ff-inst-btn primary" id="ff-inst-native">⚡ 一键下载安装 APP 到桌面</button>
        <button type="button" class="ff-inst-btn secondary" id="ff-inst-copy">📋 复制网址分享给好友</button>
      </div>`;
  } else if (env.isIOS) {
    bodyHtml = `
      <div class="ff-inst-status ios">
        <span>🍎</span>
        <div>
          <b>苹果 iPhone / iPad 安装到手机桌面（3 步）</b>
          <small>请确保使用苹果系统自带 <b>Safari 浏览器</b> 打开本页：</small>
        </div>
      </div>
      <ol class="ff-inst-steps">
        <li>点击 Safari 底部或右上角的 <b>分享按钮</b> <span class="ff-ios-share">⬆</span>（带向上箭头的方框）</li>
        <li>在弹出菜单中向下滑动，找到并点击 <b>「添加到主屏幕」</b> ➕</li>
        <li>点击右上角 <b>「添加」</b>，手机桌面立即生成 <b>FF-HUDDLE</b> 全屏图标！</li>
      </ol>
      <div class="ff-inst-actions">
        <button type="button" class="ff-inst-btn secondary" id="ff-inst-copy">📋 复制网址</button>
        <a class="ff-inst-btn secondary" href="./recover.html">🛠 桌面版清理缓存入口</a>
      </div>`;
  } else {
    bodyHtml = `
      <div class="ff-inst-status ready">
        <span>📱</span>
        <div>
          <b>${env.isAndroid ? '安卓手机添加到桌面指引' : '电脑 / 手机浏览器添加到桌面指引'}</b>
          <small>使用 Chrome / Edge / 系统浏览器可将游戏一键安装为独立窗口 APP：</small>
        </div>
      </div>
      <ol class="ff-inst-steps">
        <li>点击浏览器地址栏右侧或右上角的 <b>安装图标 ⊕</b> 或 <b>⋮ 菜单</b></li>
        <li>选择 <b>「安装 FF-HUDDLE」</b> 或 <b>「添加到主屏幕 / 创建快捷方式」</b></li>
        <li>确认安装后，即可从桌面图标直接秒开！</li>
      </ol>
      <div class="ff-inst-actions">
        <button type="button" class="ff-inst-btn primary" id="ff-inst-copy">📋 复制当前游戏网址</button>
      </div>`;
  }

  dialog.innerHTML = `
    <button type="button" class="close" aria-label="关闭">×</button>
    <div class="ff-inst-head">
      <img src="./pwa-icon-180.png" alt="FF-HUDDLE" width="44" height="44" />
      <div>
        <span class="eyebrow">WEB APP · 无需商店</span>
        <h2>下载 FF-HUDDLE 到桌面</h2>
      </div>
    </div>
    <div class="ff-inst-body">${bodyHtml}</div>
    <p class="ff-inst-url-note" id="ff-inst-feedback">网址：${pageUrl}</p>
  `;

  document.body.append(dialog);
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');

  const close = () => dialog.remove();
  dialog.querySelector('.close')?.addEventListener('click', close);
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) close();
  });
  dialog.addEventListener('cancel', close);

  dialog.querySelector('#ff-inst-native')?.addEventListener('click', async () => {
    const fb = dialog.querySelector('#ff-inst-feedback');
    const res = await triggerNativeInstall();
    if (res === 'accepted') {
      if (fb) fb.textContent = '✅ 已触发系统安装，请查看桌面图标！';
      setTimeout(close, 1200);
    } else if (res === 'unavailable' && fb) {
      fb.textContent = '请点击浏览器右上角 ⋮ 菜单 → 「安装应用 / 添加到主屏幕」完成安装。';
    }
  });

  dialog.querySelector('#ff-inst-copy')?.addEventListener('click', async () => {
    const btn = dialog.querySelector<HTMLButtonElement>('#ff-inst-copy');
    const fb = dialog.querySelector('#ff-inst-feedback');
    try {
      await navigator.clipboard.writeText(pageUrl);
      if (btn) btn.textContent = '✅ 已复制网址！快去浏览器粘贴打开';
      if (fb) fb.textContent = '✅ 已复制到剪贴板：' + pageUrl;
    } catch {
      if (fb) fb.textContent = '请手动长按复制网址：' + pageUrl;
    }
  });
}
