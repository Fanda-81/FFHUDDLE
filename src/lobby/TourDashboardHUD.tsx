import { getStadiumMeta, type StadiumId, type UiLang } from '../ui/stadiums';
import { broadcastAudio, BGM_TRACKS } from '../ui/audio';
import { TOUR_CITIES } from './TourGlobe3D';
import { cityClock } from './city_clock';

export type TourDestination = 'court'|'locker'|'training'|'online';
export const BRAND_LOGO = import.meta.env.BASE_URL + 'brand/ff-logo.svg';
const events = TOUR_CITIES.map(city => getStadiumMeta(city.id));

export function tourMarkup(lang: UiLang): string {
  const zh = lang === 'zh';
  return `<header class="tour-head">
    <div class="tour-wordmark"><span class="tour-badge"><img src="${BRAND_LOGO}" alt=""></span><b>FF-HUDDLE</b></div>
    <span class="tour-broadcast"><i></i> GRIDIRON BROADCAST <small>5V5 FLAG FOOTBALL</small></span>
    <div class="tour-head-actions">
      <button class="tour-install-app" type="button" data-install-app>📲 ${zh?'下载APP':'GET APP'}</button>
      <button class="tour-theme" type="button" data-theme aria-pressed="false">${zh?'夜间模式':'NIGHT MODE'}</button>
    </div>
  </header>
  <div class="tour-grid">
    <section class="tour-left" aria-label="${zh?'转播控制台':'Broadcast controls'}">
      <div class="tour-card tour-clock">
        <div class="tour-kicker"><i></i> LOCAL KICKOFF</div>
        <div data-clock-city></div>
        <time data-clock-time>00:00:00</time>
        <div class="tour-clock-detail"><span data-clock-date></span><span data-clock-day></span></div>
      </div>
      <div class="tour-shortcuts">
        <button data-shortcut="featured" type="button"><b>XMAS</b><small>${zh?'圣诞雪景广场':'XMAS COURT'}</small></button>
        <button class="tour-locked" type="button" aria-disabled="true" title="${zh?'联机对战开发中':'Multiplayer in development'}"><b>1v1</b><small>${zh?'好友约战 · 即将开放':'FRIEND MATCH · SOON'}</small></button>
        <button data-dest="training" type="button"><b>${zh?'训练营':'TRAINING'}</b><small>${zh?'脚步 · 答题':'DRILLS · QUIZ'}</small></button>
        <button data-dest="locker" type="button"><b>OOTD</b><small>${zh?'换装':'LOCKER ROOM'}</small></button>
      </div>
      <div class="tour-card tour-music">
        <div class="tour-kicker"><i></i> ${zh?'赛场音乐台':'STADIUM RADIO'}</div>
        <strong data-track></strong>
        <div class="tour-spectrum" aria-hidden="true">${'<i></i>'.repeat(12)}</div>
        <div class="tour-transport">
          <button type="button" data-music="-1" aria-label="${zh?'上一首':'Previous track'}">⏮</button>
          <button type="button" data-music="0" aria-label="${zh?'播放或暂停':'Play or pause'}">▶</button>
          <button type="button" data-music="1" aria-label="${zh?'下一首':'Next track'}">⏭</button>
        </div>
        <div class="tour-volume">
          <button type="button" data-mute aria-label="${zh?'静音':'Mute'}" aria-pressed="false">VOL</button>
          <input data-volume type="range" min="0" max="1" step="0.01" aria-label="${zh?'音乐音量':'Music volume'}">
        </div>
      </div>
    </section>
    <section class="tour-center" aria-label="${zh?'选择球场':'Choose a stadium'}">
      <div class="tour-globe"><div data-globe></div><span class="tour-drag">${zh?'拖动探索赛区':'DRAG TO EXPLORE'}</span></div>
      <div class="tour-selected"><span data-state></span><h1 data-court></h1></div>
      <button type="button" class="tour-enter" id="wm-enter-btn">▶ ${zh?'进入球场':'ENTER COURT'} <small>PLAY NOW</small></button>
    </section>
    <section class="tour-right tour-card" aria-label="${zh?'巡回赛区':'Tour cities'}">
      <div class="tour-region-title"><div class="tour-kicker"><i></i> STADIUMS LIVE</div><strong>${events.filter(city=>!city.locked).length}<small> / ${events.length}</small></strong></div>
      <div class="tour-city-list">${events.map((city,i)=>`<button type="button" class="tour-city ${city.locked?'tour-locked':'tour-open'}" data-stadium="${city.id}" aria-pressed="false" style="--progress:${city.locked?32:92-i*10}%">
        <b>${city.name[lang]}</b><span>${city.locked?(zh?'未开放':'SOON'):'LIVE'}</span><i aria-hidden="true"></i>
      </button>`).join('')}</div>
    </section>
  </div>`;
}

