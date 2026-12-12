import './ui/style.css';
import {installViewport} from './app/viewport';
import {installFullscreen} from './ui/fullscreen';
import {initAppInstallListener} from './ui/install_app';
import {registerGameServiceWorker} from '../pwa-client';
import {broadcastAudio} from './ui/audio';
import {footballLoadingMarkup} from './ui/football_loading';
import type {MatchGame,MatchEntryOptions} from './app/match_game';
import type {Game} from './app/game';
import type {TourLobby} from './lobby/TourLobby';

const container=document.querySelector<HTMLElement>('#app')!;
const stopViewport=installViewport();
const stopFullscreen=installFullscreen(container);
initAppInstallListener();
if(!import.meta.env.DEV&&typeof location!=='undefined'&&typeof navigator!=='undefined'){
  void registerGameServiceWorker(new URL('./',location.href).href,navigator).catch(()=>{});
}
const params=new URLSearchParams(location.search);
let game:Game|MatchGame|undefined;
let lobby:TourLobby|undefined;
let clearDecoders:(()=>void)|undefined;
let generation=0;

function addStudioShortcut(){
  if(import.meta.env.PROD)return;
  let owner=params.get('owner')==='ff81';
  try{
    if(owner)localStorage.setItem('ff-owner','ff81');
    owner ||= localStorage.getItem('ff-owner')==='ff81';
  }catch{}
  if(!owner)return;
  const link=document.createElement('a');
  link.href=new URL('./live.html',location.href).href;
  link.textContent='专属直播入口';
  link.style.cssText='position:absolute;top:clamp(56px,10vh,104px);left:max(12px,env(safe-area-inset-left));z-index:32;background:#fff1cb;color:#1b1230;border:2px solid #1b1230;padding:5px 9px;border-radius:7px;font-weight:900;font-size:12px;text-decoration:none';
  container.append(link);
}
function showLoading(){
  container.innerHTML='<div class="football-loading" role="status">'+footballLoadingMarkup('正在准备球场…')+'</div>';
}
function showError(error:unknown){
  container.innerHTML=`<div class="loading"><h2>无法启动 3D 球场</h2><p>请确认已开启浏览器硬件加速，或点击下方按钮重试/清理缓存。</p><div style="display:flex;gap:10px;margin-top:14px;flex-wrap:wrap;justify-content:center"><button type="button" id="ff-boot-retry" class="primary" style="padding:10px 18px;border-radius:10px;font-weight:900">↻ 重新进入</button><a href="./recover.html" style="padding:10px 18px;border-radius:10px;background:#fff;color:#151125;font-weight:900;text-decoration:none">🛠 清理缓存修复</a></div></div>`;
  container.querySelector('#ff-boot-retry')?.addEventListener('click',()=>location.reload());
  console.error(error);
}
function clearView(){
  lobby?.dispose();lobby=undefined;
  game?.dispose();game=undefined;
  clearDecoders?.();clearDecoders=undefined;
  container.replaceChildren();
}
async function openLobby(){
  const request=++generation;
  clearView();
  try{
    const {TourLobby}=await import('./lobby/TourLobby');
    if(request!==generation)return;
    lobby=new TourLobby(container,(stadium,destination)=>void openMatch({stadium,destination}));
    addStudioShortcut();
  }catch(error){if(request===generation)showError(error);}
}
async function openMatch(entry?:MatchEntryOptions){
  const request=++generation;
  clearView();showLoading();
  try{
    const [{disposeGLTFDecoders},matchModule]=await Promise.all([
      import('./render/gltf_loader'),
      params.get('mode')==='training'?import('./app/game'):import('./app/match_game'),
    ]);
    if(request!==generation)return;
    clearDecoders=disposeGLTFDecoders;
    game='Game' in matchModule?new matchModule.Game(container):new matchModule.MatchGame(container,false,{...entry,onReturnToLobby:()=>void openLobby()});
    addStudioShortcut();
    void game.start();
  }catch(error){if(request===generation)showError(error);}
}
const invite=params.get('room');
const direct=params.get('mode')==='training'||params.get('quickplay')==='1'||params.has('skipMap')||
  params.has('side')||params.has('capture')||params.has('showSettlement')||params.get('autoplay')==='loop'||
  (invite!==null&&/^[A-HJ-NP-Z2-9]{4}$/i.test(invite));
if(direct)void openMatch();
else void openLobby();
function dispose(){generation++;clearView();stopViewport();stopFullscreen();broadcastAudio.dispose();}
window.addEventListener('pagehide',dispose,{once:true});
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
if(import.meta.hot)import.meta.hot.dispose(dispose);
