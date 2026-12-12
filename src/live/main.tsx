import '../ui/style.css';
import './studio.css';
import { installViewport, setViewportFrame } from '../app/viewport';
import { MatchGame, type MatchEntryOptions } from '../app/match_game';
import { disposeGLTFDecoders } from '../render/gltf_loader';
import { HumanLikeDirector } from './HumanLikeDirector';
import { ownerControlDock } from './OwnerControlDock';
import { TrailerDirector } from './trailer/TrailerDirector';
import { loadTrailerCustomFooter } from './trailer/TrailerOverlays';
import type { TourLobby } from '../lobby/TourLobby';

const frame = document.querySelector<HTMLElement>('#app')!;
setViewportFrame(frame);
const stopViewport = installViewport();
const params = new URLSearchParams(location.search);
const isTrailerMode = params.get('mode') === 'trailer';
const isObsAuto = isTrailerMode && params.get('obs') === '1';
const isFeatureShowcaseAuto = !isTrailerMode && params.get('demo') === 'features';
const initialFormat = params.get('frame') === 'portrait' ? 'portrait' : 'landscape';

let game: MatchGame | undefined;
let director: HumanLikeDirector | undefined;
let trailerDirector: TrailerDirector | undefined;
let lobby: TourLobby | undefined;
let generation = 0;
// Default active in human-like patrol mode on live.html (unless ?autostart=0 or ?mode=trailer)
let autoRunning = !isTrailerMode && params.get('autostart') !== '0';

const dock = ownerControlDock({
  initialTab: isTrailerMode ? 'trailer' : 'live',
  initialFormat,
  // Task 1: Dock ALWAYS starts completely hidden (`isDockOpen = false`) on live.html!
  // Only open by default when explicitly entering Trailer Studio editor (`?mode=trailer` without `&obs=1`).
  initialOpen: isTrailerMode && !isObsAuto,
  toggle: () => {
    const running = director?.toggle() ?? false;
    autoRunning = running;
    return running;
  },
  playbook: () => director?.demoPlaybook(),
  outfit: () => director?.demoOutfit(),
  defense: () => director?.defense(),
  demoAllNewFeatures: () => director?.demoAllNewFeatures(),
  demoPlayDrawer: () => director?.demoPlayDrawer(),
  demoDoublePass: () => director?.demoDoublePass(),
  demoNoRunZone: () => director?.demoNoRunZone(),
  demoZoneRoam: () => director?.demoZoneRoam(),
  demoControls: () => director?.demoControls(),
  speed: () => director?.toggleSpeed() ?? 1,
  frame: () => {
    const next = frame.dataset.format === 'portrait' ? 'landscape' : 'portrait';
    frame.dataset.format = next;
    trailerDirector?.setFormat(next);
    window.dispatchEvent(new Event('resize'));
    return next;
  },
  banner: (visible) => director?.showBanner(visible),
  tips: (visible) => director?.showTips(visible),
  trailer: {
    onEnterTab: () => {
      director?.setRunning(false);
      dock.setRunning(false);
      trailerDirector?.enterTrailerMode();
    },
    onLeaveTab: () => {
      trailerDirector?.exitTrailerMode();
    },
    setFormat: (fmt) => trailerDirector?.setFormat(fmt),
    setFootageMode: (mode) => trailerDirector?.setFootageMode(mode),
    setUltraQuality: (ultra) => trailerDirector?.setUltraQuality(ultra),
    setShowCursorDemo: (show) => trailerDirector?.setShowCursorDemo(show),
    setCustomFooter: (text) => trailerDirector?.setCustomFooter(text),
    getCustomFooter: () => trailerDirector?.currentConfig.customFooter ?? loadTrailerCustomFooter(),
    playFull: (recordWebM) => {
      director?.setRunning(false);
      dock.setRunning(false);
      void trailerDirector?.playFullTrailer(recordWebM);
    },
    playObsContinuous: () => {
      director?.setRunning(false);
      dock.setRunning(false);
      dock.hide();
      void trailerDirector?.playObsSmoothContinuous();
    },
    playAct: (act) => {
      director?.setRunning(false);
      dock.setRunning(false);
      void trailerDirector?.playSingleAct(act, false);
    },
    stop: () => {
      trailerDirector?.stop();
    },
  },
});