export function updateTourSelection(root: HTMLElement,id: StadiumId,lang: UiLang): void {
  const stadium = getStadiumMeta(id), zh = lang === 'zh';
  root.querySelector('[data-court]')!.textContent = stadium.name[lang] + ' · ' + stadium.court[lang];
  root.querySelector('[data-state]')!.textContent = stadium.locked
    ? (zh?'该赛区筹备中':'STADIUM IN PREPARATION') : (zh?'● 当前开放':'● OPEN NOW');
  const enter = root.querySelector<HTMLButtonElement>('#wm-enter-btn')!;
  enter.disabled = Boolean(stadium.locked);
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-stadium]'))
    button.setAttribute('aria-pressed', String(button.dataset.stadium === id));
}

export function mountTourClock(root: HTMLElement, lang: UiLang, signal: AbortSignal) {
  const city = root.querySelector('[data-clock-city]')!;
  const time = root.querySelector('[data-clock-time]')!;
  const date = root.querySelector('[data-clock-date]')!;
  const day = root.querySelector('[data-clock-day]')!;
  let id: StadiumId = 'xmas', clock = cityClock(id,lang), timeout: number;
  const render = () => {
    const state = clock(new Date()), name = getStadiumMeta(id).name;
    city.textContent = [lang === 'zh' ? name.zh : '', name.en, state.zone].filter(Boolean).join(' · ');
    time.textContent = state.time;
    date.textContent = state.date;
    day.textContent = state.day ? (lang === 'zh'?'☀ 白天赛时':'☀ DAY GAME') : (lang === 'zh'?'☾ 夜间灯场':'☾ NIGHT GAME');
  };
  const tick = () => { render(); timeout = window.setTimeout(tick,1000 - Date.now() % 1000); };
  tick();
  signal.addEventListener('abort', () => window.clearTimeout(timeout), {once:true});
  return (stadium: StadiumId) => { id = stadium; clock = cityClock(id,lang); render(); };
}

export function mountTourMusic(root: HTMLElement, lang: UiLang, signal: AbortSignal): void {
  const title = root.querySelector('[data-track]')!;
  const toggle = root.querySelector<HTMLButtonElement>('[data-music="0"]')!;
  const volume = root.querySelector<HTMLInputElement>('[data-volume]')!;
  const mute = root.querySelector<HTMLButtonElement>('[data-mute]')!;
  const bars = Array.from(root.querySelectorAll<HTMLElement>('.tour-spectrum i'));
  const levels = new Float32Array(bars.length);
  let frame = 0, last = 0, previousVolume = 0.22;
  const meter = (now: number) => {
    frame = 0;
    if (!broadcastAudio.playing || signal.aborted) return;
    if (now - last > 46) {
      last = now;
      broadcastAudio.spectrum(levels);
      bars.forEach((bar,i) => bar.style.setProperty('--level',String(0.08 + levels[i] * 0.92)));
    }
    frame = requestAnimationFrame(meter);
  };
  broadcastAudio.subscribe(() => {
    title.textContent = lang === 'zh' ? broadcastAudio.currentTrack.label : broadcastAudio.currentTrack.labelEn;
    toggle.textContent = broadcastAudio.playing ? 'Ⅱ' : '▶';
    toggle.setAttribute('aria-pressed',String(broadcastAudio.playing));
    mute.setAttribute('aria-pressed',String(broadcastAudio.volume === 0));
    volume.value = String(broadcastAudio.volume);
    if (broadcastAudio.playing && !frame) frame = requestAnimationFrame(meter);
    if (!broadcastAudio.playing) {
      cancelAnimationFrame(frame); frame = 0;
      bars.forEach(bar => bar.style.removeProperty('--level'));
    }
  },signal);
  signal.addEventListener('abort',() => cancelAnimationFrame(frame),{once:true});
  for (const control of root.querySelectorAll<HTMLButtonElement>('[data-music]')) {
    control.addEventListener('click',() => {
      const step = Number(control.dataset.music);
      if (!step) { void broadcastAudio.toggle(); return; }
      const index = BGM_TRACKS.findIndex(track => track.id === broadcastAudio.trackId);
      void broadcastAudio.selectTrack(BGM_TRACKS[(index + step + BGM_TRACKS.length) % BGM_TRACKS.length].id);
    },{signal});
  }
  mute.addEventListener('click',() => {
    if (broadcastAudio.volume > 0) { previousVolume = broadcastAudio.volume; broadcastAudio.setVolume(0); }
    else broadcastAudio.setVolume(previousVolume);
  },{signal});
  volume.addEventListener('input',() => broadcastAudio.setVolume(volume.valueAsNumber),{signal});
}
