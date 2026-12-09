import {getStadiumMeta,type StadiumId,type UiLang} from '../ui/stadiums';
import {TOUR_CITIES} from './TourGlobe3D';

export type TourDestination='court'|'locker'|'training'|'online';
const gear=['FLAMES 火焰球衣','Wilson FLAG','接球 · 跑位','9 大防守阵型'];
const bulletin='★ 圣诞特别场限时开放        ★ 拖拽地球探索全球赛区        ★ 5V5 STREET FLAG FOOTBALL        ';
const bars=[20,42,35,56,33,75,46,84,63,40,93,68,100,76,58,71,37,67,31,48,28,54,31,21];
const events=TOUR_CITIES.map(city=>getStadiumMeta(city.id));
export function tourMarkup(lang:UiLang){
  const zh=lang==='zh';
  const openCount=events.filter(city=>!city.locked).length;
  return `<header class="tour-head">
    <div class="tour-wordmark">FF<span>↗</span>HUDDLE <b>26</b></div>
    <div class="tour-head-tape"><span>${bulletin+bulletin}</span></div>
    <button class="tour-theme" type="button" data-theme aria-pressed="false">☾ <span>${zh?'夜间霓虹':'NEON NIGHT'}</span></button>
  </header>
  <div class="tour-grid">
    <section class="tour-left" aria-label="${zh?'赛事概览':'Tour overview'}">
      <div class="tour-card tour-kpi"><div class="tour-kicker"><i></i> WORLD TOUR</div><strong class="tour-digit">0</strong><span class="tour-digit total">${events.length}</span><small>${zh?'赛区 · 全球巡回':'STADIUMS ON TOUR'}</small></div>
      <div class="tour-shortcuts">
        <button data-shortcut="featured" type="button"><b>❄ XMAS</b><small>${zh?'圣诞雪景广场':'XMAS COURT'}</small></button>
        <button data-dest="online" type="button"><b>↔ 1v1</b><small>${zh?'好友约战':'FRIEND MATCH'}</small></button>
        <button data-dest="training" type="button"><b>⚡ ${zh?'训练营':'TRAINING'}</b><small>${zh?'脚步 · 答题':'DRILLS · QUIZ'}</small></button>
        <button data-dest="locker" type="button"><b>✦ OOTD</b><small>${zh?'换装':'LOCKER ROOM'}</small></button>
      </div>
      <div class="tour-card tour-wave"><strong>PLAYBOOK MIX</strong><small>${zh?'战术示意':'TACTIC PREVIEW'}</small><div aria-hidden="true">${bars.map((h,i)=>`<i style="--bar:${h}%;--bar-color:${TOUR_CITIES[i%7].color};--delay:${i*35}ms"></i>`).join('')}</div></div>
    </section>
    <section class="tour-center" aria-label="${zh?'选择球场':'Choose a stadium'}">
      <div class="tour-hero-type" aria-hidden="true">WORLD<br>TOUR<span>★</span></div>
      <div class="tour-globe"><div class="tour-orbit" aria-hidden="true"></div><div data-globe></div><span class="tour-drag">${zh?'⟲ 拖动地球':'⟲ DRAG TO EXPLORE'}</span></div>
      <div class="tour-selected"><span data-state></span><h1 data-court></h1></div>
      <button type="button" class="tour-enter" id="wm-enter-btn">▶ ${zh?'进入球场':'ENTER COURT'} <small>PLAY NOW</small></button>
    </section>
    <section class="tour-right tour-card" aria-label="${zh?'巡回赛区':'Tour cities'}">
      <div class="tour-region-title"><div class="tour-kicker"><i></i> STADIUMS LIVE</div><strong class="tour-digit">${openCount}<small> / ${events.length}</small></strong></div>
      <div class="tour-city-list">${events.map((city,i)=>`<button type="button" class="tour-city" data-stadium="${city.id}" aria-pressed="false" style="--stripe:${TOUR_CITIES[i].color};--progress:${92-i*10}%">
        <b>${city.name[lang]}</b><span>${city.locked?(zh?'预告':'SOON'):'LIVE'}</span><i aria-hidden="true"></i>
      </button>`).join('')}</div>
      <div class="tour-gear"><div>${[...gear,...gear].map(item=>`<span>${item}</span>`).join('')}</div></div>
    </section>
    <div class="tour-compact-shortcuts">
      <button data-dest="training" type="button">${zh?'训练营':'TRAINING'}</button>
      <button data-dest="locker" type="button">${zh?'换装':'OOTD'}</button>
      <button data-dest="online" type="button">1v1</button>
    </div>
  </div>
  <footer class="tour-footer"><span>FF-HUDDLE © 2026</span><span>STREET FLAG FOOTBALL · 5V5</span></footer>`;
}
export function animateTourDigits(root:HTMLElement){
  if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  return root.querySelectorAll<HTMLElement>('.tour-digit').forEach((digit,i)=>digit.animate([
    {clipPath:'inset(100% 0 0)',transform:'translateY(24px)'},{clipPath:'inset(0)',transform:'translateY(0)'},
  ],{duration:390,delay:50+i*90,fill:'backwards',easing:'cubic-bezier(.16,1,.3,1)'}));
}
export function updateTourSelection(root:HTMLElement,id:StadiumId,lang:UiLang){
  const stadium=getStadiumMeta(id),zh=lang==='zh';
  root.querySelector('[data-court]')!.textContent=stadium.name[lang]+' · '+stadium.court[lang];
  root.querySelector('[data-state]')!.textContent=stadium.locked?(zh?'● 未开放 · 解锁预告':'● COMING SOON'):(zh?'● 当前开放':'● OPEN NOW');
  const enter=root.querySelector<HTMLButtonElement>('#wm-enter-btn')!;
  enter.disabled=Boolean(stadium.locked);
  enter.innerHTML=stadium.locked?(zh?'尚未开放':'COMING SOON'):`▶ ${zh?'进入球场':'ENTER COURT'} <small>PLAY NOW</small>`;
  for(const button of root.querySelectorAll<HTMLButtonElement>('[data-stadium]'))button.setAttribute('aria-pressed',String(button.dataset.stadium===id));
}