// Task 1: Double-clicking top-left `FF-HUDDLE` brand logo cleanly toggles the hidden control panel
// without accidentally triggering a single-click lobby navigation!
let brandClickTimer: number | undefined;
let bypassBrandGuard = false;
frame.addEventListener(
  'click',
  (event) => {
    if (bypassBrandGuard) return;
    const brand = (event.target as Element | null)?.closest<HTMLElement>('.match-brand, #open-worldmap-btn');
    if (!brand) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (brandClickTimer !== undefined) {
      window.clearTimeout(brandClickTimer);
      brandClickTimer = undefined;
      dock.toggle();
      return;
    }
    brandClickTimer = window.setTimeout(() => {
      brandClickTimer = undefined;
      if (brand.isConnected) {
        bypassBrandGuard = true;
        brand.click();
        bypassBrandGuard = false;
      }
    }, 260);
  },
  { capture: true },
);

function clearLiveView() {
  lobby?.dispose();
  lobby = undefined;
  trailerDirector?.dispose();
  trailerDirector = undefined;
  director?.dispose();
  director = undefined;
  game?.dispose();
  game = undefined;
  disposeGLTFDecoders();
  frame.replaceChildren();
}

async function openLiveLobby() {
  const req = ++generation;
  clearLiveView();
  try {
    const { TourLobby } = await import('../lobby/TourLobby');
    if (req !== generation) return;
    lobby = new TourLobby(frame, (stadium, destination) => openLiveMatch({ stadium, destination }));
  } catch (error) {
    if (req === generation) {
      frame.textContent = '无法启动球场大厅，请检查浏览器硬件加速。';
      console.error(error);
    }
  }
}

let gameReadyPromise: Promise<void> = Promise.resolve();

function openLiveMatch(entry?: MatchEntryOptions) {
  const req = ++generation;
  clearLiveView();
  if (req !== generation) return;
  try {
    const defaultEntry: MatchEntryOptions = isTrailerMode
      ? { stadium: 'shenzhen', ...entry }
      : { ...entry };
    game = new MatchGame(frame, true, { ...defaultEntry, onReturnToLobby: () => void openLiveLobby() });
    director = new HumanLikeDirector(game, frame);
    trailerDirector = new TrailerDirector(game, frame, () => dock.hide());
    trailerDirector.onStatusChange = (msg, playing, recording) => {
      dock.setTrailerStatus(msg, playing, recording);
    };
    if (isTrailerMode) {
      trailerDirector.enterTrailerMode();
      if (isObsAuto) dock.hide();
    } else if (autoRunning) {
      director.setRunning(true);
      dock.setRunning(true);
      dock.hide();
    }
    gameReadyPromise = game.start().then(() => {
      if (isTrailerMode && req === generation) {
        trailerDirector?.setUltraQuality(true);
        if (isObsAuto) {
          dock.hide();
          void trailerDirector?.playObsSmoothContinuous();
        }
      } else if (isFeatureShowcaseAuto && req === generation) {
        dock.hide();
        director?.demoAllNewFeatures();
      }
    });
    // Expose deterministic Trailer Studio automation hook for local Playwright GPU recorder (dev-only live.html)
    (window as unknown as Record<string, unknown>).__FF_TRAILER_STUDIO__ = {
      waitReady: () => gameReadyPromise,
      hideDock: () => dock.hide(),
      configure: (opts: {
        format?: 'landscape' | 'portrait';
        footageMode?: 'clean' | 'captioned';
        ultraQuality?: boolean;
        showCursorDemo?: boolean;
      }) => {
        director?.setRunning(false);
        dock.setRunning(false);
        trailerDirector?.enterTrailerMode();
        if (opts.format) trailerDirector?.setFormat(opts.format);
        if (opts.footageMode) trailerDirector?.setFootageMode(opts.footageMode);
        if (opts.ultraQuality !== undefined) trailerDirector?.setUltraQuality(opts.ultraQuality);
        if (opts.showCursorDemo !== undefined) trailerDirector?.setShowCursorDemo(opts.showCursorDemo);
        dock.hide();
      },
      recordSingleAct: async (act: 1 | 2 | 3 | 4 | 5) => {
        if (!trailerDirector) return false;
        await trailerDirector.playSingleAct(act, true);
        return true;
      },
      stop: () => trailerDirector?.stop(),
    };
  } catch (error) {
    frame.textContent = '无法启动直播球场，请检查浏览器硬件加速。';
    console.error(error);
  }
}

if (initialFormat === 'portrait') {
  frame.dataset.format = 'portrait';
  window.dispatchEvent(new Event('resize'));
}
openLiveMatch();

const dispose = () => {
  generation++;
  if (brandClickTimer !== undefined) window.clearTimeout(brandClickTimer);
  clearLiveView();
  dock.dispose();
  stopViewport();
};
addEventListener('pagehide', dispose);
import.meta.hot?.dispose(dispose);
